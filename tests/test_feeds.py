"""Parsing of each live source, from payloads shaped like the real ones."""

from datetime import datetime, timezone
from unittest.mock import MagicMock, patch

import pytest

from config.schemas import IncidentReport
from tools.deduplication import deduplicate
from tools.eonet_fetcher import EONETFetcher
from tools.gdacs_fetcher import GDACSFetcher
from tools.nws_fetcher import NWSFetcher
from tools.sachet_fetcher import SachetFetcher
from tools.usgs_fetcher import USGSFetcher

SACHET = {
    "severity": "WARNING", "identifier": 1798030308632011, "disaster_type": "Snow",
    "effective_start_time": "Sat Dec 26 00:00:00 IST 2026",
    "effective_end_time": "Sun Dec 27 08:33:00 IST 2026",
    "area_description": "5 districts of Jammu and Kashmir", "severity_level": "Observed",
    "warning_message": "Heavy snowfall.", "severity_color": "red",
    "centroid": "74.8248,33.2342", "alert_source": "Jammu and Kashmir SDMA", "area_covered": "9328",
}


def _quake(mag=5.0, tsunami=0, alert=None):
    return {
        "id": "us1", "geometry": {"coordinates": [179.27, -25.86, 530.8]},
        "properties": {"mag": mag, "place": "Fiji", "time": 1798116457365, "tsunami": tsunami, "alert": alert},
    }


class TestSachet:
    def test_maps_colour_place_and_time(self):
        inc = SachetFetcher()._to_incident(SACHET)
        assert (inc.lat, inc.lon) == (33.2342, 74.8248)  # the feed sends lon,lat
        assert inc.severity == "critical" and inc.disaster_type == "storm"
        assert inc.country_code == "IN" and inc.source_tier == "tier1_authoritative"
        assert inc.expires.astimezone(timezone.utc) == datetime(2026, 12, 27, 3, 3, tzinfo=timezone.utc)

    def test_bad_record_is_skipped_not_raised(self):
        assert SachetFetcher()._to_incident({**SACHET, "centroid": ""}) is None


class TestUSGS:
    def test_tsunami_flag_does_not_turn_a_quake_into_a_tsunami(self):
        inc = USGSFetcher()._feature_to_incident(_quake(7.2, tsunami=1))
        assert inc.disaster_type == "earthquake"
        assert "not a tsunami warning" in inc.raw_text

    def test_pager_can_raise_severity_but_not_lower_it(self):
        parse = USGSFetcher()._feature_to_incident
        assert parse(_quake(5.5, alert="red")).severity == "critical"
        assert parse(_quake(7.5, alert="green")).severity == "critical"


class TestOtherFeeds:
    def test_nws_uses_the_official_polygon(self):
        ring = [[-77.4, 39.7], [-77.3, 39.9], [-77.1, 39.8], [-77.4, 39.7]]
        inc = NWSFetcher()._feature_to_incident({
            "geometry": {"type": "Polygon", "coordinates": [ring]},
            "properties": {"id": "x", "event": "Flash Flood Warning", "severity": "Severe", "areaDesc": "Adams, PA"},
        })
        assert inc.disaster_type == "flood" and inc.official_area_geojson and inc.has_coordinates()

    def test_eonet_ignores_planned_burns(self):
        event = {
            "id": "EONET_1", "title": "Prescribed Fire Rx Newton", "categories": [{"id": "wildfires"}],
            "geometry": [{"type": "Point", "date": "2026-12-19T11:11:00Z", "coordinates": [-93.8, 31.1]}],
        }
        assert EONETFetcher()._to_incident(event) is None
        assert EONETFetcher()._to_incident({**event, "title": "Newton Fire"}).disaster_type == "fire"

    def test_gdacs_level_sets_severity_and_ended_events_are_dropped(self):
        p = {
            "eventtype": "TC", "eventid": 9, "eventname": "ZITA-26", "alertlevel": "Orange",
            "iscurrent": "true", "country": "Tonga", "fromdate": "2026-12-20T00:00:00",
        }
        event = {"geometry": {"type": "Point", "coordinates": [-175, -20]}, "properties": p}
        inc = GDACSFetcher()._to_incident(event)
        assert inc.severity == "high" and inc.disaster_type == "cyclone"
        assert GDACSFetcher()._to_incident({**event, "properties": {**p, "iscurrent": "false"}}) is None


class TestSameAgencyReportsStaySeparate:
    def _inc(self, id_, source, lat=13.0):
        inc = IncidentReport(
            id=id_, title="Flood Warning", source=source, location="X", lat=lat, lon=80.0,
            disaster_type="flood", severity="high", raw_text="Flood warning in effect",
        )
        inc.apply_source_reliability()
        return inc

    def test_neighbouring_warnings_from_one_agency_are_not_merged(self):
        assert len(deduplicate([self._inc("a", "nws"), self._inc("b", "nws", 13.1)])) == 2

    def test_reports_from_two_agencies_still_merge(self):
        merged = deduplicate([self._inc("a", "nws"), self._inc("b", "gdacs", 13.1)])
        assert len(merged) == 1 and set(merged[0].sources) == {"nws", "gdacs"}


class TestLiveFeedOutage:
    @pytest.mark.parametrize("hours_since_success, kept", [(1, 1), (7, 0)])
    def test_failed_source_keeps_recent_data_then_drops_it(self, hours_since_success, kept):
        import asyncio
        from datetime import timedelta

        from tools.database import Database
        from tools.live_feed import LiveFeed

        feed = LiveFeed(Database(":memory:"))
        inc = SachetFetcher()._to_incident(SACHET)
        inc.expires = None
        feed._fetchers = {"sachet": MagicMock(return_value=[inc])}
        asyncio.run(feed.refresh())
        feed.status["sachet"]["last_success"] = (
            datetime.now(timezone.utc) - timedelta(hours=hours_since_success)
        ).isoformat()
        feed._fetchers = {"sachet": MagicMock(side_effect=OSError("down"))}
        feed._lock = asyncio.Lock()
        asyncio.run(feed.refresh())
        assert feed.status["sachet"]["ok"] is False
        assert len(feed.incidents) == kept


class TestRestart:
    def _refreshed(self, db, fetcher):
        import asyncio

        from tools.live_feed import LiveFeed

        feed = LiveFeed(db)
        feed._fetchers = {"sachet": fetcher}
        asyncio.run(feed.refresh())
        return feed

    def test_saved_incidents_survive_a_source_that_is_down_at_startup(self):
        from tools.database import Database

        db = Database(":memory:")
        inc = SachetFetcher()._to_incident(SACHET)
        inc.expires = None
        self._refreshed(db, MagicMock(return_value=[inc]))
        restarted = self._refreshed(db, MagicMock(side_effect=OSError("down")))
        assert list(restarted.incidents) == [inc.id]

    def test_merging_keeps_the_agencys_own_update_time(self):
        from tools.database import Database

        inc = SachetFetcher()._to_incident(SACHET)
        inc.expires, inc.updated_timestamp = None, datetime(2026, 1, 1, tzinfo=timezone.utc)
        feed = self._refreshed(Database(":memory:"), MagicMock(return_value=[inc]))
        assert feed.incidents[inc.id].updated_timestamp == inc.updated_timestamp


def test_weather_failure_returns_none_not_invented_conditions():
    import requests

    from tools.weather_fetcher import WeatherFetcher

    with patch("tools.weather_fetcher.requests.get", side_effect=requests.ConnectionError):
        assert WeatherFetcher().fetch(1.0, 2.0, force_refresh=True) is None
