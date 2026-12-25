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
    assert m._runs["sachet-1"]["steps"]["locate"]["state"] == "done"
    assert m._package_cache["sachet-1"]["incident"]["human_verified"] is False
    assert any(e["action"] == "analysed" for e in c.get("/audit").json()["entries"])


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


def test_near_does_not_say_none_before_the_first_check(client):
    c, m = client
    m.feed.updated_at = None
    assert c.get("/near?lat=13.05&lon=80.25").status_code == 503
