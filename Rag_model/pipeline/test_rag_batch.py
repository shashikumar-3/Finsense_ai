import contextlib
import io
import json
import unittest
from unittest.mock import patch
from argparse import Namespace

import pandas as pd

from Rag_model.pipeline import rag_service


class CachedStockBatchTests(unittest.TestCase):
    def test_cached_batch_reads_each_symbol_in_one_service_process(self):
        with patch.object(
            rag_service,
            "get_stock",
            side_effect=lambda symbol, **_: {"symbol": symbol, "found": True},
        ) as get_stock:
            result = rag_service.get_cached_stocks(["RELIANCE", "TCS"], include_news=True)

        self.assertEqual(result, [
            {"symbol": "RELIANCE", "found": True},
            {"symbol": "TCS", "found": True},
        ])
        self.assertEqual(get_stock.call_count, 2)
        self.assertTrue(all(call.kwargs["cached_only"] for call in get_stock.call_args_list))

    def test_batch_can_refresh_stale_or_missing_records(self):
        with patch.object(
            rag_service,
            "get_stock",
            side_effect=lambda symbol, **_: {"symbol": symbol, "found": True},
        ) as get_stock:
            rag_service.get_cached_stocks(["RELIANCE"], include_news=True, cached_only=False)

        self.assertFalse(get_stock.call_args_list[0].kwargs["cached_only"])


class MultiSymbolAnalysisTests(unittest.TestCase):
    def test_comparison_runs_each_distinct_symbol_once(self):
        with patch.object(
            rag_service,
            "analyze_strength",
            side_effect=lambda symbol, include_news=True, **_: {"symbol": symbol},
        ) as analyze:
            result = rag_service._analyze_symbols(["TCS", "INFY", "TCS"], include_news=False)

        self.assertEqual(result, {"TCS": {"symbol": "TCS"}, "INFY": {"symbol": "INFY"}})
        self.assertEqual(analyze.call_count, 2)
        self.assertTrue(all(call.args[1] is False for call in analyze.call_args_list))

    def test_single_symbol_analysis_does_not_use_a_thread_pool(self):
        with patch.object(
            rag_service,
            "analyze_strength",
            side_effect=lambda symbol, **_: {"symbol": symbol},
        ) as analyze:
            result = rag_service._analyze_symbols(["TATASTEEL"])

        self.assertEqual(result, {"TATASTEEL": {"symbol": "TATASTEEL"}})
        self.assertEqual(analyze.call_count, 1)


