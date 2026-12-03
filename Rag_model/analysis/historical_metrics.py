"""Deterministic historical price and total-return calculations."""

from __future__ import annotations

import math
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any

import pandas as pd


_TRADING_DAYS_PER_YEAR = 252
_DAYS_PER_YEAR = 365.2425


def _as_date(value: date | datetime | str) -> date | None:
    parsed = pd.to_datetime(value, errors="coerce", utc=True)
    if pd.isna(parsed):
        return None
    return parsed.tz_convert(None).date()


def _requested_start(
    timeframe: str | None,
    period: str,
    as_of: date,
) -> date | None:
    normalized = str(timeframe or "").strip().lower()
    if normalized in {"maximum available history", "max", "all-time", "all time"}:
        return None

    since_year = re.fullmatch(r"since\s+(20\d{2})", normalized)
    if since_year:
        return date(int(since_year.group(1)), 1, 1)

    span = re.fullmatch(r"(\d+)\s+(day|week|month|year)s?", normalized)
    if span:
        count = int(span.group(1))
        unit = span.group(2)
        if unit == "day":
            return as_of - timedelta(days=count)
        if unit == "week":
            return as_of - timedelta(weeks=count)
        offset = pd.DateOffset(**({"months": count} if unit == "month" else {"years": count}))
        return (pd.Timestamp(as_of) - offset).date()

    period_match = re.fullmatch(r"(\d+)y", period)
    if period_match:
        offset = pd.DateOffset(years=int(period_match.group(1)))
        return (pd.Timestamp(as_of) - offset).date()
    return None


def _metric(
    value: float | None,
    unit: str,
    basis: str,
    source: str,
    coverage_status: str,
    missing_reason: str | None = None,
) -> dict[str, Any]:
    if value is None:
        status = "unavailable"
    elif coverage_status == "partial":
        status = "partial_coverage"
    else:
        status = "available"
    return {
        "value": value,
        "unit": unit,
        "basis": basis,
        "source": source,
        "status": status,
        "missing_reason": missing_reason,
    }


def _cagr(start_value: float, end_value: float, elapsed_days: int) -> float | None:
    if start_value <= 0 or end_value <= 0 or elapsed_days < 30:
        return None
    years = elapsed_days / _DAYS_PER_YEAR
    try:
        return ((end_value / start_value) ** (1 / years) - 1) * 100
    except (OverflowError, ZeroDivisionError):
        return None


def _daily_returns(values: pd.Series) -> pd.Series:
    numeric = pd.to_numeric(values, errors="coerce").dropna()
    numeric = numeric[numeric > 0]
    return numeric.pct_change().dropna()


def _annualized_volatility(values: pd.Series) -> float | None:
    returns = _daily_returns(values)
    if len(returns) < 2:
        return None
    volatility = returns.std(ddof=1) * math.sqrt(_TRADING_DAYS_PER_YEAR) * 100
    return float(volatility) if math.isfinite(float(volatility)) else None


def _max_drawdown(values: pd.Series) -> float | None:
    numeric = pd.to_numeric(values, errors="coerce").dropna()
    numeric = numeric[numeric > 0]
    if len(numeric) < 2:
        return None
    drawdowns = numeric / numeric.cummax() - 1
    value = float(drawdowns.min()) * 100
    return value if math.isfinite(value) else None


