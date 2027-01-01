"""Service entry points for FinSense AI RAG operations."""

from __future__ import annotations

import argparse
import importlib
import json
import logging
import math
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from pathlib import Path
from typing import Any
try:
    from .telemetry import stage, timed
except ImportError:
    from telemetry import stage, timed

PIPELINE_ROOT = Path(__file__).resolve().parent
RAG_ROOT = PIPELINE_ROOT.parent
LOGGER = logging.getLogger(__name__)
for _module_root in (PIPELINE_ROOT, RAG_ROOT):
    if str(_module_root) not in sys.path:
        sys.path.insert(0, str(_module_root))


def calculate_historical_metrics(*args, **kwargs):
    module = importlib.import_module("analysis.historical_metrics")
    return module.calculate_historical_metrics(*args, **kwargs)

def analyze_strength(*args, **kwargs):
    module = importlib.import_module("analysis.strength_analyzer")
    return module.analyze_strength(*args, **kwargs)

def fetch_selective_fundamental_evidence(*args, **kwargs):
    module = importlib.import_module("analysis.strength_analyzer")
    return module.fetch_selective_fundamental_evidence(*args, **kwargs)

def generate_finrobot_response(*args, **kwargs):
    module = importlib.import_module("llm.finrobot_agent")
    return module.generate_finrobot_response(*args, **kwargs)

def understand_agent_question(*args, **kwargs):
    module = importlib.import_module("llm.finrobot_agent")
    return module.understand_agent_question(*args, **kwargs)

def get_historical_data(*args, **kwargs):
    module = importlib.import_module("market.stocks")
    return module.get_historical_data(*args, **kwargs)

def calculate_technicals(*args, **kwargs):
    module = importlib.import_module("market.technicals")
    return module.calculate_technicals(*args, **kwargs)


def _pipeline_module(name: str):
    """Import store modules lazily so chat does not pay for ChromaDB startup."""
    try:
        return importlib.import_module(f".{name}", __package__)
    except (ImportError, TypeError):
        return importlib.import_module(name)


@timed("company_retrieval")
def _company_knowledge_for_plan(question_plan: Any, query: str) -> dict[str, Any] | None:
    required_evidence = tuple(getattr(question_plan, "required_evidence", ()) or ())
    if not {"company_documents", "industry_data"}.intersection(required_evidence):
        return None
    try:
        return _pipeline_module("retrieve").retrieve_company_knowledge(question_plan, query)
    except Exception as error:
        LOGGER.warning(
            "Company-document retrieval failed for %s (%s).",
            getattr(question_plan, "active_stock", "unknown"),
            type(error).__name__,
        )
        warnings = ["Company-document retrieval is temporarily unavailable."]
        if "industry_data" in required_evidence:
            warnings.append("Industry research retrieval is temporarily unavailable.")
        return {
            "symbol": getattr(question_plan, "active_stock", ""),
            "status": "unavailable",
            "documents": [],
            "warnings": warnings,
        }


def build_universe_documents(*args: Any, **kwargs: Any) -> Any:
    return _pipeline_module("build_documents").build_universe_documents(*args, **kwargs)


def resolve_symbol_selection(*args: Any, **kwargs: Any) -> Any:
    return _pipeline_module("build_documents").resolve_symbol_selection(*args, **kwargs)


def upsert_documents(*args: Any, **kwargs: Any) -> Any:
    return _pipeline_module("embed_store").upsert_documents(*args, **kwargs)


def get_store_stats(*args: Any, **kwargs: Any) -> Any:
    return _pipeline_module("embed_store").get_store_stats(*args, **kwargs)


def get_stock(*args: Any, **kwargs: Any) -> Any:
    return _pipeline_module("retrieve").get_stock(*args, **kwargs)


def search_by_text_filters(*args: Any, **kwargs: Any) -> Any:
    return _pipeline_module("retrieve").search_by_text_filters(*args, **kwargs)


@timed("market_news_fundamentals")
def _analyze_symbols(symbols: list[str], include_news: bool = True) -> dict[str, dict[str, Any]]:
    """Run one analysis per distinct symbol, in parallel when comparing."""
    unique: list[str] = []
    for symbol in symbols:
        cleaned = (symbol or "").strip()
        if cleaned and cleaned not in unique:
            unique.append(cleaned)
    if not unique:
        return {}
    if len(unique) == 1:
        return {unique[0]: analyze_strength(unique[0], include_news=include_news)}
    with ThreadPoolExecutor(max_workers=len(unique)) as pool:
        futures = {
            symbol: pool.submit(analyze_strength, symbol, include_news)
            for symbol in unique
        }
        return {symbol: future.result() for symbol, future in futures.items()}


