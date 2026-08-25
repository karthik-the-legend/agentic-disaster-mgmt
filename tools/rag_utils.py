"""
tools/rag_utils.py — evidence thresholding, reliability-aware reranking,
and citation building for RAG retrieval results.

Deliberately separated from tools/incident_store.py (which owns the actual
ChromaDB query) so this logic is pure and unit-testable without a live
vector store or the sentence-transformers model download.

Design principle: don't always hand the LLM whatever top-K ChromaDB
returns. Weak matches (high distance = semantically dissimilar) are worse
than no evidence at all — they invite the model to force a connection
that isn't really there. Filter first, then prefer more reliable sources
when distances are close, then report an honest confidence level based on
what evidence (if any) actually cleared the bar.
"""

from config.constants import ConfidenceLevel, get_source_reliability
from config.schemas import RAGCitation

DEFAULT_MAX_DISTANCE = 0.75  # ChromaDB cosine distance: 0=identical, higher=less similar
STRONG_MATCH_DISTANCE = 0.35
RELIABILITY_WEIGHT = 0.15


def filter_by_evidence_threshold(
    results: list[dict],
    max_distance: float = DEFAULT_MAX_DISTANCE,
) -> list[dict]:
    """Drop retrieval results too dissimilar to be meaningful evidence."""
    return [r for r in results if r.get("distance", 1.0) <= max_distance]


def rerank_by_reliability(
    results: list[dict],
    reliability_weight: float = RELIABILITY_WEIGHT,
) -> list[dict]:
    """
    Re-sort results by a combined score that mildly prefers more reliable
    sources when semantic distances are close, without letting reliability
    override a genuinely much better semantic match. Lower combined score
    = better; sorted ascending.
    """

    def combined_score(r: dict) -> float:
        distance = r.get("distance", 1.0)
        source = (r.get("metadata") or {}).get("source", "")
        _, reliability = get_source_reliability(source)
        return distance - (reliability_weight * reliability)

    return sorted(results, key=combined_score)


def evidence_confidence(results: list[dict]) -> ConfidenceLevel:
    """
    Honest confidence signal for the retrieved evidence itself — separate
    from the LLM's confidence in its own output. No evidence at all, or
    only weak matches, should never be reported as anything but LOW.
    """
    if not results:
        return ConfidenceLevel.LOW
    strong = [r for r in results if r.get("distance", 1.0) <= STRONG_MATCH_DISTANCE]
    if len(strong) >= 2:
        return ConfidenceLevel.HIGH
    if len(strong) >= 1 or len(results) >= 2:
        return ConfidenceLevel.MODERATE
    return ConfidenceLevel.LOW


def build_citations(results: list[dict], snippet_chars: int = 160) -> list[RAGCitation]:
    """Turn raw retrieval results into structured, dashboard-renderable citations."""
    citations = []
    for r in results:
        meta = r.get("metadata") or {}
        source = meta.get("source", "unknown")
        tier, _ = get_source_reliability(source)
        citations.append(
            RAGCitation(
                incident_id=r.get("incident_id", ""),
                source=source,
                source_tier=tier,
                similarity=round(1 - r.get("distance", 1.0), 4),
                snippet=(r.get("document") or "")[:snippet_chars],
            )
        )
    return citations
