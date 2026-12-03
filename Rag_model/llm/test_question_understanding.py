import json
import unittest

from Rag_model.llm.question_understanding import (
    deterministic_question_plan,
    understand_question,
)


def llm_plan(**updates):
    payload = {
        "intent": "company_business",
        "active_stock": "INFY.NS",
        "timeframe": None,
        "requested_metric": "revenue_model",
        "temporal_direction": "current",
        "required_evidence": ["company_documents"],
        "calculations": [],
        "confidence": 0.91,
        "ambiguity_status": "clear",
        "clarification_question": None,
        "is_follow_up": False,
    }
    payload.update(updates)
    return json.dumps(payload)


class QuestionUnderstandingTests(unittest.TestCase):
    def test_multi_intent_query_keeps_each_topic_and_timeframe_separate(self):
        plan = deterministic_question_plan(
            "How is LUPIN performing now? What about the next two years? "
            "What was its CAGR over the last three years?",
            "LUPIN",
        )

        self.assertEqual(len(plan.sub_questions), 3)
        self.assertEqual(
            [item.intent for item in plan.sub_questions],
            ["current_analysis", "future_outlook", "historical_performance"],
        )
        self.assertEqual(
            [item.timeframe for item in plan.sub_questions],
            [None, "2 years", "3 years"],
        )
        self.assertEqual(plan.sub_questions[2].requested_metric, "cagr")
        self.assertIn("historical_prices", plan.sub_questions[2].required_evidence)
        self.assertEqual(plan.temporal_direction, "current")
        self.assertIn("news", plan.required_evidence)

    def test_comma_separated_topic_phrases_are_also_planned_independently(self):
        plan = deterministic_question_plan(
            "Current performance, two-year outlook, and three-year CAGR for LUPIN",
            "LUPIN",
        )
        self.assertEqual(
            [(item.intent, item.timeframe) for item in plan.sub_questions],
            [
                ("current_analysis", None),
                ("future_outlook", "2 years"),
                ("historical_performance", "3 years"),
            ],
        )

    def test_llm_resolves_an_unclear_clause_without_collapsing_other_intents(self):
        calls = []

        def fake_llm(prompt):
            calls.append(prompt)
            return llm_plan()

        plan = understand_question(
            "Current performance, where does most of its top line come from?",
            "TCS",
            llm_call=fake_llm,
        )

        self.assertEqual(len(plan.sub_questions), 2)
        self.assertEqual(
            [part.intent for part in plan.sub_questions],
            ["current_analysis", "company_business"],
        )
        self.assertIn("company_documents", plan.sub_questions[1].required_evidence)
        self.assertEqual(len(calls), 1)

    def test_obviously_unrelated_creative_request_is_not_sent_to_the_llm(self):
        plan = understand_question(
            "Write a poem about a mountain.",
            "LUPIN",
            llm_call=lambda _prompt: self.fail("off-topic request must use the domain guard"),
        )

        self.assertEqual(plan.intent, "out_of_scope")
        self.assertEqual(plan.ambiguity_status, "clear")
        self.assertEqual(plan.required_evidence, ())

    def test_temporal_direction_disambiguates_historical_current_and_future(self):
        cases = (
            (
                "What was its five-year CAGR?",
                "historical_performance",
                "historical",
                "cagr",
                "5 years",
                ["historical_prices"],
                ["cagr"],
            ),
            (
                "What is its five-year outlook?",
                "future_outlook",
                "future",
                "future_outlook",
                "5 years",
                ["market_snapshot", "fundamentals", "technical_indicators", "news"],
                [],
            ),
            (
                "How has this share performed over the past three years?",
                "historical_performance",
                "historical",
                "price_return",
                "3 years",
                ["historical_prices"],
                ["percentage_return"],
            ),
            (
                "Show its returns over three years.",
                "historical_performance",
                "historical",
                "price_return",
                "3 years",
                ["historical_prices"],
                ["percentage_return"],
            ),
            (
                "How is the stock doing right now?",
                "current_analysis",
                "current",
                "current_performance",
                None,
                ["market_snapshot", "technical_indicators"],
                [],
            ),
            (
                "Why did its price fall recently?",
                "historical_performance",
                "historical",
                "price_movement_explanation",
                None,
                ["historical_prices"],
                [],
            ),
            (
                "Why might its price fall next year?",
                "future_outlook",
                "future",
                "future_performance",
                None,
                ["market_snapshot", "fundamentals", "technical_indicators", "news"],
                [],
            ),
        )

        for query, intent, direction, metric, timeframe, evidence, calculations in cases:
            with self.subTest(query=query):
                plan = deterministic_question_plan(query, "TCS")
                self.assertEqual(plan.intent, intent)
                self.assertEqual(plan.temporal_direction, direction)
                self.assertEqual(plan.requested_metric, metric)
                self.assertEqual(plan.timeframe, timeframe)
                self.assertEqual(list(plan.required_evidence), evidence)
                self.assertEqual(list(plan.calculations), calculations)
                self.assertEqual(plan.active_stock, "TCS.NS")
                self.assertEqual(plan.ambiguity_status, "clear")

    def test_follow_up_inherits_historical_intent_and_updates_only_timeframe(self):
        query = (
            "Previous conversation for TCS.NS:\n"
            "user: What was its five-year CAGR?\n"
            "assistant: I need a longer adjusted-price history.\n\n"
            "Latest user question: What about three years?"
        )

        plan = deterministic_question_plan(query, "TCS.NS")

        self.assertTrue(plan.is_follow_up)
        self.assertEqual(plan.intent, "historical_performance")
        self.assertEqual(plan.temporal_direction, "historical")
        self.assertEqual(plan.requested_metric, "cagr")
        self.assertEqual(plan.timeframe, "3 years")
        self.assertIn("historical_prices", plan.required_evidence)
        self.assertIn("cagr", plan.calculations)

    def test_timeframe_without_direction_or_context_requires_clarification(self):
        plan = deterministic_question_plan("What about three years?", "TCS")

        self.assertEqual(plan.temporal_direction, "unspecified")
        self.assertEqual(plan.ambiguity_status, "needs_clarification")
        self.assertIn("historical performance or a future outlook", plan.clarification_question)

    def test_unrecognized_question_clarifies_without_llm_instead_of_guessing(self):
        plan = deterministic_question_plan(
            "Where does most of its top line come from?",
            "TCS",
        )

        self.assertEqual(plan.intent, "general")
        self.assertEqual(plan.ambiguity_status, "needs_clarification")

    def test_debt_and_quarterly_questions_select_statement_evidence(self):
        debt = deterministic_question_plan("What is the debt trend?", "TCS")
        quarterly = deterministic_question_plan(
            "How did quarterly revenue growth change?",
            "TCS",
        )
        quarterly_debt = deterministic_question_plan(
            "What does the quarterly balance sheet show for debt?",
            "TCS",
        )

        self.assertEqual(debt.requested_metric, "debt_metrics")
        self.assertIn("financial_statements", debt.required_evidence)
        self.assertEqual(quarterly.requested_metric, "quarterly_results")
        self.assertIn("quarterly_statements", quarterly.required_evidence)
        self.assertIn("growth_rate", quarterly.calculations)
        self.assertEqual(quarterly_debt.requested_metric, "quarterly_debt_metrics")
        self.assertIn("financial_statements", quarterly_debt.required_evidence)
        self.assertIn("quarterly_statements", quarterly_debt.required_evidence)

    def test_company_business_management_and_risk_questions_require_company_documents(self):
        cases = (
            ("What are TCS's business operations?", "company_business", "business_model"),
            ("What did TCS management say in its annual report?", "company_business", "management_commentary"),
            ("What risks did TCS disclose?", "risk_analysis", "business_and_market_risks"),
        )
        for query, intent, metric in cases:
            with self.subTest(query=query):
                plan = deterministic_question_plan(query, "TCS")
                self.assertEqual(plan.intent, intent)
                self.assertEqual(plan.requested_metric, metric)
                self.assertIn("company_documents", plan.required_evidence)

    def test_llm_cannot_omit_company_documents_for_company_or_risk_intent(self):
        for intent, metric in (
            ("company_business", "business_model"),
            ("risk_analysis", "business_and_market_risks"),
        ):
            with self.subTest(intent=intent):
                plan = understand_question(
                    "What is this company's business?",
                    "TCS",
                    llm_call=lambda _prompt: llm_plan(
                        intent=intent,
                        requested_metric=metric,
                        required_evidence=["market_snapshot"],
                    ),
                )
                self.assertEqual(plan.understanding_source, "deterministic_fallback")

    def test_cagr_without_a_period_asks_for_one(self):
        plan = deterministic_question_plan("What is its CAGR?", "TCS")

        self.assertEqual(plan.ambiguity_status, "needs_clarification")
        self.assertIn("Which historical period", plan.clarification_question)

    def test_llm_resolves_unseen_phrasing_and_cannot_override_active_stock(self):
        calls = []

        def fake_llm(prompt):
            calls.append(prompt)
            return llm_plan()

        plan = understand_question(
            "Where does most of its top line come from?",
            "TCS",
            llm_call=fake_llm,
        )

        self.assertEqual(len(calls), 1)
        self.assertIn("Selected active stock: TCS.NS", calls[0])
        self.assertEqual(plan.understanding_source, "llm")
        self.assertEqual(plan.intent, "company_business")
        self.assertEqual(plan.active_stock, "TCS.NS")
        self.assertEqual(plan.required_evidence, ("company_documents",))

    def test_invalid_llm_plan_falls_back_to_validated_deterministic_plan(self):
        plan = understand_question(
            "Tell me about it.",
            "TCS",
            llm_call=lambda _prompt: "not JSON",
        )

        self.assertEqual(plan.understanding_source, "deterministic_fallback")
        self.assertEqual(plan.ambiguity_status, "needs_clarification")
        self.assertTrue(plan.clarification_question)
        self.assertGreaterEqual(plan.confidence, 0)
        self.assertLessEqual(plan.confidence, 1)

    def test_llm_provider_failure_uses_deterministic_fallback(self):
        def fail(_prompt):
            raise RuntimeError("provider unavailable")

        plan = understand_question("Tell me about it.", "TCS", llm_call=fail)

        self.assertEqual(plan.understanding_source, "deterministic_fallback")
        self.assertEqual(plan.active_stock, "TCS.NS")
        self.assertEqual(plan.ambiguity_status, "needs_clarification")

    def test_llm_plan_rejects_conflicting_temporal_intent(self):
        plan = understand_question(
            "Tell me about it.",
            "TCS",
            llm_call=lambda _prompt: llm_plan(
                intent="historical_performance",
                temporal_direction="future",
                required_evidence=["historical_prices"],
                calculations=["cagr"],
            ),
        )

        self.assertEqual(plan.understanding_source, "deterministic_fallback")
        self.assertEqual(plan.intent, "general")

    def test_malformed_llm_field_types_fall_back_without_raising(self):
        plan = understand_question(
            "Tell me about it.",
            "TCS",
            llm_call=lambda _prompt: llm_plan(intent=[]),
        )

        self.assertEqual(plan.understanding_source, "deterministic_fallback")
        self.assertEqual(plan.ambiguity_status, "needs_clarification")


if __name__ == "__main__":
    unittest.main()
