from datetime import datetime, timezone

from config.constants import IncidentStatus, Severity
from config.schemas import IncidentReport
from tools.deduplication import are_likely_duplicates, deduplicate, merge_incidents


def _inc(
    id_, source, disaster_type, severity, lat=None, lon=None, location="Chennai",
    title="Earthquake reported", raw_text="Magnitude 6.2 earthquake near Chennai",
    ts=None,
) -> IncidentReport:
    inc = IncidentReport(
        id=id_, title=title, source=source, location=location, lat=lat, lon=lon,
        disaster_type=disaster_type, severity=severity,
        timestamp=ts or datetime(2024, 1, 1, 12, 0, tzinfo=timezone.utc),
        raw_text=raw_text,
    )
    inc.apply_source_reliability()
    return inc


class TestAreLikelyDuplicates:
    def test_same_event_close_coordinates_matches(self):
        a = _inc("a", "usgs", "earthquake", "high", lat=13.08, lon=80.27)
        b = _inc(
            "b", "newsapi:reuters", "earthquake", "medium", lat=13.10, lon=80.30,
            ts=datetime(2024, 1, 1, 12, 20, tzinfo=timezone.utc),
        )
        assert are_likely_duplicates(a, b) is True

    def test_different_hazard_types_never_match(self):
        a = _inc("a", "usgs", "earthquake", "high", lat=13.08, lon=80.27)
        b = _inc("b", "nws", "flood", "high", lat=13.08, lon=80.27)
        assert are_likely_duplicates(a, b) is False

    def test_too_far_apart_in_time_does_not_match(self):
        a = _inc("a", "usgs", "earthquake", "high", lat=13.08, lon=80.27)
        b = _inc(
            "b", "newsapi:reuters", "earthquake", "high", lat=13.08, lon=80.27,
            ts=datetime(2024, 1, 2, 12, 0, tzinfo=timezone.utc),  # +24h
        )
        assert are_likely_duplicates(a, b) is False

    def test_too_far_apart_spatially_does_not_match(self):
        a = _inc("a", "usgs", "earthquake", "high", lat=13.08, lon=80.27)  # Chennai
        b = _inc("b", "usgs", "earthquake", "high", lat=19.07, lon=72.87)  # Mumbai
        assert are_likely_duplicates(a, b) is False

    def test_matching_location_string_without_coordinates_matches(self):
        a = _inc("a", "newsapi:x", "flood", "high", location="Kerala")
        b = _inc("b", "newsapi:y", "flood", "medium", location="Kerala")
        assert are_likely_duplicates(a, b) is True

    def test_unrelated_text_without_coordinates_does_not_match(self):
        a = _inc(
            "a", "newsapi:x", "flood", "high", location="Location Unknown",
            title="Flood in Kerala", raw_text="Heavy rainfall floods Kerala villages",
        )
        b = _inc(
            "b", "newsapi:y", "fire", "high", location="Location Unknown",
            title="Wildfire spreads in California hills",
            raw_text="Dry conditions fuel wildfire near residential areas",
        )
        assert are_likely_duplicates(a, b) is False

    def test_unresolved_location_sentinel_never_counts_as_a_match(self):
        """'Location Unknown' is a sentinel for 'couldn't geocode', not a
        real place — two unrelated incidents must not dedupe just because
        both failed to resolve a location."""
        a = _inc(
            "a", "newsapi:x", "flood", "high", location="Location Unknown",
            title="Flood in Kerala", raw_text="Heavy rainfall floods Kerala villages",
        )
        b = _inc(
            "b", "newsapi:y", "flood", "high", location="Location Unknown",
            title="Wildfire spreads in California hills",
            raw_text="Dry conditions fuel wildfire near residential areas",
        )
        assert are_likely_duplicates(a, b) is False


