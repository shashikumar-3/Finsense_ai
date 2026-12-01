"""FinRobot-style analyst orchestration for FinSense AI.

This module keeps the integration lightweight: it applies FinRobot's agent
pattern over the existing market/news/RAG document, then optionally asks an LLM
to turn the structured reasoning into a final user-facing answer.
"""

from __future__ import annotations

import json
import html
import os
import re
import sys
import time
from typing import Any
from pathlib import Path

import requests
from dotenv import load_dotenv


ROOT_ENV_PATH = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(ROOT_ENV_PATH)


def _safe_number(value: Any, digits: int = 2) -> str:
    try:
        if value is None:
            return "unknown"
        return str(round(float(value), digits))
    except (TypeError, ValueError):
        return "unknown"


def _clean_article_summary(value: Any, headline: str = "") -> str:
    text = html.unescape(str(value or ""))
    text = re.sub(r"<[^>]+>", " ", text)
    text = " ".join(text.split()).strip()
    if not text:
        return ""
    normalized_text = re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()
    normalized_headline = re.sub(r"[^a-z0-9]+", " ", str(headline or "").lower()).strip()
    if normalized_text == normalized_headline or (
        normalized_headline
        and normalized_text.startswith(normalized_headline)
        and len(normalized_text) <= len(normalized_headline) + 80
    ):
        return ""
    return text


def _number_or_none(value: Any) -> float | None:
    try:
        number = float(value)
        return number if number == number and abs(number) != float("inf") else None
    except (TypeError, ValueError):
        return None


_PERCENT_FRACTION_FIELDS = {
    "revenue_growth",
    "earnings_growth",
    "operating_margin",
    "profit_margin",
    "roe",
    "roa",
    "gross_margin",
    "quarterly_revenue_growth",
    "quarterly_earnings_growth",
    "payout_ratio",
}

_PERCENT_POINT_FIELDS = {"dividend_yield", "debt_to_equity", "debt_to_equity_ratio"}

_MULTIPLE_FIELDS = {
    "pe_ratio",
    "forward_pe",
    "price_to_book",
    "price_to_sales",
    "ev_to_ebitda",
    "ev_to_revenue",
    "peg_ratio",
    "interest_coverage",
    "current_ratio",
    "quick_ratio",
    "beta",
}

_CURRENCY_FIELDS = {
    "operating_cash_flow",
    "free_cash_flow",
    "market_cap",
    "enterprise_value",
    "revenue",
    "net_income",
    "total_debt",
    "total_cash",
}


def _format_percent_fraction(value: Any, digits: int = 1) -> str | None:
    number = _number_or_none(value)
    return None if number is None else f"{number * 100:.{digits}f}%"


def _format_percent_points(value: Any, digits: int = 1) -> str | None:
    number = _number_or_none(value)
    return None if number is None else f"{number:.{digits}f}%"


def _format_multiple(value: Any, digits: int = 1) -> str | None:
    number = _number_or_none(value)
    return None if number is None else f"{number:.{digits}f}x"


def _format_debt_to_equity(value: Any) -> str | None:
    number = _number_or_none(value)
    if number is None:
        return None
    # Yahoo Finance reports debtToEquity as a percentage: 96.86 means 0.9686x
    # shareholders' equity. Showing the raw number as a plain ratio would
    # overstate leverage by a factor of 100.
    return f"{number:.1f}% ({number / 100:.2f}x equity)"


def _format_currency_amount(value: Any, currency: Any = "INR") -> str | None:
    number = _number_or_none(value)
    if number is None:
        return None
    sign = "-" if number < 0 else ""
    magnitude = abs(number)
    if str(currency or "INR").upper() == "INR":
        if magnitude >= 1e12:
            return f"{sign}₹{magnitude / 1e12:.2f} lakh crore"
        if magnitude >= 1e7:
            return f"{sign}₹{magnitude / 1e7:,.0f} crore"
        if magnitude >= 1e5:
            return f"{sign}₹{magnitude / 1e5:.1f} lakh"
        return f"{sign}₹{magnitude:,.0f}"
    if magnitude >= 1e9:
        return f"{sign}{currency} {magnitude / 1e9:.2f}B"
    if magnitude >= 1e6:
        return f"{sign}{currency} {magnitude / 1e6:.2f}M"
    return f"{sign}{currency} {magnitude:,.0f}"


def _format_fundamental_metric(key: str, value: Any, currency: Any = "INR") -> str | None:
    if value is None:
        return None
    if key in _PERCENT_FRACTION_FIELDS:
        return _format_percent_fraction(value)
    if key in _PERCENT_POINT_FIELDS:
        if key in {"debt_to_equity", "debt_to_equity_ratio"}:
            return _format_debt_to_equity(value)
        return _format_percent_points(value)
    if key in _MULTIPLE_FIELDS:
        return _format_multiple(value)
    if key in _CURRENCY_FIELDS:
        return _format_currency_amount(value, currency)
    number = _number_or_none(value)
    return f"{number:.2f}".rstrip("0").rstrip(".") if number is not None else str(value)


def _fundamental_metric_notes(fundamentals: dict[str, Any]) -> dict[str, str]:
    """Explain available metrics with correct units and practical meaning.

    Ratio-style provider fields are fractions (0.115 = 11.5%), while Yahoo's
    debtToEquity and dividendYield are already percentage points. Missing
    values produce no note and are handled separately as explicit gaps.
    """
    currency = fundamentals.get("currency") or "INR"
    notes: dict[str, str] = {}

    revenue_growth = _number_or_none(fundamentals.get("revenue_growth"))
    if revenue_growth is not None:
        pct = revenue_growth * 100
        if pct >= 15:
            reading, effect = "favourable, with double-digit expansion", "This supports the fundamental score."
        elif pct >= 5:
            reading, effect = "moderately favourable", "This supports the fundamental score, though it is not strong enough on its own to offset weak technical evidence."
        elif pct >= 0:
            reading, effect = "soft, with growth barely positive", "This limits how much the fundamentals can lift the overall view."
        else:
            reading, effect = "concerning, because revenue is contracting", "This weighs on the fundamental score."
        notes["revenue_growth"] = (
            f"Revenue growth: {pct:.1f}% — {reading}. It measures how quickly the core top line is expanding before margins and one-offs. {effect}"
        )

    earnings_growth = _number_or_none(fundamentals.get("earnings_growth"))
    if earnings_growth is not None:
        pct = earnings_growth * 100
        if pct >= 15:
            reading, effect = "favourable", "This supports the fundamental score, although a low prior-year base can exaggerate the rate."
        elif pct >= 5:
            reading, effect = "moderately positive", "It helps the fundamental score but should be checked against margins and cash flow."
        elif pct >= 0:
            reading, effect = "weak", "It gives little support to the fundamental view."
        else:
            reading, effect = "concerning, because profit is falling", "It weighs on the fundamental score."
        notes["earnings_growth"] = (
            f"Earnings growth: {pct:.1f}% — {reading}. It measures whether profit is growing and can be distorted by a low prior-year base. {effect}"
        )

    operating_margin = _number_or_none(fundamentals.get("operating_margin"))
    if operating_margin is not None:
        pct = operating_margin * 100
        if pct >= 20:
            reading, effect = "strong", "This is a positive for the fundamental score."
        elif pct >= 10:
            reading, effect = "adequate", "It supports the fundamental score without providing a large buffer."
        elif pct >= 0:
            reading, effect = "thin, just below the 10% healthy reference used here", "Thin margins leave less room if input costs or selling prices move against the company."
        else:
            reading, effect = "negative", "This is a material concern for the fundamental view."
        notes["operating_margin"] = (
            f"Operating margin: {pct:.1f}% — {reading}. It measures how much operating profit the company keeps from each rupee of sales and reflects pricing power and cost control. {effect}"
        )

    profit_margin = _number_or_none(fundamentals.get("profit_margin"))
    if profit_margin is not None:
        pct = profit_margin * 100
        if pct >= 10:
            reading, effect = "healthy", "It supports the fundamental score."
        elif pct >= 3:
            reading, effect = "thin", "It leaves limited room for error after interest and tax."
        else:
            reading, effect = "very thin or negative", "It is a concern for earnings quality."
        notes["profit_margin"] = (
            f"Net profit margin: {pct:.1f}% — {reading}. It measures how much profit remains after all costs, interest, and tax. {effect}"
        )

    roe = _number_or_none(fundamentals.get("roe"))
    if roe is not None:
        pct = roe * 100
        if pct >= 20:
            reading, effect = "strong", "It supports the fundamental score."
        elif pct >= 12:
            reading, effect = "healthy", "It supports the fundamental score."
        elif pct >= 0:
            reading, effect = "modest and just below the 12% healthy reference used here", "It gives only mild support to the fundamental view."
        else:
            reading, effect = "negative, meaning the company is not earning a positive return on shareholder capital", "It weighs on the fundamental score."
        notes["roe"] = (
            f"ROE: {pct:.1f}% — {reading}. It measures profit generated on shareholders' equity, though high debt can flatter the ratio. {effect}"
        )

    debt_to_equity = _number_or_none(fundamentals.get("debt_to_equity"))
    if debt_to_equity is not None:
        ratio = debt_to_equity / 100
        if debt_to_equity <= 50:
            reading, effect = "conservative", "It supports the fundamental score."
        elif debt_to_equity <= 100:
            reading, effect = "moderate but close to one times equity", "It is a constraint rather than an immediate red flag; leverage raises sensitivity to interest rates and a downturn."
        elif debt_to_equity <= 200:
            reading, effect = "elevated", "It is a meaningful risk for the overall view."
        else:
            reading, effect = "high", "It is a major risk for the overall view."
        notes["debt_to_equity"] = (
            f"Debt/equity: {_format_debt_to_equity(debt_to_equity)} — {reading}. "
            f"It measures borrowings relative to shareholders' equity; the provider reports it as a percentage, so "
            f"{debt_to_equity:.1f}% equals about {ratio:.2f}x equity, not {debt_to_equity:.1f} times equity. {effect}"
        )

    pe_ratio = _number_or_none(fundamentals.get("pe_ratio"))
    if pe_ratio is not None and pe_ratio > 0:
        if pe_ratio < 12:
            reading = "low relative to a broad 15–25x reference, although cyclical companies can look cheap before earnings fall"
        elif pe_ratio < 20:
            reading = "moderate"
        elif pe_ratio < 30:
            reading = "somewhat elevated"
        else:
            reading = "high and dependent on strong earnings growth to be justified"
        notes["pe_ratio"] = (
            f"Trailing P/E: {pe_ratio:.1f}x — {reading}. It measures how many rupees investors pay for each rupee of trailing earnings; "
            "it is valuation context, not proof of business quality, and it changes how much margin of safety the fundamental view has."
        )

    interest_coverage = _number_or_none(fundamentals.get("interest_coverage"))
    if interest_coverage is not None:
        if interest_coverage >= 8:
            reading = "comfortable"
        elif interest_coverage >= 3:
            reading = "adequate"
        elif interest_coverage >= 1:
            reading = "tight"
        else:
            reading = "insufficient to cover interest comfortably"
        notes["interest_coverage"] = (
            f"Interest coverage: {interest_coverage:.1f}x — {reading}. It measures how easily operating profit covers interest expense, "
            "so it directly affects how much risk the debt creates."
        )

    operating_cash_flow = _number_or_none(fundamentals.get("operating_cash_flow"))
    free_cash_flow = _number_or_none(fundamentals.get("free_cash_flow"))
    if operating_cash_flow is not None and free_cash_flow is not None:
        notes["cash_generation"] = (
            f"Cash generation: operating cash flow {_format_currency_amount(operating_cash_flow, currency)} and "
            f"free cash flow {_format_currency_amount(free_cash_flow, currency)} — positive operating cash flow supports the quality "
            "of reported earnings, while free cash flow shows what remains after capital spending."
        )

    current_ratio = _number_or_none(fundamentals.get("current_ratio"))
    if current_ratio is not None:
        if current_ratio >= 1.5:
            reading = "comfortable"
        elif current_ratio >= 1:
            reading = "adequate"
        else:
            reading = "below 1, meaning short-term liabilities exceed current assets"
        notes["current_ratio"] = (
            f"Current ratio: {current_ratio:.2f}x — {reading}. It measures short-term liquidity; "
            "a reading below 1 is a liquidity constraint, not automatically a solvency event."
        )

    return notes