def calculate_historical_metrics(
    history: pd.DataFrame,
    symbol: str,
    requested_period: str,
    timeframe: str | None = None,
    source: str = "Yahoo Finance",
    retrieved_at: str | None = None,
    as_of: date | datetime | str | None = None,
) -> dict[str, Any]:
    """Calculate price-only and dividend-adjusted metrics over observed dates.

    No calendar rows are synthesized: weekends and exchange holidays simply
    contribute no observation. ``Close`` is used for price-only metrics and
    ``Adj Close`` is required for total-return metrics.
    """
    attributes = getattr(history, "attrs", {}) if history is not None else {}
    source = str(attributes.get("source") or source)
    retrieved_at = str(attributes.get("retrieved_at") or retrieved_at or datetime.now(timezone.utc).isoformat())
    requested_period = str(requested_period or "").strip().lower()
    as_of_date = _as_date(as_of or datetime.now(timezone.utc)) or datetime.now(timezone.utc).date()
    requested_start = _requested_start(timeframe, requested_period, as_of_date)
    requested_end = as_of_date
    missing_close_observations = int(attributes.get("missing_close_observations") or 0)
    excluded_incomplete_ohlc_observations = max(
        0,
        int(attributes.get("rows_dropped") or 0) - missing_close_observations,
    )

    empty_metrics = {
        "price_cagr": _metric(None, "percent_per_year", "price_only_close", source, "insufficient", "At least two valid price observations are required."),
        "total_return_cagr": _metric(None, "percent_per_year", "dividend_adjusted_adj_close", source, "insufficient", "At least two adjusted-price observations are required."),
        "price_return": _metric(None, "percent", "price_only_close", source, "insufficient", "At least two valid price observations are required."),
        "total_return": _metric(None, "percent", "dividend_adjusted_adj_close", source, "insufficient", "Adjusted closing prices are unavailable."),
        "annualized_volatility": _metric(None, "percent_per_year", "price_only_close", source, "insufficient", "At least three valid price observations are required."),
        "total_return_annualized_volatility": _metric(None, "percent_per_year", "dividend_adjusted_adj_close", source, "insufficient", "Adjusted closing prices are unavailable."),
        "maximum_drawdown": _metric(None, "percent", "price_only_close", source, "insufficient", "At least two valid price observations are required."),
    }
    calculation_methods = {
        "price_cagr": "((last Close / first Close) ** (365.2425 / elapsed_days) - 1) * 100",
        "total_return_cagr": "((last Adj Close / first Adj Close) ** (365.2425 / elapsed_days) - 1) * 100",
        "price_return": "(last Close / first Close - 1) * 100",
        "total_return": "(last Adj Close / first Adj Close - 1) * 100",
        "annualized_volatility": "sample standard deviation of daily Close returns * sqrt(252) * 100",
        "total_return_annualized_volatility": "sample standard deviation of daily Adj Close returns * sqrt(252) * 100",
        "maximum_drawdown": "minimum(Close / running peak Close - 1) * 100",
    }
    for name, item in empty_metrics.items():
        item.update({
            "reporting_period": {"start_date": None, "end_date": None},
            "freshness_status": "unavailable",
            "retrieved_at": retrieved_at,
            "calculation": calculation_methods[name],
        })

    if history is None or history.empty:
        reason = attributes.get("error") or "Historical price observations are unavailable."
        for item in empty_metrics.values():
            item["missing_reason"] = reason
        return {
            "symbol": symbol,
            "source": source,
            "retrieved_at": retrieved_at,
            "requested_period": requested_period,
            "requested_timeframe": timeframe,
            "coverage": {
                "requested_start_date": requested_start.isoformat() if requested_start else None,
                "requested_end_date": requested_end.isoformat(),
                "actual_start_date": None,
                "actual_end_date": None,
                "observation_count": 0,
                "missing_price_observations": missing_close_observations,
                "excluded_incomplete_ohlc_observations": excluded_incomplete_ohlc_observations,
                "missing_adjusted_observations": 0,
                "coverage_status": "unavailable",
                "freshness_status": "unavailable",
                "missing_data_status": reason,
            },
            "metrics": empty_metrics,
            "warnings": [reason],
        }

    working = history.copy()
    if "Date" not in working.columns:
        working = working.reset_index()
        if "Date" not in working.columns:
            date_column = next(
                (column for column in working.columns if str(column).lower() in {"datetime", "date"}),
                None,
            )
            if date_column is not None:
                working = working.rename(columns={date_column: "Date"})

    if "Date" not in working.columns or "Close" not in working.columns:
        reason = "Historical observations are missing Date or Close."
        for item in empty_metrics.values():
            item["missing_reason"] = reason
        return {
            "symbol": symbol,
            "source": source,
            "retrieved_at": retrieved_at,
            "requested_period": requested_period,
            "requested_timeframe": timeframe,
            "coverage": {
                "requested_start_date": requested_start.isoformat() if requested_start else None,
                "requested_end_date": requested_end.isoformat(),
                "actual_start_date": None,
                "actual_end_date": None,
                "observation_count": 0,
                "missing_price_observations": missing_close_observations,
                "excluded_incomplete_ohlc_observations": excluded_incomplete_ohlc_observations,
                "missing_adjusted_observations": 0,
                "coverage_status": "unavailable",
                "freshness_status": "unavailable",
                "missing_data_status": reason,
            },
            "metrics": empty_metrics,
            "warnings": [reason],
        }

    dates = pd.to_datetime(working["Date"], errors="coerce", utc=True).dt.tz_convert(None)
    close = pd.to_numeric(working["Close"], errors="coerce")
    if "Adj Close" in working.columns:
        adjusted_close = pd.to_numeric(working["Adj Close"], errors="coerce")
    else:
        adjusted_close = pd.Series(float("nan"), index=working.index)
    valid_price = dates.notna() & close.notna() & (close > 0)
    missing_price_observations = max(
        missing_close_observations,
        int((~valid_price).sum()),
    )
    excluded_incomplete_ohlc = excluded_incomplete_ohlc_observations
    frame = pd.DataFrame({
        "Date": dates,
        "Close": close,
        "Adj Close": adjusted_close,
    })
    frame = frame.loc[valid_price]
    frame = frame.loc[frame["Date"].dt.date <= requested_end]
    if requested_start is not None:
        frame = frame.loc[frame["Date"].dt.date >= requested_start]
    frame = frame.sort_values("Date").drop_duplicates(subset=["Date"], keep="last").reset_index(drop=True)

    missing_adjusted_observations = int(frame["Adj Close"].isna().sum())
    actual_start = frame["Date"].iloc[0].date() if not frame.empty else None
    actual_end = frame["Date"].iloc[-1].date() if not frame.empty else None
    warnings: list[str] = []
    if missing_price_observations:
        label = "observation" if missing_price_observations == 1 else "observations"
        verb = "was" if missing_price_observations == 1 else "were"
        warnings.append(f"{missing_price_observations} price {label} {verb} missing or invalid and excluded.")
    if excluded_incomplete_ohlc:
        label = "observation" if excluded_incomplete_ohlc == 1 else "observations"
        verb = "was" if excluded_incomplete_ohlc == 1 else "were"
        warnings.append(f"{excluded_incomplete_ohlc} additional {label} with incomplete OHLC values {verb} excluded.")
    if missing_adjusted_observations:
        warnings.append(f"{missing_adjusted_observations} adjusted-price observations were unavailable.")

    coverage_status = "available"
    if len(frame) < 2:
        coverage_status = "insufficient"
    elif requested_start is not None and actual_start and actual_start > requested_start + timedelta(days=10):
        coverage_status = "partial"
        warnings.append("Available prices do not cover the full requested start date.")
    if len(frame) >= 2 and actual_end and actual_end < requested_end - timedelta(days=7):
        coverage_status = "partial"
        warnings.append("The latest available price is more than seven days older than the requested end date.")

    freshness_status = "unavailable"
    if actual_end:
        freshness_status = "fresh" if (requested_end - actual_end).days <= 7 else "stale"
    if coverage_status == "insufficient":
        warnings.append("At least two valid price observations are required for historical calculations.")

    metrics = dict(empty_metrics)
    if len(frame) >= 2:
        start_close = float(frame["Close"].iloc[0])
        end_close = float(frame["Close"].iloc[-1])
        elapsed_days = (frame["Date"].iloc[-1] - frame["Date"].iloc[0]).days
        price_return = (end_close / start_close - 1) * 100 if start_close > 0 else None
        metrics["price_return"] = _metric(
            price_return,
            "percent",
            "price_only_close",
            source,
            coverage_status,
            "Price-only closing values are unavailable.",
        )
        metrics["price_cagr"] = _metric(
            _cagr(start_close, end_close, elapsed_days),
            "percent_per_year",
            "price_only_close",
            source,
            coverage_status,
            "CAGR requires positive prices spanning at least 30 calendar days.",
        )
        metrics["annualized_volatility"] = _metric(
            _annualized_volatility(frame["Close"]),
            "percent_per_year",
            "price_only_close",
            source,
            coverage_status,
            "At least three valid price observations are required.",
        )
        metrics["maximum_drawdown"] = _metric(
            _max_drawdown(frame["Close"]),
            "percent",
            "price_only_close",
            source,
            coverage_status,
            "At least two valid price observations are required.",
        )

        adjusted = frame.dropna(subset=["Adj Close"])
        if len(adjusted) >= 2:
            adjusted_start = float(adjusted["Adj Close"].iloc[0])
            adjusted_end = float(adjusted["Adj Close"].iloc[-1])
            adjusted_days = (adjusted["Date"].iloc[-1] - adjusted["Date"].iloc[0]).days
            metrics["total_return"] = _metric(
                (adjusted_end / adjusted_start - 1) * 100 if adjusted_start > 0 else None,
                "percent",
                "dividend_adjusted_adj_close",
                source,
                coverage_status,
                "Adjusted closing values must be positive.",
            )
            metrics["total_return_cagr"] = _metric(
                _cagr(adjusted_start, adjusted_end, adjusted_days),
                "percent_per_year",
                "dividend_adjusted_adj_close",
                source,
                coverage_status,
                "Adjusted CAGR requires positive adjusted closes spanning at least 30 calendar days.",
            )
            metrics["total_return_annualized_volatility"] = _metric(
                _annualized_volatility(adjusted["Adj Close"]),
                "percent_per_year",
                "dividend_adjusted_adj_close",
                source,
                coverage_status,
                "At least three valid adjusted-price observations are required.",
            )
        else:
            reason = "Yahoo Finance did not provide sufficient Adj Close observations; dividend-adjusted total return is unavailable."
            for name in ("total_return", "total_return_cagr", "total_return_annualized_volatility"):
                metrics[name] = _metric(
                    None,
                    empty_metrics[name]["unit"],
                    "dividend_adjusted_adj_close",
                    source,
                    coverage_status,
                    reason,
                )
            warnings.append(reason)

    reporting_period = {
        "start_date": actual_start.isoformat() if actual_start else None,
        "end_date": actual_end.isoformat() if actual_end else None,
    }
    for name, item in metrics.items():
        item.update({
            "reporting_period": reporting_period,
            "freshness_status": freshness_status,
            "retrieved_at": retrieved_at,
            "calculation": calculation_methods[name],
        })

    actual_years = (
        (frame["Date"].iloc[-1] - frame["Date"].iloc[0]).days / _DAYS_PER_YEAR
        if len(frame) >= 2
        else None
    )
    return {
        "symbol": symbol,
        "source": source,
        "retrieved_at": retrieved_at,
        "requested_period": requested_period,
        "requested_timeframe": timeframe,
        "coverage": {
            "requested_start_date": requested_start.isoformat() if requested_start else None,
            "requested_end_date": requested_end.isoformat(),
            "actual_start_date": actual_start.isoformat() if actual_start else None,
            "actual_end_date": actual_end.isoformat() if actual_end else None,
            "actual_years": actual_years,
            "observation_count": len(frame),
            "missing_price_observations": missing_price_observations,
            "excluded_incomplete_ohlc_observations": excluded_incomplete_ohlc,
            "missing_adjusted_observations": missing_adjusted_observations,
            "coverage_status": coverage_status,
            "freshness_status": freshness_status,
            "missing_data_status": "none" if not warnings else "; ".join(warnings),
        },
        "metrics": metrics,
        "warnings": warnings,
    }
