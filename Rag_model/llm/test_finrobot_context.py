import io
import json
import unittest
from contextlib import redirect_stderr
from unittest.mock import patch

import requests

from Rag_model.llm.finrobot_agent import (
    _answer_generation,
    _call_gemini,
    _build_prompt,
    _validate_answer_consistency,
    build_agent_context,
    generate_finrobot_response,
)
from Rag_model.pipeline.telemetry import sink
from Rag_model.llm.question_understanding import deterministic_question_plan


def stock_document(news):
    return {
        "symbol": "TCS.NS",
        "company_name": "Tata Consultancy Services",
        "market": {"is_valid": True, "price": 4000, "trend": "Bullish", "rsi": 55},
        "analysis": {
            "recommendation": "Review the setup with valuation and risk limits.",
            "market_summary": "Technical indicators are available.",
            "news_summary": "News context is available.",
        },
        "news": news,
    }


def research_document(comparison=False):
    document = {
        "type": "strength",
        "symbol": "TATASTEEL.NS",
        "company_name": "Tata Steel Limited",
        "strength": {
            "status": "available",
            "overall": {"score": 61.5},
            "comparison": {"classification": "Mixed evidence"},
            "components": {
                "fundamentals": {"score": 70, "values": {"company_name": "Tata Steel Limited", "data_source": "Yahoo Finance", "period": "2026-09-30", "revenue_growth": 0.12, "operating_margin": 0.18, "debt_to_equity": 90, "pe_ratio": 20}},
                "technical": {"score": 45, "values": {"close": 100.0, "date": "2026-11-30", "trend": "Bearish", "rsi": 42, "sma_20": 104, "sma_50": 108, "return_3m_percent": -6, "support_60_session": 94, "resistance_60_session": 112, "macd": {"histogram": -1}}},
                "news": {"score": 50, "values": {"status": "current", "articles": [], "overall_sentiment": "neutral"}},
                "hype": {"score": 40, "category": "Ordinary attention", "values": {}},
            },
        },
    }
    if comparison:
        document["comparison_strength"] = {
            "symbol": "JSWSTEEL.NS",
            "overall": {"score": 66},
            "components": {
                "fundamentals": {"score": 75, "values": {"revenue_growth": 0.15, "debt_to_equity": 75, "pe_ratio": 24}},
                "technical": {"score": 60, "values": {"close": 110, "trend": "Bullish"}},
                "news": {"score": 50, "values": {}},
                "hype": {"score": 45, "values": {}},
            },
        }
    return document


