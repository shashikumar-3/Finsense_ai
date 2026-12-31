import unittest
from datetime import datetime
from unittest.mock import patch

import pandas as pd

from Rag_model.analysis.strength_analyzer import (
    compare_components,
    detect_hype,
    fetch_selective_fundamental_evidence,
    score_fundamentals,
    score_news,
    score_technicals,
    reporting_period_label,
)


class StrengthAnalyzerTests(unittest.TestCase):
    def test_reporting_period_formats_provider_epoch_and_rejects_invalid_dates(self):
        self.assertEqual(reporting_period_label(1774915200), '2026-03-31')
        self.assertEqual(reporting_period_label('2026-09-30'), '2026-09-30')
        self.assertIsNone(reporting_period_label('unknown'))
        self.assertIsNone(reporting_period_label(None))
    def test_fundamentals_require_evidence_and_do_not_score_missing_as_zero(self):
        result = score_fundamentals({"metrics": {"revenue_growth": 0.2, "roe": 0.2}, "warnings": []})
        self.assertIsNone(result["score"])
        self.assertEqual(result["status"], "insufficient_data")

    def test_financial_sector_does_not_apply_industrial_debt_rule(self):
        result = score_fundamentals({"financial_sector": True, "sector": "Financial Services", "metrics": {"revenue_growth": 0.2, "profit_margin": 0.2, "roe": 0.2}, "warnings": []})
        self.assertIsNotNone(result["score"])
        self.assertTrue(any("financial sectors" in warning for warning in result["warnings"]))

    def test_news_statuses_are_distinct(self):
        current = score_news({"is_valid": True, "is_current": True, "freshness": {"status": "current"}, "overall_sentiment": "Positive"})
        historical = score_news({"is_valid": True, "historical_only": True, "freshness": {"status": "historical"}, "overall_sentiment": "Positive"})
        unavailable = score_news({"is_valid": False, "error": "Provider unavailable"})
        self.assertEqual(current["values"]["status"], "current")
        self.assertEqual(historical["values"]["status"], "historical")
        self.assertIsNone(unavailable["score"])
        self.assertIn("Current news is temporarily unavailable.", unavailable["warnings"])
        self.assertEqual(unavailable["values"]["provider_error"], "Provider unavailable")

    def test_hype_requires_two_signals(self):
        history = pd.DataFrame({"Close": [100] * 10, "Volume": [100] * 10})
        result = detect_hype(history, {})
        self.assertEqual(result["status"], "insufficient_evidence")

    def test_comparison_does_not_force_missing_components(self):
        result = compare_components({"score": None}, {"score": 80}, {"score": None, "evidence": []}, {"score": 75})
        self.assertEqual(result["classification"], "Insufficient evidence")

    def test_quarterly_question_reads_only_quarterly_income_statements(self):
        records = [{"period": "2026-09-30", "currency": "INR", "total_revenue": 500, "net_income": 50}]
        with patch(
            "Rag_model.analysis.strength_analyzer._read_statement",
            return_value=(records, None),
        ) as read_statement:
            result = fetch_selective_fundamental_evidence("TCS", "quarterly_results")

        self.assertEqual(read_statement.call_count, 1)
        self.assertEqual(read_statement.call_args.args[1], "quarterly_income_stmt")
        self.assertEqual(result["status"], "available")
        self.assertEqual(result["statements"][0]["statement_type"], "quarterly_income_statement")
        self.assertEqual(result["statements"][0]["reporting_period"], "2026-09-30")
        self.assertEqual(result["statements"][0]["source"], "Yahoo Finance")
        self.assertEqual(result["statements"][0]["values"]["total_revenue"], 500)

    def test_debt_question_reads_balance_sheets_and_returns_dated_debt_metrics(self):
        ticker = type("FakeTicker", (), {
            "info": {
                "currency": "INR",
                "debtToEquity": 75.0,
                "totalDebt": 1200,
                "mostRecentQuarter": "2026-09-30",
            },
        })()
        with patch(
            "Rag_model.analysis.strength_analyzer.yf.Ticker",
            return_value=ticker,
        ), patch(
            "Rag_model.analysis.strength_analyzer._read_statement",
            side_effect=[
                ([{"period": "2025-03-31", "total_debt": 1000, "stockholders_equity": 1300}], None),
                ([{"period": "2026-09-30", "total_debt": 1200, "stockholders_equity": 1600}], None),
            ],
        ) as read_statement:
            result = fetch_selective_fundamental_evidence("TCS", "debt_metrics")

        self.assertEqual(
            {call.args[1] for call in read_statement.call_args_list},
            {"balance_sheet", "quarterly_balance_sheet"},
        )
        self.assertEqual(result["status"], "available")
        self.assertEqual(len(result["statements"]), 2)
        self.assertEqual(result["metrics"][1]["name"], "debt_to_equity")
        self.assertEqual(result["metrics"][1]["value"], 75.0)
        self.assertEqual(result["metrics"][1]["unit"], "percent_of_equity")
        self.assertEqual(result["metrics"][1]["reporting_period"], "2026-09-30")
        self.assertEqual(result["statements"][0]["source"], "Yahoo Finance")
        self.assertIn("freshness_status", result["statements"][0])

    def test_quarterly_growth_is_calculated_against_matching_prior_year_data(self):
        records = [
            {"period": "2026-09-30", "currency": "INR", "total_revenue": 500},
            {"period": "2025-09-30", "currency": "INR", "total_revenue": 400},
        ]
        with patch(
            "Rag_model.analysis.strength_analyzer._read_statement",
            return_value=(records, None),
        ):
            result = fetch_selective_fundamental_evidence(
                "TCS",
                "quarterly_results",
                calculations=("growth_rate",),
            )

        revenue_growth = next(
            item for item in result["metrics"]
            if item["name"] == "quarterly_revenue_yoy_growth"
        )
        self.assertAlmostEqual(revenue_growth["value"], 25.0)
        self.assertEqual(revenue_growth["unit"], "percent")
        self.assertEqual(revenue_growth["reporting_period"], "2026-09-30")

    def test_debt_to_equity_is_derived_when_provider_ratio_is_missing(self):
        ticker = type("FakeTicker", (), {"info": {"currency": "INR"}})()
        with patch(
            "Rag_model.analysis.strength_analyzer.yf.Ticker",
            return_value=ticker,
        ), patch(
            "Rag_model.analysis.strength_analyzer._read_statement",
            side_effect=[
                ([{"period": "2025-03-31", "total_debt": 750, "stockholders_equity": 1000}], None),
                ([], None),
            ],
        ):
            result = fetch_selective_fundamental_evidence("TCS", "debt_metrics")

        calculated = next(
            item for item in result["metrics"]
            if item["name"] == "debt_to_equity_calculated"
        )
        self.assertAlmostEqual(calculated["value"], 75.0)
        self.assertEqual(calculated["unit"], "percent_of_equity")
        self.assertEqual(calculated["source"], "Calculated from Yahoo Finance balance-sheet values")


if __name__ == "__main__":
    unittest.main()
