import json
from unittest.mock import patch, MagicMock
from datetime import datetime, timezone

from agents.classifier import ClassifierAgent
from config.schemas import IncidentReport
from config.constants import DisasterType


def _make_inc(title: str, raw: str) -> IncidentReport:
    """Helper: build a minimal IncidentReport for classifier tests."""
    return IncidentReport(
        id="CL001",
        title=title,
        source="mock",
        location="India",
        disaster_type="unknown",
        severity="medium",
        timestamp=datetime.now(timezone.utc),
        raw_text=raw,
    )


def _mock_classify(MockGroq, primary: str, secondary, confidence: float) -> None:
    """Configure MockGroq to return a classification response."""
    data = {
        "primary_type": primary,
        "secondary_type": secondary,
        "confidence": confidence,
        "reasoning": "Test.",
        "needs_human_review": confidence < 0.7,
    }
    mock_resp = MagicMock()
    mock_resp.choices[0].message.content = json.dumps(data)
    mock_resp.usage.total_tokens = 60
    MockGroq.return_value.chat.completions.create.return_value = mock_resp


class TestClassifierAgent:

    @patch("agents.base.Groq")
    def test_classifies_flood_correctly(self, MockGroq):
        """Flood-related text must classify as DisasterType.FLOOD with high confidence."""
        _mock_classify(MockGroq, "flood", None, 0.95)
        agent = ClassifierAgent()
        result = agent.classify(
            _make_inc("Adyar river floods Chennai", "flooding inundation river overflow")
        )
        assert result.primary_type == DisasterType.FLOOD
        assert result.confidence == 0.95
        assert not result.needs_human_review

    @patch("agents.base.Groq")
    def test_classifies_earthquake_with_tsunami_secondary(self, MockGroq):
        """Coastal earthquake text must return earthquake primary and tsunami secondary."""
        _mock_classify(MockGroq, "earthquake", "tsunami", 0.92)
        agent = ClassifierAgent()
        result = agent.classify(
            _make_inc(
                "M7.2 quake off Andaman coast",
                "magnitude 7.2 coastal seismic tsunami warning",
            )
        )
        assert result.primary_type == DisasterType.EARTHQUAKE
        assert result.secondary_type == DisasterType.TSUNAMI

    @patch("agents.base.Groq")
    def test_low_confidence_flags_human_review(self, MockGroq):
        """Confidence below 0.7 must set needs_human_review to True."""
        _mock_classify(MockGroq, "unknown", None, 0.45)
        agent = ClassifierAgent()
        result = agent.classify(_make_inc("Unusual weather patterns", "weather changes noted"))
        assert result.needs_human_review is True

    @patch("agents.base.Groq")
    def test_classifies_fire_correctly(self, MockGroq):
        """Wildfire-related text must classify as DisasterType.FIRE."""
        _mock_classify(MockGroq, "fire", None, 0.97)
        agent = ClassifierAgent()
        result = agent.classify(
            _make_inc("Wildfire burns Bandipur", "wildfire blaze burning forest")
        )
        assert result.primary_type == DisasterType.FIRE

    @patch("agents.base.Groq")
    def test_llm_failure_returns_heuristic_fallback(self, MockGroq):
        """API exception must trigger heuristic fallback — never crash the agent."""
        MockGroq.return_value.chat.completions.create.side_effect = Exception("API timeout")
        agent = ClassifierAgent()
        result = agent.classify(_make_inc("Flood in Assam", "flooding submerged villages"))
        assert result is not None
        assert result.primary_type == DisasterType.FLOOD
        assert result.confidence == 0.4
        assert result.needs_human_review is True
