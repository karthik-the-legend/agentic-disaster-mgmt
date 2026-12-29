"""Faults found in the audit of 29 December 2026. Each test failed before its fix."""

import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch
from xml.etree import ElementTree as ET

from config.schemas import SeverityAssessment
from tests.test_web_api import _incident, _package, client  # noqa: F401 (a fixture)
from tools.zone_mapper import create_buffer_zone

OLD, NEW = datetime(2026, 12, 29, 6, tzinfo=timezone.utc), datetime(2026, 12, 29, 7, tzinfo=timezone.utc)


def _analysed(inc, **kw):
    level = SeverityAssessment(source_derived_severity=inc.severity, final_severity=inc.severity)
    return _package(inc, severity_assessment=level, pipeline_start=OLD, **kw).model_dump()


def test_a_raised_warning_level_is_not_hidden_by_an_older_analysis(client):  # noqa: F811
    c, m = client
    m._package_cache["sachet-1"] = _analysed(_incident(severity="medium"))
    m.feed.incidents = {"sachet-1": _incident(severity="critical")}
    row = c.get("/feed").json()["incidents"][0]
    assert row["severity"] == "critical"
    assert row["analysis_outdated"] is True


def test_an_unchanged_alert_keeps_its_analysed_level(client):  # noqa: F811
    c, m = client
    pkg = _analysed(_incident(severity="medium"))
    pkg["severity_assessment"]["final_severity"] = "high"  # the agents may raise a level
    m._package_cache["sachet-1"] = pkg
    m.feed.incidents = {"sachet-1": _incident(severity="medium")}
    row = c.get("/feed").json()["incidents"][0]
    assert (row["severity"], row["analysis_outdated"]) == ("high", False)


def test_a_moved_event_is_matched_at_its_new_position(client):  # noqa: F811
    c, m = client
    m._package_cache["sachet-1"] = _analysed(
        _incident(), impact_zone_geojson=create_buffer_zone(13.08, 80.27, 15), affected_radius_km=15)
    m.feed.incidents = {"sachet-1": _incident(lat=15.0, lon=80.05)}  # the source moved it north
    m.feed.updated_at = datetime.now(timezone.utc)
    inside = lambda lat, lon: [r["inside"] for r in c.get(f"/near?lat={lat}&lon={lon}").json()["incidents"]]  # noqa: E731
    assert inside(15.0, 80.05) == [True]
    assert inside(13.08, 80.27) == [False]


def test_a_decision_only_covers_the_draft_the_reviewer_saw(client):  # noqa: F811
    c, m = client
    pkg = _analysed(_incident())
    m._package_cache["sachet-1"] = {**pkg, "pipeline_start": NEW}  # analysed again meanwhile
    say = lambda draft: c.post("/incidents/sachet-1/review", json={"reviewer": "Asha", "decision": "approve", "draft": draft.isoformat()})  # noqa: E731
    assert say(OLD).status_code == 409
    assert m._package_cache["sachet-1"].get("review") is None
    assert say(NEW).status_code == 200


def test_a_decision_is_not_overwritten_or_taken_during_an_analysis(client):  # noqa: F811
    c, m = client
    m._package_cache["sachet-1"] = _analysed(_incident())
    body = {"reviewer": "Asha", "decision": "reject", "notes": "Wrong district"}
    m._runs["sachet-1"] = {"incident_id": "sachet-1", "state": "running", "steps": {}}
    assert c.post("/incidents/sachet-1/review", json=body).status_code == 409
    m._runs.clear()
    assert c.post("/incidents/sachet-1/review", json=body).status_code == 200
    assert c.post("/incidents/sachet-1/review", json={"reviewer": "Ravi", "decision": "approve"}).status_code == 409
    assert m._package_cache["sachet-1"]["review"]["reviewer"] == "Asha"


