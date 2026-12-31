"""Retrieve stock intelligence from the FinSense AI semantic vector store."""

from __future__ import annotations

import argparse
import copy
import json
import logging
import math
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
from typing import Any

from dotenv import load_dotenv
try:
    from ..news.article_quality import is_news_article
except ImportError:
    from news.article_quality import is_news_article

try:
    from .embed_store import (
        CHROMA_DIR,
        get_item_by_symbol,
        get_store_stats,
        query_store,
        upsert_single_stock,
    )
except ImportError:
    import sys

    PIPELINE_ROOT = Path(__file__).resolve().parent
    if str(PIPELINE_ROOT) not in sys.path:
        sys.path.insert(0, str(PIPELINE_ROOT))
    from embed_store import CHROMA_DIR, get_item_by_symbol, get_store_stats, query_store, upsert_single_stock


ROOT_ENV_PATH = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(ROOT_ENV_PATH)
MARKET_TTL_MINUTES = max(int(os.getenv("MARKET_TTL_MINUTES") or 30), 1)
NEWS_TTL_MINUTES = max(int(os.getenv("NEWS_TTL_MINUTES") or 180), 1)
CURRENT_NEWS_MAX_AGE_DAYS = 7
COMPANY_KNOWLEDGE_MIN_SCORE = 0.55
COMPANY_KNOWLEDGE_MAX_RESULTS = 5
COMPANY_KNOWLEDGE_MAX_AGE_DAYS = 365
LOGGER = logging.getLogger(__name__)


def _parse_iso_datetime(value: str | None) -> datetime | None:
    if not value:
        return None

    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def _document_timestamp(document: dict[str, Any], key: str) -> datetime | None:
    refresh_metadata = document.get("refresh_metadata") or {}
    return _parse_iso_datetime(refresh_metadata.get(key)) or _parse_iso_datetime(document.get("updated_at"))


def _is_fresh(timestamp: datetime | None, ttl_minutes: int) -> bool:
    if not timestamp:
        return False
    age_seconds = (datetime.now(timezone.utc) - timestamp).total_seconds()
    return age_seconds <= (ttl_minutes * 60)