class FinrobotContextTests(unittest.TestCase):
    def test_disconnected_stream_resets_partial_text_and_retries_once(self):
        from unittest.mock import Mock
        partial = Mock()
        partial.iter_lines.return_value = [b'data: {"candidates":[{"content":{"parts":[{"text":"Partial"}]}}]}']
        complete = Mock()
        complete.iter_lines.return_value = [b'data: {"candidates":[{"content":{"parts":[{"text":"Complete"}]},"finishReason":"STOP"}]}']
        events = []
        event_token = sink.set(events.append)
        generation_token = _answer_generation.set(True)
        try:
            with patch.dict('os.environ', {'GEMINI_API_KEY': 'test-key', 'LLM_RETRY_COUNT': '2'}), patch('Rag_model.llm.finrobot_agent.requests.post', side_effect=[partial, complete]) as post:
                self.assertEqual(_call_gemini('question'), 'Complete')
                self.assertEqual(post.call_count, 2)
            self.assertEqual(events, [{'type': 'delta', 'text': 'Partial'}, {'type': 'reset'}, {'type': 'delta', 'text': 'Complete'}])
            partial.close.assert_called_once()
            complete.close.assert_called_once()
        finally:
            sink.reset(event_token)
            _answer_generation.reset(generation_token)

    def test_gemini_transport_error_never_logs_or_returns_request_credentials(self):
        secret = "test-gemini-secret"
        transport_error = requests.ConnectionError(
            f"HTTPSConnectionPool(url='https://provider.test/generate?key={secret}')"
        )
        stderr = io.StringIO()

        with patch("Rag_model.llm.finrobot_agent.requests.post", side_effect=transport_error) as post:
            with patch.dict("os.environ", {"GEMINI_API_KEY": secret, "LLM_RETRY_COUNT": "1"}):
                with redirect_stderr(stderr):
                    with self.assertRaises(RuntimeError) as raised:
                        _call_gemini("test prompt")

        self.assertEqual(post.call_args.kwargs["headers"], {"x-goog-api-key": secret})
        self.assertNotIn("params", post.call_args.kwargs)
        self.assertNotIn(secret, stderr.getvalue())
        self.assertNotIn(secret, str(raised.exception))
        self.assertIn("ConnectionError", stderr.getvalue())

    def test_configured_model_is_not_silently_replaced_or_reasoning_reduced(self):
        response = requests.Response()
        response.status_code = 200
        response._content = json.dumps({"candidates": [{"content": {"parts": [
            {"thought": True, "text": "internal thought"}, {"text": "Final answer"}
        ]}}]}).encode()
        with patch.dict("os.environ", {"LLM_MODEL": "gemini-2.0-flash", "GEMINI_API_KEY": "test-key", "LLM_MAX_TOKENS": "1200"}):
            with patch("Rag_model.llm.finrobot_agent.requests.post", return_value=response) as post:
                self.assertEqual(_call_gemini("question"), "Final answer")
        self.assertTrue(post.call_args.args[0].endswith("/gemini-2.0-flash:generateContent"))
        self.assertEqual(post.call_args.kwargs["json"]["generationConfig"],
                         {"maxOutputTokens": 1200})

    def test_transient_503_retries_within_total_timeout_budget(self):
        unavailable = requests.Response()
        unavailable.status_code = 503
        unavailable.headers["Retry-After"] = "2"
        success = requests.Response()
        success.status_code = 200
        success._content = b'{"candidates":[{"content":{"parts":[{"text":"Recovered"}]}}]}'
        with patch.dict("os.environ", {"GEMINI_API_KEY": "test-key", "LLM_RETRY_COUNT": "2", "LLM_TIMEOUT_SECONDS": "40"}):
            with patch("Rag_model.llm.finrobot_agent.requests.post", side_effect=[unavailable, success]) as post:
                with patch("Rag_model.llm.finrobot_agent.time.sleep") as sleep:
                    self.assertEqual(_call_gemini("question"), "Recovered")
                sleep.assert_called_once_with(2)
                self.assertEqual(post.call_count, 2)
                self.assertLessEqual(post.call_args_list[0].kwargs["timeout"], 20)

    def test_permanent_provider_errors_do_not_retry(self):
        for status in (400, 401, 403, 404, 429):
            with self.subTest(status=status):
                response = requests.Response()
                response.status_code = status
                with patch.dict("os.environ", {"GEMINI_API_KEY": "test-key", "LLM_RETRY_COUNT": "3"}):
                    with patch("Rag_model.llm.finrobot_agent.requests.post", return_value=response) as post:
                        with self.assertRaisesRegex(RuntimeError, f"HTTP {status}"):
                            _call_gemini("question")
                        post.assert_called_once()

    def test_provider_failure_context_is_redacted_from_rag_response(self):
        secret = "test-provider-secret"
        with patch(
            "Rag_model.llm.finrobot_agent._call_gemini",
            side_effect=RuntimeError(f"request URL contained key={secret}"),
        ):
            with patch.dict("os.environ", {"LLM_PROVIDER": "gemini", "GEMINI_API_KEY": secret}):
                result = generate_finrobot_response(research_document(), "Explain this analysis")

        serialized = json.dumps(result)
        self.assertEqual(result["provider"], "fallback")
        self.assertNotIn(secret, serialized)
        self.assertIn("RuntimeError", result["reasoning_context"]["llm_error"])

    def test_out_of_scope_question_gets_domain_response_without_calling_gemini(self):
        with patch("Rag_model.llm.finrobot_agent._call_gemini") as call_gemini:
            with patch.dict("os.environ", {"LLM_PROVIDER": "gemini", "GEMINI_API_KEY": "test-key"}):
                result = generate_finrobot_response(
                    research_document(),
                    "Write a poem about a mountain.",
                )

        self.assertIn("designed to help with financial research", result["answer"])
        self.assertEqual(result["provider"], "deterministic")
        call_gemini.assert_not_called()

    def test_template_like_gemini_output_is_replaced_with_an_evidence_answer(self):
        template = (
            "Overall assessment. A concise summary of LUPIN's current position, based on available evidence. "
            "Current performance. Latest price, market trend, fundamentals and relevant news. "
            "Two-year outlook. Illustrative scenarios, assumptions and major risks. "
            "Historical three-year CAGR. Correct three-year calculation, with actual date coverage explained naturally. "
            "Overall perspective. How these three findings fit together."
        )
        with patch("Rag_model.llm.finrobot_agent._call_gemini", return_value=template):
            with patch.dict("os.environ", {"LLM_PROVIDER": "gemini", "GEMINI_API_KEY": "test-key"}):
                result = generate_finrobot_response(
                    research_document(),
                    "How is TATASTEEL performing now?",
                )

        self.assertEqual(result["provider"], "fallback")
        self.assertNotIn("A concise summary of", result["answer"])
        self.assertIn("latest available price", result["answer"].lower())
        self.assertIn("recent technicals", result["answer"].lower())

    def test_current_performance_explains_market_and_fundamental_evidence_without_scores(self):
        result = generate_finrobot_response(
            research_document(),
            "How is TATASTEEL performing currently?",
            fast=True,
        )
        answer = result["answer"]

        self.assertIn("latest available price was ₹100.00 on 2026-11-30", answer)
        self.assertIn("downward bias", answer)
        self.assertIn("RSI is 42.0, a middle-range reading", answer)
        self.assertIn("Revenue Growth 12.0%", answer)
        self.assertNotIn("/100", answer)
        self.assertNotIn("provider status", answer.lower())

    def test_strength_context_includes_visible_technical_facts_for_explanation(self):
        document = {
            "type": "strength",
            "symbol": "KOTAKBANK.NS",
            "strength": {
                "status": "available",
                "overall": {"score": 62.1},
                "components": {
                    "fundamentals": {"score": 77, "values": {"sector": "Financial Services"}},
                    "technical": {"score": 60, "values": {"close": 2100.5, "date": "2026-11-12", "rsi": 75.9, "trend": "Bullish"}},
                    "news": {"values": {"status": "current", "articles": []}},
                    "hype": {"score": 47.5},
                },
            },
        }
        context = build_agent_context(document, "Explain this analysis")
        self.assertIn("Price: 2100.5", context["data_cot"])
        self.assertIn("RSI: 75.9", context["data_cot"])
    def test_current_news_reaches_prompt_with_summary_date_and_url(self):
        news = {
            "is_valid": True,
            "is_current": True,
            "freshness": {"status": "current", "max_age_days": 7},
            "overall_sentiment": "Positive",
            "hype_label": "Low",
            "top_headlines": [{
                "headline": "TCS wins a new contract",
                "source": "Test Source",
                "published_date": "2026-10-20T10:00:00+00:00",
                "summary": "The contract may support order visibility.",
                "url": "https://example.test/tcs-contract",
                "sentiment": "Positive",
            }],
        }

        context = build_agent_context(stock_document(news), "Assess TCS")
        prompt = _build_prompt(context)

        self.assertIn("TCS wins a new contract", prompt)
        self.assertIn("The contract may support order visibility.", prompt)
        self.assertIn("2026-10-20T10:00:00+00:00", prompt)
        self.assertIn("https://example.test/tcs-contract", prompt)
        self.assertIn("News status: current", prompt)
        self.assertIn("Current news sentiment: Positive", prompt)

    def test_prompt_prioritizes_conclusion_and_evidence_grounded_scenarios(self):
        prompt = _build_prompt(
            build_agent_context(research_document(), "What is the 6-month outlook?")
        )

        self.assertIn("executive conclusion", prompt)
        self.assertIn("Do not invent catalysts", prompt)
        self.assertIn("For a simple follow-up", prompt)

    def test_portfolio_prompt_and_fallback_explain_only_supplied_facts(self):
        document = {
            "type": "portfolio",
            "symbol": "PORTFOLIO",
            "facts": {
                "portfolio": {"name": "Long term", "baseCurrency": "INR"},
                "computed": {
                    "activeHoldings": 2,
                    "marketValue": 1000,
                    "overallPnl": 25,
                    "stockAllocations": [{"symbol": "TCS", "percentage": 70}],
                    "sectorAllocations": [{"name": "Technology", "percentage": 70}],
                    "sectorCoverage": {"known": 1, "total": 2, "complete": False},
                },
                "risk": {
                    "status": "valid",
                    "portfolio": {
                        "volatility": 0.2,
                        "maximumDrawdown": -0.1,
                        "observations": 30,
                        "startDate": "2026-01-01",
                        "endDate": "2026-02-15",
                    },
                },
            },
        }
        context = build_agent_context(document, "Explain this portfolio")
        prompt = _build_prompt(context)
        result = generate_finrobot_response(document, "Explain this portfolio", fast=True)

        self.assertEqual(context["response_domain"], "portfolio")
        self.assertIn("This is a portfolio explanation, not a single-stock outlook.", prompt)
        self.assertIn("distinguish currency-denominated profit/loss from percentage return", prompt)
        self.assertIn("TCS represents 70.0%", result["answer"])
        self.assertIn("recorded overall profit/loss is ₹25", result["answer"].lower())
        self.assertIn("annualized volatility was 20.0%", result["answer"])
        self.assertIn("Sector coverage is partial: 1 of 2", result["answer"])
        self.assertNotIn("provider", result["answer"].lower())
        self.assertIn("not a forecast", result["answer"].lower())

    def test_provider_diagnostic_in_generated_answer_uses_clean_portfolio_fallback(self):
        document = {
            "type": "portfolio",
            "symbol": "PORTFOLIO",
            "facts": {
                "portfolio": {"name": "Long term", "baseCurrency": "INR"},
                "computed": {
                    "activeHoldings": 1,
                    "marketValue": 500,
                    "stockAllocations": [{"symbol": "TCS", "percentage": 100}],
                },
            },
        }
        diagnostic = (
            "The configured AI provider was unavailable, so this explanation uses a "
            "deterministic answer. The internal model status and retrieval diagnostics "
            "are not relevant to the user's financial holdings or concentration."
        )

        with patch("Rag_model.llm.finrobot_agent._call_gemini", return_value=diagnostic):
            with patch.dict("os.environ", {"LLM_PROVIDER": "gemini", "GEMINI_API_KEY": "test-key"}):
                result = generate_finrobot_response(
                    document,
                    "Explain my portfolio's current concentration and value",
                )

        self.assertEqual(result["provider"], "fallback")
        self.assertNotIn("provider", result["answer"].lower())
        self.assertNotIn("diagnostic", result["answer"].lower())
        self.assertIn("TCS represents 100.0%", result["answer"])

    def test_structured_portfolio_request_reaches_gemini_despite_stock_planner_ambiguity(self):
        document = {
            "type": "portfolio",
            "symbol": "PORTFOLIO",
            "facts": {
                "portfolio": {"name": "Long term", "baseCurrency": "INR"},
                "computed": {
                    "activeHoldings": 1,
                    "marketValue": 500,
                    "stockAllocations": [{"symbol": "TCS", "percentage": 100}],
                },
            },
        }
        query = "Explain this portfolio"
        plan = deterministic_question_plan(query, "PORTFOLIO")
        self.assertEqual(plan.ambiguity_status, "needs_clarification")
        answer = (
            "The supplied portfolio is concentrated in TCS at 100% of the valued holdings. "
            "This describes current exposure, not expected future performance. Comparable "
            "historical portfolio returns are not included, so the data does not establish "
            "how this portfolio may perform going forward."
        )

        with patch("Rag_model.llm.finrobot_agent._call_gemini", return_value=answer) as call_gemini:
            with patch.dict("os.environ", {"LLM_PROVIDER": "gemini", "GEMINI_API_KEY": "test-key"}):
                result = generate_finrobot_response(document, query, question_plan=plan)

        self.assertEqual(result["provider"], "gemini")
        self.assertEqual(result["answer"], answer)
        call_gemini.assert_called_once()

    def test_shared_prompt_does_not_force_a_suggested_next_step(self):
        prompt = _build_prompt(build_agent_context(research_document(), "Explain this analysis"))

        self.assertIn("Include a practical next check only when the user asks for one", prompt)
        self.assertNotIn("finish with a practical suggested next step", prompt)

    def test_shared_prompt_applies_financial_plan_and_ripple_specific_standards(self):
        planner_context = build_agent_context(
            {
                "type": "portfolio",
                "facts": {"portfolio": {"name": "Financial Planner"}, "computed": {"explanation_type": "financial_plan"}},
            },
            "Explain my plan",
        )
        ripple_context = build_agent_context(
            {
                "type": "portfolio",
                "facts": {"portfolio": {"name": "Economic Ripple Scenario"}, "computed": {"explanation_type": "economic_ripple"}},
            },
            "Explain this scenario",
        )

        self.assertIn("This is a household financial-plan explanation.", _build_prompt(planner_context))
        ripple_prompt = _build_prompt(ripple_context)
        self.assertIn("This is an economic ripple scenario.", ripple_prompt)
        self.assertIn("a percent change is not a percentage-point change", ripple_prompt)
        self.assertIn("not an observed stock return", ripple_prompt)

    def test_historical_news_is_explicit_and_not_described_as_current(self):
        news = {
            "is_valid": True,
            "is_current": False,
            "historical_only": True,
            "freshness": {"status": "historical", "max_age_days": 30},
            "overall_sentiment": "Positive",
            "top_headlines": [{
                "headline": "Older TCS context",
                "source": "Test Source",
                "published_date": "2026-10-01T10:00:00+00:00",
                "summary": "Historical context.",
                "url": "https://example.test/tcs-old",
                "sentiment": "Positive",
            }],
        }

        prompt = _build_prompt(build_agent_context(stock_document(news), "Assess TCS"))

        self.assertIn("News status: historical", prompt)
        self.assertIn("Historical news sentiment (not current): Positive", prompt)
        self.assertIn("Historical context only; do not treat as current", prompt)

    def test_missing_news_fallback_discloses_the_limitation(self):
        news = {
            "is_valid": False,
            "freshness": {"status": "unavailable"},
            "error": "No recent news was found.",
            "top_headlines": [],
        }

        result = generate_finrobot_response(stock_document(news), "Assess TCS", fast=True)

        self.assertIn("Current news is unavailable", result["answer"])
        self.assertNotIn("Recent news sentiment is", result["answer"])

    def test_fallback_answers_the_latest_question_without_generic_footer(self):
        news = {
            "is_valid": True,
            "is_current": True,
            "freshness": {"status": "current"},
            "overall_sentiment": "Neutral",
            "top_headlines": [],
        }
        result = generate_finrobot_response(
            stock_document(news),
            "Previous conversation for TCS.NS: user: What is the outlook? assistant: It is mixed.\n\nLatest user question: What are the key risks right now?",
            fast=True,
        )
        self.assertIn("main near-term risk", result["answer"])
        self.assertIn("What to check\n-", result["answer"])
        self.assertNotIn("Suggested next step", result["answer"])
        self.assertEqual(result["reasoning_context"]["query"], "What are the key risks right now?")

    def test_fallback_does_not_invent_debt_data(self):
        result = generate_finrobot_response(
            stock_document({"is_valid": False, "freshness": {"status": "unavailable"}}),
            "What about its debt?",
            fast=True,
        )
        self.assertIn("does not include a verified debt", result["answer"])
        self.assertNotIn("Suggested next step", result["answer"])

    def test_detailed_analysis_leads_with_conclusion_and_normalized_priority_evidence(self):
        result = generate_finrobot_response(research_document(), "Explain this analysis", fast=True)
        answer = result["answer"]

        self.assertIn("Executive conclusion", answer)
        self.assertIn("Strongest positive: fundamentals", answer)
        self.assertIn("Biggest concern: technicals", answer)
        self.assertIn("Watch for", answer)
        self.assertIn("Revenue growth 12.0%", answer)
        self.assertNotIn("Revenue growth: 0.12", answer)
        self.assertNotIn("do not recalculate or invent scores", answer)

    def test_deterministic_fallback_never_exposes_internal_prompt_instructions(self):
        query = "how is stock currently now"
        context = build_agent_context(research_document(), query)
        result = generate_finrobot_response(research_document(), query, fast=True)
        instructions = context["concept_cot"] + context["thesis_cot"]

        self.assertIn(
            "Explain the deterministic component results; do not recalculate or invent scores.",
            context["concept_cot"],
        )
        for instruction in instructions:
            self.assertNotIn(instruction.casefold(), result["answer"].casefold())

        stock_result = generate_finrobot_response(
            stock_document({"is_valid": False, "freshness": {"status": "unavailable"}}),
            query,
            fast=True,
        )
        self.assertIn("Review the setup with valuation and risk limits.", stock_result["answer"])

    def test_gemini_receives_internal_instructions_and_returns_a_clean_answer(self):
        query = "how is stock currently now"
        context = build_agent_context(research_document(), query)
        gemini_answer = (
            "Tata Steel's supplied snapshot shows a bearish technical trend, while its "
            "fundamental score is stronger. Check updated prices and verified company data "
            "before drawing a broader conclusion."
        )

        with patch(
            "Rag_model.llm.finrobot_agent._call_gemini",
            return_value=gemini_answer,
        ) as call_gemini:
            with patch.dict("os.environ", {"LLM_PROVIDER": "gemini", "GEMINI_API_KEY": "test-key"}):
                result = generate_finrobot_response(research_document(), query)

        self.assertIn(context["concept_cot"][0], call_gemini.call_args.args[0])
        self.assertEqual(result["provider"], "gemini")
        self.assertEqual(result["answer"], gemini_answer)
        self.assertIn("Validated question plan:", call_gemini.call_args.args[0])
        self.assertIn('"temporal_direction": "current"', call_gemini.call_args.args[0])

    def test_gemini_can_resolve_an_uncertain_plan_before_generating_the_answer(self):
        plan = {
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
        answer = (
            "The supplied analysis does not contain verified company documents describing "
            "TCS's revenue model, so I cannot establish which business lines drive its revenue. "
            "A dated annual report or investor presentation is needed to answer this accurately."
        )
        with patch(
            "Rag_model.llm.finrobot_agent._call_gemini",
            side_effect=[json.dumps(plan), answer],
        ) as call_gemini:
            with patch.dict("os.environ", {"LLM_PROVIDER": "gemini", "GEMINI_API_KEY": "test-key"}):
                result = generate_finrobot_response(
                    research_document(),
                    "Where does most of its top line come from?",
                )

        self.assertEqual(call_gemini.call_count, 2)
        self.assertIn("Return one JSON object only", call_gemini.call_args_list[0].args[0])
        self.assertEqual(result["reasoning_context"]["question_plan"]["intent"], "company_business")
        self.assertEqual(result["reasoning_context"]["question_plan"]["active_stock"], "TATASTEEL.NS")
        self.assertEqual(result["answer"], answer)

    def test_gemini_internal_instruction_echo_uses_clean_deterministic_fallback(self):
        query = "how is stock currently now"
        context = build_agent_context(research_document(), query)
        instructions = context["concept_cot"] + context["thesis_cot"]
        echoed_instructions = "\n".join(instructions)

        with patch(
            "Rag_model.llm.finrobot_agent._call_gemini",
            return_value=f"Here is the answer.\n{echoed_instructions}",
        ) as call_gemini:
            with patch.dict("os.environ", {"LLM_PROVIDER": "gemini", "GEMINI_API_KEY": "test-key"}):
                result = generate_finrobot_response(research_document(), query)

        self.assertIn(instructions[0], call_gemini.call_args.args[0])
        self.assertEqual(result["provider"], "fallback")
        for instruction in instructions:
            self.assertNotIn(instruction.casefold(), result["answer"].casefold())

    def test_gemini_diagnostic_output_is_replaced_by_a_clean_answer(self):
        diagnostic = (
            "Fundamentals score: 70/100. Weighted signal=4.0. "
            "Base change=0.3. Provider status: available. "
            "The crude-oil coefficient is -0.8."
        )
        with patch("Rag_model.llm.finrobot_agent._call_gemini", return_value=diagnostic):
            with patch.dict("os.environ", {"LLM_PROVIDER": "gemini", "GEMINI_API_KEY": "test-key"}):
                result = generate_finrobot_response(
                    research_document(),
                    "How is TATASTEEL performing now?",
                )

        self.assertEqual(result["provider"], "fallback")
        self.assertNotIn("weighted signal", result["answer"].lower())
        self.assertNotIn("score", result["answer"].lower())
        self.assertNotIn("provider status", result["answer"].lower())
        self.assertNotIn("coefficient", result["answer"].lower())

    def test_ripple_answer_cannot_expose_raw_coefficient_or_formula(self):
        context = {"response_domain": "economic_ripple"}
        coefficient_valid, _ = _validate_answer_consistency(
            "The crude-oil coefficient is -0.8.",
            context,
        )
        formula_valid, _ = _validate_answer_consistency(
            "The impact uses shock × coefficient.",
            context,
        )

        self.assertFalse(coefficient_valid)
        self.assertFalse(formula_valid)

    def test_fundamental_follow_up_only_returns_the_requested_debt_evidence(self):
        result = generate_finrobot_response(research_document(), "What about debt?", fast=True)
        answer = result["answer"]

        self.assertIn("Debt view", answer)
        self.assertIn("Debt/equity: 90.0% (0.90x equity)", answer)
        self.assertNotIn("Revenue growth", answer)
        self.assertNotIn("Operating margin", answer)

    def test_bearish_case_connects_downside_evidence_and_counterweight(self):
        result = generate_finrobot_response(research_document(), "What is the bearish case?", fast=True)
        answer = result["answer"]

        self.assertIn("Bearish case", answer)
        self.assertIn("price 100.00 below 20-day average 104.00", answer)
        self.assertIn("available fundamentals provide some support", answer)
        self.assertEqual(answer.count("revenue growth 12.0%"), 1)
        self.assertNotIn("/100", answer)
        self.assertIn("conditional scenario, not a prediction", answer)

    def test_gemini_failure_uses_deterministic_fallback(self):
        with patch("Rag_model.llm.finrobot_agent._call_gemini", side_effect=RuntimeError("simulated Gemini failure")):
            with patch.dict("os.environ", {"LLM_PROVIDER": "gemini", "GEMINI_API_KEY": "test-key"}):
                result = generate_finrobot_response(research_document(), "What is the 6-month outlook?")

        self.assertEqual(result["provider"], "fallback")
        self.assertEqual(
            result["reasoning_context"]["llm_error"],
            "AI provider request failed (RuntimeError).",
        )
        self.assertIn("scenario outlook for 6 months", result["answer"])

    def test_fallback_lists_actual_headline_for_news_follow_up(self):
        news = {
            "is_valid": True,
            "is_current": True,
            "freshness": {"status": "current"},
            "overall_sentiment": "Neutral",
            "top_headlines": [{
                "headline": "Anant Raj Analyst Meet",
                "source": "Test Source",
                "published_date": "2026-11-05T10:00:00+00:00",
                "summary": "The company discussed its project pipeline.",
                "url": "https://example.test/article",
            }],
        }
        result = generate_finrobot_response(stock_document(news), "Can you show me the headlines and explain them?", fast=True)
        self.assertIn("Anant Raj Analyst Meet", result["answer"])
        self.assertIn("project pipeline", result["answer"])
        self.assertIn("https://example.test/article", result["answer"])

    def test_first_headline_without_body_is_not_presented_as_verified_article_content(self):
        news = {
            "is_valid": True,
            "is_current": True,
            "freshness": {"status": "current"},
            "top_headlines": [{"headline": "Results update", "source": "Test Source"}],
        }
        result = generate_finrobot_response(stock_document(news), "What is the impact of the first article?", fast=True)
        self.assertIn("article body or a reliable summary was not retrieved", result["answer"])
        self.assertIn("What to check\n-", result["answer"])

    def test_short_term_question_uses_technical_evidence_and_hypothetical_levels(self):
        news = {"is_valid": True, "is_current": True, "freshness": {"status": "current"}, "overall_sentiment": "Neutral", "top_headlines": []}
        document = stock_document(news)
        document["market"].update({
            "price": 100.0,
            "timestamp": "2026-11-05T15:30:00+00:00",
            "sma_20": 105.0,
            "sma_50": 110.0,
            "macd": {"macd": -1.2, "signal": -0.8},
            "volume": 1000,
            "volume_average": 2000,
        })
        result = generate_finrobot_response(document, "Can this stock move 2–3% in a week or should I wait?", fast=True)
        self.assertIn("Short-term view", result["answer"])
        self.assertIn("Hypothetical +2%: 102.00", result["answer"])
        self.assertIn("Hypothetical +3%: 103.00", result["answer"])
        self.assertIn("arithmetic scenarios, not forecasts", result["answer"])
        self.assertIn("What to check\n-", result["answer"])
    def test_forecast_request_uses_multifactor_sensitivity_not_a_snapshot(self):
        result = generate_finrobot_response(
            research_document(),
            "What could the price look like after 6 months based on fundamentals, technicals, news and hype?",
            fast=True,
        )
        self.assertIn("scenario outlook for 6 months", result["answer"])
        self.assertIn("Fundamental context", result["answer"])
        self.assertIn("Technical context", result["answer"])
        self.assertIn("Bearish:", result["answer"])
        self.assertIn("Base:", result["answer"])
        self.assertIn("Bullish:", result["answer"])
        self.assertIn("illustrative sensitivities", result["answer"])
        self.assertNotIn("Calculation:", result["answer"])
        self.assertNotIn("weighted signal", result["answer"].lower())

    def test_fundamental_question_uses_verified_fundamental_fields(self):
        result = generate_finrobot_response(research_document(), "Is the company fundamentally strong?", fast=True)
        self.assertIn("Fundamental view", result["answer"])
        self.assertIn("Revenue growth", result["answer"])
        self.assertIn("Debt/equity", result["answer"])

    def test_comparison_uses_only_supplied_peer_evidence(self):
        result = generate_finrobot_response(research_document(comparison=True), "Compare TATASTEEL with JSWSTEEL", fast=True)
        self.assertIn("Comparison: TATASTEEL.NS versus JSWSTEEL.NS", result["answer"])
        self.assertIn("period: 2026-09-30", result["answer"])
        self.assertIn("period: not supplied", result["answer"])
        self.assertNotIn("score", result["answer"].lower())

    def test_comparison_formats_normalized_units(self):
        result = generate_finrobot_response(research_document(comparison=True), "Compare TATASTEEL with JSWSTEEL", fast=True)
        self.assertIn("12.0%", result["answer"])
        self.assertIn("0.90x equity", result["answer"])
        self.assertNotIn("96.863", result["answer"])

    def test_forecast_normalizes_metric_units(self):
        document = research_document()
        document["strength"]["components"]["fundamentals"]["values"].update({
            "revenue_growth": 0.115,
            "earnings_growth": 0.181,
            "operating_margin": 0.09599,
            "debt_to_equity": 96.863,
            "pe_ratio": 17.82258,
            "roe": 0.11686,
        })
        result = generate_finrobot_response(document, "What is the 6-month outlook?", fast=True)
        answer = result["answer"]
        self.assertIn("11.5%", answer)
        self.assertIn("9.6%", answer)
        self.assertIn("96.9% (0.97x equity)", answer)
        self.assertIn("17.8x", answer)
        self.assertIn("11.7%", answer)
        self.assertNotIn("0.115", answer)
        self.assertNotIn("96.863", answer)

    def test_forecast_reports_hype_category_and_news_sentiment(self):
        result = generate_finrobot_response(research_document(), "What is the 6-month outlook?", fast=True)
        self.assertIn("Ordinary attention", result["answer"])
        self.assertIn("Recent coverage indicates neutral sentiment", result["answer"])
        self.assertIn("no dated headline was retrieved", result["answer"].lower())
        self.assertNotIn("Hype classification: Unavailable", result["answer"])

    def test_scenario_does_not_label_historical_news_as_current(self):
        document = research_document()
        document["strength"]["components"]["news"]["values"].update({
            "status": "historical",
            "overall_sentiment": "Positive",
        })

        result = generate_finrobot_response(document, "What is the 6-month outlook?", fast=True)

        self.assertIn("Older coverage indicated positive sentiment", result["answer"])
        self.assertIn("not a current catalyst", result["answer"])
        self.assertNotIn("Current news sentiment: Positive", result["answer"])

    def test_forecast_arithmetic_is_transparent(self):
        context = build_agent_context(research_document(), "What is the 6-month outlook?")
        forecast = context["forecast_scenarios"]
        self.assertIn("calculation", forecast)
        self.assertEqual(forecast["signal"], 4.0)
        self.assertEqual(forecast["base_change"], 0.3)
        self.assertEqual(forecast["history_adjustment"], -0.9)
        scenarios = {item["name"]: item for item in forecast["scenarios"]}
        self.assertAlmostEqual(scenarios["Bearish"]["price"], 91.4, places=2)
        self.assertAlmostEqual(scenarios["Base"]["price"], 100.3, places=2)
        self.assertAlmostEqual(scenarios["Bullish"]["price"], 109.2, places=2)
        result = generate_finrobot_response(research_document(), "What is the 6-month outlook?", fast=True)
        self.assertNotIn("Calculation:", result["answer"])

    def test_strong_fundamentals_with_weak_technicals_is_connected(self):
        document = research_document()
        document["strength"]["components"]["fundamentals"]["score"] = 75
        document["strength"]["components"]["technical"]["score"] = 30
        result = generate_finrobot_response(document, "What is the 6-month outlook?", fast=True)
        self.assertIn("Strongest positive: fundamentals", result["answer"])
        self.assertIn("Biggest concern: technicals", result["answer"])
        self.assertNotIn("/100", result["answer"])

    def test_weak_fundamentals_with_bullish_technicals_is_connected(self):
        document = research_document()
        document["strength"]["components"]["fundamentals"]["score"] = 40
        document["strength"]["components"]["technical"]["score"] = 78
        result = generate_finrobot_response(document, "What is the 6-month outlook?", fast=True)
        self.assertIn("Strongest positive: technicals", result["answer"])
        self.assertIn("Biggest concern: fundamentals", result["answer"])
        self.assertNotIn("/100", result["answer"])

    def test_positive_news_with_weak_fundamentals_is_connected(self):
        document = research_document()
        document["strength"]["components"]["fundamentals"]["score"] = 40
        document["strength"]["components"]["news"]["values"]["overall_sentiment"] = "positive"
        document["strength"]["components"]["news"]["score"] = 72
        result = generate_finrobot_response(document, "What is the 6-month outlook?", fast=True)
        self.assertIn("Recent coverage indicates positive sentiment", result["answer"])
        self.assertIn("does not clearly support the upside case", result["answer"])
        self.assertIn("no dated headline was retrieved", result["answer"].lower())
        self.assertNotIn("/100", result["answer"])

    def test_missing_news_and_unavailable_hype_are_disclosed(self):
        document = research_document()
        document["strength"]["components"]["news"] = {"score": None, "values": {"status": "unavailable", "articles": []}}
        document["strength"]["components"]["hype"] = {"score": None}
        result = generate_finrobot_response(document, "What is the news sentiment?", fast=True)
        self.assertIn("Recent news sentiment is unavailable", result["answer"])
        self.assertIn("Online attention could not be assessed", result["answer"])

    def test_missing_fundamental_metrics_are_disclosed_not_zero(self):
        document = research_document()
        document["strength"]["components"]["fundamentals"]["values"] = {
            "period": "2026-09-30",
            "revenue_growth": 0.05,
        }
        result = generate_finrobot_response(document, "Is the company fundamentally strong?", fast=True)
        self.assertIn("Fundamental view", result["answer"])
        self.assertIn("Debt/equity is unavailable", result["answer"])

    def test_missing_technical_indicators_are_disclosed(self):
        document = research_document()
        document["strength"]["components"]["technical"] = {
            "score": 45,
            "values": {"close": 100.0, "date": "2026-11-30"},
        }
        result = generate_finrobot_response(document, "What do the technicals say?", fast=True)
        self.assertIn("Technical view", result["answer"])
        self.assertIn("moving-average comparisons are unavailable", result["answer"])

    def test_follow_up_preserves_previous_stock_context(self):
        query = (
            "Previous conversation for TATASTEEL.NS: user: Analyse Tata Steel. assistant: It is mixed."
            "\n\nLatest user question: What about its 6-month outlook?"
        )
        context = build_agent_context(research_document(), query)
        self.assertEqual(context["query"], "What about its 6-month outlook?")
        self.assertIn("Analyse Tata Steel", context["conversation_context"])
        result = generate_finrobot_response(research_document(), query, fast=True)
        self.assertIn("scenario outlook for 6 months", result["answer"])

    def test_historical_cagr_is_not_routed_to_forecast(self):
        result = generate_finrobot_response(
            research_document(),
            "What was its five-year CAGR?",
            fast=True,
        )

        self.assertEqual(
            result["reasoning_context"]["question_plan"]["temporal_direction"],
            "historical",
        )
        self.assertEqual(
            result["reasoning_context"]["question_plan"]["requested_metric"],
            "cagr",
        )
        self.assertIn("could not calculate the requested annualized price-only return", result["answer"])
        self.assertNotIn("scenario outlook", result["answer"])

    def test_selective_historical_evidence_is_rendered_with_coverage_and_source(self):
        document = {
            "type": "selective",
            "symbol": "TCS.NS",
            "selective_evidence": {
                "kind": "historical_performance",
                "historical_metrics": {
                    "source": "Yahoo Finance",
                    "coverage": {
                        "actual_start_date": "2021-12-02",
                        "actual_end_date": "2026-12-02",
                        "actual_years": 5.0,
                        "observation_count": 1250,
                        "coverage_status": "available",
                        "freshness_status": "fresh",
                        "missing_data_status": "none",
                    },
                    "metrics": {
                        "price_cagr": {
                            "value": 12.5,
                            "unit": "percent_per_year",
                            "basis": "price_only_close",
                            "status": "available",
                            "missing_reason": None,
                        },
                    },
                },
            },
        }

        result = generate_finrobot_response(
            document,
            "What was its five-year CAGR?",
            fast=True,
        )

        self.assertIn("annualized price-only return was +12.50% per year", result["answer"])
        self.assertIn("based on prices from 2021-12-02 to 2026-12-02", result["answer"])
        self.assertIn("Source: Yahoo Finance", result["answer"])
        self.assertNotIn("Coverage:", result["answer"])
        self.assertNotIn("freshness:", result["answer"])
        self.assertNotIn("observations:", result["answer"])

    def test_total_return_cagr_is_not_claimed_without_adjusted_close(self):
        document = {
            "type": "selective",
            "symbol": "TCS.NS",
            "selective_evidence": {
                "kind": "historical_performance",
                "historical_metrics": {
                    "source": "Yahoo Finance",
                    "coverage": {
                        "actual_start_date": "2021-12-02",
                        "actual_end_date": "2026-12-02",
                        "actual_years": 5.0,
                        "observation_count": 1250,
                        "coverage_status": "available",
                        "freshness_status": "fresh",
                        "missing_data_status": "none",
                    },
                    "metrics": {
                        "total_return_cagr": {
                            "value": None,
                            "unit": "percent_per_year",
                            "basis": "dividend_adjusted_adj_close",
                            "status": "unavailable",
                            "missing_reason": "Adjusted Close data was not supplied.",
                        },
                    },
                },
            },
        }

        result = generate_finrobot_response(
            document,
            "What was its five-year total-return CAGR?",
            fast=True,
        )

        self.assertIn("could not calculate the requested dividend-adjusted annualized total return", result["answer"])
        self.assertIn("Adjusted Close data was not supplied", result["answer"])
        self.assertNotIn("% per year (status: available)", result["answer"])

    def test_selective_debt_answer_preserves_period_unit_and_source(self):
        document = {
            "type": "selective",
            "symbol": "TCS.NS",
            "selective_evidence": {
                "kind": "financial_statements",
                "financial_evidence": {
                    "status": "available",
                    "retrieved_at": "2026-12-02T00:00:00+00:00",
                    "metrics": [{
                        "name": "debt_to_equity",
                        "value": 75.0,
                        "unit": "percent_of_equity",
                        "source": "Yahoo Finance",
                        "reporting_period": "2026-09-30",
                        "freshness_status": "fresh",
                        "status": "available",
                    }],
                    "statements": [{
                        "statement_type": "quarterly_balance_sheet",
                        "reporting_period": "2026-09-30",
                        "source": "Yahoo Finance",
                        "freshness_status": "fresh",
                        "status": "available",
                        "unit": "INR",
                        "units": {"total_debt": "INR"},
                        "values": {"total_debt": 1200.0},
                    }],
                    "warnings": [],
                },
            },
        }

        result = generate_finrobot_response(document, "What is the debt trend?", fast=True)

        self.assertIn("Debt To Equity was 75.00% of equity (0.75x)", result["answer"])
        self.assertIn("2026-09-30", result["answer"])
        self.assertIn("total debt was 1200 INR", result["answer"])
        self.assertIn("Yahoo Finance", result["answer"])

    def test_strength_risk_question_uses_cross_factor_evidence(self):
        result = generate_finrobot_response(research_document(), "What are the key risks?", fast=True)
        self.assertIn("Main risks for TATASTEEL.NS", result["answer"])
        self.assertIn("Reported fundamentals are more supportive than recent price action", result["answer"])
        self.assertNotIn("/100", result["answer"])

    def test_new_conversation_has_no_previous_context(self):
        context = build_agent_context(research_document(), "Analyse Tata Steel")
        self.assertIsNone(context["conversation_context"])

    def test_validator_rejects_internal_strength_score_in_prose(self):
        context = build_agent_context(research_document(), "What is the 6-month outlook?")
        ok, _ = _validate_answer_consistency("The fundamental strength score is 78.3.", context)
        self.assertFalse(ok)

    def test_validator_checks_crore_conversion_against_financial_evidence(self):
        context = {'fundamental_facts': {'revenue': 2832480000000}}
        self.assertTrue(_validate_answer_consistency('Revenue was ₹283,248 crore.', context)[0])
        self.assertFalse(_validate_answer_consistency('Revenue was ₹2,832,480 crore.', context)[0])
        self.assertTrue(_validate_answer_consistency('A news article discusses market-wide dividends of ₹5.5 lakh crore.', context)[0])

    def test_macro_requires_conditional_unverified_currency_exposure(self):
        context = {'question_plan': {'intent': 'macro_impact'}, 'company_knowledge': {'documents': []}}
        self.assertFalse(_validate_answer_consistency('Its export earnings are predominantly in dollars.', context)[0])
        self.assertTrue(_validate_answer_consistency('If export earnings exceed foreign currency costs, a weaker rupee could improve margins. Actual currency exposure is unavailable.', context)[0])

    def test_validator_rejects_unavailable_hype_and_unknown_sentiment_contradictions(self):
        context = build_agent_context(research_document(), "What is the 6-month outlook?")
        ok, reason = _validate_answer_consistency("Hype classification: Unavailable.", context)
        self.assertFalse(ok)
        self.assertIn("hype", reason)
        ok, reason = _validate_answer_consistency("News sentiment is unknown.", context)
        self.assertFalse(ok)
        self.assertIn("news sentiment", reason)
        ok, _ = _validate_answer_consistency(
            "Online attention is categorized as Ordinary attention; recent coverage indicates neutral sentiment.",
            context,
        )
        self.assertTrue(ok)


if __name__ == "__main__":
    unittest.main()
