import hashlib

from config.constants import SourceTier, get_source_reliability
from tools.nws_fetcher import NWSFetcher


class TestSourceReliability:
    def test_usgs_is_tier1_authoritative(self):
        tier, score = get_source_reliability("usgs")
        assert tier == SourceTier.TIER1_AUTHORITATIVE
        assert score >= 0.9

    def test_newsapi_with_publisher_suffix_resolves_to_newsapi_tier(self):
        tier, score = get_source_reliability("newsapi:reuters")
        assert tier == SourceTier.TIER3_NEWS

    def test_unknown_source_falls_back_to_lowest_tier(self):
        tier, score = get_source_reliability("some-random-blog")
        assert tier == SourceTier.TIER4_UNVERIFIED

    def test_manual_entry_is_unverified(self):
        tier, _ = get_source_reliability("manual")
        assert tier == SourceTier.TIER4_UNVERIFIED


class TestNWSStableId:
    def test_incident_id_is_stable_across_hash_seeds(self):
        """
        Regression test: id previously used Python's built-in hash(), which
        is randomized per-process (PYTHONHASHSEED) for strings. The expected
        value is hardcoded because two calls in one process would agree even
        with the broken version.
        """
        feature = {
            "geometry": None,
            "properties": {
                "id": "urn:oid:test123", "event": "Flood Warning", "areaDesc": "Test County",
                "severity": "Severe", "sent": "2024-01-01T12:00:00+00:00",
            },
        }
        incident = NWSFetcher()._feature_to_incident(feature)
        assert incident.id == "nws-" + hashlib.sha1(b"urn:oid:test123").hexdigest()[:10]
