import json
from datetime import datetime, timezone
from unittest.mock import MagicMock, patch

from agents.allocator import AllocatorAgent
from agents.plugins.fire import FirePlugin
from config.constants import ConfidenceLevel
from config.schemas import IncidentReport


def _make_inc() -> IncidentReport:
    return IncidentReport(
        id="ALLOC001",
        title="Wildfire near Bandipur",
        source="mock",
        location="Karnataka",
        disaster_type="fire",
        severity="high",
        timestamp=datetime.now(timezone.utc),
        raw_text="Wildfire burning 200 hectares.",
    )


def _mock_allocate_response(resources: list[dict]) -> str:
    return json.dumps(
        {
            "resources": resources,
            "affected_radius_km": 8.0,
            "total_estimated_affected": 5000,
            "disclaimer": "AI-generated. Human verification required.",
        }
    )


class TestAllocatorPluginEnforcement:
    @patch("agents.allocator.IncidentStore")
    @patch("agents.base.Groq")
    def test_resource_outside_plugin_allowlist_is_filtered(self, MockGroq, MockStore):
        """The allocator must not trust the LLM to follow the 'no rescue_boats
        for wildfires' prompt rule alone — it must be enforced in code."""
        MockStore.return_value.search_similar.return_value = []

        mock_resp = MagicMock()
        mock_resp.choices[0].message.content = _mock_allocate_response(
            [
                {"resource_type": "fire_trucks", "quantity": 5, "priority": 1,
                 "deploy_radius_km": 8, "reasoning": "Fire suppression"},
                {"resource_type": "rescue_boats", "quantity": 3, "priority": 2,
                 "deploy_radius_km": 8, "reasoning": "Hallucinated — wildfires have no boats"},
            ]
        )
        mock_resp.usage.total_tokens = 80
        MockGroq.return_value.chat.completions.create.return_value = mock_resp

        agent = AllocatorAgent()
        incident = _make_inc()
        result = agent.allocate(incident, None, None, plugin=FirePlugin())

        resource_types = [r.resource_type for r in result["resources"]]
        assert "fire_trucks" in resource_types
        assert "rescue_boats" not in resource_types

    @patch("agents.allocator.IncidentStore")
    @patch("agents.base.Groq")
    def test_no_plugin_means_no_filtering(self, MockGroq, MockStore):
        """Without a plugin, allocation still works (backward compatible)."""
        MockStore.return_value.search_similar.return_value = []

        mock_resp = MagicMock()
        mock_resp.choices[0].message.content = _mock_allocate_response(
            [{"resource_type": "rescue_boats", "quantity": 3, "priority": 1,
              "deploy_radius_km": 8, "reasoning": "test"}]
        )
        mock_resp.usage.total_tokens = 80
        MockGroq.return_value.chat.completions.create.return_value = mock_resp

        agent = AllocatorAgent()
        result = agent.allocate(_make_inc(), None, None)
        assert len(result["resources"]) == 1


class TestAllocatorRAGEvidence:
    @patch("agents.allocator.IncidentStore")
    @patch("agents.base.Groq")
    def test_no_precedent_found_yields_low_rag_confidence(self, MockGroq, MockStore):
        MockStore.return_value.search_similar.return_value = []
        mock_resp = MagicMock()
        mock_resp.choices[0].message.content = _mock_allocate_response([])
        mock_resp.usage.total_tokens = 80
        MockGroq.return_value.chat.completions.create.return_value = mock_resp

        agent = AllocatorAgent()
        result = agent.allocate(_make_inc(), None, None)
        assert result["rag_confidence"] == ConfidenceLevel.LOW
        assert result["rag_citations"] == []

    @patch("agents.allocator.IncidentStore")
    @patch("agents.base.Groq")
    def test_strong_precedent_yields_citations(self, MockGroq, MockStore):
        MockStore.return_value.search_similar.return_value = [
            {
                "incident_id": "usgs-old-1",
                "document": "DISASTER TYPE: earthquake | LOCATION: Chennai",
                "metadata": {"source": "usgs", "disaster_type": "earthquake"},
                "distance": 0.1,
            },
            {
                "incident_id": "usgs-old-2",
                "document": "DISASTER TYPE: earthquake | LOCATION: Chennai",
                "metadata": {"source": "usgs", "disaster_type": "earthquake"},
                "distance": 0.2,
            },
        ]
        mock_resp = MagicMock()
        mock_resp.choices[0].message.content = _mock_allocate_response([])
        mock_resp.usage.total_tokens = 80
        MockGroq.return_value.chat.completions.create.return_value = mock_resp

        agent = AllocatorAgent()
        result = agent.allocate(_make_inc(), None, None)
        assert result["rag_confidence"] == ConfidenceLevel.HIGH
        assert len(result["rag_citations"]) == 2
        assert result["rag_citations"][0].incident_id == "usgs-old-1"
