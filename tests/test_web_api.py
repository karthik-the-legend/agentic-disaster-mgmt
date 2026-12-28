"""The endpoints behind the web app, with the agents and network mocked."""

import time
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch
from xml.etree import ElementTree as ET

import pytest

from agents.alert_generator import IST
from config.schemas import AlertPackage, IncidentReport, Severity, SeverityAssessment


def _incident(**kw):
    return IncidentReport(**{
        "id": "sachet-1", "title": "Rain: Chennai", "source": "sachet", "location": "Chennai, India",
        "lat": 13.08, "lon": 80.27, "disaster_type": "flood", "severity": "high",
        "raw_text": "Heavy rain", "country_code": "IN", **kw,
    })


def _package(inc, **kw):
    return AlertPackage(incident_id=inc.id, incident=inc, alert_sms="FLOOD Chennai", alert_social="s",
                        alert_official="o", requires_human_review=True, **kw)


@pytest.fixture
def client():
    with patch("tools.incident_store.IncidentStore") as store, \
         patch("agents.coordinator.IncidentStore", store), \
         patch("agents.allocator.IncidentStore", store), \
         patch("agents.base.Groq"), patch("agents.base.AsyncGroq"):
        store.return_value.count.return_value = 0
        store.return_value.search_similar.return_value = []
        import api.main as m
        from fastapi.testclient import TestClient
        from tools.rate_limiter import RateLimiter

        m._package_cache.clear(), m._runs.clear(), m._pending.clear()
        m.feed.incidents = {"sachet-1": _incident()}
        with patch.object(m, "ADMS_API_KEY", None), patch.object(m, "_rate_limiter", RateLimiter(1000)), \
             patch.object(m.weather_fetcher, "fetch", return_value=None), TestClient(m.app) as c:
            yield c, m


def _wait_for(check, seconds=5):
    end = time.time() + seconds
    while time.time() < end:
        if check():
            return True
        time.sleep(0.05)
    return False


def test_app_shell_and_worker_are_served(client):
    c, _ = client
    assert "<title>ADMS" in c.get("/").text
    assert "javascript" in c.get("/sw.js").headers["content-type"]
    for script in ("/web/js/app.js", "/web/vendor/maplibre-gl.mjs"):
        assert c.get(script).headers["content-type"].startswith("text/javascript")
    assert c.get("/api").json()["name"] == "ADMS API"


def test_every_file_the_worker_caches_exists(client):
    """One missing file makes the whole offline install fail, silently."""
    import re

    c, _ = client
    block = re.search(r"const FILES = \[(.*?)\];", c.get("/sw.js").text, re.S).group(1)
    files = re.findall(r'"([^"]+)"', block)
    assert len(files) > 10
    assert [f for f in files if c.get(f).status_code != 200] == []


def test_feed_lists_live_incidents(client):
    c, _ = client
    [item] = c.get("/feed").json()["incidents"]
    assert item["id"] == "sachet-1" and item["analysed"] is False


def test_context_works_without_ai(client):
    c, _ = client
    body = c.get("/incidents/sachet-1/context").json()
    assert body["zone"]["type"] == "Polygon" and body["zone_is_official"] is False
    assert c.get("/incidents/nope/context").status_code == 404


def test_analysis_runs_and_resets_an_earlier_approval(client):
    c, m = client
    m.feed.incidents["sachet-1"].human_verified = True

    async def fake(incident, on_progress):
        await on_progress("locate", "done", "Chennai")
        return _package(incident)

    with patch.object(m.coordinator, "process_incident", side_effect=fake):
        assert c.post("/incidents/sachet-1/analyse").status_code == 202
        assert _wait_for(lambda: m._runs["sachet-1"]["state"] == "done")
    step = m._runs["sachet-1"]["steps"]["locate"]
    assert step["state"] == "done"
    assert step["started_at"] <= step["ended_at"]
    assert m._package_cache["sachet-1"]["incident"]["human_verified"] is False
    assert any(e["action"] == "analysed" for e in c.get("/audit").json()["entries"])