def _fundamental_gaps(fundamentals: dict[str, Any]) -> list[str]:
    gaps: list[str] = []
    for key, label in (
        ("revenue_growth", "Revenue growth"),
        ("earnings_growth", "Earnings growth"),
        ("operating_margin", "Operating margin"),
        ("roe", "ROE"),
        ("debt_to_equity", "Debt/equity"),
        ("interest_coverage", "Interest coverage"),
        ("pe_ratio", "Trailing P/E"),
    ):
        if fundamentals.get(key) is None:
            gaps.append(f"{label} is unavailable from the provider and is not treated as zero or neutral.")
    return gaps


def _news_sentiment_from_component(news_component: dict[str, Any]) -> str | None:
    values = news_component.get("values") or {}
    for key in ("overall_sentiment", "sentiment"):
        value = values.get(key)
        if value not in (None, ""):
            return str(value).strip().capitalize()
    for evidence in news_component.get("evidence") or []:
        match = re.search(r"(?:Current|Historical) sentiment:\s*([A-Za-z]+)", str(evidence))
        if match:
            return match.group(1).capitalize()
    return None


def _technical_notes(technical: dict[str, Any], market_facts: dict[str, Any]) -> list[str]:
    notes: list[str] = []
    price = _number_or_none(market_facts.get("price") or technical.get("close"))
    trend = technical.get("trend") or market_facts.get("trend") or "Unknown"

    if price is not None:
        comparisons = []
        for label, key in (("20-day average", "sma_20"), ("50-day average", "sma_50"), ("200-day average", "sma_200")):
            moving_average = _number_or_none(technical.get(key))
            if moving_average is not None:
                position = "below" if price < moving_average else "above"
                comparisons.append(f"{position} the {label} ({moving_average:.2f})")
        if comparisons:
            notes.append(
                f"Trend: {trend} — the price at {price:.2f} is {'; '.join(comparisons)}. "
                "This describes price structure, not a forecast."
            )
        else:
            notes.append(f"Trend: {trend} — moving-average references were unavailable, so the trend label is the main signal.")
    else:
        notes.append(f"Trend: {trend} — the current price was unavailable, so price-versus-average checks could not be completed.")

    rsi = _number_or_none(technical.get("rsi"))
    if rsi is not None:
        if rsi < 30:
            reading = "oversold, which can precede a bounce but can also stay oversold in a continuing decline"
        elif rsi < 50:
            reading = "below the mid-point, indicating weak momentum"
        elif rsi <= 70:
            reading = "above the mid-point, indicating positive momentum"
        else:
            reading = "overbought, meaning momentum is stretched"
        notes.append(f"RSI: {rsi:.1f} — {reading}. RSI measures recent momentum; one reading alone is not a trading signal.")

    macd = technical.get("macd") or {}
    histogram = _number_or_none(macd.get("histogram"))
    if histogram is not None:
        reading = "negative momentum, meaning the faster average is below the slower one" if histogram < 0 else "positive momentum"
        notes.append(f"MACD histogram: {histogram:+.2f} — {reading}. A single histogram reading needs price confirmation.")

    returns = []
    for label, key in (("1 month", "return_1m_percent"), ("3 months", "return_3m_percent"), ("6 months", "return_6m_percent")):
        value = _number_or_none(technical.get(key))
        if value is not None:
            returns.append(f"{label} {value:+.1f}%")
    if returns:
        notes.append(
            f"Observed returns: {', '.join(returns)}. Comparing horizons shows whether the move is a short-term wobble or a persistent trend."
        )

    support = _number_or_none(technical.get("support_60_session"))
    resistance = _number_or_none(technical.get("resistance_60_session"))
    if support is not None or resistance is not None:
        parts = []
        if support is not None:
            parts.append(f"support near {support:.2f}")
        if resistance is not None:
            parts.append(f"resistance near {resistance:.2f}")
        notes.append(
            f"Reference levels: {' and '.join(parts)} from the last 60 sessions. These are calculated zones, not guaranteed turning points."
        )

    volume = _number_or_none(technical.get("volume"))
    volume_average = _number_or_none(technical.get("volume_average"))
    if volume is not None and volume_average is not None and volume_average > 0:
        ratio = volume / volume_average
        confirmation = "supports" if ratio >= 1.2 else "does not clearly confirm" if ratio >= 0.9 else "does not confirm"
        notes.append(
            f"Volume: {volume:,.0f} versus a 20-session average of {volume_average:,.0f} ({ratio:.2f}x). "
            f"Participation is {'above' if ratio >= 1.1 else 'below' if ratio <= 0.9 else 'near'} its recent norm and {confirmation} the price move."
        )

    return notes


def _news_hype_notes(context: dict[str, Any]) -> list[str]:
    notes: list[str] = []
    status = context.get("news_status") or "unavailable"
    sentiment = context.get("news_sentiment")
    headlines = [item for item in (context.get("top_headlines") or []) if isinstance(item, dict) and item.get("headline")]

    if status == "current":
        if sentiment:
            notes.append(
                f"Current news sentiment: {sentiment}. This reflects the retrieved headlines only and is not proof of a durable catalyst."
            )
        else:
            notes.append(
                "Current news articles were retrieved but no directional sentiment was available; treat the news as context, not as a driver."
            )
        if len(headlines) == 1:
            notes.append("News coverage is thin: only one validated article was available, so a single headline should not dominate the overall view.")
        elif not headlines:
            notes.append("No validated current headline content was available, even though the provider reported current coverage.")
        else:
            notes.append(f"News coverage contains {len(headlines)} validated articles; repeated or thin coverage can overstate how important a story is.")
    elif status == "historical":
        notes.append("Only historical news was available. It is not treated as current evidence for the outlook.")
    else:
        notes.append("Current news sentiment is unavailable. This reduces confidence and is not treated as neutral or zero.")

    hype_score = _number_or_none(context.get("hype_score"))
    category = context.get("hype_category")
    if hype_score is not None:
        label = category or "unclassified"
        attention = (
            "Elevated attention can amplify moves in either direction."
            if hype_score >= 65
            else "Ordinary attention means the current move is not being driven by a crowded speculative surge."
        )
        notes.append(
            f"Hype: {hype_score:.1f}/100 ({label}) — hype is an attention heuristic built from price, volume, and news-frequency signals, "
            f"not a sentiment score or a valuation. {attention}"
        )
    elif category:
        notes.append(f"Hype: classification {category}, but no numerical score was available; do not treat it as a measured value.")
    else:
        notes.append("Hype is unavailable because the attention signals were insufficient; it is not treated as neutral.")

    return notes


def _interaction_notes(
    components: dict[str, Any],
    market_facts: dict[str, Any],
    fundamentals: dict[str, Any],
    news_status: str,
    news_sentiment: str | None,
    result: dict[str, Any],
    forecast: dict[str, Any] | None,
) -> list[str]:
    notes: list[str] = []
    fundamental_score = _component_score(components, "fundamentals")
    technical_score = _component_score(components, "technical")
    news_score = _component_score(components, "news")
    hype_score = _component_score(components, "hype")
    trend = market_facts.get("trend") or "Unknown"
    classification = (result.get("comparison") or {}).get("classification")

    if fundamental_score is not None and technical_score is not None:
        if fundamental_score >= 65 and technical_score < 45:
            notes.append(
                f"The business evidence is stronger than the price trend: fundamentals score {fundamental_score:.1f}/100 while "
                f"technicals score {technical_score:.1f}/100 and the recorded trend is {trend}. That is consistent with a market "
                "pricing in cyclical or near-term pressure even though the reported business evidence is not weak."
            )
        elif technical_score >= 65 and fundamental_score < 45:
            notes.append(
                f"Price momentum is stronger than the business evidence: technicals score {technical_score:.1f}/100 while "
                f"fundamentals score {fundamental_score:.1f}/100. This can reflect expectations of an improvement not yet visible "
                "in reported figures; it is not fundamental confirmation."
            )
        elif fundamental_score >= 55 and technical_score < 50:
            notes.append(
                f"Fundamentals ({fundamental_score:.1f}/100) are more supportive than technicals ({technical_score:.1f}/100), "
                "so the combined view is mixed rather than uniformly bullish or bearish."
            )
        elif technical_score >= 60 and fundamental_score < 50:
            notes.append(
                f"Technicals ({technical_score:.1f}/100) are more supportive than fundamentals ({fundamental_score:.1f}/100), "
                "so the price trend is not confirmed by business quality."
            )
        else:
            notes.append(
                f"Fundamentals ({fundamental_score:.1f}/100) and technicals ({technical_score:.1f}/100) point broadly in the "
                "same direction, which makes the combined reading more consistent."
            )

    if news_sentiment and fundamental_score is not None:
        sentiment = news_sentiment.lower()
        if sentiment == "positive" and fundamental_score < 55:
            notes.append(
                "Positive news sentiment is not supported by a similarly strong fundamental score, so the news may be a temporary "
                "catalyst rather than evidence of a durable re-rating."
            )
        if sentiment == "negative" and fundamental_score >= 60:
            notes.append(
                "Negative news sentiment sits alongside relatively stronger fundamentals; that can reflect a temporary event or "
                "expectations, but it still raises near-term uncertainty."
            )

    if news_status in {"unavailable", "historical"}:
        notes.append(
            "News evidence is unavailable or historical, so the combined view has lower confidence and news should not be read as neutral."
        )

    if hype_score is not None and fundamental_score is not None:
        if hype_score >= 65 and fundamental_score < 50:
            notes.append(
                f"Attention ({hype_score:.1f}/100) exceeds demonstrated business strength ({fundamental_score:.1f}/100). "
                "That is a hype-versus-reality warning, not evidence that the stock must fall."
            )
        elif hype_score < 45 and fundamental_score >= 60:
            notes.append(
                f"Business strength ({fundamental_score:.1f}/100) is higher than market attention ({hype_score:.1f}/100), "
                "which suggests the stock is not currently crowded by speculative interest."
            )

    pe_ratio = _number_or_none(fundamentals.get("pe_ratio"))
    if pe_ratio is not None and pe_ratio >= 30 and fundamental_score is not None and fundamental_score < 60:
        notes.append(
            f"The trailing P/E of {pe_ratio:.1f}x is elevated while the fundamental score is only {fundamental_score:.1f}/100, "
            "so valuation leaves less margin for disappointment."
        )

    debt_to_equity = _number_or_none(fundamentals.get("debt_to_equity"))
    if debt_to_equity is not None and debt_to_equity > 100:
        notes.append(
            f"Debt/equity of {_format_debt_to_equity(debt_to_equity)} is above one times equity, which adds balance-sheet "
            "sensitivity to the overall assessment."
        )

    revenue_growth = _number_or_none(fundamentals.get("revenue_growth"))
    earnings_growth = _number_or_none(fundamentals.get("earnings_growth"))
    improving = (revenue_growth is not None and revenue_growth > 0) or (earnings_growth is not None and earnings_growth > 0)
    if trend.lower() == "bearish" and improving:
        notes.append(
            "Revenue and/or earnings are still growing while the price trend is bearish. That can reflect valuation, cyclical "
            "expectations, or a market focus on future risks; it does not by itself prove the business is deteriorating."
        )

    if forecast and forecast.get("base_change") is not None:
        change = forecast["base_change"]
        direction = "negative" if change < 0 else "positive" if change > 0 else "flat"
        notes.append(
            f"The weighted scenario signal is {direction} ({change:+.2f}% base change), and it follows directly from the "
            "component scores rather than from a separate price model."
        )

    if classification:
        notes.append(f"Deterministic classification: {classification}.")

    if not notes:
        notes.append(
            "The available components do not point strongly in one direction; the assessment remains mixed, and missing evidence "
            "is treated as a limitation rather than as neutral."
        )
    return notes


