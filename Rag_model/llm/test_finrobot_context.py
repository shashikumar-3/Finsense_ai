import unittest
from unittest.mock import patch

from Rag_model.llm.finrobot_agent import (
    _build_prompt,
    _validate_answer_consistency,
    build_agent_context,
    generate_finrobot_response,
)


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

    def test_fallback_answers_the_latest_question_and_ends_with_next_step(self):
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
        self.assertIn("Suggested next step\n-", result["answer"])
        self.assertEqual(result["reasoning_context"]["query"], "What are the key risks right now?")

    def test_fallback_does_not_invent_debt_data(self):
        result = generate_finrobot_response(
            stock_document({"is_valid": False, "freshness": {"status": "unavailable"}}),
            "What about its debt?",
            fast=True,
        )
        self.assertIn("does not include a verified debt", result["answer"])
        self.assertIn("Suggested next step\n-", result["answer"])

    def test_detailed_analysis_leads_with_conclusion_and_normalized_priority_evidence(self):
        result = generate_finrobot_response(research_document(), "Explain this analysis", fast=True)
        answer = result["answer"]

        self.assertIn("Executive conclusion", answer)
        self.assertIn("Strongest positive: fundamentals", answer)
        self.assertIn("Biggest concern: technicals", answer)
        self.assertIn("Monitor next:", answer)
        self.assertIn("Revenue growth 12.0%", answer)
        self.assertNotIn("Revenue growth: 0.12", answer)
        self.assertNotIn("do not recalculate or invent scores", answer)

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
        self.assertIn("Fundamentals score 70.0/100", answer)
        self.assertIn("conditional scenario, not a prediction", answer)

    def test_gemini_failure_uses_deterministic_fallback(self):
        with patch("Rag_model.llm.finrobot_agent._call_gemini", side_effect=RuntimeError("simulated Gemini failure")):
            with patch.dict("os.environ", {"LLM_PROVIDER": "gemini", "GEMINI_API_KEY": "test-key"}):
                result = generate_finrobot_response(research_document(), "What is the 6-month outlook?")

        self.assertEqual(result["provider"], "fallback")
        self.assertEqual(result["reasoning_context"]["llm_error"], "simulated Gemini failure")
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
        self.assertIn("Suggested next step\n-", result["answer"])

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
        self.assertIn("Suggested next step\n-", result["answer"])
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
        self.assertIn("not a statistically calibrated forecast", result["answer"])

    def test_fundamental_question_uses_verified_fundamental_fields(self):
        result = generate_finrobot_response(research_document(), "Is the company fundamentally strong?", fast=True)
        self.assertIn("Fundamental view", result["answer"])
        self.assertIn("Revenue growth", result["answer"])
        self.assertIn("Debt/equity", result["answer"])

    def test_comparison_uses_only_supplied_peer_evidence(self):
        result = generate_finrobot_response(research_document(comparison=True), "Compare TATASTEEL with JSWSTEEL", fast=True)
        self.assertIn("Comparison: TATASTEEL.NS versus JSWSTEEL.NS", result["answer"])
        self.assertIn("Fundamental score", result["answer"])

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
        self.assertIn("Current news sentiment: Neutral", result["answer"])
        self.assertNotIn("Hype classification: Unavailable", result["answer"])

    def test_scenario_does_not_label_historical_news_as_current(self):
        document = research_document()
        document["strength"]["components"]["news"]["values"].update({
            "status": "historical",
            "overall_sentiment": "Positive",
        })

        result = generate_finrobot_response(document, "What is the 6-month outlook?", fast=True)

        self.assertIn("Historical news sentiment (not current): Positive", result["answer"])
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
        self.assertIn("Calculation:", result["answer"])

    def test_strong_fundamentals_with_weak_technicals_is_connected(self):
        document = research_document()
        document["strength"]["components"]["fundamentals"]["score"] = 75
        document["strength"]["components"]["technical"]["score"] = 30
        result = generate_finrobot_response(document, "What is the 6-month outlook?", fast=True)
        self.assertIn("business evidence is stronger than the price trend", result["answer"])

    def test_weak_fundamentals_with_bullish_technicals_is_connected(self):
        document = research_document()
        document["strength"]["components"]["fundamentals"]["score"] = 40
        document["strength"]["components"]["technical"]["score"] = 78
        result = generate_finrobot_response(document, "What is the 6-month outlook?", fast=True)
        self.assertIn("Price momentum is stronger than the business evidence", result["answer"])

    def test_positive_news_with_weak_fundamentals_is_connected(self):
        document = research_document()
        document["strength"]["components"]["fundamentals"]["score"] = 40
        document["strength"]["components"]["news"]["values"]["overall_sentiment"] = "positive"
        document["strength"]["components"]["news"]["score"] = 72
        result = generate_finrobot_response(document, "What is the 6-month outlook?", fast=True)
        self.assertIn("Positive news sentiment is not supported", result["answer"])
        self.assertIn("fundamentals (40.0/100", result["answer"])
        self.assertIn("do not support the upper band", result["answer"])
        self.assertIn("no validated headlines", result["answer"])

    def test_missing_news_and_unavailable_hype_are_disclosed(self):
        document = research_document()
        document["strength"]["components"]["news"] = {"score": None, "values": {"status": "unavailable", "articles": []}}
        document["strength"]["components"]["hype"] = {"score": None}
        result = generate_finrobot_response(document, "What is the news sentiment?", fast=True)
        self.assertIn("Current news sentiment is unavailable", result["answer"])
        self.assertIn("Hype is unavailable", result["answer"])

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
        self.assertIn("moving-average references were unavailable", result["answer"])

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

    def test_strength_risk_question_uses_cross_factor_evidence(self):
        result = generate_finrobot_response(research_document(), "What are the key risks?", fast=True)
        self.assertIn("Risk and evidence view", result["answer"])
        self.assertIn("Fundamentals (70.0/100) are more supportive than technicals (45.0/100)", result["answer"])

    def test_new_conversation_has_no_previous_context(self):
        context = build_agent_context(research_document(), "Analyse Tata Steel")
        self.assertIsNone(context["conversation_context"])

    def test_validator_rejects_unavailable_hype_and_unknown_sentiment_contradictions(self):
        context = build_agent_context(research_document(), "What is the 6-month outlook?")
        ok, reason = _validate_answer_consistency("Hype classification: Unavailable.", context)
        self.assertFalse(ok)
        self.assertIn("hype", reason)
        ok, reason = _validate_answer_consistency("News sentiment is unknown.", context)
        self.assertFalse(ok)
        self.assertIn("news sentiment", reason)
        ok, _ = _validate_answer_consistency(
            "Hype score: 40.0/100 (Ordinary attention) and news sentiment is neutral.", context
        )
        self.assertTrue(ok)


if __name__ == "__main__":
    unittest.main()