def _historical_period_for_plan(question_plan: Any) -> str:
    timeframe = str(getattr(question_plan, "timeframe", None) or "").strip().lower()
    if timeframe.startswith("since ") or "maximum available" in timeframe or timeframe in {"max", "all-time", "all time"}:
        return "max"
    years = re.search(r"\b(\d+)\s+years?\b", timeframe)
    if years:
        count = int(years.group(1))
        return "1y" if count <= 1 else "3y" if count <= 3 else "5y" if count <= 5 else "max"
    months = re.search(r"\b(\d+)\s+months?\b", timeframe)
    if months:
        count = int(months.group(1))
        return "1y" if count <= 12 else "3y" if count <= 36 else "5y"
    return "1y"


@timed("financial_data")
def _selective_evidence_for_plan(question_plan: Any) -> dict[str, Any] | None:
    """Fetch only the provider evidence directly required by a clear plan."""
    symbol = str(getattr(question_plan, "active_stock", "") or "")
    intent = getattr(question_plan, "intent", "")
    metric = getattr(question_plan, "requested_metric", "")
    calculations = tuple(getattr(question_plan, "calculations", ()) or ())
    timeframe = getattr(question_plan, "timeframe", None)

    if intent == "historical_performance":
        period = _historical_period_for_plan(question_plan)
        history = get_historical_data(symbol, period=period)
        return {
            "kind": "historical_performance",
            "historical_metrics": calculate_historical_metrics(
                history,
                symbol,
                requested_period=period,
                timeframe=timeframe,
            ),
        }

    if intent == "technical_analysis":
        period = _historical_period_for_plan(question_plan)
        history = get_historical_data(symbol, period=period)
        technicals = calculate_technicals(history)
        coverage = calculate_historical_metrics(
            history,
            symbol,
            requested_period=period,
            timeframe=timeframe,
        )["coverage"]
        return {
            "kind": "technical_analysis",
            "technical_evidence": {
                "symbol": symbol,
                "source": history.attrs.get("source", "Yahoo Finance"),
                "retrieved_at": history.attrs.get("retrieved_at"),
                "reporting_period": technicals.get("date"),
                "freshness_status": coverage.get("freshness_status"),
                "status": "available" if technicals.get("is_valid") else "unavailable",
                "unit": "provider-reported price and indicator units",
                "units": {
                    "close": "provider currency per share",
                    "rsi": "index_points",
                    "sma_20": "provider currency per share",
                    "sma_50": "provider currency per share",
                    "sma_200": "provider currency per share",
                    "ema_20": "provider currency per share",
                    "return_1m_percent": "percent",
                    "return_3m_percent": "percent",
                    "return_6m_percent": "percent",
                },
                "indicators": technicals if technicals.get("is_valid") else {},
                "coverage": coverage,
                "missing_data_status": (
                    "none" if technicals.get("is_valid")
                    else technicals.get("error") or "Required technical indicators are unavailable."
                ),
            },
        }

    if intent == "fundamentals" and metric in {
        "debt_metrics",
        "quarterly_debt_metrics",
        "quarterly_results",
    }:
        return {
            "kind": "financial_statements",
            "financial_evidence": fetch_selective_fundamental_evidence(
                symbol,
                metric,
                calculations=calculations,
            ),
        }

    if intent in {"company_business", "industry_growth", "company_catalyst"}:
        return {"kind": "company_knowledge"}

    if intent == "financial_impact":
        return {
            "kind": "financial_impact",
            "financial_evidence": fetch_selective_fundamental_evidence(
                symbol,
                "quarterly_results",
                calculations=calculations,
            ),
        }

    return None


def _sub_question_heading(question_plan: Any) -> str:
    intent = getattr(question_plan, "intent", "")
    timeframe = str(getattr(question_plan, "timeframe", None) or "").strip()
    metric = str(getattr(question_plan, "requested_metric", "") or "").replace("_", " ")
    if intent == "current_analysis":
        return "Current performance"
    if intent == "future_outlook":
        horizon = re.sub(r"\byears?\b", "year", timeframe)
        if horizon and re.search(r"\b\d+\s+year\b", horizon):
            horizon = re.sub(r"\b(\d+)\s+year\b", r"\1-year", horizon)
        return f"{horizon} outlook".title() if horizon else "Future outlook"
    if intent == "historical_performance":
        period = re.sub(r"\byears?\b", "year", timeframe)
        if period and re.search(r"\b\d+\s+year\b", period):
            period = re.sub(r"\b(\d+)\s+year\b", r"\1-year", period)
        label = "CAGR" if metric == "cagr" else metric.title()
        return f"Historical {period} {label}".strip()
    return intent.replace("_", " ").title()


