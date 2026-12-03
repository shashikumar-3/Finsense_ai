import unittest

import pandas as pd

from Rag_model.analysis.historical_metrics import calculate_historical_metrics


class HistoricalMetricTests(unittest.TestCase):
    def test_price_and_total_return_cagr_use_their_own_price_series(self):
        history = pd.DataFrame({
            "Date": ["2021-01-04", "2024-01-04"],
            "Close": [100.0, 133.1],
            "Adj Close": [80.0, 118.4],
        })

        result = calculate_historical_metrics(
            history,
            "TCS.NS",
            "3y",
            timeframe="3 years",
            retrieved_at="2024-01-04T16:00:00+00:00",
            as_of="2024-01-04",
        )

        self.assertAlmostEqual(result["metrics"]["price_cagr"]["value"], 10.0, delta=0.02)
        self.assertAlmostEqual(result["metrics"]["total_return_cagr"]["value"], 14.0, delta=0.03)
        self.assertGreater(
            result["metrics"]["total_return_cagr"]["value"],
            result["metrics"]["price_cagr"]["value"],
        )
        self.assertEqual(result["metrics"]["price_cagr"]["basis"], "price_only_close")
        self.assertEqual(result["metrics"]["total_return_cagr"]["basis"], "dividend_adjusted_adj_close")
        self.assertEqual(result["coverage"]["actual_start_date"], "2021-01-04")
        self.assertEqual(result["coverage"]["actual_end_date"], "2024-01-04")
        self.assertEqual(result["coverage"]["coverage_status"], "available")

    def test_weekends_and_exchange_holidays_are_not_synthesized_as_missing_prices(self):
        history = pd.DataFrame({
            "Date": ["2024-01-05", "2024-01-09", "2024-01-10"],
            "Close": [100.0, 110.0, 121.0],
        })

        result = calculate_historical_metrics(
            history,
            "TCS.NS",
            "max",
            timeframe="maximum available history",
            as_of="2024-01-10",
        )

        self.assertEqual(result["coverage"]["observation_count"], 3)
        self.assertEqual(result["coverage"]["missing_price_observations"], 0)
        self.assertAlmostEqual(result["metrics"]["price_return"]["value"], 21.0)
        self.assertEqual(result["metrics"]["total_return_cagr"]["status"], "unavailable")

    def test_missing_prices_are_excluded_and_reported(self):
        history = pd.DataFrame({
            "Date": ["2024-01-02", "2024-01-03", "2024-01-04"],
            "Close": [100.0, None, 110.0],
            "Adj Close": [100.0, None, 110.0],
        })

        result = calculate_historical_metrics(
            history,
            "TCS.NS",
            "max",
            timeframe="maximum available history",
            as_of="2024-01-04",
        )

        self.assertEqual(result["coverage"]["observation_count"], 2)
        self.assertEqual(result["coverage"]["missing_price_observations"], 1)
        self.assertIn("1 price observation was", result["coverage"]["missing_data_status"])

    def test_provider_missing_close_and_incomplete_ohlc_counts_are_distinct(self):
        history = pd.DataFrame({
            "Date": ["2024-01-02", "2024-01-04"],
            "Open": [100.0, 110.0],
            "High": [101.0, 111.0],
            "Low": [99.0, 109.0],
            "Close": [100.0, 110.0],
            "Adj Close": [100.0, 110.0],
        })
        history.attrs.update({
            "rows_dropped": 2,
            "missing_close_observations": 1,
        })

        result = calculate_historical_metrics(
            history,
            "TCS.NS",
            "max",
            timeframe="maximum available history",
            as_of="2024-01-04",
        )

        self.assertEqual(result["coverage"]["missing_price_observations"], 1)
        self.assertEqual(result["coverage"]["excluded_incomplete_ohlc_observations"], 1)
        self.assertIn("1 price observation was", result["coverage"]["missing_data_status"])
        self.assertIn("1 additional observation with incomplete OHLC values was", result["coverage"]["missing_data_status"])
        self.assertIn("sample standard deviation", result["metrics"]["annualized_volatility"]["calculation"])

    def test_adjusted_cagr_is_not_claimed_without_adjusted_close_data(self):
        history = pd.DataFrame({
            "Date": ["2023-01-03", "2024-01-03"],
            "Close": [100.0, 120.0],
        })

        result = calculate_historical_metrics(
            history,
            "TCS.NS",
            "1y",
            timeframe="1 year",
            as_of="2024-01-03",
        )

        self.assertAlmostEqual(result["metrics"]["price_return"]["value"], 20.0)
        self.assertIsNone(result["metrics"]["total_return_cagr"]["value"])
        self.assertEqual(result["metrics"]["total_return_cagr"]["status"], "unavailable")
        self.assertIn("did not provide sufficient Adj Close", result["metrics"]["total_return_cagr"]["missing_reason"])

    def test_volatility_and_maximum_drawdown_are_annualized_and_signed(self):
        history = pd.DataFrame({
            "Date": ["2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05"],
            "Close": [100.0, 120.0, 60.0, 90.0],
        })

        result = calculate_historical_metrics(
            history,
            "TCS.NS",
            "max",
            timeframe="maximum available history",
            as_of="2024-01-05",
        )

        self.assertGreater(result["metrics"]["annualized_volatility"]["value"], 0)
        self.assertAlmostEqual(result["metrics"]["maximum_drawdown"]["value"], -50.0)
        self.assertEqual(result["metrics"]["annualized_volatility"]["unit"], "percent_per_year")

    def test_partial_requested_coverage_is_explicit(self):
        history = pd.DataFrame({
            "Date": ["2022-01-03", "2024-01-03"],
            "Close": [100.0, 120.0],
            "Adj Close": [100.0, 120.0],
        })

        result = calculate_historical_metrics(
            history,
            "TCS.NS",
            "5y",
            timeframe="5 years",
            as_of="2024-01-03",
        )

        self.assertEqual(result["coverage"]["coverage_status"], "partial")
        self.assertEqual(result["metrics"]["price_cagr"]["status"], "partial_coverage")
        self.assertIn("full requested start date", result["coverage"]["missing_data_status"])


if __name__ == "__main__":
    unittest.main()
