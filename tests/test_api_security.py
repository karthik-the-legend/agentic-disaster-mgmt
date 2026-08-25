from unittest.mock import patch

import pytest


@pytest.fixture
def client_module():
    # See tests/test_review_endpoint.py for why IncidentStore must be
    # patched at every actual construction site, not just its defining
    # module — the same "patch where it's used" lesson applies here.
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


class TestApiKeyAuth:
    def test_health_never_requires_a_key(self, client_module):
        """Read-only endpoints were never gated — only mutating ones."""
        c, api_main = client_module
        with patch.object(api_main, "ADMS_API_KEY", "secret123"):
            r = c.get("/health")
            assert r.status_code == 200

    def test_process_rejected_without_key_when_configured(self, client_module):
        c, api_main = client_module
        with patch.object(api_main, "ADMS_API_KEY", "secret123"):
            r = c.post("/process", json={"text": "flood in Chennai"})
            assert r.status_code == 401

    def test_process_rejected_with_wrong_key(self, client_module):
        c, api_main = client_module
        with patch.object(api_main, "ADMS_API_KEY", "secret123"):
            r = c.post(
                "/process", json={"text": "flood in Chennai"},
                headers={"X-API-Key": "wrong-key"},
            )
            assert r.status_code == 401

    def test_review_endpoint_gated_when_key_configured(self, client_module):
        c, api_main = client_module
        with patch.object(api_main, "ADMS_API_KEY", "secret123"):
            r = c.post(
                "/incidents/whatever/review",
                json={"reviewer": "x", "decision": "approve"},
            )
            # 401 (missing key) must win over 404 (unknown incident) —
            # auth is checked before the handler runs.
            assert r.status_code == 401

    def test_no_key_configured_means_open_by_default(self, client_module):
        """Backward compatible: unset ADMS_API_KEY (the default) never
        blocks anything — a local/demo deployment keeps working."""
        c, api_main = client_module
        with patch.object(api_main, "ADMS_API_KEY", None):
            r = c.post(
                "/incidents/does-not-exist/review",
                json={"reviewer": "x", "decision": "approve"},
            )
            # No 401 — falls through to the handler, which 404s instead.
            assert r.status_code == 404


class TestRateLimiting:
    def test_process_blocked_after_limit_exceeded(self, client_module):
        from tools.rate_limiter import RateLimiter

        c, api_main = client_module
        with patch.object(api_main, "_rate_limiter", RateLimiter(requests_per_minute=2)), \
             patch.object(api_main, "ADMS_API_KEY", None):
            r1 = c.post("/process", json={"text": "flood in Chennai near the river"})
            r2 = c.post("/process", json={"text": "flood in Chennai near the river"})
            r3 = c.post("/process", json={"text": "flood in Chennai near the river"})
            assert r1.status_code != 429
            assert r2.status_code != 429
            assert r3.status_code == 429

    def test_health_endpoint_never_rate_limited(self, client_module):
        from tools.rate_limiter import RateLimiter

        c, api_main = client_module
        with patch.object(api_main, "_rate_limiter", RateLimiter(requests_per_minute=1)):
            for _ in range(5):
                r = c.get("/health")
                assert r.status_code == 200
