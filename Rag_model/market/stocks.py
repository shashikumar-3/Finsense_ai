"""Market data access helpers for FinSense AI.

This module is intentionally focused on raw stock data collection so it can be
reused by scanners, FastAPI routes, background jobs, and future RAG pipelines.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pandas as pd
import yfinance as yf


# yfinance's default user-cache location can be unavailable on restricted
# Windows environments. Keep its small timezone cache inside the project data
# directory so quote and company-metadata retrieval can proceed normally.
YFINANCE_CACHE_DIR = Path(__file__).resolve().parents[2] / "data" / "yfinance_cache"
YFINANCE_CACHE_DIR.mkdir(parents=True, exist_ok=True)
try:
    yf.set_tz_cache_location(str(YFINANCE_CACHE_DIR))
except Exception:
    # Metadata/quote retrieval remains best-effort if a provider version does
    # not expose the cache configuration hook.
    pass


INFO_FIELDS = {
    "current_price": ("last_price", "regularMarketPrice", "currentPrice"),
    "previous_close": ("previous_close", "regularMarketPreviousClose", "previousClose"),
    "day_high": ("day_high", "regularMarketDayHigh", "dayHigh"),
    "day_low": ("day_low", "regularMarketDayLow", "dayLow"),
    "volume": ("last_volume", "regularMarketVolume", "volume"),
    "market_cap": ("market_cap", "marketCap"),
}

HISTORY_PERIOD = "1y"
INFO_HISTORY_PERIOD = "1mo"


def normalize_symbol(symbol: str) -> str:
    """Normalize Indian stock symbols for Yahoo Finance.

    Examples:
    - RELIANCE -> RELIANCE.NS
    - RELIANCE.NS -> RELIANCE.NS
    """

    cleaned = (symbol or "").strip().upper()
    if not cleaned:
        return ""
    if cleaned.endswith(".NS"):
        return cleaned
    return f"{cleaned}.NS"


def _coalesce(info: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        value = info.get(key)
        if value is not None:
            return value
    return None


def _empty_history_frame() -> pd.DataFrame:
    return pd.DataFrame(columns=["Date", "Open", "High", "Low", "Close", "Adj Close", "Volume"])


def _annotate_history(
    history: pd.DataFrame,
    symbol: str,
    period: str,
    status: str,
    error: str | None = None,
    rows_received: int = 0,
    rows_dropped: int = 0,
    missing_close_observations: int = 0,
) -> pd.DataFrame:
    history.attrs.update({
        "symbol": symbol,
        "source": "Yahoo Finance",
        "requested_period": period,
        "retrieved_at": datetime.now(timezone.utc).isoformat(),
        "status": status,
        "error": error,
        "rows_received": rows_received,
        "rows_dropped": rows_dropped,
        "missing_close_observations": missing_close_observations,
    })
    return history


def _safe_fast_info_dict(ticker: yf.Ticker) -> dict[str, Any]:
    try:
        fast_info = ticker.fast_info
        return dict(fast_info.items()) if fast_info else {}
    except Exception:
        return {}


def validate_symbol(symbol: str) -> bool:
    """Return True when Yahoo Finance can provide data for the symbol."""

    normalized_symbol = normalize_symbol(symbol)
    if not normalized_symbol:
        return False

    try:
        ticker = yf.Ticker(normalized_symbol)
        history = ticker.history(period="5d", interval="1d", auto_adjust=False)
        return not history.empty
    except Exception:
        return False


def get_stock_info(symbol: str) -> dict[str, Any]:
    """Fetch current market snapshot and company metadata for one NSE stock."""

    normalized_symbol = normalize_symbol(symbol)
    if not normalized_symbol:
        return {
            "symbol": symbol,
            "is_valid": False,
            "error": "Symbol is required.",
        }

    try:
        ticker = yf.Ticker(normalized_symbol)
        fast_info = _safe_fast_info_dict(ticker)
        history = ticker.history(period=INFO_HISTORY_PERIOD, interval="1d", auto_adjust=False)
        # Yahoo exposes company classification and broader metadata through
        # `info`, while `fast_info` is intentionally limited to quote fields.
        # Keep this best-effort: a metadata failure must not invalidate a
        # usable market quote.
        try:
            company_info = dict(ticker.info or {})
        except Exception:
            company_info = {}

        if history.empty and not fast_info:
            return {
                "symbol": normalized_symbol,
                "is_valid": False,
                "error": "Invalid or unsupported NSE symbol.",
            }

        latest_close = None
        previous_close = None
        if not history.empty:
            latest_close = history["Close"].iloc[-1]
            if len(history) > 1:
                previous_close = history["Close"].iloc[-2]

        return {
            "symbol": normalized_symbol,
            "is_valid": True,
            "current_price": _coalesce(fast_info, *INFO_FIELDS["current_price"]) or latest_close,
            "previous_close": _coalesce(fast_info, *INFO_FIELDS["previous_close"]) or previous_close,
            "day_high": _coalesce(fast_info, *INFO_FIELDS["day_high"]),
            "day_low": _coalesce(fast_info, *INFO_FIELDS["day_low"]),
            "volume": _coalesce(fast_info, *INFO_FIELDS["volume"]),
            "market_cap": _coalesce(fast_info, *INFO_FIELDS["market_cap"]),
            "pe_ratio": _coalesce(company_info, "trailingPE", "forwardPE"),
            "sector": company_info.get("sector"),
            "industry": company_info.get("industry"),
            "company_name": company_info.get("longName") or company_info.get("shortName") or company_info.get("displayName"),
            "website": company_info.get("website"),
            "country": company_info.get("country"),
            "currency": company_info.get("currency") or company_info.get("financialCurrency"),
            "enterprise_value": company_info.get("enterpriseValue"),
            "shares_outstanding": company_info.get("sharesOutstanding"),
            "float_shares": company_info.get("floatShares"),
            "beta": company_info.get("beta"),
            "forward_pe": company_info.get("forwardPE"),
            "price_to_book": company_info.get("priceToBook"),
            "price_to_sales": company_info.get("priceToSalesTrailing12Months"),
            "metadata_source": "Yahoo Finance",
            "metadata_status": "available" if company_info.get("sector") or company_info.get("industry") else "unavailable",
        }
    except Exception as error:
        return {
            "symbol": normalized_symbol,
            "is_valid": False,
            "error": f"Failed to fetch stock info: {error}",
        }


def get_historical_data(symbol: str, period: str = HISTORY_PERIOD) -> pd.DataFrame:
    """Fetch daily Yahoo prices without dividend adjustment, retaining Adj Close.

    ``Close`` is used for price-only calculations and ``Adj Close`` for
    dividend-adjusted total-return calculations when the provider supplies it.
    """

    normalized_symbol = normalize_symbol(symbol)
    normalized_period = str(period or "").strip().lower()
    if not normalized_symbol:
        return _annotate_history(_empty_history_frame(), normalized_symbol, normalized_period, "unavailable", "Symbol is required.")
    if normalized_period not in {"1y", "3y", "5y", "max"}:
        return _annotate_history(
            _empty_history_frame(),
            normalized_symbol,
            normalized_period,
            "invalid_request",
            "Supported history periods are 1y, 3y, 5y, and max.",
        )

    try:
        ticker = yf.Ticker(normalized_symbol)
        if normalized_period == "3y":
            end_date = datetime.now(timezone.utc).date()
            start_date = (pd.Timestamp(end_date) - pd.DateOffset(years=3)).date()
            history = ticker.history(
                start=start_date.isoformat(),
                end=(end_date + timedelta(days=1)).isoformat(),
                interval="1d",
                auto_adjust=False,
            )
        else:
            history = ticker.history(period=normalized_period, interval="1d", auto_adjust=False)

        if history.empty:
            return _annotate_history(
                _empty_history_frame(),
                normalized_symbol,
                normalized_period,
                "unavailable",
                "Yahoo Finance returned no historical observations.",
            )

        rows_received = len(history)
        history = history.reset_index()
        if "Date" not in history.columns:
            date_column = next(
                (
                    column
                    for column in history.columns
                    if str(column).lower() in {"datetime", "date"}
                    or (
                        str(column).lower() == "index"
                        and pd.api.types.is_datetime64_any_dtype(history[column])
                    )
                ),
                None,
            )
            if date_column is None:
                return _annotate_history(
                    _empty_history_frame(),
                    normalized_symbol,
                    normalized_period,
                    "unavailable",
                    "Yahoo Finance history did not include dates.",
                    rows_received=rows_received,
                )
            history = history.rename(columns={date_column: "Date"})
        history["Date"] = pd.to_datetime(history["Date"]).dt.tz_localize(None)

        optional_columns = ["Adj Close"] if "Adj Close" in history.columns else []
        required_columns = ["Date", "Open", "High", "Low", "Close", "Volume"]
        cleaned = history[required_columns + optional_columns].copy()
        rows_before_drop = len(cleaned)
        missing_close_observations = int(cleaned["Date"].isna().sum() + cleaned["Close"].isna().sum())
        cleaned = cleaned.dropna(subset=["Date", "Open", "High", "Low", "Close"])
        cleaned = cleaned.sort_values("Date").reset_index(drop=True)
        status = "available" if not cleaned.empty else "unavailable"
        error = None if not cleaned.empty else "Yahoo Finance history contained no valid price observations."
        return _annotate_history(
            cleaned,
            normalized_symbol,
            normalized_period,
            status,
            error,
            rows_received=rows_received,
            rows_dropped=rows_before_drop - len(cleaned),
            missing_close_observations=missing_close_observations,
        )
    except Exception as error:
        return _annotate_history(
            _empty_history_frame(),
            normalized_symbol,
            normalized_period,
            "unavailable",
            f"Yahoo Finance historical retrieval failed: {type(error).__name__}.",
        )
