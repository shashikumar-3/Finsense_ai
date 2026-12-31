"""Persistent semantic vector store for FinSense AI."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import tempfile
from pathlib import Path
from typing import Any
from urllib.parse import urlparse
from datetime import datetime, timezone

from functools import lru_cache
try:
    from .telemetry import timed
except ImportError:
    from telemetry import timed

import chromadb
import requests
from dotenv import load_dotenv

try:
    from .build_documents import DOCUMENTS_PATH, build_stock_document, load_documents
except ImportError:
    import sys

    PIPELINE_ROOT = Path(__file__).resolve().parent
    if str(PIPELINE_ROOT) not in sys.path:
        sys.path.insert(0, str(PIPELINE_ROOT))
    from build_documents import DOCUMENTS_PATH, build_stock_document, load_documents


ROOT_ENV_PATH = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(ROOT_ENV_PATH)

CHROMA_DIR = Path(os.getenv('CHROMA_DIR') or Path(__file__).resolve().parents[1] / "chroma_db")
LEGACY_STORE_PATH = CHROMA_DIR / "stocks_collection.json"
EMBED_CACHE_PATH = Path(os.getenv('EMBED_CACHE_PATH') or Path(__file__).resolve().parent / "data" / "embedding_cache.json")
COLLECTION_NAME = "stocks_collection"
EMBEDDING_MODEL = os.getenv("EMBEDDING_MODEL") or "gemini-embedding-001"
EMBEDDING_PROVIDER = (os.getenv("EMBEDDING_PROVIDER") or "gemini").strip().lower()
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY") or os.getenv("LLM_API_KEY")
COMPANY_DOCUMENT_TYPES = {
    "annual_report",
    "quarterly_report",
    "financial_disclosure",
    "exchange_announcement",
    "investor_presentation",
    "company_profile",
    "industry_report",
}
REGULATOR_DOMAINS = {
    "nseindia.com",
    "bseindia.com",
    "sebi.gov.in",
    "mca.gov.in",
    "sec.gov",
}
INDUSTRY_RESEARCH_DOMAINS = {
    "data.gov.in",
    "iea.org",
    "meity.gov.in",
    "pib.gov.in",
}
COMPANY_DOCUMENT_CHUNK_CHARS = 3500
COMPANY_DOCUMENT_CHUNK_OVERLAP = 300
EMBEDDING_BATCH_SIZE = 50


def ensure_store_parent() -> None:
    CHROMA_DIR.mkdir(parents=True, exist_ok=True)
    EMBED_CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)


@lru_cache(maxsize=1)
def get_client() -> chromadb.PersistentClient:
    ensure_store_parent()
    return chromadb.PersistentClient(path=str(CHROMA_DIR))


def get_collection():
    return get_client().get_or_create_collection(name=COLLECTION_NAME)


def _load_embedding_cache() -> dict[str, list[float]]:
    if not EMBED_CACHE_PATH.exists():
        return {}

    try:
        with EMBED_CACHE_PATH.open("r", encoding="utf-8") as file:
            payload = json.load(file)
    except (OSError, json.JSONDecodeError):
        return {}

    return payload if isinstance(payload, dict) else {}


def _save_embedding_cache(payload: dict[str, list[float]]) -> None:
    ensure_store_parent()
    # Readers must never see a half-written JSON file during concurrent jobs.
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=EMBED_CACHE_PATH.parent, delete=False) as file:
            temporary_path = Path(file.name)
            json.dump(payload, file)
        os.replace(temporary_path, EMBED_CACHE_PATH)
    finally:
        if temporary_path and temporary_path.exists():
            temporary_path.unlink()


def _embedding_cache_key(text: str, task_type: str) -> str:
    digest = hashlib.sha256(f"{EMBEDDING_MODEL}:{task_type}:{text}".encode("utf-8")).hexdigest()
    return digest


def _safe_embedding_request_error(error: requests.RequestException) -> str:
    response = getattr(error, "response", None)
    status_code = getattr(response, "status_code", None)
    if isinstance(status_code, int):
        return f"Gemini embedding request failed with HTTP {status_code}."
    return f"Gemini embedding request failed ({type(error).__name__})."


def _embed_with_gemini(text: str, task_type: str) -> list[float]:
    if not GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY is required for semantic embeddings.")

    try:
        response = requests.post(
            f"https://generativelanguage.googleapis.com/v1beta/models/{EMBEDDING_MODEL}:embedContent",
            headers={"x-goog-api-key": GEMINI_API_KEY},
            json={
                "model": f"models/{EMBEDDING_MODEL}",
                "content": {
                    "parts": [{"text": text}],
                },
                "taskType": task_type,
            },
            timeout=45,
        )
        response.raise_for_status()
    except requests.RequestException as error:
        raise RuntimeError(_safe_embedding_request_error(error)) from None

    payload = response.json()
    values = (payload.get("embedding") or {}).get("values") or []

    if not values:
        raise RuntimeError("Embedding API returned no values.")

    return values


def _embed_batch_with_gemini(texts: list[str], task_type: str) -> list[list[float]]:
    if not GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY is required for semantic embeddings.")
    if not texts:
        return []

    try:
        response = requests.post(
            f"https://generativelanguage.googleapis.com/v1beta/models/{EMBEDDING_MODEL}:batchEmbedContents",
            headers={"x-goog-api-key": GEMINI_API_KEY},
            json={
                "requests": [
                    {
                        "model": f"models/{EMBEDDING_MODEL}",
                        "content": {"parts": [{"text": text}]},
                        "taskType": task_type,
                    }
                    for text in texts
                ],
            },
            timeout=60,
        )
        response.raise_for_status()
    except requests.RequestException as error:
        raise RuntimeError(_safe_embedding_request_error(error)) from None

    payload = response.json()
    embeddings = payload.get("embeddings") or []
    if len(embeddings) != len(texts):
        raise RuntimeError("Embedding API returned an incomplete batch.")
    vectors = [item.get("values") or [] for item in embeddings]
    if any(not vector for vector in vectors):
        raise RuntimeError("Embedding API returned an empty vector in the batch.")
    return vectors


@timed("embedding")
def embed_text(text: str, task_type: str = "RETRIEVAL_DOCUMENT") -> list[float]:
    if not text.strip():
        return []

    cache = _load_embedding_cache()
    key = _embedding_cache_key(text, task_type)
    cached = cache.get(key)
    if cached:
        return cached

    if EMBEDDING_PROVIDER != "gemini":
        raise RuntimeError(f"Unsupported embedding provider: {EMBEDDING_PROVIDER}")

    vector = _embed_with_gemini(text, task_type)
    cache[key] = vector
    _save_embedding_cache(cache)
    return vector


def embed_texts(texts: list[str], task_type: str = "RETRIEVAL_DOCUMENT") -> list[list[float]]:
    """Embed a document batch with persistent-cache reuse and bounded API batches."""
    cache = _load_embedding_cache()
    keys = [_embedding_cache_key(text, task_type) if text.strip() else "" for text in texts]
    missing: dict[str, str] = {}
    for text, key in zip(texts, keys):
        if key and not cache.get(key):
            missing.setdefault(key, text)

    if missing and EMBEDDING_PROVIDER != "gemini":
        raise RuntimeError(f"Unsupported embedding provider: {EMBEDDING_PROVIDER}")

    pending = list(missing.items())
    for offset in range(0, len(pending), EMBEDDING_BATCH_SIZE):
        batch = pending[offset:offset + EMBEDDING_BATCH_SIZE]
        vectors = _embed_batch_with_gemini([text for _, text in batch], task_type)
        if len(vectors) != len(batch):
            raise RuntimeError("Embedding API returned an incomplete batch.")
        for (key, _), vector in zip(batch, vectors):
            cache[key] = vector
        _save_embedding_cache(cache)

    return [cache.get(key, []) if key else [] for key in keys]


def _document_to_store_item(document: dict[str, Any]) -> dict[str, Any]:
    metadata = {
        "symbol": document.get("symbol"),
        "company_name": document.get("company_name"),
        "base_symbol": document.get("base_symbol"),
        "updated_at": document.get("updated_at"),
        "market_valid": bool(document.get("market", {}).get("is_valid")),
        "news_valid": bool(document.get("news", {}).get("is_valid")),
        "trend": document.get("market", {}).get("trend") or "",
        "overall_sentiment": document.get("news", {}).get("overall_sentiment") or "",
        "hype_label": document.get("news", {}).get("hype_label") or "",
        "document_json": json.dumps(document, ensure_ascii=False),
    }

    return {
        "id": document.get("id"),
        "symbol": document.get("symbol"),
        "company_name": document.get("company_name"),
        "updated_at": document.get("updated_at"),
        "text": document.get("document_text", ""),
        "embedding": embed_text(document.get("document_text", ""), task_type="RETRIEVAL_DOCUMENT"),
        "metadata": metadata,
        "document": document,
    }


def _store_record_to_item(record_id: str, document_text: str, metadata: dict[str, Any] | None) -> dict[str, Any]:
    metadata = metadata or {}
    document_json = metadata.get("document_json")
    document = json.loads(document_json) if document_json else None

    return {
        "id": record_id,
        "symbol": metadata.get("symbol"),
        "company_name": metadata.get("company_name"),
        "updated_at": metadata.get("updated_at"),
        "text": document_text or "",
        "metadata": {
            "symbol": metadata.get("symbol"),
            "company_name": metadata.get("company_name"),
            "base_symbol": metadata.get("base_symbol"),
            "market_valid": metadata.get("market_valid"),
            "news_valid": metadata.get("news_valid"),
            "trend": metadata.get("trend"),
            "overall_sentiment": metadata.get("overall_sentiment"),
            "hype_label": metadata.get("hype_label"),
            **{
                key: metadata[key]
                for key in (
                    "document_type",
                    "reporting_period",
                    "publication_date",
                    "observed_at",
                    "source_name",
                    "source_url",
                    "source_domain",
                    "source_type",
                    "document_id",
                    "chunk_index",
                    "ingested_at",
                )
                if key in metadata
            },
        },
        "document": document,
    }


def _normalize_company_symbol(symbol: str) -> str:
    normalized = str(symbol or "").strip().upper()
    if normalized and not normalized.endswith(".NS"):
        normalized += ".NS"
    if not re.fullmatch(r"[A-Z0-9][A-Z0-9._&-]{0,30}", normalized):
        raise ValueError("A valid NSE company symbol is required.")
    return normalized


def _host_is_domain(host: str, domain: str) -> bool:
    return host == domain or host.endswith(f".{domain}")


def _cached_company_domain(symbol: str) -> str | None:
    metadata_rows = get_collection().get(ids=[symbol], include=["metadatas"]).get("metadatas") or []
    if not metadata_rows:
        return None
    metadata = metadata_rows[0] or {}
    try:
        document = json.loads(metadata.get("document_json") or "{}")
    except (TypeError, json.JSONDecodeError):
        return None
    website = str((document.get("market") or {}).get("website") or "").strip()
    parsed = urlparse(website if "://" in website else f"https://{website}")
    return (parsed.hostname or "").lower().removeprefix("www.") or None


def _chunk_company_document(text: str) -> list[str]:
    chunks = []
    start = 0
    while start < len(text):
        end = min(start + COMPANY_DOCUMENT_CHUNK_CHARS, len(text))
        if end < len(text):
            boundary = max(
                text.rfind("\n", start + COMPANY_DOCUMENT_CHUNK_CHARS // 2, end),
                text.rfind(" ", start + COMPANY_DOCUMENT_CHUNK_CHARS // 2, end),
            )
            if boundary > start:
                end = boundary
        chunk = text[start:end].strip()
        if chunk:
            chunks.append(chunk)
        if end >= len(text):
            break
        start = max(start + 1, end - COMPANY_DOCUMENT_CHUNK_OVERLAP)
    return chunks


def _validate_company_document(record: dict[str, Any], requested_symbol: str) -> dict[str, Any]:
    symbol = _normalize_company_symbol(str(record.get("symbol") or ""))
    if symbol != requested_symbol:
        raise ValueError(f"Company document symbol {symbol} does not match requested symbol {requested_symbol}.")

    document_type = str(record.get("document_type") or "").strip().lower()
    if document_type not in COMPANY_DOCUMENT_TYPES:
        raise ValueError(f"Unsupported company document type: {document_type or 'missing'}.")

    source_url = str(record.get("source_url") or "").strip()
    parsed_url = urlparse(source_url)
    host = (parsed_url.hostname or "").lower().removeprefix("www.")
    if parsed_url.scheme != "https" or not host or parsed_url.username or parsed_url.password:
        raise ValueError("Company document source_url must be a credential-free HTTPS URL.")

    source_type = None
    if document_type == "industry_report":
        if not any(_host_is_domain(host, domain) for domain in INDUSTRY_RESEARCH_DOMAINS):
            raise ValueError(
                "Industry research URL must use an allowed official data or industry research domain."
            )
        source_type = "industry_source"
    elif any(_host_is_domain(host, domain) for domain in REGULATOR_DOMAINS):
        source_type = "regulator"
    else:
        company_domain = _cached_company_domain(requested_symbol)
        if not company_domain or not _host_is_domain(host, company_domain):
            raise ValueError(
                "Company document URL must use an allowed regulator domain or the company's cached website domain."
            )
        source_type = "company_ir"

    text = " ".join(str(record.get("text") or "").split())
    if not text or len(text) > 500_000:
        raise ValueError("Company document text must contain between 1 and 500000 characters.")
    source_name = str(record.get("source_name") or "").strip()
    reporting_period = str(record.get("reporting_period") or "").strip()
    publication_date = str(record.get("publication_date") or "").strip()
    if not source_name or len(source_name) > 160:
        raise ValueError("Company document source_name is required and must be at most 160 characters.")
    if not reporting_period or len(reporting_period) > 80:
        raise ValueError("Company document reporting_period is required and must be at most 80 characters.")
    try:
        published = datetime.fromisoformat(publication_date.replace("Z", "+00:00")).date()
    except ValueError as error:
        raise ValueError("Company document publication_date must be a valid ISO date.") from error
    if published > datetime.now(timezone.utc).date():
        raise ValueError("Company document publication_date cannot be in the future.")

    return {
        "symbol": symbol,
        "company_name": str(record.get("company_name") or "").strip()[:160],
        "document_type": document_type,
        "reporting_period": reporting_period,
        "publication_date": published.isoformat(),
        "source_name": source_name,
        "source_url": source_url,
        "source_domain": host,
        "source_type": source_type,
        "text": text,
    }


def upsert_company_knowledge(records: list[dict[str, Any]], symbol: str) -> dict[str, Any]:
    """Index a bounded, curated batch of dated company documents for one symbol."""
    normalized_symbol = _normalize_company_symbol(symbol)
    if not records or len(records) > 25:
        raise ValueError("Provide between 1 and 25 company documents per ingestion batch.")

    validated = [_validate_company_document(record, normalized_symbol) for record in records]
    if sum(len(record["text"]) for record in validated) > 2_000_000:
        raise ValueError("Company document ingestion is limited to 2000000 text characters per batch.")
    source_keys = [
        (record["document_type"], record["reporting_period"], record["source_url"])
        for record in validated
    ]
    if len(source_keys) != len(set(source_keys)):
        raise ValueError("The ingestion batch contains duplicate source documents.")
    collection = get_collection()
    ids: list[str] = []
    texts: list[str] = []
    embeddings: list[list[float]] = []
    metadatas: list[dict[str, Any]] = []
    existing_chunk_ids: set[str] = set()
    ingested_at = datetime.now(timezone.utc).isoformat()

    for record in validated:
        document_id = hashlib.sha256(
            "|".join((
                record["symbol"],
                record["document_type"],
                record["reporting_period"],
                record["source_url"],
            )).encode("utf-8")
        ).hexdigest()[:32]
        existing_chunk_ids.update(
            collection.get(
                where={"document_id": document_id},
                include=["metadatas"],
            ).get("ids") or []
        )
        chunks = _chunk_company_document(record["text"])
        for index, chunk in enumerate(chunks):
            ids.append(f"company:{document_id}:{index:04d}")
            texts.append(chunk)
            metadatas.append({
                key: record[key]
                for key in (
                    "symbol",
                    "company_name",
                    "document_type",
                    "reporting_period",
                    "publication_date",
                    "source_name",
                    "source_url",
                    "source_domain",
                    "source_type",
                )
            } | {
                "document_id": document_id,
                "chunk_index": index,
                "ingested_at": ingested_at,
                "indexed_text_sha256": hashlib.sha256(chunk.encode("utf-8")).hexdigest(),
            })

    embeddings = embed_texts(texts, task_type="RETRIEVAL_DOCUMENT")
    collection.upsert(ids=ids, documents=texts, embeddings=embeddings, metadatas=metadatas)
    stale_chunk_ids = existing_chunk_ids - set(ids)
    if stale_chunk_ids:
        collection.delete(ids=sorted(stale_chunk_ids))
    return {
        "symbol": normalized_symbol,
        "documents_ingested": len(validated),
        "chunks_ingested": len(ids),
        "source_types": sorted({record["source_type"] for record in validated}),
        "collection_name": COLLECTION_NAME,
    }


def _migrate_legacy_store_if_needed() -> None:
    collection = get_collection()
    if collection.count() > 0 or not LEGACY_STORE_PATH.exists():
        return

    try:
        with LEGACY_STORE_PATH.open("r", encoding="utf-8") as file:
            payload = json.load(file)
    except (OSError, json.JSONDecodeError):
        return

    items = payload.get("items", []) if isinstance(payload, dict) else []
    documents = []
    for item in items:
        document = item.get("document")
        if isinstance(document, dict) and document.get("id"):
            documents.append(document)

    if documents:
        upsert_documents(documents)


def upsert_documents(documents: list[dict[str, Any]]) -> dict[str, Any]:
    if not documents:
        return get_store_stats()

    collection = get_collection()

    ids = []
    texts = []
    embeddings = []
    metadatas = []

    for document in documents:
        item = _document_to_store_item(document)
        ids.append(item["id"])
        texts.append(item["text"])
        embeddings.append(item["embedding"])
        metadatas.append(item["metadata"])

    collection.upsert(
        ids=ids,
        documents=texts,
        embeddings=embeddings,
        metadatas=metadatas,
    )

    return get_store_stats()


def get_item_by_symbol(symbol: str) -> dict[str, Any] | None:
    _migrate_legacy_store_if_needed()
    normalized_symbol = (symbol or "").strip().upper()
    if not normalized_symbol:
        return None

    collection = get_collection()
    result = collection.get(ids=[normalized_symbol])

    ids = result.get("ids") or []
    documents = result.get("documents") or []
    metadatas = result.get("metadatas") or []

    if not ids:
        return None

    return _store_record_to_item(ids[0], documents[0] if documents else "", metadatas[0] if metadatas else {})


def upsert_single_stock(
    symbol: str,
    company_name: str = "",
    include_news: bool = True,
    refresh_news: bool | None = None,
) -> dict[str, Any]:
    existing_item = get_item_by_symbol(symbol)
    existing_document = existing_item.get("document") if existing_item else None
    document = build_stock_document(
        symbol,
        company_name=company_name,
        include_news=include_news,
        existing_document=existing_document,
        refresh_news=refresh_news,
    )
    upsert_documents([document])
    item = get_item_by_symbol(document.get("id", symbol))
    if not item:
        raise RuntimeError(f"Unable to load stored item for {symbol}.")
    return item


def rebuild_from_documents(path: Path = DOCUMENTS_PATH) -> dict[str, Any]:
    documents = load_documents(path)
    return upsert_documents(documents)


def get_store_stats() -> dict[str, Any]:
    _migrate_legacy_store_if_needed()
    collection = get_collection()
    count = collection.count()
    sample = collection.get(limit=1, include=["embeddings"])
    dimension = 0

    sample_embeddings = sample.get("embeddings")
    if sample_embeddings is not None and len(sample_embeddings) > 0:
        first_embedding = sample_embeddings[0]
        if first_embedding is not None and len(first_embedding) > 0:
            dimension = len(first_embedding)

    return {
        "store_path": str(CHROMA_DIR),
        "collection_name": COLLECTION_NAME,
        "provider": EMBEDDING_PROVIDER,
        "embedding_model": EMBEDDING_MODEL,
        "dimension": dimension,
        "item_count": count,
    }


def _cosine_similarity(left: Any, right: Any) -> float:
    try:
        left_values = [float(value) for value in left]
        right_values = [float(value) for value in right]
        if not left_values or len(left_values) != len(right_values):
            return 0.0
        dot = sum(a * b for a, b in zip(left_values, right_values))
        left_norm = sum(value * value for value in left_values) ** 0.5
        right_norm = sum(value * value for value in right_values) ** 0.5
        if left_norm == 0 or right_norm == 0:
            return 0.0
        return dot / (left_norm * right_norm)
    except (TypeError, ValueError, OverflowError):
        return 0.0


@timed("vector_retrieval")
def query_store(
    query: str,
    limit: int = 5,
    where: dict[str, Any] | None = None,
    include_embeddings: bool = False,
    migrate_legacy: bool = True,
) -> list[dict[str, Any]]:
    if migrate_legacy:
        _migrate_legacy_store_if_needed()
    collection = get_collection()
    if where:
        matching_records = collection.get(where=where, limit=1, include=["metadatas"])
        if not matching_records.get("ids"):
            return []
    query_embedding = embed_text(query, task_type="RETRIEVAL_QUERY") if query else None

    kwargs: dict[str, Any] = {
        "n_results": max(limit, 1),
        "include": ["documents", "metadatas", "distances"],
    }
    if include_embeddings:
        kwargs["include"].append("embeddings")
    if where:
        kwargs["where"] = where

    if query_embedding:
        result = collection.query(query_embeddings=[query_embedding], **kwargs)
        ids = (result.get("ids") or [[]])[0]
        documents = (result.get("documents") or [[]])[0]
        metadatas = (result.get("metadatas") or [[]])[0]
        distances = (result.get("distances") or [[]])[0]
        raw_embeddings = result.get("embeddings")
        result_embeddings = raw_embeddings[0] if raw_embeddings is not None and len(raw_embeddings) else []

        items = []
        for idx, record_id in enumerate(ids):
            item = _store_record_to_item(record_id, documents[idx], metadatas[idx])
            if include_embeddings:
                candidate_embedding = result_embeddings[idx] if idx < len(result_embeddings) else None
                score = _cosine_similarity(query_embedding, candidate_embedding)
            else:
                distance = distances[idx] if idx < len(distances) else None
                score = 0.0 if distance is None else max(0.0, 1.0 - float(distance))
            item["score"] = round(score, 6)
            items.append(item)
        return items

    result = collection.get(where=where, limit=max(limit, 1), include=["documents", "metadatas"])
    ids = result.get("ids") or []
    documents = result.get("documents") or []
    metadatas = result.get("metadatas") or []
    return [
        {
            **_store_record_to_item(record_id, documents[idx], metadatas[idx]),
            "score": 0.0,
        }
        for idx, record_id in enumerate(ids)
    ]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Manage FinSense AI vector store.")
    subparsers = parser.add_subparsers(dest="command", required=True)

    rebuild_parser = subparsers.add_parser("rebuild", help="Rebuild the store from latest documents.")
    rebuild_parser.add_argument("--documents-path", default=str(DOCUMENTS_PATH))

    stock_parser = subparsers.add_parser("stock", help="Upsert one stock document.")
    stock_parser.add_argument("symbol")
    stock_parser.add_argument("--company-name", default="")
    stock_parser.add_argument("--skip-news", action="store_true")

    knowledge_parser = subparsers.add_parser(
        "ingest-company-docs",
        help="Index curated, dated company documents for one NSE symbol.",
    )
    knowledge_parser.add_argument("--symbol", required=True)
    knowledge_parser.add_argument("--manifest", required=True, help="JSON file containing up to 25 source-attributed documents.")

    subparsers.add_parser("stats", help="Inspect the vector store.")

    return parser.parse_args()


def main() -> None:
    args = parse_args()

    if args.command == "rebuild":
        payload = rebuild_from_documents(Path(args.documents_path))
        print(json.dumps(payload, ensure_ascii=False))
        return

    if args.command == "stats":
        print(json.dumps(get_store_stats(), ensure_ascii=False))
        return

    if args.command == "ingest-company-docs":
        with Path(args.manifest).open("r", encoding="utf-8") as file:
            payload = json.load(file)
        records = payload if isinstance(payload, list) else [payload]
        print(json.dumps(upsert_company_knowledge(records, args.symbol), ensure_ascii=False))
        return

    item = upsert_single_stock(
        args.symbol,
        company_name=args.company_name,
        include_news=not args.skip_news,
        refresh_news=None,
    )
    print(json.dumps(item, ensure_ascii=False))


if __name__ == "__main__":
    main()
