import json
import unittest

from Rag_model.llm.question_understanding import (
    _parse_llm_plan,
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
    def test_grounding_instruction_stays_with_macro_question(self):
        plan = deterministic_question_plan('How might a weaker rupee affect TCS? Separate evidence from assumptions.', 'TCS')
        self.assertFalse(plan.sub_questions)
        self.assertEqual(plan.intent, 'macro_impact')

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
                "Why is TATA STEEL falling today?",
                "current_analysis",
                "current",
                "price_movement_explanation",
                None,
                ["market_snapshot", "technical_indicators", "historical_prices", "news"],
                [],
            ),
            (
                "Why is TCS moving today?",
                "current_analysis",
                "current",
                "price_movement_explanation",
                None,
                ["market_snapshot", "technical_indicators", "historical_prices", "news"],
                [],
            ),
            (
                "What could its price look like after six months?",
                "future_outlook",
                "future",
                "future_outlook",
                "6 months",
                ["market_snapshot", "fundamentals", "technical_indicators", "news"],
                [],
            ),
            (
                "What is its hype rate?",
                "news",
                "current",
                "hype_sentiment",
                None,
                ["news"],
                [],
            ),
            (
                "Why did its price fall recently?",
                "historical_performance",
                "historical",
                "price_movement_explanation",
                None,
                ["historical_prices", "news"],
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

    def test_follow_up_future_question_keeps_stock_context_and_changes_intent(self):
        query = (
            "Previous conversation for TATASTEEL.NS:\n"
            "user: Analyse Tata Steel\n"
            "assistant: I reviewed the available evidence.\n\n"
            "Latest user question: What about its price after one year?"
        )

        plan = deterministic_question_plan(query, "TATASTEEL")

        self.assertTrue(plan.is_follow_up)
        self.assertEqual(plan.active_stock, "TATASTEEL.NS")
        self.assertEqual(plan.intent, "future_outlook")
        self.assertEqual(plan.timeframe, "1 year")
        self.assertIn("fundamentals", plan.required_evidence)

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

    def test_anant_raj_data_center_question_routes_to_company_and_industry_research(self):
        query = "How could Anant Raj benefit from data-center growth next year?"

        plan = deterministic_question_plan(query, "ANANTRAJ")

        self.assertEqual(plan.intent, "company_catalyst")
        self.assertEqual(plan.requested_metric, "industry_opportunity")
        self.assertEqual(plan.temporal_direction, "future")
        self.assertEqual(plan.active_stock, "ANANTRAJ.NS")
        self.assertIn("company_documents", plan.required_evidence)
        self.assertIn("industry_data", plan.required_evidence)
        self.assertNotIn("market_snapshot", plan.required_evidence)
        self.assertNotEqual(plan.intent, "future_outlook")

    def test_industry_growth_is_distinct_from_company_exposure_and_stock_outlook(self):
        industry = deterministic_question_plan(
            "What is the data-center industry growth outlook?",
            "ANANTRAJ",
        )
        exposure = deterministic_question_plan(
            "What is Anant Raj's business exposure to data centers?",
            "ANANTRAJ",
        )
        stock = deterministic_question_plan(
            "What is Anant Raj stock outlook next year?",
            "ANANTRAJ",
        )
        industry_stock = deterministic_question_plan(
            "What is the AI stock price outlook next year?",
            "ANANTRAJ",
        )

        self.assertEqual(industry.intent, "industry_growth")
        self.assertEqual(industry.required_evidence, ("industry_data",))
        self.assertEqual(exposure.intent, "company_catalyst")
        self.assertIn("company_documents", exposure.required_evidence)
        self.assertEqual(stock.intent, "future_outlook")
        self.assertEqual(industry_stock.intent, "future_outlook")

    def test_segment_and_financial_impact_questions_select_appropriate_evidence(self):
        segments = deterministic_question_plan(
            "What are TCS's business segments and revenue composition?",
            "TCS",
        )
        impact = deterministic_question_plan(
            "How could data-center growth affect Anant Raj revenue?",
            "ANANTRAJ",
        )

        self.assertEqual(segments.intent, "company_business")
        self.assertEqual(segments.requested_metric, "segment_analysis")
        self.assertIn("company_documents", segments.required_evidence)
        self.assertEqual(impact.intent, "financial_impact")
        self.assertIn("company_documents", impact.required_evidence)
        self.assertIn("industry_data", impact.required_evidence)
        self.assertIn("quarterly_statements", impact.required_evidence)

    def test_expansion_capacity_and_customer_contract_questions_use_company_documents(self):
        cases = (
            ("What expansion plans has TCS announced?", "expansion_plans"),
            ("What operational capacity does TCS have?", "operational_capacity"),
            ("What customer contracts has TCS confirmed?", "commercial_pipeline"),
        )
        for query, metric in cases:
            with self.subTest(query=query):
                plan = deterministic_question_plan(query, "TCS")
                self.assertEqual(plan.intent, "company_business")
                self.assertEqual(plan.requested_metric, metric)
                self.assertIn("company_documents", plan.required_evidence)

    def test_catalyst_follow_up_keeps_company_context_and_changes_financial_question(self):
        query = (
            "Previous conversation for ANANTRAJ.NS:\n"
            "user: How could Anant Raj benefit from data-center growth next year?\n"
            "assistant: The potential depends on verified exposure and execution.\n\n"
            "Latest user question: How much revenue could this contribute?"
        )

        plan = deterministic_question_plan(query, "ANANTRAJ")

        self.assertTrue(plan.is_follow_up)
        self.assertEqual(plan.intent, "financial_impact")
        self.assertEqual(plan.requested_metric, "opportunity_financial_impact")
        self.assertIn("company_documents", plan.required_evidence)
        self.assertIn("industry_data", plan.required_evidence)
        self.assertIn("quarterly_statements", plan.required_evidence)

    def test_new_catalyst_question_does_not_inherit_previous_price_forecast(self):
        query = (
            "Previous conversation for ANANTRAJ.NS:\n"
            "user: What is the stock outlook next year?\n"
            "assistant: Bullish, with an illustrative scenario range.\n\n"
            "Latest user question: How could Anant Raj benefit from data-center growth next year?"
        )

        first = deterministic_question_plan(query, "ANANTRAJ")
        repeated = deterministic_question_plan(query, "ANANTRAJ")

        self.assertEqual(first, repeated)
        self.assertFalse(first.is_follow_up)
        self.assertEqual(first.intent, "company_catalyst")
        self.assertIn("company_documents", first.required_evidence)
        self.assertNotEqual(first.intent, "future_outlook")

    def test_llm_cannot_omit_catalyst_or_industry_evidence(self):
        deterministic = deterministic_question_plan(
            "How could Anant Raj benefit from data-center growth next year?",
            "ANANTRAJ",
        )
        for intent, required_evidence in (
            ("industry_growth", ["company_documents"]),
            ("company_catalyst", ["company_documents"]),
            ("financial_impact", ["company_documents", "industry_data"]),
        ):
            with self.subTest(intent=intent):
                parsed = _parse_llm_plan(
                    llm_plan(
                        intent=intent,
                        requested_metric="industry_growth",
                        temporal_direction="future",
                        required_evidence=required_evidence,
                    ),
                    "ANANTRAJ.NS",
                    deterministic,
                )
                self.assertIsNone(parsed)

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
