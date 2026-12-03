"""Manual test runner for the FinSense AI market engine."""

from __future__ import annotations

from pprint import pprint
import unittest
from unittest.mock import Mock, patch

import pandas as pd

try:
    from .scanner import scan_stocks
    from .stocks import get_historical_data, get_stock_info
    from .technicals import calculate_technicals
except ImportError:
    from scanner import scan_stocks
    from stocks import get_historical_data, get_stock_info
    from technicals import calculate_technicals


TEST_SYMBOLS = ["RELIANCE.NS", "TCS.NS", "INFY.NS"]


class FakeTicker:
    fast_info = {"last_price": 100, "previous_close": 99, "last_volume": 1000, "market_cap": 1000000}
    info = {
        "longName": "Example Industries Limited",
        "sector": "Industrials",
        "industry": "Specialty Industrial Machinery",
        "currency": "INR",
        "trailingPE": 18.2,
    }

    def history(self, **kwargs):
        return pd.DataFrame({"Close": [99, 100]})


class StockMetadataTests(unittest.TestCase):
    def test_company_metadata_is_normalized_from_yahoo_info(self):
        with patch("Rag_model.market.stocks.yf.Ticker", return_value=FakeTicker()):
            result = get_stock_info("EXAMPLE")
        self.assertEqual(result["sector"], "Industrials")
        self.assertEqual(result["industry"], "Specialty Industrial Machinery")
        self.assertEqual(result["company_name"], "Example Industries Limited")
        self.assertEqual(result["metadata_source"], "Yahoo Finance")


class HistoricalRetrievalTests(unittest.TestCase):
    def test_requested_period_retains_adjusted_close_and_provider_metadata(self):
        ticker = FakeTicker()
        ticker.history = Mock(return_value=pd.DataFrame(
            {
                "Open": [99.0, 100.0],
                "High": [101.0, 102.0],
                "Low": [98.0, 99.0],
                "Close": [100.0, 101.0],
                "Adj Close": [98.0, 99.5],
                "Volume": [1000, 1100],
            },
            index=pd.to_datetime(["2024-01-02", "2024-01-03"], utc=True),
        ))

        with patch("Rag_model.market.stocks.yf.Ticker", return_value=ticker):
            history = get_historical_data("TCS", period="5y")

        ticker.history.assert_called_once_with(period="5y", interval="1d", auto_adjust=False)
        self.assertIn("Adj Close", history.columns)
        self.assertEqual(history.attrs["requested_period"], "5y")
        self.assertEqual(history.attrs["source"], "Yahoo Finance")
        self.assertEqual(history.attrs["status"], "available")

    def test_supported_maximum_period_and_invalid_period_handling(self):
        ticker = FakeTicker()
        ticker.history = Mock(return_value=pd.DataFrame(
            {
                "Open": [99.0],
                "High": [101.0],
                "Low": [98.0],
                "Close": [100.0],
                "Volume": [1000],
            },
            index=pd.to_datetime(["2024-01-02"]),
        ))
        with patch("Rag_model.market.stocks.yf.Ticker", return_value=ticker):
            history = get_historical_data("TCS.NS", period="max")
            invalid = get_historical_data("TCS.NS", period="10y")

        self.assertEqual(ticker.history.call_args.kwargs["period"], "max")
        self.assertEqual(history.attrs["status"], "available")
        self.assertTrue(invalid.empty)
        self.assertEqual(invalid.attrs["status"], "invalid_request")

    def test_three_year_period_uses_supported_start_and_end_arguments(self):
        ticker = FakeTicker()
        ticker.history = Mock(return_value=pd.DataFrame(
            {
                "Open": [99.0],
                "High": [101.0],
                "Low": [98.0],
                "Close": [100.0],
                "Volume": [1000],
            },
            index=pd.to_datetime(["2024-01-02"]),
        ))
        with patch("Rag_model.market.stocks.yf.Ticker", return_value=ticker):
            history = get_historical_data("TCS", period="3y")

        call = ticker.history.call_args.kwargs
        self.assertNotIn("period", call)
        self.assertIn("start", call)
        self.assertIn("end", call)
        self.assertEqual(call["interval"], "1d")
        self.assertFalse(call["auto_adjust"])
        self.assertEqual(history.attrs["requested_period"], "3y")


def run_single_stock_test(symbol: str) -> None:
    print("=" * 80)
    print(f"Testing symbol: {symbol}")

    stock_info = get_stock_info(symbol)
    print("\n1. Stock info")
    pprint(stock_info)

    historical_data = get_historical_data(symbol)
    print("\n2. Historical data")
    print(f"Rows fetched: {len(historical_data)}")
    if not historical_data.empty:
        print(historical_data.tail(3).to_string(index=False))

    technicals = calculate_technicals(historical_data)
    print("\n3. Technical analysis")
    pprint(technicals)


def run_scanner_test() -> None:
    print("=" * 80)
    print("4. Batch scanner output")
    results = scan_stocks(TEST_SYMBOLS)
    for result in results:
        pprint(result)
        print("-" * 80)


def main() -> None:
    for symbol in TEST_SYMBOLS:
        run_single_stock_test(symbol)
    run_scanner_test()


if __name__ == "__main__":
    main()