_WORD_NUMBERS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
    "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
}


def _intent_profile(query: str) -> dict[str, Any]:
    """Classify only the response shape; evidence is always supplied separately."""
    text = " ".join(str(query or "").lower().split())
    horizon_match = re.search(
        r"\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*[-\s]?\s*"
        r"(day|days|week|weeks|month|months|year|years)\b",
        text,
    )
    horizon = None
    if horizon_match:
        raw_number = horizon_match.group(1)
        number = _WORD_NUMBERS.get(raw_number, raw_number)
        unit = horizon_match.group(2).rstrip("s")
        if str(number) != "1":
            unit = f"{unit}s"
        horizon = f"{number} {unit}"
    return {
        "horizon": horizon,
        "forecast": bool(
            re.search(
                r"\b(forecast|predict(?:ed|ion)?|outlook|price target|could .*price|price .*after|rise or fall)\b",
                text,
            )
            or horizon_match
        ),
        "comparison": bool(re.search(r"\b(compare|versus|vs\.?|against)\b", text)),
        "bearish_case": bool(re.search(r"\b(bearish|bear)\b|\bdownside\b", text)),
        "fundamentals": bool(re.search(r"\b(fundamental\w*|revenue|profit|margin|debt|cash flow|valuation|p/e|pe ratio|quarterly|result)\b", text)),
        "technicals": bool(re.search(r"\b(technical\w*|rsi|macd|moving average|sma|ema|support|resistance|trend|bearish|bullish)\b", text)),
        "news": bool(re.search(r"\b(news|headline|article|sentiment|hype|catalyst)\b", text)),
        "risks": bool(re.search(r"\b(risk\w*|downside|concern\w*|why .*fall|bearish)\b", text)),
        "macro": bool(re.search(r"\b(crude|inflation|interest rate|repo rate|currency|rupee|macro|sector)\b", text)),
    }


def _component_score(components: dict[str, Any], key: str) -> float | None:
    return _number_or_none((components.get(key) or {}).get("score"))


def _forecast_scenarios(price: float | None, components: dict[str, Any], market: dict[str, Any], horizon: str | None) -> dict[str, Any] | None:
    """Create transparent sensitivity ranges from recorded component scores.

    This intentionally is not a calibrated price model. It only produces ranges
    when at least two independently available components and a current price exist.
    The returned dictionary exposes every intermediate value so the reasoning
    engine and the user-facing explanation can show reproducible arithmetic
    rather than an unexplained target price.
    """
    if price is None or price <= 0:
        return None
    weights = {"fundamentals": 0.35, "technical": 0.30, "news": 0.20, "hype": 0.15}
    available = [(key, _component_score(components, key), weight) for key, weight in weights.items()]
    available = [(key, score, weight) for key, score, weight in available if score is not None]
    if len(available) < 2:
        return None
    weight_total = sum(weight for _, _, weight in available)
    signal = sum((score - 50.0) * weight for _, score, weight in available) / weight_total
    observed_3m = _number_or_none(market.get("return_3m_percent"))
    horizon_scale = 1.0
    horizon_match = re.match(r"\s*(\d+)\s*(day|days|week|weeks|month|months|year|years)", str(horizon or ""), re.I)
    if horizon_match:
        amount = float(horizon_match.group(1))
        unit = horizon_match.group(2).lower()
        days = amount * (7 if unit.startswith("week") else 30 if unit.startswith("month") else 365 if unit.startswith("year") else 1)
        horizon_scale = max(0.15, min(2.0, days / 180.0))
    # The small history adjustment is capped so one volatile period cannot dominate.
    history_adjustment = max(-4.0, min(4.0, (observed_3m or 0.0) * 0.15))
    base_change = max(-15.0, min(15.0, (signal * 0.30 + history_adjustment) * horizon_scale))
    spread = (8.0 + min(7.0, abs(observed_3m or 0.0) * 0.15)) * horizon_scale

    contributions = [
        {
            "component": key,
            "score": round(score, 2),
            "weight": round(weight, 2),
            "effective_weight": round(weight / weight_total, 3),
            "signal_points": round((score - 50.0) * weight / weight_total, 2),
        }
        for key, score, weight in available
    ]

    def scenario(name: str, change: float) -> dict[str, Any]:
        projected = price * (1 + change / 100)
        return {"name": name, "change_percent": round(change, 2), "price": round(projected, 2)}

    calculation = (
        f"Available components: {', '.join(key for key, _, _ in available)}. "
        f"Weighted signal = sum((score - 50) x weight) / sum(weight) = {signal:.2f}. "
        f"Base change = (signal x 0.30 + history adjustment {history_adjustment:+.2f}) x horizon scale {horizon_scale:.2f} "
        f"= {base_change:+.2f}%, bounded to ±15%. "
        f"Scenario spread = 8% plus a capped volatility term = {spread:.2f}%. "
        f"Projected price = current price x (1 + change% / 100)."
    )

    return {
        "horizon": horizon or "requested horizon",
        "coverage": [key for key, _, _ in available],
        "weights": {key: weight for key, _, weight in available},
        "signal": round(signal, 2),
        "contributions": contributions,
        "observed_3m_return_percent": observed_3m,
        "history_adjustment": round(history_adjustment, 2),
        "horizon_scale": round(horizon_scale, 2),
        "base_change": round(base_change, 2),
        "spread": round(spread, 2),
        "scenarios": [
            scenario("Bearish", base_change - spread),
            scenario("Base", base_change),
            scenario("Bullish", base_change + spread),
        ],
        "calculation": calculation,
        "method": "A bounded heuristic sensitivity based on available component scores plus a capped observed three-month return adjustment; it is not a statistically calibrated forecast.",
    }