class TestMergeIncidents:
    def test_merge_keeps_higher_severity(self):
        primary = _inc("p", "usgs", "earthquake", "medium")
        dup = _inc("d", "newsapi:x", "earthquake", "critical")
        merged = merge_incidents(primary, dup)
        assert merged.severity == Severity.CRITICAL.value or merged.severity == "critical"

    def test_merge_accumulates_sources(self):
        primary = _inc("p", "usgs", "earthquake", "high")
        dup = _inc("d", "newsapi:reuters", "earthquake", "high")
        merged = merge_incidents(primary, dup)
        assert "usgs" in merged.sources
        assert "newsapi:reuters" in merged.sources

    def test_merge_fills_missing_coordinates(self):
        primary = _inc("p", "usgs", "earthquake", "high", lat=None, lon=None)
        dup = _inc("d", "newsapi:x", "earthquake", "high", lat=13.08, lon=80.27)
        merged = merge_incidents(primary, dup)
        assert merged.lat == 13.08 and merged.lon == 80.27

    def test_merge_records_timeline_event(self):
        primary = _inc("p", "usgs", "earthquake", "high")
        dup = _inc("d", "newsapi:x", "earthquake", "high")
        merged = merge_incidents(primary, dup)
        assert any(e.event == "merged_duplicate" for e in merged.timeline)


class TestDeduplicate:
    def test_merges_same_event_from_multiple_sources(self):
        incidents = [
            _inc("usgs-1", "usgs", "earthquake", "high", lat=13.08, lon=80.27),
            _inc(
                "news-1", "newsapi:reuters", "earthquake", "medium", lat=13.09, lon=80.28,
                ts=datetime(2024, 1, 1, 12, 15, tzinfo=timezone.utc),
            ),
            _inc(
                "news-2", "newsapi:ndtv", "earthquake", "high", lat=13.10, lon=80.26,
                ts=datetime(2024, 1, 1, 12, 30, tzinfo=timezone.utc),
            ),
        ]
        result = deduplicate(incidents)
        assert len(result) == 1
        assert len(result[0].sources) == 3

    def test_unrelated_incidents_stay_separate(self):
        incidents = [
            _inc("usgs-1", "usgs", "earthquake", "high", lat=13.08, lon=80.27),
            _inc("nws-1", "nws", "flood", "high", lat=19.07, lon=72.87),
        ]
        result = deduplicate(incidents)
        assert len(result) == 2

    def test_authoritative_single_source_gets_confirmed(self):
        """A lone USGS report doesn't need corroboration to be CONFIRMED."""
        incidents = [_inc("usgs-1", "usgs", "earthquake", "high", lat=13.08, lon=80.27)]
        result = deduplicate(incidents)
        assert result[0].status == IncidentStatus.CONFIRMED.value

    def test_lone_news_report_stays_unconfirmed(self):
        """A single tier-3 news report alone isn't enough to auto-confirm."""
        incidents = [_inc("news-1", "newsapi:x", "flood", "high", location="Kerala")]
        result = deduplicate(incidents)
        assert result[0].status == IncidentStatus.DETECTED.value

    def test_conflicting_severities_stay_conflicting_not_auto_confirmed(self):
        """A LOW report and a CRITICAL report of the 'same' event is a
        real disagreement — must not be silently resolved by taking the
        max and auto-confirming as if nothing was wrong."""
        incidents = [
            _inc("usgs-1", "usgs", "earthquake", "low", lat=13.08, lon=80.27),
            _inc(
                "news-1", "newsapi:x", "earthquake", "critical", lat=13.09, lon=80.28,
                ts=datetime(2024, 1, 1, 12, 10, tzinfo=timezone.utc),
            ),
        ]
        result = deduplicate(incidents)
        assert len(result) == 1
        assert result[0].has_source_conflict is True
        assert result[0].status == IncidentStatus.CONFLICTING.value
        assert result[0].severity == Severity.CRITICAL.value  # still conservative (max)

    def test_one_level_severity_gap_is_not_a_conflict(self):
        """HIGH vs MEDIUM is normal cross-source noise, not a conflict."""
        incidents = [
            _inc("usgs-1", "usgs", "earthquake", "high", lat=13.08, lon=80.27),
            _inc(
                "news-1", "newsapi:x", "earthquake", "medium", lat=13.09, lon=80.28,
                ts=datetime(2024, 1, 1, 12, 10, tzinfo=timezone.utc),
            ),
        ]
        result = deduplicate(incidents)
        assert result[0].has_source_conflict is False
        assert result[0].status == IncidentStatus.CONFIRMED.value

    def test_corroborated_news_reports_get_confirmed(self):
        incidents = [
            _inc("news-1", "newsapi:x", "flood", "high", location="Kerala"),
            _inc(
                "news-2", "newsapi:y", "flood", "high", location="Kerala",
                ts=datetime(2024, 1, 1, 12, 10, tzinfo=timezone.utc),
            ),
        ]
        result = deduplicate(incidents)
        assert result[0].status == IncidentStatus.CONFIRMED.value
