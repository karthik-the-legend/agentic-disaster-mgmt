import pytest
from datetime import datetime, timezone

from config.constants import DisasterType, Severity
from config.schemas import RawNewsItem
from tools.normalizer import (
    normalize, detect_disaster_type,
    detect_severity, extract_location_hint
)


def _make_news_item(title: str, description: str = "") -> RawNewsItem:
    """Helper: create a minimal RawNewsItem for testing."""
    import hashlib
    url = f"https://test.com/{hashlib.md5(title.encode()).hexdigest()[:8]}"
    return RawNewsItem(
        url=url,
        url_hash=hashlib.md5(url.encode()).hexdigest(),
        title=title,
        description=description,
        published_at=datetime.now(timezone.utc),
    )


class TestDetectDisasterType:

    def test_flood_detected(self):
        """Clear flood keywords -> FLOOD."""
        result = detect_disaster_type("severe flooding submerged villages")
        assert result == DisasterType.FLOOD

    def test_earthquake_detected(self):
        """Magnitude keyword -> EARTHQUAKE."""
        result = detect_disaster_type("magnitude 6.4 earthquake strikes Bhuj")
        assert result == DisasterType.EARTHQUAKE

    def test_fire_detected(self):
        """Wildfire keyword -> FIRE."""
        result = detect_disaster_type("wildfire burns 500 hectares")
        assert result == DisasterType.FIRE

    def test_unknown_on_unrelated_text(self):
        """Non-disaster text -> UNKNOWN."""
        result = detect_disaster_type("stock market reaches all-time high")
        assert result == DisasterType.UNKNOWN

    def test_multiple_keywords_picks_strongest(self):
        """Text with 3 flood words + 1 earthquake -> FLOOD wins."""
        result = detect_disaster_type(
            "flood flooding inundation submerged due to earthquake"
        )
        assert result == DisasterType.FLOOD


class TestDetectSeverity:

    def test_critical_severity(self):
        result = detect_severity("catastrophic damage mass casualties", DisasterType.FLOOD)
        assert result == Severity.CRITICAL

    def test_high_severity(self):
        result = detect_severity("deadly flood evacuation ordered", DisasterType.FLOOD)
        assert result == Severity.HIGH

    def test_low_severity_default(self):
        result = detect_severity("light rain reported in district", DisasterType.FLOOD)
        assert result == Severity.LOW


class TestNormalizeNews:

    def test_normalize_valid_article(self):
        """Valid news item should produce IncidentReport."""
        item = _make_news_item(
            "Severe flood in Chennai displaces thousands",
            "Heavy rainfall causes Adyar river to overflow"
        )
        result = normalize(item, "newsapi")
        assert result is not None
        assert result.disaster_type == DisasterType.FLOOD.value
        assert result.source.startswith("newsapi")

    def test_no_coordinates_still_works(self):
        """Missing lat/lon should NOT break normalization."""
        item = _make_news_item("Earthquake strikes remote area")
        result = normalize(item, "newsapi")
        assert result is not None
        assert result.lat is None

    def test_unknown_source_returns_none(self):
        """Unsupported source_type should return None gracefully."""
        item = _make_news_item("Flood hits city")
        result = normalize(item, "some_unknown_source")
        assert result is None

    def test_manual_input_normalization(self):
        """Manual dict input should produce a valid IncidentReport."""
        raw = {
            "text": "Wildfire spreading rapidly near Bandipur",
            "location": "Bandipur, Karnataka"
        }
        result = normalize(raw, "manual")
        assert result is not None
        assert result.disaster_type == DisasterType.FIRE.value

    def test_empty_manual_text_returns_none(self):
        """Empty manual text dict should return None safely."""
        result = normalize({"text": ""}, "manual")
        assert result is None