def build_agent_context(document: dict[str, Any], query: str) -> dict[str, Any]:
    raw_query = str(query or '').strip()
    latest_marker = 'Latest user question:'
    latest_query = raw_query.split(latest_marker, 1)[1].strip() if latest_marker in raw_query else raw_query
    if document.get("type") == "strength":
        result = document.get("strength") or {}
        components = result.get("components") or {}
        technical = components.get("technical") or {}
        news = components.get("news") or {}
        articles = (news.get("values") or {}).get("articles") or []
        news_status = (news.get("values") or {}).get("status") or "unavailable"
        technical_values = technical.get("values") or {}
        market_facts = {
            "symbol": document.get("symbol"),
            "price": technical_values.get("price") or technical_values.get("close"),
            "timestamp": technical_values.get("date") or technical_values.get("retrieved_at"),
            "trend": technical_values.get("trend"),
            "rsi": technical_values.get("rsi"),
            "sma_20": technical_values.get("sma_20"),
            "sma_50": technical_values.get("sma_50"),
            "sma_200": technical_values.get("sma_200"),
            "macd": technical_values.get("macd"),
            "volume": technical_values.get("volume"),
            "volume_average": technical_values.get("volume_average"),
            "return_1m_percent": technical_values.get("return_1m_percent"),
            "return_3m_percent": technical_values.get("return_3m_percent"),
            "return_6m_percent": technical_values.get("return_6m_percent"),
            "support_60_session": technical_values.get("support_60_session"),
            "resistance_60_session": technical_values.get("resistance_60_session"),
        }
        fundamentals = (components.get("fundamentals") or {}).get("values") or {}
        intent = _intent_profile(latest_query)
        news_sentiment = _news_sentiment_from_component(news)
        hype_category = (components.get("hype") or {}).get("category")
        hype_score = _component_score(components, "hype")
        forecast = _forecast_scenarios(
            _number_or_none(market_facts.get("price")), components, market_facts, intent.get("horizon")
        )
        fundamental_notes_map = _fundamental_metric_notes(fundamentals)
        fundamental_notes = [
            fundamental_notes_map[key]
            for key in (
                "revenue_growth",
                "earnings_growth",
                "operating_margin",
                "profit_margin",
                "roe",
                "debt_to_equity",
                "pe_ratio",
                "interest_coverage",
                "cash_generation",
                "current_ratio",
            )
            if key in fundamental_notes_map
        ]
        fundamental_gaps = _fundamental_gaps(fundamentals)
        technical_notes = _technical_notes(technical_values, market_facts)
        news_hype_notes = _news_hype_notes({
            "news_status": news_status,
            "news_sentiment": news_sentiment,
            "top_headlines": articles,
            "hype_score": hype_score,
            "hype_category": hype_category,
        })
        interaction_notes = _interaction_notes(
            components, market_facts, fundamentals, news_status, news_sentiment, result, forecast
        )
        comparison_strength = document.get("comparison_strength") or {}
        comparison_components = comparison_strength.get("components") or {}
        comparison_technical = (comparison_components.get("technical") or {}).get("values") or {}
        comparison_fundamentals = (comparison_components.get("fundamentals") or {}).get("values") or {}
        return {
            "query": latest_query,
            "intent": intent,
            "conversation_context": raw_query if raw_query != latest_query else None,
            "data_cot": [
                f"Stock: {document.get('symbol')}",
                f"Overall deterministic status: {result.get('status')}",
                f"Overall score: {(result.get('overall') or {}).get('score')}",
                f"Price: {_safe_number(market_facts.get('price'))}",
                f"Trend: {market_facts.get('trend') or 'Unknown'}",
                f"RSI: {_safe_number(market_facts.get('rsi'))}",
                f"Observed 1-month return (%): {_safe_number(market_facts.get('return_1m_percent'))}",
                f"Observed 3-month return (%): {_safe_number(market_facts.get('return_3m_percent'))}",
                f"Observed 6-month return (%): {_safe_number(market_facts.get('return_6m_percent'))}",
                f"Calculated 60-session support: {_safe_number(market_facts.get('support_60_session'))}",
                f"Calculated 60-session resistance: {_safe_number(market_facts.get('resistance_60_session'))}",
                f"Fundamental source: {fundamentals.get('data_source') or 'Unavailable'}",
                f"Fundamental period: {fundamentals.get('period') or 'Unavailable'}",
                f"Fundamental component: {json.dumps(components.get('fundamentals') or {}, ensure_ascii=False)}",
                f"Technical component: {json.dumps(components.get('technical') or {}, ensure_ascii=False)}",
                f"News status: {news_status}",
                f"Current news sentiment: {news_sentiment or 'unavailable'}",
                f"News component: {json.dumps(news, ensure_ascii=False)}",
                f"Hype component: {json.dumps(components.get('hype') or {}, ensure_ascii=False)}",
                f"Hype label: {hype_category or 'Unavailable'}",
                f"Hype score: {hype_score if hype_score is not None else 'unavailable'}",
                f"Recent event risk: {json.dumps(result.get('event_risk') or {}, ensure_ascii=False)}",
                f"Comparison stock: {comparison_strength.get('symbol') or 'None'}",
                f"Comparison overall score: {(comparison_strength.get('overall') or {}).get('score')}",
            ],
            "concept_cot": [
                "Explain the deterministic component results; do not recalculate or invent scores.",
                "Historical or unavailable news must not be described as current evidence.",
                "Hype is an attention heuristic, not sentiment; never present an unavailable hype score as a measured value.",
                "Do not provide guaranteed returns or personalized buy/sell instructions.",
            ],
            "thesis_cot": result.get("limitations") or [],
            "market_facts": market_facts,
            "strength_components": components,
            "strength_comparison": result.get("comparison") or {},
            "fundamental_facts": fundamentals,
            "fundamental_notes": fundamental_notes,
            "fundamental_gaps": fundamental_gaps,
            "technical_notes": technical_notes,
            "news_hype_notes": news_hype_notes,
            "interaction_notes": interaction_notes,
            "news_sentiment": news_sentiment,
            "news_status": news_status,
            "hype_category": hype_category,
            "hype_score": hype_score,
            "forecast_scenarios": forecast,
            "comparison_facts": {
                "symbol": comparison_strength.get("symbol"),
                "overall_score": (comparison_strength.get("overall") or {}).get("score"),
                "fundamental_score": _component_score(comparison_components, "fundamentals"),
                "technical_score": _component_score(comparison_components, "technical"),
                "news_score": _component_score(comparison_components, "news"),
                "hype_score": _component_score(comparison_components, "hype"),
                "price": comparison_technical.get("price") or comparison_technical.get("close"),
                "trend": comparison_technical.get("trend"),
                "revenue_growth": comparison_fundamentals.get("revenue_growth"),
                "debt_to_equity": comparison_fundamentals.get("debt_to_equity"),
                "pe_ratio": comparison_fundamentals.get("pe_ratio"),
            } if comparison_strength else None,
            "top_headlines": [
                {**article, "news_status": news_status}
                for article in articles[:5]
                if isinstance(article, dict)
            ],
            "event_risk": result.get("event_risk") or {},
        }

    if document.get("type") == "portfolio":
        facts = document.get("facts") or {}
        computed = facts.get("computed") or {}
        risk = facts.get("risk") or {}
        return {
            "query": latest_query,
            "conversation_context": raw_query if raw_query != latest_query else None,
            "data_cot": [
                f"Portfolio: {facts.get('portfolio', {}).get('name') or 'Unnamed portfolio'}",
                f"Base currency: {facts.get('portfolio', {}).get('baseCurrency') or 'Unavailable'}",
                f"Verified ledger holdings: {json.dumps(facts.get('ledger') or [], ensure_ascii=False)}",
                f"Computed portfolio summary: {json.dumps(computed, ensure_ascii=False)}",
                f"Computed historical risk: {json.dumps(risk, ensure_ascii=False)}",
            ],
            "concept_cot": [
                "Treat all supplied ledger values and computed metrics as authoritative inputs; do not recalculate or invent missing values.",
                "Explain concentration as an exposure observation, not a prediction or personalized recommendation.",
                "If a metric is unavailable, say it is unavailable and explain the supplied limitation.",
            ],
            "thesis_cot": [
                "Separate verified facts, computed analysis, and AI interpretation.",
                "Do not provide guaranteed returns, personalized financial advice, or unsupported buy/sell instructions.",
                "Use cautious, educational decision-support language.",
            ],
            "top_headlines": [],
        }

    market = document.get("market") or {}
    news = document.get("news") or {}
    analysis = document.get("analysis") or {}
    raw_headlines = news.get("top_headlines") or []
    raw_articles = news.get("articles") or []
    article_lookup = {
        str(item.get("headline") or "").strip().lower(): item
        for item in raw_articles
        if isinstance(item, dict) and item.get("headline")
    }
    headlines = []
    for item in (raw_headlines or raw_articles):
        if not isinstance(item, dict) or not item.get("headline"):
            continue
        richer = article_lookup.get(str(item.get("headline")).strip().lower(), {})
        headlines.append({
            **richer,
            **item,
            "summary": item.get("summary") or richer.get("summary"),
            "url": item.get("url") or richer.get("url"),
            "source": item.get("source") or richer.get("source"),
            "published_date": item.get("published_date") or richer.get("published_date"),
        })
    freshness = news.get("freshness") or {}
    if news.get("is_current") is True or freshness.get("status") == "current":
        news_status = "current"
    elif news.get("is_valid") and (
        news.get("historical_only")
        or news.get("is_current") is False
        or freshness.get("status") == "historical"
        or news.get("freshness_status") == "stale"
    ):
        news_status = "historical"
    else:
        news_status = "unavailable"

    if news_status == "current":
        sentiment_label = f"Current news sentiment: {news.get('overall_sentiment') or 'Unknown'}"
        news_summary = analysis.get("news_summary") or "Current news summary unavailable."
    elif news_status == "historical":
        sentiment_label = f"Historical news sentiment (not current): {news.get('overall_sentiment') or 'Unknown'}"
        news_summary = analysis.get("news_summary") or "Historical news summary unavailable."
        news_summary = f"Historical context only; do not treat as current: {news_summary}"
    else:
        sentiment_label = "Current news sentiment: unavailable"
        news_summary = "Current news is unavailable; do not infer sentiment or catalysts."

    data_cot = [
        f"Stock: {document.get('symbol')}",
        f"Company: {document.get('company_name')}",
        f"Market validity: {bool(market.get('is_valid'))}",
        f"Price: {_safe_number(market.get('price'))}",
        f"Trend: {market.get('trend') or 'Unknown'}",
        f"RSI: {_safe_number(market.get('rsi'))}",
        f"News status: {news_status}",
        f"News validity: {bool(news.get('is_valid'))}",
        sentiment_label,
        f"Hype label: {news.get('hype_label') or 'Unknown'}",
    ]

    concept_cot = [
        analysis.get("recommendation") or "Recommendation unavailable.",
        analysis.get("market_summary") or "Market summary unavailable.",
        news_summary,
    ]

    thesis_cot = [
        "Use the evidence to explain the setup, risks, and next checks.",
        "Do not provide guaranteed returns or personalized financial advice.",
        "Prefer cautious, decision-support language.",
    ]

    return {
        "query": latest_query,
        "conversation_context": raw_query if raw_query != latest_query else None,
        "market_facts": {
            "symbol": document.get("symbol"),
            "price": market.get("price"),
            "previous_close": market.get("previous_close"),
            "timestamp": market.get("timestamp") or market.get("technical_snapshot_date"),
            "rsi": market.get("rsi"),
            "trend": market.get("trend"),
            "sma_20": market.get("sma_20"),
            "sma_50": market.get("sma_50"),
            "sma_200": market.get("sma_200"),
            "ema_20": market.get("ema_20"),
            "macd": market.get("macd"),
            "volume": market.get("volume"),
            "volume_average": market.get("volume_average"),
        },
        "data_cot": data_cot,
        "concept_cot": concept_cot,
        "thesis_cot": thesis_cot,
        "top_headlines": [
            {
                "headline": item.get("headline"),
                "source": item.get("source"),
                "sentiment": item.get("sentiment"),
                "published_date": item.get("published_date"),
                "summary": item.get("summary"),
                "url": item.get("url"),
                "news_status": news_status,
            }
            for item in headlines[:5]
        ],
    }


def _build_prompt(context: dict[str, Any]) -> str:
    interpretation_block: list[str] = []
    if context.get("fundamental_notes"):
        interpretation_block += ["Metric interpretation notes (already unit-normalized):"]
        interpretation_block += [f"- {item}" for item in context["fundamental_notes"]]
        interpretation_block.append("")
    if context.get("fundamental_gaps"):
        interpretation_block += ["Fundamental data gaps:"]
        interpretation_block += [f"- {item}" for item in context["fundamental_gaps"]]
        interpretation_block.append("")
    if context.get("technical_notes"):
        interpretation_block += ["Technical interpretation notes:"]
        interpretation_block += [f"- {item}" for item in context["technical_notes"]]
        interpretation_block.append("")
    if context.get("news_hype_notes"):
        interpretation_block += ["News and hype interpretation notes:"]
        interpretation_block += [f"- {item}" for item in context["news_hype_notes"]]
        interpretation_block.append("")
    if context.get("interaction_notes"):
        interpretation_block += ["Cross-factor interpretation notes:"]
        interpretation_block += [f"- {item}" for item in context["interaction_notes"]]
        interpretation_block.append("")

    return "\n".join(
        [
            "You are FinSense AI, a supervised financial decision-intelligence analyst.",
            "Use this FinRobot-style reasoning stack to answer the user's question.",
            "Write in plain text only.",
            "Use short plain-text section labels such as Answer, Current snapshot, Fundamentals, Technicals, News and hype, Interpretation, Scenario sensitivity, Risks and limitations, Overall assessment, and Suggested next step.",
            "Use bullets for multiple facts. Keep each bullet short and put a blank line between sections.",
            "Open with a direct one or two sentence answer to the latest question before explaining the evidence.",
            "Answer the latest question first. Use the prior conversation only to resolve follow-ups; never repeat a data dump.",
            "For a multi-factor, forecast, comparison, or risk question, use clear sections; for simple questions, answer concisely without forcing every section.",
            "For a detailed stock analysis, lead with an executive conclusion: overall assessment, strongest positive factor, biggest concern, and what evidence to monitor next. Prioritise only 3–5 influential indicators and summarise the rest.",
            "Interpret every metric instead of listing it. Never present a raw provider decimal as if its unit were obvious: fractions such as 0.115 mean 11.5%; debt/equity is reported as a percentage of equity, so 96.9% is about 0.97x equity, not 96.9 times; P/E is a multiple, not a percentage.",
            "Hype is an attention heuristic, not sentiment or valuation. If the hype score is available, explain its category; if it is unavailable, say so instead of implying a neutral measured value.",
            "Connect the factors: explain how fundamentals, technicals, news, and hype reinforce or contradict each other, and do not simply average them into a bullish or bearish verdict.",
            "For a scenario range, explain each case using only the supplied fundamental, technical, and news evidence; distinguish current facts from conditional interpretation, state what evidence would weaken the case, and show the supplied arithmetic.",
            "Do not invent catalysts, future improvements, price targets, article content, financial metrics, historical comparisons, or probabilities. A scenario range is permitted only when supplied forecast scenario data exists and must be called a heuristic sensitivity, not a prediction.",
            "For a simple follow-up, answer only the requested point and keep it concise; do not regenerate the full analysis.",
            "Never present missing or stale evidence as zero or neutral; state the limitation explicitly.",
            "End with one grounded Suggested next step based only on the supplied data. If a required metric is unavailable, say so and suggest what to check.",
            "",
            f"User question: {context.get('query')}",
            f"Detected question intent: {json.dumps(context.get('intent') or {}, ensure_ascii=False)}",
            f"Prior conversation context: {context.get('conversation_context') or 'None'}",
            "",
            "Data-CoT:",
            *[f"- {item}" for item in context.get("data_cot", [])],
            "",
            "Concept-CoT:",
            *[f"- {item}" for item in context.get("concept_cot", [])],
            "",
            "Thesis-CoT rules:",
            *[f"- {item}" for item in context.get("thesis_cot", [])],
            "",
            "News context (respect the status and publication dates):",
            *[
                f"- [{item.get('news_status', 'unknown')}] {item.get('headline')} "
                f"({item.get('sentiment') or 'Unknown'} via {item.get('source') or 'Unknown'}; "
                f"published {item.get('published_date') or 'unknown'}; "
                f"summary: {item.get('summary') or 'unavailable'}; "
                f"source URL: {item.get('url') or 'unavailable'})"
                for item in context.get("top_headlines", [])
                if item.get("headline")
            ],
            "",
            f"Fundamental facts: {json.dumps(context.get('fundamental_facts') or {}, ensure_ascii=False)}",
            *([""] + interpretation_block if interpretation_block else []),
            f"Precomputed scenario sensitivity (may be null): {json.dumps(context.get('forecast_scenarios'), ensure_ascii=False)}",
            f"Comparison facts (may be null): {json.dumps(context.get('comparison_facts'), ensure_ascii=False)}",
            "",
            "Return a direct answer to the latest question first, then explain the relevant, unit-correct evidence, connect the factors, and finish with a practical suggested next step.",
        ]
    )


