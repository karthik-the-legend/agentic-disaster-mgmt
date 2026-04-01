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


def _mock_classify(
    MockOpenAI,
    primary: str,
    secondary: str | None,
    confidence: float,
) -> None:
    """Configure MockOpenAI to return a classification response."""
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
    MockOpenAI.return_value.chat.completions.create.return_value = mock_resp


class TestClassifierAgent:

    @patch("agents.base.OpenAI")
    def test_classifies_flood_correctly(self, MockOpenAI):
        """Flood-related text must classify as DisasterType.FLOOD with high confidence."""
        _mock_classify(MockOpenAI, "flood", None, 0.95)
        agent = ClassifierAgent()
        result = agent.classify(
            _make_inc("Adyar river floods Chennai", "flooding inundation river overflow")
        )
        assert result.primary_type == DisasterType.FLOOD
        assert result.confidence == 0.95
        assert not result.needs_human_review

    @patch("agents.base.OpenAI")
    def test_classifies_earthquake_with_tsunami_secondary(self, MockOpenAI):
        """Coastal earthquake text must return earthquake primary and tsunami secondary."""
        _mock_classify(MockOpenAI, "earthquake", "tsunami", 0.92)
        agent = ClassifierAgent()
        result = agent.classify(
            _make_inc(
                "M7.2 quake off Andaman coast",
                "magnitude 7.2 coastal seismic tsunami warning",
            )
        )
        assert result.primary_type == DisasterType.EARTHQUAKE
        assert result.secondary_type == DisasterType.TSUNAMI

    @patch("agents.base.OpenAI")
    def test_low_confidence_flags_human_review(self, MockOpenAI):
        """Confidence below 0.7 must set needs_human_review to True."""
        _mock_classify(MockOpenAI, "unknown", None, 0.45)
        agent = ClassifierAgent()
        result = agent.classify(_make_inc("Unusual weather patterns", "weather changes noted"))
        assert result.needs_human_review is True

    @patch("agents.base.OpenAI")
    def test_classifies_fire_correctly(self, MockOpenAI):
        """Wildfire-related text must classify as DisasterType.FIRE."""
        _mock_classify(MockOpenAI, "fire", None, 0.97)
        agent = ClassifierAgent()
        result = agent.classify(
            _make_inc("Wildfire burns Bandipur", "wildfire blaze burning forest")
        )
        assert result.primary_type == DisasterType.FIRE

    @patch("agents.base.OpenAI")
    def test_llm_failure_returns_heuristic_fallback(self, MockOpenAI):
        """API exception must trigger heuristic fallback — never crash the agent."""
        MockOpenAI.return_value.chat.completions.create.side_effect = Exception("API timeout")
        agent = ClassifierAgent()
        result = agent.classify(_make_inc("Flood in Assam", "flooding submerged villages"))
        # Keyword heuristic detects "flood" → FLOOD with low fallback confidence
        assert result is not None
        assert result.primary_type == DisasterType.FLOOD
        assert result.confidence == 0.4
        assert result.needs_human_review is True
