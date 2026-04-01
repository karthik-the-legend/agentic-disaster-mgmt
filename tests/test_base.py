import pytest
from unittest.mock import MagicMock, patch
from agents.base import BaseAgent


# ─────────────────────────────────────────────────────────
# EchoAgent — Minimal concrete implementation for testing
# ─────────────────────────────────────────────────────────
class EchoAgent(BaseAgent):
    """Test agent that echoes its input back."""

    def __init__(self):
        super().__init__(name="echo-agent", model="llama3-8b-8192")

    def _build_prompt(self, input_data: dict) -> str:
        return str(input_data)

    def run(self, input_data: dict) -> dict:
        return {"echo": input_data}


# ─────────────────────────────────────────────────────────
# TESTS
# ─────────────────────────────────────────────────────────
class TestBaseAgent:

    def test_echo_agent_runs(self):
        """EchoAgent should return input wrapped in 'echo' key."""
        agent = EchoAgent()
        result = agent.run({"msg": "test"})
        assert result == {"echo": {"msg": "test"}}

    def test_echo_agent_name(self):
        """Agent name should be set from constructor."""
        agent = EchoAgent()
        assert agent.name == "echo-agent"

    def test_abstract_enforcement(self):
        """Cannot instantiate BaseAgent directly."""
        with pytest.raises(TypeError):
            BaseAgent(name="test")

    def test_json_parse_clean(self):
        """_parse_json_response handles clean JSON."""
        agent = EchoAgent()
        result = agent._parse_json_response('{"key": "value", "num": 42}')
        assert result == {"key": "value", "num": 42}

    def test_json_parse_with_fences(self):
        """_parse_json_response strips markdown code fences."""
        agent = EchoAgent()
        raw = '```json\n{"result": "ok"}\n```'
        result = agent._parse_json_response(raw)
        assert result == {"result": "ok"}

    def test_json_parse_bad_json(self):
        """_parse_json_response returns empty dict on invalid JSON."""
        agent = EchoAgent()
        result = agent._parse_json_response("this is not json at all")
        assert result == {}

    @patch("agents.base.Groq")
    def test_llm_call_mock(self, MockGroq):
        """_call_llm returns the LLM content string when Groq is mocked."""
        mock_response = MagicMock()
        mock_response.choices[0].message.content = "mocked response"
        mock_response.usage.total_tokens = 50
        MockGroq.return_value.chat.completions.create.return_value = mock_response

        agent = EchoAgent()
        result = agent._call_llm("test prompt")
        assert result == "mocked response"