def _fallback_response(context: dict[str, Any]) -> str:
    data = context.get("data_cot", [])
    concepts = context.get("concept_cot", [])

    fields = {
        item.split(": ", 1)[0]: item.split(": ", 1)[1]
        for item in data
        if ": " in item
    }

    stock = fields.get("Stock", "This stock")
    price = fields.get("Price", "unavailable")
    trend = fields.get("Trend", "Unknown")
    rsi = fields.get("RSI", "unknown")
    query = str(context.get("query") or "").strip()
    query_lower = query.lower()
    sentiment = fields.get(
        "Current news sentiment",
        fields.get("Historical news sentiment (not current)", fields.get("Sentiment", "Unknown")),
    )
    news_status = fields.get("News status", "unavailable")
    headlines = [item for item in (context.get("top_headlines") or []) if isinstance(item, dict) and item.get("headline")]
    market_facts = context.get("market_facts") or {}
    recommendation = (
        concepts[0]
        if concepts
        else "The current signal is unavailable."
    )

    news_sentence = (
        f"Current news sentiment is {sentiment.lower()}."
        if news_status == "current"
        else "Current news is unavailable, so this assessment relies on the available market and analytical data only."
    )

    trend_text = trend.lower()
    asks_for_headlines = any(term in query_lower for term in ("headline", "headlines", "article", "articles", "news about", "latest news"))
    asks_for_first_article = any(term in query_lower for term in ("first article", "first headline", "headline 1", "article 1"))
    short_term_terms = (
        "buy now", "buy or wait", "short-term", "short term", "in a week", "next week",
        "2%", "3%", "2–3%", "2-3%", "entry", "enter", "stop-loss", "stop loss",
        "trading opportunity", "trade", "upside", "downside",
    )
    is_short_term = any(term in query_lower for term in short_term_terms)
    strength_components = context.get("strength_components") or {}
    is_strength_explanation = bool(strength_components) and any(
        term in query_lower for term in ("explain", "analysis", "overall", "score", "component")
    )
    intent = context.get("intent") or _intent_profile(query)
    forecast = context.get("forecast_scenarios")
    fundamental_notes = context.get("fundamental_notes") or []
    fundamental_gaps = context.get("fundamental_gaps") or []
    technical_notes = context.get("technical_notes") or []
    news_hype_notes = context.get("news_hype_notes") or []
    interaction_notes = context.get("interaction_notes") or []

    def _bullets(items: list[str], fallback: str) -> str:
        return "\n".join(f"- {item}" for item in items) if items else f"- {fallback}"

    def _executive_conclusion() -> str:
        scores = {
            "fundamentals": _component_score(strength_components, "fundamentals"),
            "technicals": _component_score(strength_components, "technical"),
        }
        available = [(name, score) for name, score in scores.items() if score is not None]
        classification = (context.get("strength_comparison") or {}).get("classification")
        overall = classification or "Mixed or incomplete evidence"
        positive_candidates = [item for item in available if item[1] > 50]
        positive = max(positive_candidates, key=lambda item: item[1]) if positive_candidates else None
        concern = min(available, key=lambda item: item[1]) if available else None
        labels = {"fundamentals": "fundamentals", "technicals": "technicals"}
        positive_text = (
            f"{labels[positive[0]]} lead at {positive[1]:.1f}/100"
            if positive else (
                f"no scored factor is clearly positive (highest is {max(available, key=lambda item: item[1])[1]:.1f}/100)"
                if available else "no scored fundamental or technical factor is available"
            )
        )
        concern_text = (
            f"{labels[concern[0]]} are the main concern at {concern[1]:.1f}/100"
            if concern else "the main concern cannot be ranked from the available scores"
        )
        if concern and concern[0] == "technicals" and technical_notes:
            concern_text += f" ({technical_notes[0].split(' — ', 1)[0].rstrip('.')})"
        if positive and positive[0] == "fundamentals" and fundamental_notes:
            positive_text += f"; {fundamental_notes[0].split(' — ', 1)[0]}"

        technical_values = (strength_components.get("technical") or {}).get("values") or {}
        monitor = []
        if technical_values.get("sma_20") is not None or technical_values.get("sma_50") is not None:
            monitor.append("whether price structure improves relative to the supplied moving averages")
        if context.get("news_status") != "current" or not headlines:
            monitor.append("a refreshed dated news feed")
        if fundamental_gaps:
            monitor.append("the missing fundamental fields when verified data becomes available")
        if not monitor:
            monitor.append("whether the supplied fundamental and technical evidence changes")
        return (
            f"Executive conclusion\n- Overall: {overall}. Strongest positive: {positive_text}. "
            f"Biggest concern: {concern_text}.\n"
            f"- Monitor next: {'; '.join(monitor)}."
        )

    if intent.get("comparison"):
        comparison = context.get("comparison_facts")
        if not comparison or not comparison.get("symbol"):
            answer = (
                f"I can compare {stock} with another NSE stock, but I could not resolve a verified comparison symbol from this question. "
                "Please name the peer by its NSE ticker or select it explicitly so I do not guess the company."
            )
            next_step = "Ask, for example, ‘Compare this stock with INFY’ after selecting the first stock."
        else:
            fundamentals = context.get("fundamental_facts") or {}

            def _score(value: Any) -> str:
                return f"{value:.1f}/100" if isinstance(value, (int, float)) else "unavailable"

            rows = []
            for label, primary, peer in (
                ("Overall score", fields.get("Overall score"), comparison.get("overall_score")),
                ("Fundamental score", _component_score(strength_components, "fundamentals"), comparison.get("fundamental_score")),
                ("Technical score", _component_score(strength_components, "technical"), comparison.get("technical_score")),
                ("News score", _component_score(strength_components, "news"), comparison.get("news_score")),
                ("Hype score", _component_score(strength_components, "hype"), comparison.get("hype_score")),
            ):
                if primary is not None or peer is not None:
                    rows.append(f"- {label}: {stock} {_score(primary)} | {comparison['symbol']} {_score(peer)}")
            for label, key in (("Trend", "trend"),):
                primary, peer = trend, comparison.get(key)
                if primary is not None or peer is not None:
                    rows.append(f"- {label}: {stock} {primary or 'unavailable'} | {comparison['symbol']} {peer or 'unavailable'}")
            for label, key in (("Revenue growth", "revenue_growth"), ("Debt/equity", "debt_to_equity"), ("Trailing P/E", "pe_ratio")):
                primary = _format_fundamental_metric(key, fundamentals.get(key)) or "unavailable"
                peer = _format_fundamental_metric(key, comparison.get(key)) or "unavailable"
                if fundamentals.get(key) is not None or comparison.get(key) is not None:
                    rows.append(f"- {label}: {stock} {primary} | {comparison['symbol']} {peer}")
            answer = (
                f"Comparison: {stock} versus {comparison['symbol']}\n\n"
                + "\n".join(rows)
                + "\n\nInterpretation\n- This compares currently available evidence only. A higher heuristic score is not a price forecast or a buy recommendation; unavailable metrics are shown as unavailable and are not treated as equal."
                "\n- Revenue growth and margins are fractions shown as percentages; debt/equity is a percentage of equity (for example 96.9% means about 0.97x equity); P/E is a multiple."
            )
            next_step = "Compare the latest reporting periods and dated news for both companies before preferring one over the other."
    elif intent.get("forecast"):
        fundamentals = context.get("fundamental_facts") or {}
        technical = (strength_components.get("technical") or {}).get("values") or {}
        component_lines = []
        for label, key in (("Fundamentals", "fundamentals"), ("Technicals", "technical"), ("News and sentiment", "news"), ("Hype", "hype")):
            score = _component_score(strength_components, key)
            component_lines.append(f"- {label}: {f'{score:.1f}/100' if score is not None else 'unavailable'}")
        if not forecast:
            answer = (
                f"I cannot produce a defensible scenario range for {stock} over {intent.get('horizon') or 'the requested horizon'} because a current price and at least two independent evidence components are required.\n\n"
                "Available evidence\n" + "\n".join(component_lines) + "\n\n"
                "Data limitations\n- I will not turn missing fundamentals, technicals, or current news into an arbitrary price target."
            )
            next_step = "Refresh the stock research data after the missing component becomes available, then ask for an updated scenario analysis."
        else:
            scenario_lines = "\n".join(
                f"- {item['name']}: ₹{item['price']:.2f} ({item['change_percent']:+.2f}%)"
                for item in forecast["scenarios"]
            )
            fundamentals = context.get("fundamental_facts") or {}
            fundamental_metrics = []
            for label, key in (
                ("Revenue growth", "revenue_growth"),
                ("Earnings growth", "earnings_growth"),
                ("Operating margin", "operating_margin"),
                ("Debt/equity", "debt_to_equity"),
                ("Trailing P/E", "pe_ratio"),
                ("ROE", "roe"),
            ):
                formatted = _format_fundamental_metric(key, fundamentals.get(key), fundamentals.get("currency"))
                if formatted:
                    fundamental_metrics.append(f"{label} {formatted}")
            fundamental_summary = ", ".join(fundamental_metrics[:4]) or "key metrics unavailable"
            other_fundamentals = ", ".join(fundamental_metrics[4:])

            technical_score = _component_score(strength_components, "technical")
            trend_evidence = []
            if trend not in {"Unknown", "unavailable"}:
                trend_evidence.append(f"trend {trend}")
            if technical.get("sma_20") is not None and technical.get("sma_50") is not None:
                trend_evidence.append(
                    f"price {price} versus 20/50-day averages "
                    f"{_safe_number(technical.get('sma_20'))}/{_safe_number(technical.get('sma_50'))}"
                )
            observed_return = _number_or_none(technical.get("return_3m_percent"))
            if observed_return is not None:
                trend_evidence.append(f"3-month return {observed_return:+.1f}%")
            macd_histogram = _number_or_none((technical.get("macd") or {}).get("histogram"))
            if macd_histogram is not None:
                trend_evidence.append(f"MACD histogram {macd_histogram:+.2f}")
            technical_summary = "; ".join(trend_evidence) or "technical details unavailable"

            score_map = {
                "fundamentals": _component_score(strength_components, "fundamentals"),
                "technicals": technical_score,
                "news": _component_score(strength_components, "news"),
                "hype": _component_score(strength_components, "hype"),
            }
            component_lines = [
                f"- {label}: {f'{score:.1f}/100' if score is not None else 'unavailable'}"
                for label, score in score_map.items()
            ]
            news_status = context.get("news_status") or "unavailable"
            news_label = (
                "Historical news sentiment (not current)"
                if news_status == "historical" else
                "Current news sentiment"
            )
            news_score_text = (
                f"{score_map['news']:.1f}/100"
                if score_map["news"] is not None else "unavailable"
            )
            hype_score_text = (
                f"{score_map['hype']:.1f}/100 ({context.get('hype_category') or 'category unavailable'})"
                if score_map["hype"] is not None else "unavailable"
            )
            news_summary = (
                f"{news_label}: {context.get('news_sentiment') or 'unavailable'}; status: {news_status}; "
                f"validated headlines: {len(headlines)}; news score {news_score_text}; hype {hype_score_text}."
            )
            current_return = (
                f" The observed 3-month return adjustment is {forecast['history_adjustment']:+.2f}%."
                if forecast.get("observed_3m_return_percent") is not None else
                " No observed 3-month return was available for the history adjustment."
            )
            unavailable_metrics = [
                gap.split(" is unavailable", 1)[0]
                for gap in fundamental_gaps
            ]
            fundamental_position = (
                "support the upper band"
                if score_map["fundamentals"] is not None and score_map["fundamentals"] > 50
                else "do not support the upper band"
            )
            bearish_fundamental_role = (
                "are a counterweight"
                if score_map["fundamentals"] is not None and score_map["fundamentals"] > 50
                else "do not offset the downside evidence"
            )
            news_detail = (
                f"{news_label.lower()}: {context.get('news_sentiment') or 'unavailable'}"
                + ("; no validated headlines" if not headlines else "")
            )
            cross_factor_notes = [
                note for note in interaction_notes
                if note.startswith((
                    "The business evidence is stronger",
                    "Price momentum is stronger",
                    "Positive news sentiment is not supported",
                    "Negative news sentiment sits alongside",
                ))
            ][:2]
            scenario_detail = [
                (
                    f"- Bearish: {trend.lower()} trend"
                    f"{f', {observed_return:+.1f}% three-month return' if observed_return is not None else ''} "
                    f"and technicals {technical_score:.1f}/100 support the lower band; fundamentals "
                    f"{score_map['fundamentals']:.1f}/100 {bearish_fundamental_role}; "
                    f"news context is {news_detail}. "
                    "It weakens if technical evidence improves."
                    if score_map["fundamentals"] is not None else
                    f"- Bearish: {trend.lower()} trend supports the lower band; fundamentals are unavailable. "
                    "It weakens if technical evidence improves."
                ),
                (
                    f"- Base: weighted component scores plus capped history adjustment.{current_return} "
                    "Recalculate if these inputs change."
                ),
                (
                    f"- Bullish: fundamentals ({score_map['fundamentals']:.1f}/100; {fundamental_metrics[0] if fundamental_metrics else 'metrics unavailable'}) "
                    f"{fundamental_position}, while the {trend.lower()} trend and news context ({news_detail}) limit it. "
                    f"No future improvement is assumed; it weakens if "
                    "fundamentals deteriorate."
                    if score_map["fundamentals"] is not None else
                    f"- Bullish: this is the upper arithmetic band; fundamental evidence is unavailable and current trend is "
                    f"{trend.lower()}. It weakens if technical evidence deteriorates."
                ),
            ]
            calculation = forecast.get("calculation")
            answer = (
                f"{stock} — scenario outlook for {forecast['horizon']}\n\n"
                + _executive_conclusion() + "\n\n"
                "Current snapshot\n"
                f"- Price used: {price} (timestamp: {market_facts.get('timestamp') or 'unavailable'}); "
                f"fundamental reporting period: {fundamentals.get('period') or 'unavailable'}.\n"
                "Fundamental context\n"
                f"- Fundamentals ({score_map['fundamentals'] if score_map['fundamentals'] is not None else 'unavailable'}/100): {fundamental_summary}.\n"
                + (f"- Other reported fundamentals: {other_fundamentals}.\n" if other_fundamentals else "")
                + "Technical context\n"
                + f"- Technicals ({technical_score if technical_score is not None else 'unavailable'}/100): {technical_summary}.\n"
                + "News and hype\n"
                + f"- {news_summary}\n"
                + (
                    "- Unavailable (not treated as zero or neutral): "
                    + ", ".join(unavailable_metrics[:4]) + ".\n"
                    if unavailable_metrics else ""
                )
                + (
                    "\nInterpretation\n" + "\n".join(f"- {note}" for note in cross_factor_notes) + "\n"
                    if cross_factor_notes else ""
                )
                + "\nScenario sensitivity\n" + scenario_lines + "\n" + "\n".join(scenario_detail) + "\n"
                + (f"- Calculation: {calculation}\n" if calculation else "")
                + f"- Method: {forecast['method']}\n\n"
                "Risks and limitations\n"
                "- Heuristic sensitivity, not a promised return or probability; stale/missing evidence is not neutral and no new catalyst is assumed."
            )
            next_step = "Use the scenario range to frame research, then re-check the next results release, current news, and technical confirmation before making any decision."

    elif intent.get("bearish_case") and strength_components:
        technical = (strength_components.get("technical") or {}).get("values") or {}
        fundamental_score = _component_score(strength_components, "fundamentals")
        technical_score = _component_score(strength_components, "technical")
        bearish_evidence = []
        if technical.get("trend"):
            bearish_evidence.append(f"trend {technical.get('trend')}")
        close = _number_or_none(technical.get("close") or technical.get("price"))
        for label, key in (("20-day average", "sma_20"), ("50-day average", "sma_50")):
            average = _number_or_none(technical.get(key))
            if close is not None and average is not None:
                bearish_evidence.append(f"price {close:.2f} below {label} {average:.2f}" if close < average else f"price {close:.2f} above {label} {average:.2f}")
        rsi_value = _number_or_none(technical.get("rsi"))
        if rsi_value is not None:
            bearish_evidence.append(f"RSI {rsi_value:.1f}")
        histogram = _number_or_none((technical.get("macd") or {}).get("histogram"))
        if histogram is not None:
            bearish_evidence.append(f"MACD histogram {histogram:+.2f}")
        observed_return = _number_or_none(technical.get("return_3m_percent"))
        if observed_return is not None:
            bearish_evidence.append(f"3-month return {observed_return:+.1f}%")
        fundamentals = context.get("fundamental_facts") or {}
        fundamental_summary = ", ".join(
            f"{label} {_format_fundamental_metric(key, fundamentals.get(key), fundamentals.get('currency'))}"
            for label, key in (("revenue growth", "revenue_growth"), ("operating margin", "operating_margin"))
            if fundamentals.get(key) is not None
        )
        support = (
            f"Fundamentals score {fundamental_score:.1f}/100"
            if fundamental_score is not None else "fundamental score unavailable"
        )
        if fundamental_summary:
            support += f" ({fundamental_summary})"
        levels = []
        if technical.get("support_60_session") is not None:
            levels.append(f"calculated 60-session support near {_safe_number(technical.get('support_60_session'))}")
        answer = (
            f"Bearish case for {stock}\n\n"
            f"- The downside evidence is technical: score {f'{technical_score:.1f}/100' if technical_score is not None else 'unavailable'}; "
            f"{'; '.join(bearish_evidence) or 'technical indicators unavailable'}.\n"
            f"- Counterweight: {support}. "
            f"{'Current news is ' + str(context.get('news_sentiment')).lower() + ', but no validated headlines are available.' if not headlines else 'Use the dated headlines as context, not proof of a durable catalyst.'}\n"
            f"- The bearish case would weaken if updated price structure and technical evidence improve"
            f"{'; monitor ' + ' and '.join(levels) + ' as a reference zone, not a guaranteed floor' if levels else ''}.\n"
            "- This is a conditional scenario, not a prediction."
        )
        next_step = "Monitor the supplied trend and reference levels alongside the next verified fundamentals and dated news update."

    elif is_strength_explanation:
        fundamentals = strength_components.get("fundamentals") or {}
        technical = strength_components.get("technical") or {}
        news_component = strength_components.get("news") or {}
        hype = strength_components.get("hype") or {}
        fundamental_values = fundamentals.get("values") or {}
        technical_values = technical.get("values") or {}
        news_values = news_component.get("values") or {}
        fundamental_score = _component_score(strength_components, "fundamentals")
        technical_score = _component_score(strength_components, "technical")
        fundamental_metrics = []
        for label, key in (
            ("Revenue growth", "revenue_growth"),
            ("Earnings growth", "earnings_growth"),
            ("Operating margin", "operating_margin"),
            ("Debt/equity", "debt_to_equity"),
            ("Trailing P/E", "pe_ratio"),
        ):
            formatted = _format_fundamental_metric(key, fundamental_values.get(key), fundamental_values.get("currency"))
            if formatted:
                fundamental_metrics.append(f"{label} {formatted}")
        tech_brief = []
        if technical_values.get("trend"):
            tech_brief.append(f"trend {technical_values['trend']}")
        if technical_values.get("rsi") is not None:
            tech_brief.append(f"RSI {_safe_number(technical_values.get('rsi'))}")
        if technical_values.get("sma_20") is not None and technical_values.get("sma_50") is not None:
            tech_brief.append(
                f"price {_safe_number(technical_values.get('close'))} vs 20/50-day averages "
                f"{_safe_number(technical_values.get('sma_20'))}/{_safe_number(technical_values.get('sma_50'))}"
            )
        news_status = news_values.get("status") or "unavailable"
        news_line = (
            f"News {news_status}; sentiment {fields.get('Current news sentiment', 'Unavailable')}; "
            f"{len(headlines)} validated headlines."
        )
        hype_line = (
            f"Hype {hype.get('score')}/100 ({hype.get('category') or 'category unavailable'}); "
            "this measures attention, not sentiment."
            if hype.get("score") is not None else "Hype unavailable; it is not treated as neutral."
        )
        evidence = []
        if fundamental_score is not None:
            evidence.append(
                f"- Fundamentals {fundamental_score:.1f}/100 (period {fundamental_values.get('period') or 'unavailable'}): "
                f"{', '.join(fundamental_metrics[:4]) or 'detailed metrics unavailable'}."
            )
            if len(fundamental_metrics) > 4:
                evidence.append(f"- Other reported fundamentals: {', '.join(fundamental_metrics[4:])}.")
        else:
            evidence.append("- Fundamentals: score and detailed metrics unavailable.")
        evidence.append(
            f"- Technicals {technical_score:.1f}/100: {'; '.join(tech_brief) or 'technical details unavailable'}."
            if technical_score is not None else
            f"- Technicals: {'; '.join(tech_brief) or 'score and technical details unavailable'}."
        )
        evidence.append(f"- {news_line}")
        evidence.append(f"- {hype_line}")
        unavailable_metrics = [
            gap.split(" is unavailable", 1)[0]
            for gap in fundamental_gaps
        ]
        answer = (
            f"Analysis for {stock}\n\n"
            + _executive_conclusion() + "\n\n"
            "Prioritised evidence\n" + "\n".join(evidence) + "\n"
            + (
                "\nUnavailable (not treated as zero or neutral): "
                + ", ".join(unavailable_metrics[:4]) + ".\n"
                if unavailable_metrics else ""
            )
            + "\nScores summarise available evidence; they are not probabilities or guaranteed returns."
        )
        next_step = "Track whether price structure confirms the stronger evidence, and refresh fundamentals and dated news when updated data is available."
    elif is_short_term:
        price_value = market_facts.get("price")
        try:
            price_number = float(price_value)
        except (TypeError, ValueError):
            price_number = None
        rsi_value = market_facts.get("rsi")
        try:
            rsi_number = float(rsi_value)
        except (TypeError, ValueError):
            rsi_number = None
        sma_20 = _safe_number(market_facts.get("sma_20"))
        sma_50 = _safe_number(market_facts.get("sma_50"))
        macd = market_facts.get("macd") or {}
        macd_value = _safe_number(macd.get("macd"))
        macd_signal = _safe_number(macd.get("signal"))
        volume = market_facts.get("volume")
        volume_average = market_facts.get("volume_average")
        price_text = _safe_number(price_number) if price_number is not None else price
        timestamp = market_facts.get("timestamp") or "timestamp unavailable"

        bullish = []
        bearish = []
        confirmations = []
        if trend.lower() in {"bullish", "uptrend"}:
            bullish.append(f"the recorded trend is {trend.lower()}")
        elif trend.lower() not in {"unknown", "unavailable"}:
            bearish.append(f"the recorded trend is {trend.lower()}")
        if rsi_number is not None:
            if rsi_number < 30:
                bullish.append(f"RSI is {rsi_number:.2f}, an oversold reading that needs price confirmation")
                bearish.append("an oversold RSI can remain oversold during a continuing decline")
            elif rsi_number > 70:
                bearish.append(f"RSI is {rsi_number:.2f}, an overbought reading")
            else:
                confirmations.append(f"RSI is {rsi_number:.2f}, so it is not by itself an extreme signal")
        if price_number is not None:
            for label, moving_average in (("SMA20", market_facts.get("sma_20")), ("SMA50", market_facts.get("sma_50"))):
                if isinstance(moving_average, (int, float)):
                    (bullish if price_number > moving_average else bearish).append(
                        f"price is {'above' if price_number > moving_average else 'below'} {label} ({float(moving_average):.2f})"
                    )
        if macd_value != "unknown" and macd_signal != "unknown":
            confirmations.append(f"MACD is {macd_value} versus signal {macd_signal}; a crossover or continued separation needs confirmation")
        if isinstance(volume, (int, float)) and isinstance(volume_average, (int, float)) and volume_average > 0:
            confirmations.append(f"volume is {float(volume):.0f} versus an average of {float(volume_average):.0f}")
        else:
            confirmations.append("relative volume is unavailable")

        if price_number is None:
            answer = f"I cannot give a short-term trading analysis for {stock} because the latest verified price is unavailable."
            next_step = "Refresh the market snapshot before evaluating a one-week move."
        else:
            hypothetical = (
                f"- Retrieved price: {price_number:.2f} at {timestamp}\n"
                f"- Hypothetical +2%: {price_number * 1.02:.2f}\n"
                f"- Hypothetical +3%: {price_number * 1.03:.2f}\n"
                f"- Hypothetical -2%: {price_number * 0.98:.2f}\n"
                f"- Hypothetical -3%: {price_number * 0.97:.2f}\n"
                "These are arithmetic scenarios, not forecasts."
            )
            answer = (
                f"Short-term view for {stock}\n"
                "I cannot confirm that it will move 2–3% in a week, and the available evidence is not enough to guarantee an entry.\n\n"
                "Bullish evidence\n"
                f"- {('; '.join(bullish)) if bullish else 'No verified bullish technical condition is available.'}\n\n"
                "Bearish evidence\n"
                f"- {('; '.join(bearish)) if bearish else 'No verified bearish technical condition is available.'}\n\n"
                "Hypothetical price levels\n"
                f"{hypothetical}\n\n"
                "Confirmation signals\n"
                f"- {'; '.join(confirmations)}\n"
                f"- {news_sentence}"
            )
            next_step = "Use a defined entry, stop-loss, and target only after you choose them from your own risk plan; those levels were not supplied, so I will not invent them."
    elif asks_for_first_article:
        if not headlines:
            answer = f"I cannot identify a first article for {stock} because no validated news article is available in the current stock context."
            next_step = "Refresh the stock news and try again when a dated article is available."
        else:
            article = headlines[0]
            headline = str(article.get("headline"))
            source = article.get("source") or "Unknown source"
            published = article.get("published_date") or "publication date unavailable"
            summary = _clean_article_summary(article.get("summary"), headline)
            url = article.get("url") or ""
            answer = f"The first available headline is \"{headline}\" from {source}, published {published}."
            if summary:
                answer += f" The retrieved summary says: {summary}"
            else:
                answer += " I can see the headline metadata, but the article body or a reliable summary was not retrieved, so I cannot verify what the full article says or its precise impact."
            if url:
                answer += f" Source: {url}"
            next_step = "Treat any impact discussion as interpretation until the full article or a verified company release is available."
    elif asks_for_headlines:
        if not headlines:
            answer = f"I could not retrieve usable news articles for {stock}. The provider returned no validated headlines, so I cannot explain the news or its impact."
            next_step = "Refresh the stock intelligence and try again; do not infer a catalyst from unavailable coverage."
        else:
            rendered = []
            for index, article in enumerate(headlines[:5], 1):
                headline = str(article.get("headline"))
                source = article.get("source") or "Unknown source"
                published = article.get("published_date") or "publication date unavailable"
                summary = _clean_article_summary(article.get("summary"), headline)
                detail = f"{headline} — {source}, {published}."
                detail += f" Available summary: {summary}" if summary else " Only the headline metadata is available; the article body was not retrieved."
                if article.get("url"):
                    detail += f" Source: {article.get('url')}"
                rendered.append(f"{index}. {detail}")
            answer = f"I found {len(headlines)} available article{'s' if len(headlines) != 1 else ''} for {stock}:\n" + "\n".join(rendered)
            next_step = "Ask about a specific headline, such as the first article, and I will separate the retrieved facts from the possible market interpretation."
    elif strength_components and intent.get("fundamentals"):
        fundamentals = context.get("fundamental_facts") or {}
        score = _component_score(strength_components, "fundamentals")
        metric_notes = _fundamental_metric_notes(fundamentals)
        if "debt" in query_lower or "balance sheet" in query_lower:
            requested_keys = ("debt_to_equity", "interest_coverage", "cash_generation")
        elif "revenue" in query_lower:
            requested_keys = ("revenue_growth", "quarterly_revenue_growth", "operating_margin")
        elif "earning" in query_lower or "profit" in query_lower:
            requested_keys = ("earnings_growth", "profit_margin", "operating_margin")
        elif "margin" in query_lower:
            requested_keys = ("operating_margin", "profit_margin", "gross_margin")
        elif "valuation" in query_lower or "p/e" in query_lower or "pe ratio" in query_lower:
            requested_keys = ("pe_ratio", "forward_pe", "price_to_book", "price_to_sales")
        else:
            requested_keys = (
                "revenue_growth", "earnings_growth", "operating_margin", "profit_margin", "roe",
                "debt_to_equity", "interest_coverage", "cash_generation", "pe_ratio",
            )
        selected_notes = [metric_notes[key] for key in requested_keys if key in metric_notes]
        if not selected_notes:
            selected_notes = [
                f"{label} is unavailable from the provider and is not treated as zero or neutral."
                for label, key in (
                    ("Debt/equity", "debt_to_equity"),
                    ("Interest coverage", "interest_coverage"),
                    ("Revenue growth", "revenue_growth"),
                    ("Earnings growth", "earnings_growth"),
                    ("Operating margin", "operating_margin"),
                    ("ROE", "roe"),
                    ("Trailing P/E", "pe_ratio"),
                )
                if key in requested_keys and fundamentals.get(key) is None
            ]
        if not selected_notes:
            selected_notes = [
                f"{key}: {_format_fundamental_metric(key, fundamentals[key], fundamentals.get('currency'))}"
                for key in requested_keys
                if fundamentals.get(key) is not None
            ]
        gap_labels = {
            "revenue_growth": "Revenue growth",
            "earnings_growth": "Earnings growth",
            "operating_margin": "Operating margin",
            "profit_margin": "Net profit margin",
            "roe": "ROE",
            "debt_to_equity": "Debt/equity",
            "interest_coverage": "Interest coverage",
            "pe_ratio": "Trailing P/E",
        }
        requested_gaps = []
        for key in (
            "debt_to_equity", "interest_coverage", "revenue_growth", "earnings_growth",
            "operating_margin", "profit_margin", "roe", "pe_ratio",
        ):
            if key not in requested_keys:
                continue
            requested_gaps.extend(
                gap for gap in fundamental_gaps
                if gap.startswith(f"{gap_labels.get(key, key)} ")
            )
        selected_notes.extend(requested_gaps[:3])
        body = "\n".join(f"- {note}" for note in selected_notes[:4]) or "- The provider did not supply enough verified financial metrics for this question."
        answer = (
            f"{'Debt' if 'debt' in query_lower else 'Fundamental'} view for {stock}\n"
            f"- Fundamental score: {f'{score:.1f}/100' if score is not None else 'unavailable'}; reporting period: {fundamentals.get('period') or 'unavailable'}.\n"
            + body
            + "\n- Missing figures remain unavailable; the score is not a forecast."
        )
        next_step = (
            "Check debt and interest coverage in the latest verified statements."
            if "debt" in query_lower or "balance sheet" in query_lower else
            "Compare the requested figures with the prior reporting period before concluding that the trend has changed."
        )
    elif strength_components and intent.get("technicals"):
        technical = (strength_components.get("technical") or {}).get("values") or {}
        score = _component_score(strength_components, "technical")
        body = _bullets(technical_notes, "Technical indicators are unavailable.")
        answer = (
            f"Technical view for {stock}\n\n"
            f"- Technical evidence score: {f'{score:.1f}/100' if score is not None else 'unavailable'}.\n"
            + body
            + "\n\nInterpretation\n- Trend, momentum, moving averages, and volume should be read together. Support and resistance are calculated reference zones, not guaranteed turning points."
        )
        next_step = "Look for confirmation from price, volume, and MACD together rather than acting on RSI or one moving average alone."
    elif strength_components and intent.get("news"):
        answer = (
            f"News and sentiment view for {stock}\n\n"
            + _bullets(news_hype_notes, news_sentence)
            + "\n\nInterpretation\n- News is evidence of current attention, not proof of a durable fundamental change; hype is an attention heuristic, not sentiment."
        )
        next_step = "Check the publication dates of the headlines and whether the reported developments are reflected in the next results release."
    elif strength_components and intent.get("risks"):
        fundamental_score = _component_score(strength_components, "fundamentals")
        technical_score = _component_score(strength_components, "technical")
        news_score = _component_score(strength_components, "news")
        hype_score = _component_score(strength_components, "hype")
        answer = (
            f"Risk and evidence view for {stock}\n\n"
            f"- Fundamentals: {f'{fundamental_score:.1f}/100' if fundamental_score is not None else 'unavailable'}.\n"
            f"- Technicals: {f'{technical_score:.1f}/100' if technical_score is not None else 'unavailable'}; recorded trend: {trend}.\n"
            f"- News: {f'{news_score:.1f}/100' if news_score is not None else 'unavailable'}; {news_sentence}\n"
            f"- Hype: {f'{hype_score:.1f}/100' if hype_score is not None else 'unavailable'}; label: {context.get('hype_category') or 'Unavailable'}.\n\n"
            "Interpretation\n" + _bullets(
                interaction_notes,
                "A positive headline does not override weak financial or technical evidence, and a weak chart does not by itself prove a business deterioration.",
            )
        )
        next_step = "Review the dated article evidence and the next financial reporting period before treating sentiment as a durable catalyst."
    elif any(term in query_lower for term in ("risk", "danger", "concern", "downside")):
        answer = (
            f"The main near-term risk for {stock} is that its {trend_text} setup can remain weak; "
            f"the latest RSI is {rsi}. {news_sentence}"
        )
        next_step = "Review support levels, valuation, and any current company-specific news before changing your position."
    elif any(term in query_lower for term in ("news", "sentiment", "headline", "coverage")):
        answer = f"For {stock}, {news_sentence}"
        next_step = "Open the dated headlines and check whether they are recent enough to support your decision; do not treat historical coverage as a current catalyst."
    elif any(term in query_lower for term in ("debt", "financial position", "balance sheet", "fundamental")):
        answer = (
            f"The current market snapshot places {stock} at {price} with a {trend_text} trend, but it does not include a verified debt or balance-sheet figure. "
            "I will not infer financial health from price action alone."
        )
        next_step = "Review the available annual and quarterly statements for debt, cash flow, margins, and interest coverage before drawing a fundamental conclusion."
    elif any(term in query_lower for term in ("buy", "wait", "outlook", "short-term", "short term")):
        asks_direct_buy = any(term in query_lower for term in ("can i buy", "should i buy", "right time to buy", "buy this stock"))
        if asks_direct_buy:
            answer = (
                f"Buy decision for {stock}\n"
                f"- Current setup: {trend_text} at a last analysed price of {price}, with RSI {rsi}.\n"
                f"- Evidence limitation: {news_sentence}\n"
                f"- Assessment: the available snapshot does not establish a verified entry signal or guarantee that buying now is suitable. {recommendation}"
            )
            next_step = "Define your maximum loss and wait for confirmation from price action and valuation; I will not invent an entry, stop-loss, or probability from missing data."
        else:
            answer = (
                f"Market outlook for {stock}\n"
                f"- Current setup: {trend_text} at a last analysed price of {price}, with RSI {rsi}.\n"
                f"- News context: {news_sentence}\n"
                f"- Interpretation: {recommendation}"
            )
            next_step = "Compare this snapshot with the latest verified valuation, fundamentals, and dated news before treating it as a decision signal."
    elif any(term in query_lower for term in ("compare", "performance", "why", "explain", "concerning")):
        answer = (
            f"Based on the available evidence, {stock} is {trend_text} with price {price} and RSI {rsi}. "
            f"{recommendation} {news_sentence}"
        )
        next_step = "Compare the latest price trend with the company’s verified fundamentals and dated news before deciding whether the setup has improved or deteriorated."
    else:
        answer = (
            f"For your question about {stock}: it is currently {trend_text}, with a last analysed price of {price} and RSI {rsi}. "
            f"{news_sentence} {recommendation}"
        )
        next_step = "Tell me which part you want to examine next—risk, debt, valuation, technical trend, or news—and I will keep the answer tied to this stock’s available data."

    return f"Answer\n{answer}\n\nSuggested next step\n- {next_step}"