def _respond_to_sub_questions(args: argparse.Namespace, question_plan: Any) -> dict[str, Any]:
    plans = tuple(getattr(question_plan, "sub_questions", ()) or ())
    evidence_by_plan = {
        id(plan): (
            None
            if plan.ambiguity_status == "needs_clarification"
            else _selective_evidence_for_plan(plan)
        )
        for plan in plans
    }
    needs_strength = any(
        plan.ambiguity_status != "needs_clarification"
        and evidence_by_plan[id(plan)] is None
        for plan in plans
    )
    analyses = (
        _analyze_symbols(
            [args.symbol, getattr(args, "compare_symbol", "")],
            include_news=not args.skip_news,
        )
        if needs_strength
        else {}
    )
    strength = analyses.get((args.symbol or "").strip()) or {}
    analysis_components = strength.get("components") or {}
    fundamental_values = (analysis_components.get("fundamentals") or {}).get("values") or {}
    technical_values = (analysis_components.get("technical") or {}).get("values") or {}
    strength_document = {
        "type": "strength",
        "symbol": strength.get("symbol") or question_plan.active_stock,
        "company_name": fundamental_values.get("company_name") or args.symbol,
        "strength": strength,
        "comparison_strength": analyses.get((getattr(args, "compare_symbol", "") or "").strip()),
        "source_metadata": {
            "market_updated_at": technical_values.get("date"),
            "fundamentals_retrieved_at": fundamental_values.get("retrieved_at"),
            "analysis_generated_at": strength.get("generated_at"),
            "cached_document": False,
        },
    }

    responses: list[dict[str, Any]] = []
    for plan in plans:
        query = str(getattr(plan, "query", None) or args.query)
        selective_evidence = evidence_by_plan[id(plan)]
        if plan.ambiguity_status == "needs_clarification":
            document = {"type": "selective", "symbol": plan.active_stock, "selective_evidence": {}}
        elif selective_evidence is not None:
            company_knowledge = _company_knowledge_for_plan(plan, query)
            if company_knowledge is not None:
                selective_evidence["company_knowledge"] = company_knowledge
            document = {
                "type": "selective",
                "symbol": plan.active_stock,
                "selective_evidence": selective_evidence,
            }
        else:
            document = strength_document
        response = generate_finrobot_response(
            document,
            query,
            fast=args.fast,
            question_plan=plan,
        )
        responses.append({
            "heading": _sub_question_heading(plan),
            "response": response,
        })

    combined_answer = "\n\n".join(
        f"{item['heading']}\n{item['response'].get('answer', '').strip()}"
        for item in responses
    )
    providers = list(dict.fromkeys(item["response"].get("provider", "unknown") for item in responses))
    models = list(dict.fromkeys(item["response"].get("model", "unknown") for item in responses))
    return {
        "symbol": question_plan.active_stock,
        "question_plan": question_plan.to_dict(),
        "document": {"type": "multi_intent", "sub_responses": responses},
        "response": {
            "provider": providers[0] if len(providers) == 1 else "mixed",
            "model": models[0] if len(models) == 1 else "multiple",
            "answer": combined_answer,
        },
    }


def refresh_universe(
    use_all: bool = False,
    search: str = "",
    offset: int = 0,
    limit: int = 0,
    include_news: bool = True,
    skip_invalid_market: bool = False,
    force_refresh_universe: bool = False,
) -> dict[str, Any]:
    selected_symbols = resolve_symbol_selection(
        use_all=use_all,
        search=search,
        offset=offset,
        limit=limit,
        force_refresh_universe=force_refresh_universe,
    )
    documents = build_universe_documents(
        selected_symbols,
        include_news=include_news,
        skip_invalid_market=skip_invalid_market,
    )
    payload = upsert_documents(documents)
    return {
        "selected_symbols": len(selected_symbols),
        "processed_documents": len(documents),
        "store": get_store_stats(),
        "items": [
            {
                "symbol": document.get("symbol"),
                "company_name": document.get("company_name"),
                "market_valid": bool(document.get("market", {}).get("is_valid")),
                "news_valid": bool(document.get("news", {}).get("is_valid")),
            }
            for document in documents
        ],
        "store_item_count": len(payload.get("items", [])),
    }


def get_cached_stocks(
    symbols: list[str],
    include_news: bool = True,
    cached_only: bool = True,
) -> list[dict[str, Any]]:
    """Load several stock records while reusing this process's Chroma client."""
    return [
        get_stock(
            symbol,
            include_news=include_news,
            cached_only=cached_only,
        )
        for symbol in symbols
    ]


