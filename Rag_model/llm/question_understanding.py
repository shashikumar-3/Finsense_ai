"""Hybrid question understanding for stock-analysis conversations."""

from __future__ import annotations

import json
import logging
import math
import re
from dataclasses import dataclass, replace
from typing import Callable, Literal


LOGGER = logging.getLogger(__name__)

Intent = Literal[
    "historical_performance",
    "future_outlook",
    "current_analysis",
    "fundamentals",
    "technical_analysis",
    "news",
    "company_business",
    "industry_growth",
    "company_catalyst",
    "financial_impact",
    "comparison",
    "macro_impact",
    "risk_analysis",
    "general",
    "out_of_scope",
]
TemporalDirection = Literal["historical", "current", "future", "unspecified"]
AmbiguityStatus = Literal["clear", "needs_clarification"]
UnderstandingSource = Literal["deterministic", "llm", "deterministic_fallback"]

_INTENTS = {
    "historical_performance",
    "future_outlook",
    "current_analysis",
    "fundamentals",
    "technical_analysis",
    "news",
    "company_business",
    "industry_growth",
    "company_catalyst",
    "financial_impact",
    "comparison",
    "macro_impact",
    "risk_analysis",
    "general",
    "out_of_scope",
}
_TEMPORAL_DIRECTIONS = {"historical", "current", "future", "unspecified"}
_AMBIGUITY_STATUSES = {"clear", "needs_clarification"}
_EVIDENCE_CATEGORIES = {
    "market_snapshot",
    "historical_prices",
    "technical_indicators",
    "fundamentals",
    "financial_statements",
    "quarterly_statements",
    "news",
    "company_documents",
    "industry_data",
    "peer_metrics",
    "macro_data",
    "dividend_data",
}
_CALCULATIONS = {
    "cagr",
    "percentage_return",
    "absolute_return",
    "total_return",
    "growth_rate",
    "ratio",
    "volatility",
    "drawdown",
}
_WORD_NUMBERS = {
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "eleven": 11,
    "twelve": 12,
}
_FOLLOW_UP_START = re.compile(
    r"^(?:and\b|what about\b|how about\b|how much\b|what if\b|over that\b|for that\b|"
    r"then\b|it\b|its\b|this\b|that\b|what (?:could|might|would) make it\b)",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class QuestionPlan:
    intent: Intent
    active_stock: str
    timeframe: str | None
    requested_metric: str
    temporal_direction: TemporalDirection
    required_evidence: tuple[str, ...]
    calculations: tuple[str, ...]
    confidence: float
    ambiguity_status: AmbiguityStatus
    clarification_question: str | None
    is_follow_up: bool
    understanding_source: UnderstandingSource
    query: str | None = None
    sub_questions: tuple["QuestionPlan", ...] = ()

    def to_dict(self) -> dict[str, object]:
        return {
            "intent": self.intent,
            "active_stock": self.active_stock,
            "timeframe": self.timeframe,
            "requested_metric": self.requested_metric,
            "temporal_direction": self.temporal_direction,
            "required_evidence": list(self.required_evidence),
            "calculations": list(self.calculations),
            "confidence": self.confidence,
            "ambiguity_status": self.ambiguity_status,
            "clarification_question": self.clarification_question,
            "is_follow_up": self.is_follow_up,
            "understanding_source": self.understanding_source,
            "query": self.query,
            "sub_questions": [item.to_dict() for item in self.sub_questions],
        }


def _normalize_symbol(symbol: str) -> str:
    normalized = str(symbol or "").strip().upper()
    if normalized and normalized != "PORTFOLIO" and not normalized.endswith(".NS"):
        normalized = f"{normalized}.NS"
    return normalized


def _extract_latest_and_previous(query: str) -> tuple[str, str | None]:
    raw_query = str(query or "").strip()
    marker = "Latest user question:"
    if marker not in raw_query:
        return raw_query, None

    previous_context, latest_query = raw_query.split(marker, 1)
    previous_user_turns = re.findall(
        r"(?:^|\n)user:\s*(.*?)(?=\n(?:user|assistant):\s|$)",
        previous_context,
        flags=re.IGNORECASE | re.DOTALL,
    )
    previous_query = previous_user_turns[-1].strip() if previous_user_turns else None
    return latest_query.strip(), previous_query or None


def _split_independent_questions(text: str) -> tuple[str, ...]:
    parts = re.split(
        r"(?<=[?;])\s+|,\s*(?=(?:and\s+)?(?:what|how|why|where|when|compare|also|"
        r"show|tell|could|would|will|is|was|are|does|do)\b)|"
        r",\s*(?=(?:and\s+)?(?:[\w-]+\s+){0,4}"
        r"(?:cagr|outlook|forecast|returns?|performance|fundamentals?|technicals?|"
        r"debt|risks?|news|macroeconom\w*)\b)|"
        r"\band\s+(?=(?:what|how|why|where|when|compare|also)\b)|"
        r"\band\s+(?=(?:[\w-]+\s+){0,4}"
        r"(?:cagr|outlook|forecast|returns?|performance|fundamentals?|technicals?|"
        r"debt|risks?|news|macroeconom\w*)\b)",
        str(text or "").strip(),
        flags=re.IGNORECASE,
    )
    cleaned = tuple(
        part.strip(" \t\r\n?.!;")
        for part in parts
        if part and part.strip(" \t\r\n?.!;")
    )
    # Evidence/style instructions qualify the preceding question; they are
    # not independent research intents requiring another model invocation.
    merged = []
    for part in cleaned:
        if merged and re.match(r'^(?:separate|distinguish|cite|include sources|explain assumptions|use only)\b', part, re.I):
            merged[-1] += '. ' + part
        else:
            merged.append(part)
    return tuple(merged)


def _is_obviously_off_topic(text: str) -> bool:
    if re.search(
        r"\b(write|compose|create|tell me|give me)\b.{0,80}\b"
        r"(poem|story|song|joke|recipe|fiction|gaming application|video game)\b",
        text,
        flags=re.IGNORECASE,
    ):
        return not re.search(
            r"\b(finance|financial|stock|market|invest\w*|money|portfolio|"
            r"econom\w*|interest rate|compound interest)\b",
            text,
            flags=re.IGNORECASE,
        )
    return False


def _extract_timeframe(text: str) -> str | None:
    if re.search(r"\b(max(?:imum)?(?: available)?(?: history)?|all[- ]time|since inception)\b", text):
        return "maximum available history"

    since_year = re.search(r"\bsince\s+(20\d{2})\b", text)
    if since_year:
        return f"since {since_year.group(1)}"

    match = re.search(
        r"\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)"
        r"\s*[- ]?\s*(days?|weeks?|months?|years?)\b",
        text,
    )
    if not match:
        return None

    number = _WORD_NUMBERS.get(match.group(1), match.group(1))
    unit = match.group(2).rstrip("s")
    if str(number) != "1":
        unit += "s"
    return f"{number} {unit}"


def _temporal_direction(text: str, metric: str, timeframe: str | None) -> TemporalDirection:
    if re.search(r"\b(could|might|would)\s+have\b", text):
        return "historical"

    future = re.search(
        r"\b(outlook|forecast|predict\w*|future|next|upcoming|going forward|"
        r"could|might|will|would|expect\w*|project(?:ion|ed)?)\b",
        text,
    )
    if future:
        return "future"

    if re.search(r"\b(current\w*|currently|now|today|latest|at present|right now)\b", text) and re.search(
        r"\b(fall\w*|fell|drop\w*|declin\w*|down|lose|losing|slid|slide|plung\w*|mov(?:e|ing|ement)|ris(?:e|ing)|rose|gaining)\b",
        text,
    ):
        return "current"

    historical = re.search(
        r"\b(historical\w*|last|past|previous|since|ago|performed|returned|"
        r"fall\w*|fell|fallen|drop\w*|dropped|declin\w*|rose|risen|increas\w*|decreas\w*|was|were|"
        r"cagr|historical return)\b",
        text,
    )
    if historical or metric in {"cagr", "price_return", "total_return", "volatility", "drawdown"}:
        return "historical"

    if re.search(r"\b(current\w*|currently|now|today|latest|at present|right now)\b", text):
        return "current"

    if timeframe:
        return "unspecified"

    if metric != "general":
        return "current"
    return "unspecified"


def _classify_question(text: str, timeframe: str | None) -> tuple[Intent, str, tuple[str, ...]]:
    lowered = text.lower()
    industry_question = re.search(
        r"\b(data[- ]cent(?:er|re)s?|cloud|artificial intelligence|ai|"
        r"renewable energy|industry|sector|market demand)\b",
        lowered,
    )
    industry_risk = re.search(
        r"\b(risk|risks|danger|concern|downside|threat|competition)\b",
        lowered,
    )
    opportunity_financial_metric = re.search(
        r"\b(revenue|earnings|profit(?:ability)?|margin|capex|capital expenditure|"
        r"funding|cash flow|contribution|financial impact)\b",
        lowered,
    )
    if industry_question and industry_risk:
        return "risk_analysis", "business_and_market_risks", ()
    if industry_question and opportunity_financial_metric:
        return "financial_impact", "opportunity_financial_impact", ()
    if industry_question and re.search(
        r"\b(benefit|benefits|help|affect|impact|capitalize|capitalise|opportunit\w*|catalyst|"
        r"exposure|expand\w*|expansion|capacity|commission\w*|facility|"
        r"facilities|contract|order book|growth driver)\b",
        lowered,
    ):
        return "company_catalyst", "industry_opportunity", ()
    if industry_question and not re.search(
        r"\b(stock|share price|stock price|price target)\b",
        lowered,
    ) and re.search(
        r"\b(growth|grow\w*|outlook|forecast|demand|market size|trend)\b",
        lowered,
    ):
        return "industry_growth", "industry_growth", ()

    current_time = re.search(
        r"\b(current\w*|currently|now|today|latest|at present|right now)\b",
        lowered,
    )
    historical_time = re.search(
        r"\b(historical\w*|last|past|previous|since|ago|performed|returned|"
        r"fall\w*|fell|fallen|drop\w*|dropped|declin\w*|rose|risen|increas\w*|decreas\w*|was|were)\b",
        lowered,
    )

    if re.search(r"\b(compare|comparison|versus|vs\.?|against|peer)\b", lowered):
        return "comparison", "peer_comparison", ()
    if re.search(
        r"\b(rbi|repo rate|interest rates?|inflation|crude|currency|rupee|"
        r"macroeconomic|macro impact|gdp|policy rates?)\b",
        lowered,
    ):
        return "macro_impact", "macro_impact", ()
    if re.search(
        r"\b(business model|business operations?|how (?:does|do) .{0,50} make money|"
        r"how .{0,40} generate(?:s)? revenue|revenue segments?|revenue composition|"
        r"business segments?|segment analysis|major businesses|management (?:commentary|say|says|said|discussion|view|outlook)|"
        r"annual report|quarterly report|company disclosures?|what does .{0,40} do)\b",
        lowered,
    ):
        metric = (
            "segment_analysis" if re.search(
                r"\b(segment analysis|business segments?|revenue segments?|revenue composition)\b",
                lowered,
            ) else
            "management_commentary" if re.search(
                r"\bmanagement (?:commentary|say|says|said|discussion|view|outlook)\b",
                lowered,
            ) else
            "company_disclosures" if re.search(r"\b(annual report|quarterly report|disclosure)\b", lowered) else
            "business_model"
        )
        return "company_business", metric, ()
    if re.search(
        r"\b(expansion plans?|operational capacity|commission\w*|facilities|facility|"
        r"customer contracts?|contracts?|order book|partnerships?)\b",
        lowered,
    ):
        metric = (
            "commercial_pipeline"
            if re.search(r"\b(customer contracts?|contracts?|order book|partnerships?)\b", lowered)
            else "expansion_plans"
            if re.search(r"\b(expansion plans?)\b", lowered)
            else "operational_capacity"
        )
        return "company_business", metric, ()
    if re.search(r"\b(competitor|competitors|competition|market share)\b", lowered):
        return "company_business", "competitors", ()
    if re.search(r"\b(hype|attention|buzz|speculation|speculative)\b", lowered):
        return "news", "hype_sentiment", ()
    if re.search(r"\b(news|headlines?|articles?|sentiment|catalysts?)\b", lowered):
        return "news", "news_sentiment", ()
    if current_time and re.search(
        r"\b(fall\w*|fell|drop\w*|declin\w*|down|lose|losing|slid|slide|plung\w*|mov(?:e|ing|ement)|ris(?:e|ing)|rose|gaining)\b",
        lowered,
    ):
        return "current_analysis", "price_movement_explanation", ()
    if re.search(r"\b(move|movement|entry|stop[- ]loss|trade)\b", lowered) and re.search(
        r"\b(week|day|short[- ]term|wait|2[-–]3%)\b",
        lowered,
    ):
        return "current_analysis", "short_term_price_move", ()
    if re.search(r"\b(rsi|macd|moving averages?|sma|ema|bollinger|support|resistance|technical\w*)\b", lowered):
        return "technical_analysis", "technical_indicators", ()
    if re.search(r"\b(bearish case|downside case)\b", lowered):
        return "risk_analysis", "bearish_case", ()
    if re.search(r"\b(risk|risks|danger|concern|downside|exposure)\b", lowered):
        return "risk_analysis", "business_and_market_risks", ()
    if re.search(r"\b(debt|leverage|balance sheet|fundament\w*|financial health|"
                 r"revenue growth|earnings|profit|margin|cash flow|roe|roce|"
                 r"valuation|p/?e|quarterly|results?)\b", lowered):
        debt_question = bool(re.search(r"\b(debt|leverage|balance sheet)\b", lowered))
        quarterly_question = bool(re.search(r"\b(quarterly|quarter|q[1-4])\b", lowered))
        metric = "quarterly_debt_metrics" if debt_question and quarterly_question else (
            "debt_metrics" if debt_question else "financial_metrics"
        )
        if quarterly_question and not debt_question:
            metric = "quarterly_results"
        calculations = ("ratio",) if debt_question else (
            ("growth_rate",)
            if quarterly_question and re.search(r"\b(growth|year.over.year|yoy)\b", lowered)
            else ()
        )
        return "fundamentals", metric, calculations
    if re.search(
        r"\b(why|fall\w*|fell|fallen|drop\w*|dropped|declin\w*|rose|risen|increas\w*|decreas\w*)\b",
        lowered,
    ):
        if re.search(r"\b(could|might|would|will|outlook|forecast|next|future)\b", lowered):
            return "future_outlook", "future_performance", ()
        return "historical_performance", "price_movement_explanation", ()
    if re.search(r"\b(annuali[sz]ed )?volatility\b|\bstandard deviation\b", lowered):
        return "historical_performance", "volatility", ("volatility",)
    if re.search(r"\b(max(?:imum)? )?drawdown\b", lowered):
        return "historical_performance", "drawdown", ("drawdown",)
    if re.search(r"\bcagr\b", lowered):
        calculations = ["cagr"]
        if re.search(r"\b(total[- ]return|dividend[- ]adjusted)\b", lowered):
            calculations.append("total_return")
        return "historical_performance", "cagr", tuple(calculations)
    if re.search(r"\b(total[- ]return|dividend[- ]adjusted)\b", lowered):
        return "historical_performance", "total_return", ("total_return",)
    if re.search(r"\b(return|returns|returned|performance|performed|price history|historical)\b", lowered):
        if re.search(r"\b(could|might|would|will|outlook|forecast|next)\b", lowered):
            return "future_outlook", "future_performance", ()
        if historical_time or re.search(r"\b(returns?)\b", lowered):
            return "historical_performance", "price_return", ("percentage_return",)
        if timeframe and not current_time:
            return "general", "performance", ()
        if current_time or not timeframe:
            return "current_analysis", "current_performance", ()
    if re.search(r"\b(forecast|predict\w*|outlook|future|could happen|price target|"
                 r"what (?:could|might|will|would)|how (?:could|might|will|would)|"
                 r"where (?:could|might|will|would)|scenario)\b", lowered) or (
        timeframe
        and not historical_time
        and re.search(r"\b(price|share|stock|value)\b", lowered)
        and re.search(r"\b(after|within|in|next|by)\b", lowered)
    ):
        return "future_outlook", "future_outlook", ()
    if re.search(r"\b(price|currently|current|now|today|market snapshot|performing)\b", lowered):
        return "current_analysis", "current_performance", ()
    if re.search(r"\b(assess\w*|analy[sz]\w*|analysis|overview|review)\b", lowered):
        return "current_analysis", "overall_assessment", ()
    return "general", "general", ()


def _evidence_and_calculations(
    intent: Intent,
    metric: str,
    text: str,
    calculations: tuple[str, ...],
) -> tuple[tuple[str, ...], tuple[str, ...]]:
    evidence_by_intent = {
        "historical_performance": ("historical_prices",),
        "future_outlook": ("market_snapshot", "fundamentals", "technical_indicators", "news"),
        "current_analysis": ("market_snapshot", "technical_indicators"),
        "fundamentals": ("fundamentals", "financial_statements"),
        "technical_analysis": ("technical_indicators", "historical_prices"),
        "news": ("news",),
        "company_business": ("company_documents",),
        "industry_growth": ("industry_data",),
        "company_catalyst": ("company_documents", "industry_data"),
        "financial_impact": ("company_documents", "industry_data", "quarterly_statements"),
        "comparison": ("peer_metrics", "fundamentals", "market_snapshot"),
        "macro_impact": ("macro_data", "fundamentals"),
        "risk_analysis": ("fundamentals", "technical_indicators", "news", "company_documents"),
        "general": ("market_snapshot",),
    }
    evidence = list(evidence_by_intent[intent])
    requested_calculations = list(calculations)

    if metric == "price_movement_explanation":
        evidence.extend(("historical_prices", "news"))

    if intent == "risk_analysis" and re.search(
        r"\b(data[- ]cent(?:er|re)s?|cloud|industry|sector|market demand)\b",
        text,
    ):
        evidence.append("industry_data")
    if metric in {"debt_metrics", "quarterly_debt_metrics"}:
        evidence = ["financial_statements"]
        if metric == "quarterly_debt_metrics":
            evidence.append("quarterly_statements")
    elif metric == "quarterly_results":
        evidence = ["quarterly_statements"]
    if intent == "historical_performance" and re.search(r"\b(total[- ]return|dividend[- ]adjusted|dividends?)\b", text):
        evidence.append("dividend_data")
        if "total_return" not in requested_calculations:
            requested_calculations.append("total_return")
    if metric == "debt_trend":
        evidence.append("financial_statements")

    return tuple(dict.fromkeys(evidence)), tuple(dict.fromkeys(requested_calculations))


def _clarification_for(
    intent: Intent,
    timeframe: str | None,
    active_stock: str,
    metric: str,
) -> str:
    if intent == "historical_performance" and metric in {"cagr", "total_return"} and not timeframe:
        return f"Which historical period should I use for {active_stock or 'the selected stock'}?"
    if timeframe:
        return (
            f"For {active_stock or 'the selected stock'}, do you mean historical performance "
            f"or a future outlook over {timeframe}?"
        )
    return (
        f"What would you like to assess for {active_stock or 'the selected stock'}: "
        "performance, fundamentals, technicals, news, or business information?"
    )


def _single_deterministic_plan(query: str, active_stock: str, allow_history: bool = True) -> QuestionPlan:
    latest_query, previous_query = _extract_latest_and_previous(query)
    lowered = latest_query.lower()
    if _is_obviously_off_topic(latest_query):
        return QuestionPlan(
            intent="out_of_scope",
            active_stock=_normalize_symbol(active_stock),
            timeframe=None,
            requested_metric="unrelated_request",
            temporal_direction="unspecified",
            required_evidence=(),
            calculations=(),
            confidence=0.99,
            ambiguity_status="clear",
            clarification_question=None,
            is_follow_up=False,
            understanding_source="deterministic",
            query=latest_query,
        )
    timeframe = _extract_timeframe(lowered)
    intent, metric, calculations = _classify_question(lowered, timeframe)
    direction = _temporal_direction(lowered, metric, timeframe)
    is_follow_up = bool(previous_query and _FOLLOW_UP_START.search(lowered))

    if previous_query and allow_history:
        previous = _deterministic_plan(previous_query, active_stock, allow_history=False)
        if is_follow_up:
            opportunity_follow_up = previous.intent in {
                "industry_growth",
                "company_catalyst",
                "financial_impact",
            }
            financial_follow_up = re.search(
                r"\b(revenue|earnings|profit(?:ability)?|margin|capex|capital expenditure|"
                r"funding|cash flow|contribution|financial impact)\b",
                lowered,
            )
            if opportunity_follow_up and financial_follow_up and (
                metric in {"general", "future_outlook"}
                or (intent == "fundamentals" and metric == "financial_metrics")
            ):
                intent = "financial_impact"
                metric = "opportunity_financial_impact"
                calculations = ()
            elif metric == "general":
                intent = previous.intent
                metric = previous.requested_metric
                calculations = previous.calculations
            elif opportunity_follow_up and intent == "future_outlook":
                intent = previous.intent
                metric = previous.requested_metric
                calculations = previous.calculations
            if direction == "unspecified":
                direction = previous.temporal_direction
            if timeframe is None:
                timeframe = previous.timeframe

    if intent == "general" and direction == "historical":
        intent, metric = "historical_performance", "historical_performance"
    elif intent == "general" and direction == "future":
        intent, metric = "future_outlook", "future_outlook"

    if timeframe and direction == "unspecified":
        ambiguity_status: AmbiguityStatus = "needs_clarification"
    elif intent == "historical_performance" and metric in {"cagr", "total_return"} and not timeframe:
        ambiguity_status = "needs_clarification"
    elif intent == "general":
        ambiguity_status = "needs_clarification"
    else:
        ambiguity_status = "clear"

    evidence, calculations = _evidence_and_calculations(intent, metric, lowered, calculations)
    confidence = 0.25 if intent == "general" else 0.72
    if direction != "unspecified":
        confidence += 0.14
    if metric != "general":
        confidence += 0.08
    if timeframe:
        confidence += 0.04
    if is_follow_up and intent != "general":
        confidence += 0.04
    confidence = min(confidence, 0.99)

    needs_clarification = ambiguity_status == "needs_clarification"
    return QuestionPlan(
        intent=intent,
        active_stock=_normalize_symbol(active_stock),
        timeframe=timeframe,
        requested_metric=metric,
        temporal_direction=direction,
        required_evidence=evidence,
        calculations=calculations,
        confidence=confidence,
        ambiguity_status=ambiguity_status,
        clarification_question=(
            _clarification_for(intent, timeframe, _normalize_symbol(active_stock), metric)
            if needs_clarification
            else None
        ),
        is_follow_up=is_follow_up,
        understanding_source="deterministic",
        query=latest_query,
    )


def _combine_sub_questions(
    query: str,
    sub_questions: tuple[QuestionPlan, ...],
) -> QuestionPlan:
    primary = sub_questions[0]
    required_evidence = tuple(dict.fromkeys(
        evidence
        for part in sub_questions
        for evidence in part.required_evidence
    ))
    calculations = tuple(dict.fromkeys(
        calculation
        for part in sub_questions
        for calculation in part.calculations
    ))
    ambiguous = next(
        (part for part in sub_questions if part.ambiguity_status == "needs_clarification"),
        None,
    )
    return replace(
        primary,
        required_evidence=required_evidence,
        calculations=calculations,
        confidence=min(part.confidence for part in sub_questions),
        ambiguity_status="needs_clarification" if ambiguous else "clear",
        clarification_question=ambiguous.clarification_question if ambiguous else None,
        is_follow_up=any(part.is_follow_up for part in sub_questions),
        query=query,
        sub_questions=sub_questions,
    )


def _deterministic_plan(query: str, active_stock: str, allow_history: bool = True) -> QuestionPlan:
    latest_query, previous_query = _extract_latest_and_previous(query)
    parts = _split_independent_questions(latest_query)
    if len(parts) < 2:
        return _single_deterministic_plan(query, active_stock, allow_history)

    sub_questions = tuple(
        replace(
            _single_deterministic_plan(
                (
                    f"Previous conversation for {_normalize_symbol(active_stock)}:\n"
                    f"user: {previous_query}\n\nLatest user question: {part}"
                    if previous_query
                    else part
                ),
                active_stock,
                allow_history=bool(previous_query),
            ),
            query=part,
        )
        for part in parts
    )
    return _combine_sub_questions(latest_query, sub_questions)


def _question_understanding_prompt(query: str, active_stock: str) -> str:
    return "\n".join(
        [
            "Return one JSON object only. Do not answer the financial question.",
            "Understand the full latest question and conversation context.",
            "A timeframe alone never determines historical versus future intent.",
            "Questions about industry growth, a selected company's exposure or catalysts, and the financial impact of an opportunity are not stock-price forecasts.",
            "Company catalysts and financial impact require company_documents; use industry_data for dated industry claims and never infer company revenue from industry growth.",
            "Use the selected active stock exactly as supplied; do not switch it.",
            "Set ambiguity_status to needs_clarification when direction, subject, or reference cannot be resolved.",
            "Allowed intent values: " + ", ".join(sorted(_INTENTS)),
            "Allowed temporal_direction values: historical, current, future, unspecified.",
            "Allowed evidence: " + ", ".join(sorted(_EVIDENCE_CATEGORIES)),
            "Allowed calculations: " + ", ".join(sorted(_CALCULATIONS)),
            "JSON fields: intent, active_stock, timeframe, requested_metric, temporal_direction, "
            "required_evidence, calculations, confidence, ambiguity_status, clarification_question, is_follow_up.",
            f"Selected active stock: {active_stock or 'unresolved'}",
            "Question and conversation context:",
            str(query or "").strip()[:12000],
        ]
    )


def _parse_llm_plan(
    response: str,
    active_stock: str,
    deterministic: QuestionPlan,
) -> QuestionPlan | None:
    text = str(response or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.IGNORECASE)
    try:
        payload = json.loads(text)
    except json.JSONDecodeError:
        return None
    if not isinstance(payload, dict):
        return None

    intent = payload.get("intent")
    direction = payload.get("temporal_direction")
    ambiguity_status = payload.get("ambiguity_status")
    timeframe = payload.get("timeframe")
    metric = payload.get("requested_metric")
    confidence = payload.get("confidence")
    evidence = payload.get("required_evidence")
    calculations = payload.get("calculations")
    clarification = payload.get("clarification_question")
    is_follow_up = payload.get("is_follow_up", deterministic.is_follow_up)

    if not isinstance(intent, str) or intent not in _INTENTS:
        return None
    if not isinstance(direction, str) or direction not in _TEMPORAL_DIRECTIONS:
        return None
    if not isinstance(ambiguity_status, str) or ambiguity_status not in _AMBIGUITY_STATUSES:
        return None
    if timeframe is not None and (not isinstance(timeframe, str) or len(timeframe) > 80):
        return None
    if not isinstance(metric, str) or not metric.strip() or len(metric) > 80:
        return None
    if isinstance(confidence, bool) or not isinstance(confidence, (int, float)):
        return None
    confidence_value = float(confidence)
    if not math.isfinite(confidence_value) or not 0 <= confidence_value <= 1:
        return None
    if not isinstance(evidence, list) or not all(isinstance(item, str) for item in evidence):
        return None
    if not isinstance(calculations, list) or not all(isinstance(item, str) for item in calculations):
        return None
    if not isinstance(is_follow_up, bool):
        return None
    if clarification is not None and not isinstance(clarification, str):
        return None
    if intent == "historical_performance" and direction == "future":
        return None
    if intent == "future_outlook" and direction == "historical":
        return None

    if any(item not in _EVIDENCE_CATEGORIES for item in evidence):
        return None
    if any(item not in _CALCULATIONS for item in calculations):
        return None
    validated_evidence = tuple(dict.fromkeys(evidence))
    validated_calculations = tuple(dict.fromkeys(calculations))
    if timeframe and direction == "unspecified" and ambiguity_status == "clear":
        return None
    if intent == "historical_performance" and "historical_prices" not in validated_evidence:
        return None
    if intent in {"company_business", "risk_analysis"} and "company_documents" not in validated_evidence:
        return None
    required_evidence_by_intent = {
        "industry_growth": {"industry_data"},
        "company_catalyst": {"company_documents", "industry_data"},
        "financial_impact": {"company_documents", "industry_data", "quarterly_statements"},
    }
    if not required_evidence_by_intent.get(intent, set()).issubset(validated_evidence):
        return None
    if "industry_data" in deterministic.required_evidence and "industry_data" not in validated_evidence:
        return None
    if metric in {"debt_metrics", "quarterly_debt_metrics"} and "financial_statements" not in validated_evidence:
        return None
    if metric in {"quarterly_results", "quarterly_debt_metrics"} and "quarterly_statements" not in validated_evidence:
        return None
    if metric == "cagr" and "cagr" not in validated_calculations:
        return None
    if metric == "total_return" and "dividend_data" not in validated_evidence:
        return None
    if ambiguity_status == "clear" and not validated_evidence:
        return None
    if confidence_value < 0.55 and ambiguity_status == "clear":
        ambiguity_status = "needs_clarification"
    if ambiguity_status == "needs_clarification":
        clarification = (clarification or "").strip()[:300] or deterministic.clarification_question
    else:
        clarification = None

    return QuestionPlan(
        intent=intent,
        active_stock=_normalize_symbol(active_stock),
        timeframe=timeframe.strip() if timeframe else None,
        requested_metric=metric.strip(),
        temporal_direction=direction,
        required_evidence=validated_evidence or deterministic.required_evidence,
        calculations=validated_calculations,
        confidence=confidence_value,
        ambiguity_status=ambiguity_status,
        clarification_question=clarification,
        is_follow_up=is_follow_up,
        understanding_source="llm",
    )


def understand_question(
    query: str,
    active_stock: str,
    llm_call: Callable[[str], str] | None = None,
) -> QuestionPlan:
    """Build a validated question plan, using the LLM only when rules are uncertain."""
    deterministic = _deterministic_plan(query, active_stock)
    if deterministic.intent == "out_of_scope":
        return deterministic
    if deterministic.sub_questions:
        if llm_call is None or all(
            part.confidence >= 0.82 and part.ambiguity_status == "clear"
            for part in deterministic.sub_questions
        ):
            return deterministic
        resolved_parts = tuple(
            understand_question(part.query or "", deterministic.active_stock, llm_call)
            if part.confidence < 0.82 or part.ambiguity_status != "clear"
            else part
            for part in deterministic.sub_questions
        )
        return _combine_sub_questions(deterministic.query or query, resolved_parts)
    if llm_call is None or (
        deterministic.confidence >= 0.82
        and deterministic.ambiguity_status == "clear"
    ):
        return deterministic

    try:
        response = llm_call(_question_understanding_prompt(query, deterministic.active_stock))
    except Exception as error:
        LOGGER.warning(
            "Question-understanding LLM unavailable; using deterministic plan (%s).",
            type(error).__name__,
        )
        return replace(deterministic, understanding_source="deterministic_fallback")

    validated = _parse_llm_plan(response, deterministic.active_stock, deterministic)
    if validated is None:
        LOGGER.warning("Question-understanding LLM returned an invalid plan; using deterministic plan.")
        return replace(deterministic, understanding_source="deterministic_fallback")
    return validated


def deterministic_question_plan(query: str, active_stock: str) -> QuestionPlan:
    """Return the deterministic plan without attempting any provider call."""
    return _deterministic_plan(query, active_stock)


def legacy_intent_flags(plan: QuestionPlan) -> dict[str, object]:
    """Expose the validated plan through existing response-branch flags."""
    return {
        "horizon": plan.timeframe,
        "forecast": plan.temporal_direction == "future",
        "historical_performance": plan.intent == "historical_performance",
        "comparison": plan.intent == "comparison",
        "bearish_case": plan.intent == "risk_analysis" and plan.requested_metric == "bearish_case",
        "fundamentals": plan.intent == "fundamentals",
        "technicals": plan.intent == "technical_analysis",
        "news": plan.intent == "news",
        "industry_growth": plan.intent == "industry_growth",
        "company_catalyst": plan.intent == "company_catalyst",
        "financial_impact": plan.intent == "financial_impact",
        "risks": plan.intent == "risk_analysis",
        "macro": plan.intent == "macro_impact",
        "company_business": plan.intent in {
            "company_business",
            "industry_growth",
            "company_catalyst",
            "financial_impact",
        },
    }