def test_a_failed_analysis_names_the_step_that_stopped(client):
    c, m = client

    async def fake(incident, on_progress):
        await on_progress("locate", "done", "")
        await on_progress("understand", "running", "")
        raise RuntimeError("stopped")

    with patch.object(m.coordinator, "process_incident", side_effect=fake):
        c.post("/incidents/sachet-1/analyse")
        assert _wait_for(lambda: m._runs["sachet-1"]["state"] == "failed")
    states = {k: v["state"] for k, v in m._runs["sachet-1"]["steps"].items()}
    assert states["locate"] == "done"
    assert states["understand"] == "failed"
    assert states["map"] == "waiting"


def test_failed_analysis_is_reported_without_leaking_the_error(client):
    c, m = client
    boom = AsyncMock(side_effect=RuntimeError("secret-url?key=abc"))
    with patch.object(m.coordinator, "process_incident", boom):
        c.post("/incidents/sachet-1/analyse")
        assert _wait_for(lambda: m._runs["sachet-1"]["state"] == "failed")
    assert "secret" not in c.get("/incidents/sachet-1/context").text


def test_report_is_visible_while_it_is_being_analysed(client):
    c, m = client
    import asyncio

    async def slow(incident, on_progress):
        await asyncio.sleep(0.5)
        return _package(incident)

    with patch.object(m.coordinator, "process_incident", side_effect=slow):
        r = c.post("/reports", json={"text": "River flooding the market", "lat": 13.08, "lon": 80.27})
        run_id = r.json()["incident_id"]
        item = next(i for i in c.get("/feed").json()["incidents"] if i["id"] == run_id)
        assert item["running"] is True
        assert c.get(f"/incidents/{run_id}/context").status_code == 200
        assert _wait_for(lambda: m._runs[run_id]["state"] == "done")
    assert sum(i["id"] == run_id for i in c.get("/feed").json()["incidents"]) == 1


def test_report_rejects_bad_coordinates(client):
    c, _ = client
    assert c.post("/reports", json={"text": "River flooding here", "lat": 200, "lon": 0}).status_code == 422


def test_review_saves_edits_and_survives_a_restart(client):
    c, m = client
    m._package_cache["sachet-1"] = _package(
        _incident(), translations={"hi": {"sms": "x", "social": "y"}}
    ).model_dump()
    r = c.post("/incidents/sachet-1/review", json={
        "reviewer": "Asha", "decision": "approve", "alert_sms": "FLOOD Chennai. Move to high ground",
    })
    assert r.json()["broadcast_ready"] is True
    stored = m.db.load_packages()["sachet-1"]  # what a new process would load
    assert stored["alert_sms"] == "FLOOD Chennai. Move to high ground"
    assert stored["review"]["reviewer"] == "Asha" and stored["incident"]["human_verified"] is True
    assert stored["translations"] == {}  # they were made from the old wording
    entry = c.get("/audit?incident_id=sachet-1").json()["entries"][0]
    assert entry["actor"] == "Asha" and "edited sms" in entry["detail"]


def test_a_translated_draft_can_be_approved(client):
    c, m = client
    checked = {"sms": "x", "social": "y", "back": {"sms": "z", "social": "w"}, "problems": ["Number missing"]}
    m._package_cache["sachet-1"] = _package(_incident(), translations={"hi": checked}).model_dump()
    r = c.post("/incidents/sachet-1/review", json={"reviewer": "Asha", "decision": "approve"})
    assert r.status_code == 200
    assert m.db.load_packages()["sachet-1"]["translations"]["hi"] == checked


def test_edit_that_breaks_the_sms_limit_blocks_handover(client):
    c, m = client
    m._package_cache["sachet-1"] = _package(_incident()).model_dump()
    r = c.post("/incidents/sachet-1/review", json={"reviewer": "A", "decision": "approve", "alert_sms": "x" * 161})
    assert r.json()["broadcast_ready"] is False


def test_panel_shows_the_area_the_agents_used(client):
    c, m = client
    from tools.zone_mapper import create_buffer_zone

    m._package_cache["sachet-1"] = _package(
        _incident(), impact_zone_geojson=create_buffer_zone(13.08, 80.27, 3), affected_radius_km=3
    ).model_dump()
    assert c.get("/incidents/sachet-1/context").json()["radius_km"] == 3