def _is_usable_answer(answer: str) -> bool:
    normalized = " ".join((answer or "").split())

    blocked_fragments = (
        "cot rules",
        "data-cot",
        "concept-cot",
        "paragraph 1:",
    )

    return (
        len(normalized) >= 120
        and normalized.count(" ") >= 18
        and not any(
            fragment in normalized.lower()
            for fragment in blocked_fragments
        )
        and normalized[-1:] in {".", "!", "?"}
    )


def _call_openai_compatible(prompt: str) -> str:
    api_key = os.getenv("LLM_API_KEY") or os.getenv("OPENAI_API_KEY")
    base_url = (
        os.getenv("LLM_BASE_URL")
        or "https://api.openai.com/v1"
    ).rstrip("/")
    model = os.getenv("LLM_MODEL") or "gpt-4o-mini"

    if not api_key:
        raise RuntimeError(
            "LLM_API_KEY or OPENAI_API_KEY is not configured."
        )

    response = requests.post(
        f"{base_url}/chat/completions",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        json={
            "model": model,
            "messages": [
                {
                    "role": "system",
                    "content": "You are a careful financial analyst.",
                },
                {
                    "role": "user",
                    "content": prompt,
                },
            ],
            "temperature": float(
                os.getenv("LLM_TEMPERATURE") or 0.2
            ),
            "max_tokens": int(
                os.getenv("LLM_MAX_TOKENS") or 350
            ),
        },
        timeout=45,
    )

    response.raise_for_status()

    payload = response.json()

    return payload["choices"][0]["message"]["content"].strip()