def test_a_translation_of_replaced_wording_is_not_kept(client):  # noqa: F811
    c, m = client
    m._package_cache["sachet-1"] = _analysed(_incident())

    def slow(*_):  # the reviewer edits and approves while the translation is being made
        c.post("/incidents/sachet-1/review", json={"reviewer": "A", "decision": "approve", "alert_sms": "New words"})
        return {"sms": "old", "social": "old"}

    with patch.object(m.translator, "translate", side_effect=slow):
        assert c.post("/incidents/sachet-1/translate", json={"language": "hi"}).status_code == 409
    assert m._package_cache["sachet-1"]["translations"] == {}


def test_cap_draft_says_when_its_area_is_an_estimate(client):  # noqa: F811
    c, m = client
    zone = create_buffer_zone(13.08, 80.27, 15)
    for estimate in (True, False):
        m._package_cache["sachet-1"] = _analysed(_incident(), impact_zone_geojson=zone, impact_zone_is_estimate=estimate)
        area = ET.fromstring(c.get("/incidents/sachet-1/cap.xml").text).find("{*}info/{*}area/{*}areaDesc").text
        assert ("ADMS estimate, not an official boundary" in area) is estimate


def test_no_sachet_alert_is_dropped_on_a_busy_day():
    from tools.sachet_fetcher import SachetFetcher

    end = (datetime.now(timezone.utc) + timedelta(days=1)).strftime("%a %b %d %H:%M:%S IST %Y")
    rows = [{"identifier": n, "centroid": "80,13", "disaster_type": "Flood", "severity_color": "red",
             "effective_end_time": end} for n in range(450)]
    with patch("tools.sachet_fetcher.requests.get", return_value=MagicMock(json=lambda: rows)):
        assert len(SachetFetcher().fetch()) == 450


def test_no_us_warning_is_dropped_on_a_busy_day():
    from tools.nws_fetcher import NWSFetcher

    ring = [[-90, 30], [-89, 30], [-89, 31], [-90, 30]]
    rows = [{"geometry": {"type": "Polygon", "coordinates": [ring]},
             "properties": {"id": f"x{n}", "event": "Flood Warning", "severity": "Severe"}} for n in range(400)]
    with patch("tools.nws_fetcher.requests.get", return_value=MagicMock(json=lambda: {"features": rows})):
        assert len(NWSFetcher().fetch()) == 400


def test_a_spot_gets_its_country_once_the_town_list_loads(monkeypatch):
    from tools import places

    real = places._get()
    assert real is not None
    spot = (13.0801, 80.2701)
    monkeypatch.setattr(places, "_get", lambda: None)
    assert places.nearest_place(*spot) is None
    monkeypatch.setattr(places, "_get", lambda: real)
    assert places.nearest_place(*spot)["country_code"] == "IN"


def test_a_copy_without_the_hospital_list_says_so(client):  # noqa: F811
    c, _ = client
    for there in (True, False):
        with patch("api.main.has_hospital_list", return_value=there):
            assert c.get("/incidents/sachet-1/context").json()["hospital_list"] is there


def test_no_answer_or_page_contains_a_key(client, monkeypatch):  # noqa: F811
    """Every readable route and every file the browser gets, with marked keys set."""
    c, _ = client
    marks = {"GROQ_API_KEY": "gsk_MARKED_groq", "NEWS_API_KEY": "MARKED_news", "ADMS_API_KEY": "MARKED_adms"}
    for name, value in marks.items():
        monkeypatch.setenv(name, value)
    skip = {"/ws", "/report", "/geocode"}  # a socket, and two that only search or draw a document
    paths = [
        r.path.replace("{incident_id}", "sachet-1")
        for r in c.app.routes
        if "GET" in (getattr(r, "methods", None) or ()) and r.path not in skip
    ]
    seen = 0
    for path in paths:
        if "{" in path or path.startswith(("/docs", "/redoc")):
            continue
        body = c.get(path).text
        seen += 1
        assert "MARKED" not in body, path
    assert seen >= 8, paths
    root = Path(__file__).parent.parent
    secret = re.compile(r"gsk_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{30,}")
    for f in [*(root / "web").rglob("*"), *(root / "site").rglob("*")]:
        if f.suffix in {".js", ".html", ".json", ".css", ".webmanifest", ".geojson"}:
            assert not secret.search(f.read_text(encoding="utf-8")), f
