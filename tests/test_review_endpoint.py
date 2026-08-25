from datetime import datetime, timezone
from unittest.mock import patch

import pytest


@pytest.fixture
def client():
    # Patch IncidentStore at every place it's actually constructed from,
    # not just its defining module — agents.coordinator and
    # agents.allocator each captured their own `from tools.incident_store
    # import IncidentStore` binding at THEIR first import, which may have
    # happened earlier in the suite (by a different test file) outside
    # any patch context. Patching only tools.incident_store.IncidentStore
    # would silently miss those already-cached, already-real bindings and
    # try to construct a real ChromaDB/sentence-transformers client here.
    with patch("tools.incident_store.IncidentStore") as MockStore, \
         patch("agents.coordinator.IncidentStore", MockStore), \
         patch("agents.allocator.IncidentStore", MockStore), \
         patch("agents.base.Groq"), patch("agents.base.AsyncGroq"):
        MockStore.return_value.count.return_value = 0
        MockStore.return_value.search_similar.return_value = []
        import api.main as api_main
        from fastapi.testclient import TestClient

        api_main._package_cache.clear()
        yield TestClient(api_main.app), api_main


def _make_pkg(api_main, incident_id="rev-1", requires_review=True, reasons=None):
    from config.schemas import AlertPackage, IncidentReport

    inc = IncidentReport(
        id=incident_id, title="Test quake", source="usgs", location="Chennai",
        lat=13.08, lon=80.27, disaster_type="earthquake", severity="high",
        timestamp=datetime.now(timezone.utc), raw_text="Magnitude 6.5 earthquake",
    )
    inc.apply_source_reliability()
    pkg = AlertPackage(
        incident_id=inc.id, incident=inc, requires_human_review=requires_review,
        review_reasons=reasons or ["HIGH_SEVERITY_INCIDENT"], alert_sms="short",
    )
    api_main._package_cache[inc.id] = pkg.dict()
    return inc, pkg


class TestReviewQueue:
    def test_pending_incident_appears_in_queue(self, client):
        c, api_main = client
        _make_pkg(api_main)
        r = c.get("/incidents/review-queue")
        assert r.status_code == 200
        assert r.json()["total_pending"] == 1

    def test_incident_not_requiring_review_excluded(self, client):
        c, api_main = client
        _make_pkg(api_main, requires_review=False)
        r = c.get("/incidents/review-queue")
        assert r.json()["total_pending"] == 0

    def test_empty_cache_returns_empty_queue(self, client):
        c, _api_main = client
        r = c.get("/incidents/review-queue")
        assert r.json()["total_pending"] == 0


class TestSubmitReviewDecision:
    def test_approve_sets_human_verified_and_unlocks_broadcast_ready(self, client):
        c, api_main = client
        inc, _pkg = _make_pkg(api_main)
        r = c.post(f"/incidents/{inc.id}/review", json={"reviewer": "ops", "decision": "approve"})
        assert r.status_code == 200
        body = r.json()
        assert body["broadcast_ready"] is True
        assert body["broadcast_blockers"] == []

    def test_approve_removes_incident_from_review_queue(self, client):
        c, api_main = client
        inc, _pkg = _make_pkg(api_main)
        c.post(f"/incidents/{inc.id}/review", json={"reviewer": "ops", "decision": "approve"})
        r = c.get("/incidents/review-queue")
        assert r.json()["total_pending"] == 0

    def test_reject_never_becomes_broadcast_ready(self, client):
        c, api_main = client
        inc, _pkg = _make_pkg(api_main)
        r = c.post(f"/incidents/{inc.id}/review", json={"reviewer": "ops", "decision": "reject"})
        body = r.json()
        assert body["broadcast_ready"] is False
        assert "NOT_HUMAN_VERIFIED" in body["broadcast_blockers"]

    def test_invalid_decision_rejected(self, client):
        c, api_main = client
        inc, _pkg = _make_pkg(api_main)
        r = c.post(f"/incidents/{inc.id}/review", json={"reviewer": "ops", "decision": "maybe"})
        assert r.status_code == 400

    def test_unknown_incident_returns_404(self, client):
        c, _api_main = client
        r = c.post("/incidents/does-not-exist/review", json={"reviewer": "ops", "decision": "approve"})
        assert r.status_code == 404

    def test_decision_recorded_on_incident_timeline(self, client):
        c, api_main = client
        inc, _pkg = _make_pkg(api_main)
        c.post(f"/incidents/{inc.id}/review", json={"reviewer": "ops-lead", "decision": "approve", "notes": "verified"})
        cached = api_main._package_cache[inc.id]
        events = cached["incident"]["timeline"]
        assert any(e["event"] == "human_review_decision" for e in events)
