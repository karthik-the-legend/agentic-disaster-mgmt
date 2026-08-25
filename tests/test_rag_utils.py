from config.constants import ConfidenceLevel
from tools.rag_utils import (
    build_citations,
    evidence_confidence,
    filter_by_evidence_threshold,
    rerank_by_reliability,
)


def _result(incident_id, distance, source="usgs", document="test document") -> dict:
    return {
        "incident_id": incident_id,
        "document": document,
        "metadata": {"source": source, "disaster_type": "earthquake"},
        "distance": distance,
    }


class TestFilterByEvidenceThreshold:
    def test_strong_matches_pass(self):
        results = [_result("a", 0.1), _result("b", 0.3)]
        assert len(filter_by_evidence_threshold(results, max_distance=0.75)) == 2

    def test_weak_matches_dropped(self):
        results = [_result("a", 0.1), _result("b", 0.9)]
        filtered = filter_by_evidence_threshold(results, max_distance=0.75)
        assert len(filtered) == 1
        assert filtered[0]["incident_id"] == "a"

    def test_empty_input_returns_empty(self):
        assert filter_by_evidence_threshold([], max_distance=0.75) == []


class TestRerankByReliability:
    def test_prefers_more_reliable_source_when_distances_close(self):
        # usgs (tier1, 0.95) vs manual (tier4, 0.40) at nearly equal distance
        results = [_result("manual-report", 0.30, source="manual"), _result("usgs-report", 0.32, source="usgs")]
        reranked = rerank_by_reliability(results)
        assert reranked[0]["incident_id"] == "usgs-report"

    def test_does_not_override_a_much_better_semantic_match(self):
        # manual source is far closer semantically — reliability weighting
        # is mild and must not flip a genuinely much better match
        results = [_result("manual-report", 0.05, source="manual"), _result("usgs-report", 0.70, source="usgs")]
        reranked = rerank_by_reliability(results)
        assert reranked[0]["incident_id"] == "manual-report"


class TestEvidenceConfidence:
    def test_no_results_is_low(self):
        assert evidence_confidence([]) == ConfidenceLevel.LOW

    def test_two_strong_matches_is_high(self):
        results = [_result("a", 0.1), _result("b", 0.2)]
        assert evidence_confidence(results) == ConfidenceLevel.HIGH

    def test_one_strong_match_is_moderate(self):
        results = [_result("a", 0.1)]
        assert evidence_confidence(results) == ConfidenceLevel.MODERATE

    def test_only_weak_matches_is_low(self):
        results = [_result("a", 0.6)]
        assert evidence_confidence(results) == ConfidenceLevel.LOW


class TestBuildCitations:
    def test_builds_citation_per_result(self):
        results = [_result("usgs-1", 0.1, source="usgs", document="Magnitude 6.5 earthquake near Chennai")]
        citations = build_citations(results)
        assert len(citations) == 1
        c = citations[0]
        assert c.incident_id == "usgs-1"
        assert c.source == "usgs"
        assert c.similarity == 0.9
        assert "Magnitude" in c.snippet

    def test_never_fabricates_beyond_input(self):
        citations = build_citations([])
        assert citations == []
