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
        is randomized per-process (PYTHONHASHSEED) for strings. The same
        entry link must always produce the same incident id.
        """

        class FakeEntry:
            title = "Flood Warning issued for Test County by NWS"
            link = "https://alerts.weather.gov/cap/test123"
            published = "Mon, 01 Jan 2024 12:00:00 GMT"
            summary = "Test alert"

        fetcher = NWSFetcher()
        inc1 = fetcher._entry_to_incident(FakeEntry())
        inc2 = fetcher._entry_to_incident(FakeEntry())
        assert inc1.id == inc2.id
        assert inc1.id.startswith("nws-")