class QuestionPlanRoutingTests(unittest.TestCase):
    def test_off_topic_request_is_answered_without_running_stock_analysis(self):
        args = Namespace(
            command="respond",
            symbol="LUPIN.NS",
            query="Write a poem about a mountain.",
            fast=False,
            compare_symbol="",
            skip_news=False,
        )
        output = io.StringIO()
        with (
            patch.object(rag_service, "parse_args", return_value=args),
            patch.object(rag_service, "_analyze_symbols") as analyze,
            patch.object(
                rag_service,
                "generate_finrobot_response",
                return_value={"answer": "Please ask a finance-related question.", "provider": "deterministic"},
            ) as generate,
            contextlib.redirect_stdout(output),
        ):
            rag_service.main()

        result = json.loads(output.getvalue())
        self.assertEqual(result["question_plan"]["intent"], "out_of_scope")
        self.assertTrue(generate.call_args.kwargs["fast"])
        analyze.assert_not_called()

    def test_lupin_multi_intent_query_routes_and_answers_each_part(self):
        args = Namespace(
            command="respond",
            symbol="LUPIN.NS",
            query=(
                "How is LUPIN performing now? What about the next two years? "
                "What was its CAGR over the last three years?"
            ),
            fast=True,
            compare_symbol="",
            skip_news=False,
        )
        output = io.StringIO()
        history = pd.DataFrame()
        generated_plans = []

        def fake_generate(_document, _query, **kwargs):
            generated_plans.append(kwargs["question_plan"])
            return {"answer": kwargs["question_plan"].intent, "provider": "deterministic", "model": "test"}

        with (
            patch.object(rag_service, "parse_args", return_value=args),
            patch.object(rag_service, "get_historical_data", return_value=history) as get_history,
            patch.object(
                rag_service,
                "calculate_historical_metrics",
                return_value={"source": "Yahoo Finance", "coverage": {}, "metrics": {}, "warnings": []},
            ),
            patch.object(
                rag_service,
                "_analyze_symbols",
                return_value={"LUPIN.NS": {"symbol": "LUPIN.NS"}},
            ) as analyze,
            patch.object(rag_service, "generate_finrobot_response", side_effect=fake_generate),
            contextlib.redirect_stdout(output),
        ):
            rag_service.main()

        result = json.loads(output.getvalue())
        self.assertEqual(
            [plan.intent for plan in generated_plans],
            ["current_analysis", "future_outlook", "historical_performance"],
        )
        self.assertEqual(get_history.call_args.kwargs["period"], "3y")
        analyze.assert_called_once_with(["LUPIN.NS", ""], include_news=True)
        self.assertIn("Current performance", result["response"]["answer"])
        self.assertIn("2-Year Outlook", result["response"]["answer"])
        self.assertIn("Historical 3-year CAGR", result["response"]["answer"])

    def test_reliance_multi_intent_query_includes_tcs_fundamentals_comparison(self):
        args = Namespace(
            command="respond",
            symbol="RELIANCE.NS",
            query=(
                "How is RELIANCE performing now? What was its five-year CAGR? "
                "What about the next two years? Compare its fundamentals with TCS."
            ),
            fast=True,
            compare_symbol="TCS.NS",
            skip_news=False,
        )
        output = io.StringIO()
        generated = []
        analyses = {
            "RELIANCE.NS": {"symbol": "RELIANCE.NS", "components": {}},
            "TCS.NS": {"symbol": "TCS.NS", "components": {}},
        }

        def fake_generate(document, _query, **kwargs):
            plan = kwargs["question_plan"]
            generated.append((plan.intent, document))
            answers = {
                "current_analysis": "RELIANCE latest performance.",
                "historical_performance": "RELIANCE five-year CAGR calculation.",
                "future_outlook": "RELIANCE two-year outlook.",
                "comparison": "RELIANCE and TCS fundamentals comparison.",
            }
            return {"answer": answers[plan.intent], "provider": "deterministic", "model": "test"}

        with (
            patch.object(rag_service, "parse_args", return_value=args),
            patch.object(rag_service, "get_historical_data", return_value=pd.DataFrame()),
            patch.object(
                rag_service,
                "calculate_historical_metrics",
                return_value={"source": "Yahoo Finance", "coverage": {}, "metrics": {}, "warnings": []},
            ),
            patch.object(rag_service, "_analyze_symbols", return_value=analyses) as analyze,
            patch.object(rag_service, "generate_finrobot_response", side_effect=fake_generate),
            contextlib.redirect_stdout(output),
        ):
            rag_service.main()

        result = json.loads(output.getvalue())
        self.assertEqual(
            [intent for intent, _ in generated],
            ["current_analysis", "historical_performance", "future_outlook", "comparison"],
        )
        comparison_document = generated[-1][1]
        self.assertEqual(comparison_document["comparison_strength"]["symbol"], "TCS.NS")
        self.assertIn("Current performance", result["response"]["answer"])
        self.assertIn("Historical 5-year CAGR", result["response"]["answer"])
        self.assertIn("2-Year Outlook", result["response"]["answer"])
        self.assertIn("Comparison", result["response"]["answer"])
        for expected_answer in (
            "RELIANCE latest performance",
            "RELIANCE five-year CAGR calculation",
            "RELIANCE two-year outlook",
            "RELIANCE and TCS fundamentals comparison",
        ):
            self.assertIn(expected_answer, result["response"]["answer"])
        analyze.assert_called_once_with(["RELIANCE.NS", "TCS.NS"], include_news=True)

    def test_ambiguous_timeframe_asks_for_clarification_before_retrieval(self):
        args = Namespace(
            command="respond",
            symbol="TCS",
            query="What about three years?",
            fast=True,
            compare_symbol="",
            skip_news=True,
        )
        output = io.StringIO()
        with (
            patch.object(rag_service, "parse_args", return_value=args),
            patch.object(rag_service, "_analyze_symbols") as analyze,
            contextlib.redirect_stdout(output),
        ):
            rag_service.main()

        result = json.loads(output.getvalue())
        self.assertEqual(result["question_plan"]["ambiguity_status"], "needs_clarification")
        self.assertIn("historical performance or a future outlook", result["response"]["answer"])
        analyze.assert_not_called()

    def test_historical_cagr_retrieves_history_without_full_strength_pipeline(self):
        args = Namespace(
            command="respond",
            symbol="TCS",
            query="What was its five-year CAGR?",
            fast=True,
            compare_symbol="",
            skip_news=True,
        )
        output = io.StringIO()
        with (
            patch.object(rag_service, "parse_args", return_value=args),
            patch.object(
                rag_service,
                "get_historical_data",
                return_value=pd.DataFrame(),
            ) as get_history,
            patch.object(
                rag_service,
                "calculate_historical_metrics",
                return_value={"source": "Yahoo Finance", "coverage": {}, "metrics": {}, "warnings": []},
            ) as calculate,
            patch.object(rag_service, "_analyze_symbols") as analyze,
            patch.object(
                rag_service,
                "generate_finrobot_response",
                return_value={"answer": "CAGR evidence.", "provider": "deterministic"},
            ) as generate,
            contextlib.redirect_stdout(output),
        ):
            rag_service.main()

        result = json.loads(output.getvalue())
        self.assertEqual(get_history.call_args.args[0], "TCS.NS")
        self.assertEqual(get_history.call_args.kwargs["period"], "5y")
        self.assertEqual(calculate.call_args.kwargs["timeframe"], "5 years")
        self.assertEqual(result["question_plan"]["requested_metric"], "cagr")
        self.assertEqual(generate.call_args.args[0]["type"], "selective")
        analyze.assert_not_called()

    def test_debt_question_retrieves_only_financial_statements(self):
        args = Namespace(
            command="respond",
            symbol="TCS",
            query="What is the debt trend?",
            fast=True,
            compare_symbol="",
            skip_news=True,
        )
        output = io.StringIO()
        with (
            patch.object(rag_service, "parse_args", return_value=args),
            patch.object(
                rag_service,
                "fetch_selective_fundamental_evidence",
                return_value={"status": "available", "statements": [], "metrics": []},
            ) as fetch_evidence,
            patch.object(rag_service, "_analyze_symbols") as analyze,
            patch.object(
                rag_service,
                "generate_finrobot_response",
                return_value={"answer": "Debt evidence.", "provider": "deterministic"},
            ),
            contextlib.redirect_stdout(output),
        ):
            rag_service.main()

        result = json.loads(output.getvalue())
        self.assertEqual(fetch_evidence.call_args.args[:2], ("TCS.NS", "debt_metrics"))
        self.assertEqual(result["document"]["selective_evidence"]["kind"], "financial_statements")
        analyze.assert_not_called()

    def test_technical_question_retrieves_history_and_indicators_only(self):
        args = Namespace(
            command="respond",
            symbol="TCS",
            query="What does the RSI show?",
            fast=True,
            compare_symbol="",
            skip_news=True,
        )
        output = io.StringIO()
        history = pd.DataFrame()
        history.attrs.update({"source": "Yahoo Finance", "retrieved_at": "2026-12-02T00:00:00+00:00"})
        with (
            patch.object(rag_service, "parse_args", return_value=args),
            patch.object(rag_service, "get_historical_data", return_value=history) as get_history,
            patch.object(
                rag_service,
                "calculate_technicals",
                return_value={"is_valid": True, "date": "2026-12-01", "rsi": 55.0},
            ),
            patch.object(
                rag_service,
                "calculate_historical_metrics",
                return_value={"coverage": {"freshness_status": "fresh"}},
            ),
            patch.object(rag_service, "_analyze_symbols") as analyze,
            patch.object(
                rag_service,
                "generate_finrobot_response",
                return_value={"answer": "Technical evidence.", "provider": "deterministic"},
            ),
            contextlib.redirect_stdout(output),
        ):
            rag_service.main()

        result = json.loads(output.getvalue())
        self.assertEqual(get_history.call_args.kwargs["period"], "1y")
        self.assertEqual(result["document"]["selective_evidence"]["kind"], "technical_analysis")
        analyze.assert_not_called()

    def test_future_outlook_keeps_existing_full_analysis_path(self):
        args = Namespace(
            command="respond",
            symbol="TCS",
            query="What is its five-year outlook?",
            fast=True,
            compare_symbol="",
            skip_news=True,
        )
        output = io.StringIO()
        with (
            patch.object(rag_service, "parse_args", return_value=args),
            patch.object(rag_service, "_selective_evidence_for_plan", return_value=None),
            patch.object(rag_service, "_analyze_symbols", return_value={"TCS": {"symbol": "TCS"}}) as analyze,
            patch.object(
                rag_service,
                "generate_finrobot_response",
                return_value={"answer": "Outlook evidence.", "provider": "deterministic"},
            ),
            contextlib.redirect_stdout(output),
        ):
            rag_service.main()

        result = json.loads(output.getvalue())
        self.assertEqual(result["question_plan"]["temporal_direction"], "future")
        analyze.assert_called_once_with(["TCS", ""], include_news=False)

    def test_comparison_retrieves_the_same_analysis_for_both_symbols(self):
        args = Namespace(
            command="respond",
            symbol="TCS",
            query="Compare TCS with INFY",
            fast=True,
            compare_symbol="INFY",
            skip_news=True,
        )
        output = io.StringIO()
        with (
            patch.object(rag_service, "parse_args", return_value=args),
            patch.object(rag_service, "_analyze_symbols", return_value={
                "TCS": {"symbol": "TCS"},
                "INFY": {"symbol": "INFY"},
            }) as analyze,
            patch.object(
                rag_service,
                "generate_finrobot_response",
                return_value={"answer": "Comparison evidence.", "provider": "deterministic"},
            ),
            contextlib.redirect_stdout(output),
        ):
            rag_service.main()

        result = json.loads(output.getvalue())
        self.assertEqual(result["question_plan"]["intent"], "comparison")
        analyze.assert_called_once_with(["TCS", "INFY"], include_news=False)


if __name__ == "__main__":
    unittest.main()