def _sanitize_json_values(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: _sanitize_json_values(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_sanitize_json_values(item) for item in value]
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    return value


def _write_json(value: Any) -> None:
    print(
        json.dumps(
            _sanitize_json_values(value),
            ensure_ascii=False,
            allow_nan=False,
        )
    )


def parse_args(argv=None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="FinSense AI RAG service wrapper.")
    subparsers = parser.add_subparsers(dest="command", required=True)

    stock_parser = subparsers.add_parser("stock", help="Get one stock intelligence item.")
    stock_parser.add_argument("symbol")
    stock_parser.add_argument("--company-name", default="")
    stock_parser.add_argument("--refresh", action="store_true")
    stock_parser.add_argument("--skip-news", action="store_true")
    stock_parser.add_argument("--cached-only", action="store_true")

    strength_parser = subparsers.add_parser("strength", help="Run deterministic Hype versus Reality analysis.")
    strength_parser.add_argument("symbol")
    strength_parser.add_argument("--with-ai", action="store_true")
    strength_parser.add_argument("--query", default="Explain this strength analysis.")

    stocks_parser = subparsers.add_parser("stocks", help="Get several cached stock intelligence items.")
    stocks_parser.add_argument("--symbols", required=True, help="Comma-separated NSE symbols")
    stocks_parser.add_argument("--skip-news", action="store_true")
    stocks_parser.add_argument("--cached-only", action="store_true")

    search_parser = subparsers.add_parser("search", help="Search across stored intelligence.")
    search_parser.add_argument("--query", default="")
    search_parser.add_argument("--limit", type=int, default=10)
    search_parser.add_argument("--trend", default="")
    search_parser.add_argument("--sentiment", default="")
    search_parser.add_argument("--hype-label", default="")

    response_parser = subparsers.add_parser("respond", help="Generate a FinRobot-style LLM response.")
    response_parser.add_argument("--symbol", required=True)
    response_parser.add_argument("--query", required=True)
    response_parser.add_argument("--refresh", action="store_true")
    response_parser.add_argument("--skip-news", action="store_true")
    response_parser.add_argument("--cached-only", action="store_true")
    response_parser.add_argument("--compare-symbol", default="", help="Optional NSE peer symbol for a grounded comparison")
    response_parser.add_argument("--fast", action="store_true", help="Return a local, data-grounded answer without an LLM call.")

    portfolio_parser = subparsers.add_parser("portfolio", help="Generate an explanation from validated portfolio facts.")
    portfolio_parser.add_argument("--query", required=True)
    portfolio_parser.add_argument("--facts", required=True)

    refresh_parser = subparsers.add_parser("refresh", help="Build and embed a stock batch.")
    refresh_parser.add_argument("--all", action="store_true")
    refresh_parser.add_argument("--search", default="")
    refresh_parser.add_argument("--offset", type=int, default=0)
    refresh_parser.add_argument("--limit", type=int, default=0)
    refresh_parser.add_argument("--skip-news", action="store_true")
    refresh_parser.add_argument("--skip-invalid-market", action="store_true")
    refresh_parser.add_argument("--force-refresh-universe", action="store_true")

    subparsers.add_parser("stats", help="Inspect the vector store.")

    return parser.parse_args(argv)


def main(argv=None) -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    args = parse_args(argv)

    if args.command == "stock":
        result = get_stock(
            args.symbol,
            company_name=args.company_name,
            refresh=args.refresh,
            include_news=not args.skip_news,
            cached_only=args.cached_only,
        )
        _write_json(result)
        return

    if args.command == "strength":
        result = analyze_strength(args.symbol)
        if args.with_ai:
            document = {
                "type": "strength",
                "symbol": result.get("symbol"),
                "company_name": result.get("symbol"),
                "strength": result,
            }
            ai = generate_finrobot_response(document, args.query)
            result["ai"] = {
                "answer": ai.get("answer"),
                "provider": ai.get("provider"),
                "model": ai.get("model"),
            }
        _write_json(result)
        return

    if args.command == "stocks":
        symbols = [symbol.strip() for symbol in args.symbols.split(",") if symbol.strip()]
        if not symbols:
            raise ValueError("At least one stock symbol is required.")
        result = get_cached_stocks(
            symbols,
            include_news=not args.skip_news,
            cached_only=args.cached_only,
        )
        _write_json(result)
        return

    if args.command == "search":
        result = search_by_text_filters(
            query=args.query,
            limit=args.limit,
            trend=args.trend,
            sentiment=args.sentiment,
            hype_label=args.hype_label,
        )
        _write_json(result)
        return

    if args.command == "respond":
        if not (args.symbol or "").strip():
            raise ValueError("A stock symbol is required for analysis.")
        with stage("question_understanding"):
            question_plan = understand_agent_question(args.query, args.symbol, fast=args.fast)
        if question_plan.intent == "out_of_scope":
            response = generate_finrobot_response(
                {"type": "strength", "symbol": question_plan.active_stock, "strength": {}},
                args.query,
                fast=True,
                question_plan=question_plan,
            )
            _write_json({
                "symbol": question_plan.active_stock,
                "question_plan": question_plan.to_dict(),
                "response": response,
            })
            return
        if question_plan.sub_questions:
            _write_json(_respond_to_sub_questions(args, question_plan))
            return
        if question_plan.ambiguity_status == "needs_clarification":
            response = generate_finrobot_response(
                {"type": "strength", "symbol": args.symbol, "strength": {}},
                args.query,
                fast=True,
                question_plan=question_plan,
            )
            _write_json({
                "symbol": question_plan.active_stock,
                "question_plan": question_plan.to_dict(),
                "response": response,
            })
            return

        with stage("evidence_retrieval"), ThreadPoolExecutor(max_workers=2) as pool:
            knowledge_task = pool.submit(copy_context().run, _company_knowledge_for_plan, question_plan, args.query)
            financial_task = pool.submit(copy_context().run, _selective_evidence_for_plan, question_plan)
            company_knowledge = knowledge_task.result()
            selective_evidence = financial_task.result()
        if selective_evidence is not None:
            if company_knowledge is not None:
                selective_evidence["company_knowledge"] = company_knowledge
            document = {
                "type": "selective",
                "symbol": question_plan.active_stock,
                "selective_evidence": selective_evidence,
            }
            response = generate_finrobot_response(
                document,
                args.query,
                fast=args.fast,
                question_plan=question_plan,
            )
            _write_json({
                "symbol": question_plan.active_stock,
                "question_plan": question_plan.to_dict(),
                "document": document,
                "response": response,
            })
            return

        # The strength engine already retrieves verified market, fundamental,
        # technical, and news evidence. Reusing it avoids a second network
        # round-trip through the cached market document and keeps chat latency
        # bounded by the slowest provider instead of the sum of all providers.
        analyses = _analyze_symbols(
            [args.symbol, args.compare_symbol],
            include_news=not args.skip_news,
        )
        strength = analyses.get((args.symbol or "").strip())
        if strength is None:
            raise ValueError("A stock symbol is required for analysis.")
        comparison_strength = (
            analyses.get((args.compare_symbol or "").strip())
            if args.compare_symbol
            else None
        )

        components = strength.get("components") or {}
        fundamental_values = (components.get("fundamentals") or {}).get("values") or {}
        technical_values = (components.get("technical") or {}).get("values") or {}
        document = {
            "type": "strength",
            "symbol": strength.get("symbol") or args.symbol,
            "company_name": fundamental_values.get("company_name") or args.symbol,
            "strength": strength,
            "comparison_strength": comparison_strength,
            "source_metadata": {
                "market_updated_at": technical_values.get("date"),
                "fundamentals_retrieved_at": fundamental_values.get("retrieved_at"),
                "analysis_generated_at": strength.get("generated_at"),
                "cached_document": False,
            },
        }
        if company_knowledge is not None:
            document["company_knowledge"] = company_knowledge
        result = {
            "symbol": document.get("symbol") or args.symbol,
            "question_plan": question_plan.to_dict(),
            "document": document,
            "response": generate_finrobot_response(
                document,
                args.query,
                fast=args.fast,
                question_plan=question_plan,
            ),
        }
        _write_json(result)
        return

    if args.command == "portfolio":
        try:
            facts = json.loads(args.facts)
        except json.JSONDecodeError as error:
            raise ValueError("Portfolio facts must be valid JSON.") from error
        result = generate_finrobot_response(
            {"type": "portfolio", "facts": facts, "symbol": "PORTFOLIO", "company_name": "Portfolio"},
            args.query,
        )
        _write_json({"response": result["answer"], "provider": result["provider"], "model": result["model"]})
        return

    if args.command == "refresh":
        result = refresh_universe(
            use_all=args.all,
            search=args.search,
            offset=args.offset,
            limit=args.limit,
            include_news=not args.skip_news,
            skip_invalid_market=args.skip_invalid_market,
            force_refresh_universe=args.force_refresh_universe,
        )
        _write_json(result)
        return

    _write_json(get_store_stats())


if __name__ == "__main__":
    main()