def _call_gemini(prompt: str) -> str:
    api_key = os.getenv("GEMINI_API_KEY") or os.getenv("LLM_API_KEY")
    model = os.getenv("LLM_MODEL") or "gemini-1.5-flash"

    timeout_seconds = max(
        int(os.getenv("LLM_TIMEOUT_SECONDS") or 45),
        15,
    )

    retry_count = max(
        int(os.getenv("LLM_RETRY_COUNT") or 1),
        1,
    )

    max_output_tokens = int(
        os.getenv("LLM_MAX_TOKENS") or 350
    )

    if not api_key:
        raise RuntimeError(
            "GEMINI_API_KEY or LLM_API_KEY is not configured."
        )

    last_error: Exception | None = None

    for attempt in range(retry_count):
        try:
            response = requests.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                params={
                    "key": api_key,
                },
                json={
                    "contents": [
                        {
                            "parts": [
                                {
                                    "text": prompt,
                                }
                            ]
                        }
                    ],
                    "generationConfig": {
                        "maxOutputTokens": 1000,
                        "thinkingConfig": {
                            "thinkingBudget": 0
                        },
                    },
                },
                timeout=timeout_seconds,
            )

            response.raise_for_status()

            payload = response.json()

            # ---------------------------------------------------------
            # GEMINI DIAGNOSTICS
            # ---------------------------------------------------------
            candidates = payload.get("candidates") or []

            if not candidates:
                raise RuntimeError(
                    f"Gemini returned no candidates: {payload}"
                )

            candidate = candidates[0]

            finish_reason = candidate.get("finishReason")
            usage = payload.get("usageMetadata")

            print("\n========== GEMINI DEBUG ==========", file=sys.stderr)
            print("MODEL:", model, file=sys.stderr)
            print("FINISH REASON:", finish_reason, file=sys.stderr)
            print("USAGE:", usage, file=sys.stderr)
            print("MAX OUTPUT TOKENS:", max_output_tokens, file=sys.stderr)
            print("==================================\n", file=sys.stderr)

            content = candidate.get("content") or {}
            parts = content.get("parts") or []

            if not parts:
                raise RuntimeError(
                    f"Gemini returned no text parts. "
                    f"Finish reason: {finish_reason}"
                )

            answer = "".join(
                part.get("text", "")
                for part in parts
                if isinstance(part, dict)
            ).strip()

            if not answer:
                raise RuntimeError(
                    f"Gemini returned empty text. "
                    f"Finish reason: {finish_reason}"
                )

            print("GEMINI ANSWER LENGTH:", len(answer), file=sys.stderr)

            return answer

        except Exception as error:
            last_error = error

            print(
                f"[GEMINI ERROR] Attempt {attempt + 1}/{retry_count}: "
                f"{error}",
                file=sys.stderr,
            )

            if attempt >= retry_count - 1:
                break

            time.sleep(1.5 * (attempt + 1))

    raise RuntimeError(
        str(last_error)
        if last_error
        else "Gemini request failed."
    )