def _annotate_news_freshness(document: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(document, dict):
        return document

    annotated = copy.deepcopy(document)
    news = annotated.get("news")
    if not isinstance(news, dict):
        return annotated

    rejected = False
    for key in ('articles', 'top_headlines'):
        original = news.get(key) or []
        filtered = [article for article in original if isinstance(article, dict) and is_news_article(article)]
        if len(filtered) != len(original):
            rejected = True
        news[key] = filtered
    if rejected:
        # Old aggregate sentiment/hype included non-news pages; don't present it as evidence.
        news['is_valid'] = False
        news['hype_score'] = None
        news['overall_sentiment'] = None
    article_dates = []
    for article in (news.get("articles") or news.get("top_headlines") or []):
        timestamp = _parse_iso_datetime(article.get("published_date")) if isinstance(article, dict) else None
        if timestamp:
            article_dates.append(timestamp)

    news_timestamp = _document_timestamp(annotated, "news_updated_at")
    article_dates_valid = bool(article_dates) and all(
        0 <= (datetime.now(timezone.utc) - timestamp).total_seconds() <= CURRENT_NEWS_MAX_AGE_DAYS * 24 * 60 * 60
        for timestamp in article_dates
    )
    is_current = bool(news.get("is_valid")) and _is_fresh(news_timestamp, NEWS_TTL_MINUTES) and article_dates_valid
    news["is_current"] = is_current
    news["freshness_status"] = "current" if is_current else "stale"
    news["freshness"] = {
        "status": "current" if is_current else "historical",
        "max_age_days": CURRENT_NEWS_MAX_AGE_DAYS,
    }
    news["historical_only"] = not is_current
    if not is_current:
        news["error"] = "Recent news is unavailable; cached articles are historical only."
    annotated["news"] = news
    return annotated


def get_stock(
    symbol: str,
    company_name: str = "",
    refresh: bool = False,
    include_news: bool = True,
    cached_only: bool = False,
) -> dict[str, Any]:
    normalized_symbol = f"{(symbol or '').strip().upper().removesuffix('.NS')}.NS"
    existing_item = get_item_by_symbol(normalized_symbol)
    existing_document = existing_item.get("document") if existing_item else None

    if cached_only:
        if existing_item:
            cached_item = copy.deepcopy(existing_item)
            cached_item["found"] = True
            cached_item["document"] = _annotate_news_freshness(cached_item.get("document"))
            return cached_item
        return {
            "symbol": normalized_symbol,
            "found": False,
            "document": None,
        }

    if refresh:
        return upsert_single_stock(
            normalized_symbol,
            company_name=company_name,
            include_news=include_news,
            refresh_news=include_news,
        )

    if not existing_document:
        return upsert_single_stock(
            normalized_symbol,
            company_name=company_name,
            include_news=include_news,
            refresh_news=include_news,
        )

    annotated_existing = _annotate_news_freshness(existing_document)
    existing_news = (annotated_existing or {}).get("news") or {}
    existing_market = (annotated_existing or {}).get("market") or {}
    # Older cached documents were built before company metadata was wired into
    # the Yahoo adapter. Refresh those records once so sector/industry can be
    # populated, while respecting an explicit provider-unavailable status on
    # newer records and avoiding an endless refresh loop.
    metadata_missing_from_legacy_document = (
        "metadata_status" not in existing_market
        and not existing_market.get("sector")
        and not existing_market.get("industry")
    )
    if metadata_missing_from_legacy_document:
        return upsert_single_stock(
            normalized_symbol,
            company_name=company_name,
            include_news=include_news,
            refresh_news=include_news,
        )
    market_fresh = _is_fresh(_document_timestamp(existing_document, "market_updated_at"), MARKET_TTL_MINUTES)
    news_fresh = _is_fresh(_document_timestamp(existing_document, "news_updated_at"), NEWS_TTL_MINUTES)
    existing_articles = existing_news.get("articles") or existing_news.get("top_headlines") or []
    news_requires_refresh = include_news and (
        not existing_news.get("is_valid")
        or existing_news.get("is_current") is False
        or len(existing_articles) < 3
    )

    if market_fresh and (not include_news or (news_fresh and not news_requires_refresh)):
        existing_item = copy.deepcopy(existing_item)
        existing_item["document"] = annotated_existing
        return existing_item

    refresh_news = include_news and (not news_fresh or news_requires_refresh)
    return upsert_single_stock(
        normalized_symbol,
        company_name=company_name,
        include_news=include_news,
        refresh_news=refresh_news,
    )


def search(query: str, limit: int = 5) -> list[dict[str, Any]]:
    return [
        {
            "id": item.get("id"),
            "symbol": item.get("symbol"),
            "company_name": item.get("company_name"),
            "score": item.get("score", 0.0),
            "metadata": item.get("metadata"),
            "document": _annotate_news_freshness(item.get("document")),
        }
        for item in query_store(query, limit=max(limit, 1))
    ]


def search_by_text_filters(
    query: str = "",
    limit: int = 25,
    trend: str = "",
    sentiment: str = "",
    hype_label: str = "",
) -> list[dict[str, Any]]:
    where: dict[str, Any] = {}

    normalized_trend = (trend or "").strip()
    normalized_sentiment = (sentiment or "").strip()
    normalized_hype_label = (hype_label or "").strip()

    if normalized_trend:
        where["trend"] = normalized_trend
    if normalized_sentiment:
        where["overall_sentiment"] = normalized_sentiment
    if normalized_hype_label:
        where["hype_label"] = normalized_hype_label

    items = query_store(query, limit=max(limit, 1), where=where or None)
    items.sort(
        key=lambda item: (
            item.get("score", 0.0),
            (item.get("document") or {}).get("updated_at", ""),
        ),
        reverse=True,
    )

    return [
        {
            "id": item.get("id"),
            "symbol": item.get("symbol"),
            "company_name": item.get("company_name"),
            "score": round(item.get("score", 0.0), 6),
            "metadata": item.get("metadata"),
            "document": _annotate_news_freshness(item.get("document")),
        }
        for item in items[: max(limit, 1)]
    ]


def _plan_field(question_plan: Any, name: str, default: Any = None) -> Any:
    if isinstance(question_plan, dict):
        return question_plan.get(name, default)
    return getattr(question_plan, name, default)


def _latest_question(query: str) -> str:
    marker = "Latest user question:"
    return str(query or "").split(marker, 1)[-1].strip()


def _company_document_types(question_plan: Any) -> list[str]:
    intent = _plan_field(question_plan, "intent", "")
    metric = str(_plan_field(question_plan, "requested_metric", "") or "")
    required_evidence = _plan_field(question_plan, "required_evidence", ()) or ()
    if intent == "industry_growth":
        return ["industry_report"]
    if intent in {"company_catalyst", "financial_impact"}:
        return [
            "annual_report",
            "quarterly_report",
            "financial_disclosure",
            "exchange_announcement",
            "investor_presentation",
            "company_profile",
            "industry_report",
        ]
    if intent == "company_business":
        if metric == "company_disclosures":
            return ["annual_report", "quarterly_report", "financial_disclosure", "exchange_announcement"]
        if metric == "segment_analysis":
            return ["annual_report", "quarterly_report", "investor_presentation", "company_profile"]
        if metric == "commercial_pipeline":
            return ["exchange_announcement", "financial_disclosure", "annual_report", "quarterly_report", "investor_presentation"]
        if metric in {"expansion_plans", "operational_capacity"}:
            return ["annual_report", "quarterly_report", "exchange_announcement", "investor_presentation"]
        if metric == "management_commentary":
            return ["annual_report", "quarterly_report", "investor_presentation"]
        return ["company_profile", "annual_report", "quarterly_report", "investor_presentation"]
    if intent == "risk_analysis":
        types = ["annual_report", "quarterly_report", "financial_disclosure", "exchange_announcement"]
        if "industry_data" in required_evidence:
            types.append("industry_report")
        return types
    if "quarterly_statements" in (_plan_field(question_plan, "required_evidence", ()) or ()):
        return ["quarterly_report", "financial_disclosure", "exchange_announcement"]
    if "financial_statements" in (_plan_field(question_plan, "required_evidence", ()) or ()):
        return ["annual_report", "quarterly_report", "financial_disclosure"]
    return ["annual_report", "quarterly_report", "financial_disclosure", "exchange_announcement"]


def retrieve_company_knowledge(
    question_plan: Any,
    query: str,
    as_of: datetime | None = None,
) -> dict[str, Any]:
    """Retrieve source-attributed company documents relevant to the validated plan."""
    symbol = str(_plan_field(question_plan, "active_stock", "") or "").strip().upper()
    required_evidence = _plan_field(question_plan, "required_evidence", ()) or ()
    base = {
        "symbol": symbol,
        "status": "unavailable",
        "documents": [],
        "min_relevance_score": COMPANY_KNOWLEDGE_MIN_SCORE,
        "retrieved_at": datetime.now(timezone.utc).isoformat(),
        "warnings": [],
    }
    if not {"company_documents", "industry_data"}.intersection(required_evidence):
        return {**base, "status": "not_requested"}
    if not symbol:
        return {**base, "warnings": ["No active stock was available for company-document retrieval."]}

    raw_query = _latest_question(query)
    query_terms = " ".join(
        part
        for part in (
            raw_query,
            f"intent {_plan_field(question_plan, 'intent', '')}",
            f"metric {_plan_field(question_plan, 'requested_metric', '')}",
            f"timeframe {_plan_field(question_plan, 'timeframe', '') or ''}",
            f"temporal direction {_plan_field(question_plan, 'temporal_direction', '')}",
            symbol,
        )
        if part
    )
    where = {
        "$and": [
            {"symbol": symbol},
            {"document_type": {"$in": _company_document_types(question_plan)}},
        ],
    }
    try:
        from .embed_store import query_store

        candidates = query_store(
            query_terms,
            limit=COMPANY_KNOWLEDGE_MAX_RESULTS * 3,
            where=where,
            include_embeddings=True,
            migrate_legacy=False,
        )
    except Exception as error:
        LOGGER.warning(
            "Company-document vector retrieval failed for %s (%s).",
            symbol,
            type(error).__name__,
        )
        return {**base, "status": "unavailable", "warnings": ["Company-document retrieval is temporarily unavailable."]}

    valid_candidates = []
    for candidate in candidates:
        metadata = candidate.get("metadata") or {}
        candidate_symbol = str(candidate.get("symbol") or metadata.get("symbol") or "").upper()
        score = candidate.get("score")
        try:
            score = float(score)
        except (TypeError, ValueError):
            continue
        if (
            candidate_symbol != symbol
            or str(metadata.get("symbol") or "").upper() != symbol
            or not math.isfinite(score)
            or score < COMPANY_KNOWLEDGE_MIN_SCORE
            or metadata.get("document_type") not in _company_document_types(question_plan)
            or metadata.get("source_type") not in {"regulator", "company_ir", "secondary_provider", "industry_source"}
            or not str(candidate.get("text") or "").strip()
        ):
            continue
        if not (
            metadata.get("document_type")
            and metadata.get("reporting_period")
            and metadata.get("publication_date")
            and metadata.get("source_name")
            and str(metadata.get("source_url") or "").startswith("https://")
        ):
            continue
        valid_candidates.append(candidate)

    best_chunk_per_document: dict[str, dict[str, Any]] = {}
    for candidate in valid_candidates:
        metadata = candidate.get("metadata") or {}
        key = str(
            metadata.get("document_id")
            or "|".join((
                str(metadata.get("symbol") or ""),
                str(metadata.get("document_type") or ""),
                str(metadata.get("reporting_period") or ""),
                str(metadata.get("source_url") or ""),
            ))
        )
        current = best_chunk_per_document.get(key)
        if current is None or float(candidate["score"]) > float(current["score"]):
            best_chunk_per_document[key] = candidate
    valid_candidates = list(best_chunk_per_document.values())

    if not valid_candidates:
        status = "low_confidence" if candidates else "empty"
        requested_company_docs = "company_documents" in required_evidence
        requested_industry_data = "industry_data" in required_evidence
        if requested_company_docs and requested_industry_data:
            evidence_label = "company disclosures or dated industry research"
        elif requested_industry_data:
            evidence_label = "dated industry research"
        else:
            evidence_label = "company documents"
        message = (
            f"No {evidence_label} met the relevance and source requirements."
            if candidates else
            f"No indexed {evidence_label} matched this stock and question."
        )
        return {**base, "status": status, "warnings": [message]}

    since_match = re.search(r"\bsince\s+(19\d{2}|20\d{2})\b", raw_query, re.IGNORECASE)
    year_match = re.search(r"\b(19\d{2}|20\d{2})\b", raw_query)
    requested_year = year_match.group(1) if year_match and not since_match else None
    requested_since_year = since_match.group(1) if since_match else None
    if requested_since_year:
        start_year = int(requested_since_year)
        valid_candidates = [
            candidate for candidate in valid_candidates
            if any(
                int(year) >= start_year
                for year in re.findall(
                    r"(?:19\d{2}|20\d{2})",
                    str((candidate.get("metadata") or {}).get("reporting_period") or ""),
                )
            )
        ]
        if not valid_candidates:
            return {
                **base,
                "status": "empty",
                "warnings": [f"No indexed company document covers a reporting period since {requested_since_year}."],
            }
    elif requested_year:
        valid_candidates = [
            candidate for candidate in valid_candidates
            if requested_year in str((candidate.get("metadata") or {}).get("reporting_period") or "")
        ]
        if not valid_candidates:
            return {
                **base,
                "status": "empty",
                "warnings": [f"No indexed company document covers reporting period {requested_year}."],
            }

    reference_time = as_of or datetime.now(timezone.utc)
    if reference_time.tzinfo is None:
        reference_time = reference_time.replace(tzinfo=timezone.utc)
    documents = []
    for candidate in valid_candidates:
        metadata = candidate.get("metadata") or {}
        try:
            published = datetime.fromisoformat(str(metadata["publication_date"]).replace("Z", "+00:00"))
            if published.tzinfo is None:
                published = published.replace(tzinfo=timezone.utc)
        except (KeyError, ValueError):
            continue
        if published > reference_time + timedelta(days=1):
            continue
        age_days = max(0, (reference_time - published).days)
        documents.append({
            "symbol": symbol,
            "document_type": metadata["document_type"],
            "reporting_period": metadata["reporting_period"],
            "publication_date": published.date().isoformat(),
            "retrieved_at": base["retrieved_at"],
            "evidence_kind": (
                "industry_research"
                if metadata.get("source_type") == "industry_source"
                else "retrieved_document_text"
            ),
            "source_name": metadata["source_name"],
            "source_url": metadata["source_url"],
            "source_type": metadata.get("source_type") or "unknown",
            "relevance_score": round(float(candidate["score"]), 6),
            "temporal_status": (
                "historical" if requested_year or age_days > COMPANY_KNOWLEDGE_MAX_AGE_DAYS else "current"
            ),
            "freshness_status": "stale" if age_days > COMPANY_KNOWLEDGE_MAX_AGE_DAYS else "fresh",
            "text": str(candidate.get("text") or "").strip()[:3500],
        })

    if not documents:
        return {**base, "status": "low_confidence", "warnings": ["Matched documents lacked valid publication dates."]}

    documents.sort(
        key=lambda item: (item["relevance_score"], item["publication_date"]),
        reverse=True,
    )
    requested_company_docs = "company_documents" in required_evidence
    requested_industry_data = "industry_data" in required_evidence
    if requested_company_docs and requested_industry_data:
        category_documents = []
        for is_industry in (False, True):
            preferred = next(
                (
                    item for item in documents
                    if (item["source_type"] == "industry_source") == is_industry
                ),
                None,
            )
            if preferred:
                category_documents.append(preferred)
        selected = {item["source_url"] for item in category_documents}
        documents = category_documents + [
            item for item in documents if item["source_url"] not in selected
        ]
    documents = documents[:COMPANY_KNOWLEDGE_MAX_RESULTS]
    source_periods: dict[tuple[str, str], set[str]] = {}
    for item in documents:
        key = (item["document_type"], item["reporting_period"])
        source_periods.setdefault(key, set()).add(item["source_url"])
    conflict_keys = {key for key, sources in source_periods.items() if len(sources) > 1}
    for item in documents:
        key = (item["document_type"], item["reporting_period"])
        item["possible_source_conflict"] = key in conflict_keys

    warnings = []
    if requested_company_docs and not any(item["source_type"] != "industry_source" for item in documents):
        warnings.append("No relevant dated company disclosure matched this question.")
    if requested_industry_data and not any(item["source_type"] == "industry_source" for item in documents):
        warnings.append("No relevant dated industry research from an allowed source matched this question.")
    if any(item["possible_source_conflict"] for item in documents):
        warnings.append("Multiple source URLs cover the same document type and reporting period; verify any conflicting details.")
    if all(item["freshness_status"] == "stale" for item in documents):
        warnings.append("Only older company documents matched; treat them as historical, not current company status.")
    elif any(item["freshness_status"] == "stale" for item in documents):
        warnings.append("Some matching company documents are stale and are labelled historical.")

    direction = _plan_field(question_plan, "temporal_direction", "")
    status = "stale" if all(item["freshness_status"] == "stale" for item in documents) else "available"
    if requested_year or requested_since_year or direction == "historical":
        for item in documents:
            item["temporal_status"] = "historical"
    return {
        **base,
        "status": status,
        "documents": documents,
        "warnings": warnings,
        "requested_reporting_year": requested_year,
        "requested_since_year": requested_since_year,
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Retrieve FinSense AI stock intelligence.")
    subparsers = parser.add_subparsers(dest="command", required=True)

    stock_parser = subparsers.add_parser("stock", help="Fetch one unified stock analysis.")
    stock_parser.add_argument("symbol")
    stock_parser.add_argument("--company-name", default="")
    stock_parser.add_argument("--refresh", action="store_true")
    stock_parser.add_argument("--skip-news", action="store_true")
    stock_parser.add_argument("--cached-only", action="store_true")

    search_parser = subparsers.add_parser("search", help="Semantic search across stored stock documents.")
    search_parser.add_argument("query")
    search_parser.add_argument("--limit", type=int, default=5)

    info_parser = subparsers.add_parser("info", help="Inspect the store.")
    info_parser.add_argument("--store-path", default=str(CHROMA_DIR))

    return parser.parse_args()


def main() -> None:
    args = parse_args()

    if args.command == "stock":
        item = get_stock(
            args.symbol,
            company_name=args.company_name,
            refresh=args.refresh,
            include_news=not args.skip_news,
            cached_only=args.cached_only,
        )
        print(json.dumps(item, ensure_ascii=False))
        return

    if args.command == "search":
        print(json.dumps(search(args.query, limit=args.limit), ensure_ascii=False))
        return

    print(json.dumps(get_store_stats(), ensure_ascii=False))


if __name__ == "__main__":
    main()