def test_classifier_knows_every_hazard():
    from agents.classifier import SYSTEM_PROMPT
    from config.constants import DisasterType

    assert all(t.value in SYSTEM_PROMPT for t in DisasterType)


def test_a_single_field_report_is_always_flagged():
    from tools.human_review import evaluate_review_requirement

    review = evaluate_review_requirement(_incident(source="manual", severity="medium"), None, None)
    assert "UNVERIFIED_REPORT" in review.reasons


def test_cap_export_is_always_a_draft(client):
    c, m = client
    inc = _incident(human_verified=True, title="Rain <b>& wind</b>")
    m._package_cache["sachet-1"] = _package(inc, broadcast_ready=True).model_dump()
    root = ET.fromstring(c.get("/incidents/sachet-1/cap.xml").text)
    ns = {"c": "urn:oasis:names:tc:emergency:cap:1.2"}
    assert root.find("c:status", ns).text == "Draft"
    assert root.find("c:info/c:headline", ns).text == "Rain <b>& wind</b>"
    assert root.find("c:info/c:area/c:circle", ns).text.startswith("13.0800,80.2700 ")


def test_cap_export_carries_severity_and_the_sources_certainty(client):
    c, m = client
    inc = _incident(human_verified=True, severity="critical", raw_text="Rain. Certainty: Likely.")
    assessment = SeverityAssessment(source_derived_severity="critical", final_severity="critical")
    m._package_cache["sachet-1"] = _package(inc, severity_assessment=assessment).model_dump()
    m._package_cache["sachet-1"]["severity_assessment"]["final_severity"] = Severity.CRITICAL
    info = ET.fromstring(c.get("/incidents/sachet-1/cap.xml").text).find("{*}info")
    assert info.find("{*}severity").text == "Extreme"
    assert info.find("{*}certainty").text == "Likely"


class TestAlertWording:
    def _prompt(self, **kw):
        from agents.alert_generator import AlertGeneratorAgent

        with patch("agents.base.Groq"), patch("agents.base.AsyncGroq"):
            agent = AlertGeneratorAgent()
        agent._call_llm = MagicMock(return_value='{"sms_alert": "ok"}')
        agent.generate(_incident(**kw))
        return agent, agent._call_llm.call_args[0][0]

    def test_indian_helpline_and_time_only_inside_india(self):
        _, india = self._prompt()
        _, japan = self._prompt(country_code="JP", location="Tokyo")
        assert "1078" in india and "IST" in india
        assert "1078" not in japan and "UTC" in japan

    def test_a_warning_for_later_is_not_described_as_now(self):
        soon = datetime.now(timezone.utc) + timedelta(days=2)
        agent, prompt = self._prompt(timestamp=soon)
        assert "STARTS IN THE FUTURE" in prompt and f"{soon.astimezone(IST):%d %b %Y}" in prompt
        assert "STARTS IN THE FUTURE" in agent._fallback_alerts(_incident(timestamp=soon))["alert_official"]
        _, naive = self._prompt(timestamp=datetime(2026, 1, 2, 3, 4))
        assert "Started 02 Jan 2026, 08:34 IST" in naive

    def test_drafts_always_state_the_reconciled_severity(self):
        from agents.alert_generator import _correct_severity as fix

        assert fix("AVALANCHE - Kupwara HIGH from 17:30", "critical") == "AVALANCHE - Kupwara CRITICAL from 17:30"
        assert fix("Alert | High severity | move", "critical") == "Alert | Critical severity | move"
        assert fix("Severity: medium. Move to high ground", "low") == "Severity: low. Move to high ground"

    def test_fallback_text_follows_the_same_rule(self):
        agent, _ = self._prompt()
        assert "1078" in agent._fallback_alerts(_incident())["alert_sms"]
        assert "1078" not in agent._fallback_alerts(_incident(country_code="JP"))["alert_sms"]