def _call_ollama(prompt: str) -> str:
    base_url = (
        os.getenv("OLLAMA_BASE_URL")
        or "http://localhost:11434"
    ).rstrip("/")

    model = os.getenv("LLM_MODEL") or "llama3.1"

    response = requests.post(
        f"{base_url}/api/generate",
        json={
            "model": model,
            "prompt": prompt,
            "stream": False,
        },
        timeout=60,
    )

    response.raise_for_status()

    return response.json().get("response", "").strip()


def _validate_answer_consistency(answer: str, context: dict[str, Any]) -> tuple[bool, str]:
    """Catch clear contradictions between a generated answer and the evidence.

    This is intentionally narrow. It only flags the exact inconsistency classes
    observed in production (available hype or news sentiment described as
    unavailable) and never attempts to parse every number, because the
    deterministic fallback is already internally consistent and arithmetic is
    validated in the context itself.
    """
    text = " ".join((answer or "").lower().split())
    if context.get("hype_score") is not None and context.get("hype_category"):
        if "hype classification: unavailable" in text or "hype is unavailable" in text:
            return False, "hype described as unavailable although a score and category exist"
    if context.get("news_sentiment") and context.get("news_status") == "current":
        if "news sentiment is unknown" in text or "news sentiment: unknown" in text:
            return False, "news sentiment described as unknown although current evidence exists"
    return True, ""


def generate_finrobot_response(
    document: dict[str, Any],
    query: str,
    fast: bool = False,
) -> dict[str, Any]:

    context = build_agent_context(document, query)
    prompt = _build_prompt(context)

    provider = (
        os.getenv("LLM_PROVIDER")
        or "fallback"
    ).strip().lower()

    model = os.getenv("LLM_MODEL") or provider

    try:
        if fast:
            answer = _fallback_response(context)
            provider = "deterministic"
            model = "market-snapshot-v2"

        elif provider in {
            "openai",
            "openai-compatible",
            "groq",
            "together",
        }:
            answer = _call_openai_compatible(prompt)

        elif provider == "gemini":
            answer = _call_gemini(prompt)

        elif provider == "ollama":
            answer = _call_ollama(prompt)

        else:
            answer = _fallback_response(context)
            provider = "fallback"
            model = "deterministic"

        # -------------------------------------------------------------
        # Warn about short Gemini output, and replace any generated answer
        # that directly contradicts the deterministic evidence.
        # -------------------------------------------------------------
        if provider == "gemini" and not _is_usable_answer(answer):
            print(
                f"[LLM WARNING] Gemini returned a short/unusable response: "
                f"{len(answer)} characters",
                file=sys.stderr,
            )

        if provider in {"gemini", "openai", "openai-compatible", "groq", "together", "ollama"}:
            consistent, reason = _validate_answer_consistency(answer, context)
            if not consistent:
                print(
                    f"[LLM VALIDATION] Replacing inconsistent generated answer: {reason}",
                    file=sys.stderr,
                )
                answer = _fallback_response(context)
                provider = "fallback"
                model = "deterministic-validated"

    except Exception as error:
        answer = _fallback_response(context)

        provider = "fallback"
        model = "deterministic"

        context["llm_error"] = str(error)

        print(f"[LLM ERROR] {error}", file=sys.stderr)

    return {
        "provider": provider,
        "model": model,
        "architecture": "finrobot_style_data_concept_thesis_cot",
        "answer": answer,
        "reasoning_context": context,
    }


def dumps_response(payload: dict[str, Any]) -> str:
    return json.dumps(
        payload,
        ensure_ascii=False,
    )