def test_without_ai_the_plan_is_a_labelled_baseline():
    from agents.allocator import AllocatorAgent
    from config.plugin_registry import get_plugin

    with patch("agents.base.Groq"), patch("agents.base.AsyncGroq"), patch("agents.allocator.IncidentStore") as store:
        store.return_value.search_similar.return_value = []
        agent = AllocatorAgent()
    agent._call_llm = MagicMock(side_effect=RuntimeError("no key"))
    out = agent.allocate(_incident(), None, None, plugin=get_plugin("flood"))
    assert out["used_fallback"] and out["resources"]
    assert {r.origin for r in out["resources"]} == {"baseline"}


def test_a_hazard_named_by_the_classifier_gets_its_own_profile():
    """str() of the enum missed every profile, so reported floods got a generic plan."""
    import asyncio

    from agents.coordinator import CoordinatorAgent
    from config.schemas import ClassificationResult

    with patch("agents.base.Groq"), patch("agents.base.AsyncGroq"), \
         patch("agents.coordinator.IncidentStore"), patch("agents.allocator.IncidentStore") as store:
        store.return_value.search_similar.return_value = []
        agent = CoordinatorAgent()
        agent.weather_fetcher = MagicMock()
        agent.weather_fetcher.fetch_for_incident.return_value = None
        agent.summarizer.summarize_async = AsyncMock(return_value=None)
        agent.classifier.classify_async = AsyncMock(
            return_value=ClassificationResult(incident_id="x", primary_type="flood", confidence=0.95)
        )
        for a in (agent.allocator, agent.alert_gen):
            a._call_llm = MagicMock(side_effect=RuntimeError("no key"))
        pkg = asyncio.run(agent.process_incident(_incident(id="x", source="manual", disaster_type="unknown")))
    assert pkg.incident.disaster_type == "flood"
    assert pkg.affected_radius_km == 15


def test_near_tells_covered_places_from_close_ones(client):
    c, m = client
    m.feed.incidents = {
        "a": _incident(id="a"),  # flood at Chennai, 15 km estimated radius
        "b": _incident(id="b", lat=13.9, lon=80.27),
        "far": _incident(id="far", lat=28.6, lon=77.2),
        "nowhere": _incident(id="nowhere", lat=None, lon=None),
    }
    m.feed.updated_at = datetime.now(timezone.utc)
    found = c.get("/near?lat=13.05&lon=80.25").json()["incidents"]
    assert [(r["id"], r["inside"]) for r in found] == [("a", True), ("b", False)]
    assert found[0]["official"] is False
    assert c.get("/near?lat=95&lon=0").status_code == 422


def test_near_uses_the_agencys_outline_when_there_is_one(client):
    c, m = client
    # Centre at Chennai, but the agency drew a box well to the west of it.
    box = [[79.0, 12.5], [79.6, 12.5], [79.6, 13.5], [79.0, 13.5], [79.0, 12.5]]
    m.feed.incidents = {"sachet-1": _incident(id="sachet-1", source="sachet")}
    m.feed.updated_at = datetime.now(timezone.utc)

    def row(lat, lon):
        found = c.get(f"/near?lat={lat}&lon={lon}").json()["incidents"]
        return next(({k: r[k] for k in ("inside", "official", "edge")} for r in found), None)

    covered, no = {"inside": True, "edge": False}, {"inside": False, "edge": False}
    assert row(13.05, 80.25) == {**covered, "official": False}  # no outline yet: the estimate
    assert row(13.0, 79.3) == {**no, "official": False}
    known = {"outline": {"type": "Polygon", "coordinates": [box]}, "outline_checked": True}
    with patch.object(m.messages, "known", return_value=known):
        assert row(13.0, 79.3) == {**covered, "official": True}
        assert row(13.05, 80.25) == {**no, "official": True}
        assert row(13.0, 79.61) == {"inside": True, "official": True, "edge": True}  # about 1 km outside
        assert row(13.0, 79.65) == {**no, "official": True}  # about 5 km outside
        assert c.get("/incidents/sachet-1/context").json()["zone_is_official"] is True


def test_near_does_not_say_none_before_the_first_check(client):
    c, m = client
    m.feed.updated_at = None
    assert c.get("/near?lat=13.05&lon=80.25").status_code == 503


def test_website_and_the_files_it_borrows_are_served(client):
    c, _ = client
    page = c.get("/site/").text
    assert "See the warning. Understand the impact." in page and "Not an official warning service." in page
    for path in ("/site/site.js", "/site/site.css", "/site/snapshot.json", "/web/css/tokens.css", "/site/flow.css", "/site/flow.js"):
        assert c.get(path).status_code == 200, path


CAP = """<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2"><sender>sdma@example.in</sender>
<sent>2026-12-26T15:08:15+05:30</sent><msgType>Update</msgType>
<references>sdma@example.in,1,2026-12-26T14:44:00+05:30</references>
<info><language>en-IN</language><event>Avalanche</event><severity>Severe</severity>
<description>Avalanche likely above 2200 meters.</description>
<instruction>Suspend all movement.</instruction></info></alert>"""
OUTLINE = """<alert><polygon>13.0,80.0 13.0,80.5 13.5,80.5 13.5,80.0 13.0,80.0</polygon></alert>"""


def test_official_message_is_unchanged_and_read_once(client):
    c, m = client
    from tools import official_message as om

    m.messages._cache.pop("sachet-1", None)
    files = [ET.fromstring(CAP), ET.fromstring(OUTLINE)]
    with patch.object(om, "_get", side_effect=lambda url: files.pop(0)):
        body = c.get("/incidents/sachet-1/official").json()
        assert c.get("/incidents/sachet-1/official").json() == body  # a second download would fail here
    info = body["message"]["info"][0]
    assert info["instruction"] == "Suspend all movement." and info["severity"] == "Severe"
    assert body["message"]["first_sent"].startswith("2026-12-26T14:44")
    assert body["outline"]["type"] == "Polygon"
    item = c.get("/feed").json()["incidents"][0]
    assert item["geometry"] == "official"
    assert item["updated_timestamp"].startswith("2026-12-26T15:08")
    assert c.get("/zones").json()["features"][0]["properties"]["official"] is True


def test_unreachable_agency_file_is_an_error_not_an_empty_message(client):
    c, m = client
    from tools import official_message as om

    m.messages._cache.pop("sachet-1", None)
    with patch.object(om, "_get", side_effect=ConnectionError):
        assert c.get("/incidents/sachet-1/official").status_code == 502


def test_agency_file_with_entities_is_refused():
    from tools import official_message as om

    evil = MagicMock(content=b'<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>')
    with patch.object(om.requests, "get", return_value=evil), pytest.raises(ValueError):
        om._get("https://example.invalid")


def test_a_point_event_is_never_drawn_as_an_area(client):
    c, m = client
    m.feed.incidents = {"usgs-1": _incident(id="usgs-1", source="usgs", disaster_type="earthquake")}
    assert c.get("/feed").json()["incidents"][0]["geometry"] == "point"
    assert c.get("/zones").json()["features"] == []


def test_history_says_when_the_record_starts_and_counts_failed_checks(client):
    c, m = client
    m.db.record_poll([_incident()], [("sachet", True, 1), ("usgs", False, 0)])
    body = c.get("/history?days=1").json()
    assert body["starts"] and any(i["id"] == "sachet-1" and i["last_seen"] for i in body["incidents"])
    usgs = [x for x in body["checks"] if x["source"] == "usgs"]
    assert usgs and usgs[-1]["ok"] < usgs[-1]["tried"]
    assert c.get("/history?days=0").status_code == 422


def test_rejection_keeps_the_reason(client):
    c, m = client
    m._package_cache["sachet-1"] = _package(_incident()).model_dump()
    c.post("/incidents/sachet-1/review", json={"reviewer": "Asha", "decision": "reject", "notes": "Wrong district"})
    pkg = c.get("/incidents/sachet-1").json()
    assert pkg["review"]["status"] == "REJECTED" and pkg["review"]["notes"] == "Wrong district"
    assert pkg["broadcast_ready"] is False


def test_state_names_are_for_india_only():
    from tools.places import state_at

    assert state_at(13.08, 80.27) == "Tamil Nadu"
    assert state_at(40.71, -74.0) is None
