import logging
from config.constants import GROQ_MODEL_FAST as MODEL_FAST, DisasterType
from config.schemas import IncidentReport, ClassificationResult
from agents.base import BaseAgent

logger = logging.getLogger(__name__)

_TYPES = " | ".join(t.value for t in DisasterType)

SYSTEM_PROMPT = """You are a disaster classification expert.
Classify the incident into the correct disaster type.

DISASTER TYPES (use exact values):
@TYPES@
"storm" covers heavy rain, snow, wind, thunderstorm, hail and dense fog warnings.

COMPOUND EVENTS: some incidents have a primary + secondary type.
IMPORTANT: When a tsunami watch or warning is issued, primary MUST be "tsunami" even if caused by an earthquake.
Example: Earthquake triggers tsunami watch -> primary: "tsunami", secondary: "earthquake"
Example: Cyclone making landfall -> primary: "cyclone", secondary: "flood"

CONFIDENCE: How certain are you? 0.0 to 1.0
- 0.9-1.0: Very clear keywords, no ambiguity
- 0.7-0.89: Clear but some ambiguity
- 0.5-0.69: Uncertain — flag for human review
- Below 0.5: Use "unknown" as primary

Respond ONLY with valid JSON:
{
  "primary_type": "flood",
  "secondary_type": "landslide",
  "confidence": 0.92,
  "reasoning": "One sentence explaining your classification",
  "needs_human_review": false
}
If no secondary type: set "secondary_type" to null.""".replace("@TYPES@", _TYPES)

USER_TEMPLATE = """Classify this disaster incident:

TITLE: {title}
LOCATION: {location}
RAW TEXT: {raw_text}

Return your classification as JSON."""

CONFIDENCE_THRESHOLD = 0.7


class ClassifierAgent(BaseAgent):
    """
    Classifies IncidentReports into DisasterType with confidence scoring.
    Returns ClassificationResult — routes the incident to the correct plugin.
    """

    def __init__(self):
        super().__init__(name="classifier", model=MODEL_FAST, temperature=0.05)

    def run(self, input_data: dict) -> dict:
        incident = input_data.get("incident")
        result = self.classify(incident)
        return result.dict() if result else {"error": "Classification failed"}

    def classify(self, incident: IncidentReport, plugin=None) -> ClassificationResult | None:
        prompt = self._build_prompt({"incident": incident})
        system_prompt = self._system_prompt_for(plugin)
        try:
            raw = self._call_llm(prompt, system_prompt=system_prompt, json_mode=True)
            return self._parse_result(incident.id, raw)
        except Exception as e:
            self.log("classify_failed", {"error": str(e)}, level="ERROR")
            # Fallback: use heuristic classification from normalizer
            from tools.normalizer import detect_disaster_type

            fallback = detect_disaster_type(incident.raw_text)
            return ClassificationResult(
                incident_id=incident.id,
                primary_type=fallback,
                confidence=0.4,
                needs_human_review=True,
            )

    async def classify_async(self, incident: IncidentReport, plugin=None) -> ClassificationResult | None:
        """Async version for parallel execution with Summarizer."""
        prompt = self._build_prompt({"incident": incident})
        system_prompt = self._system_prompt_for(plugin)
        try:
            raw = await self._call_llm_async(prompt, system_prompt, json_mode=True)
            return self._parse_result(incident.id, raw)
        except Exception as e:
            self.log("classify_async_failed", {"error": str(e)}, level="ERROR")
            return None

    def _system_prompt_for(self, plugin) -> str:
        """Append plugin-specific classification guidance, if any."""
        if plugin is None:
            return SYSTEM_PROMPT
        try:
            note = plugin.get_specific_prompts().get("classifier")
        except Exception:
            note = None
        if not note:
            return SYSTEM_PROMPT
        return f"{SYSTEM_PROMPT}\n\nDISASTER-SPECIFIC GUIDANCE:\n{note}"

    def _build_prompt(self, input_data: dict) -> str:
        inc = input_data["incident"]
        return USER_TEMPLATE.format(
            title=inc.title,
            location=inc.location,
            raw_text=inc.raw_text[:1000],
        )

    def _parse_result(self, incident_id: str, raw: str) -> ClassificationResult | None:
        data = self._parse_json_response(raw)
        if not data:
            return None

        # Map string -> DisasterType enum safely
        valid_types = {t.value: t for t in DisasterType}
        primary = valid_types.get(data.get("primary_type", "unknown"), DisasterType.UNKNOWN)
        secondary_str = data.get("secondary_type")
        secondary = valid_types.get(secondary_str) if secondary_str else None

        confidence = float(data.get("confidence", 0.5))
        needs_review = confidence < CONFIDENCE_THRESHOLD

        self.log(
            "classified",
            {
                "incident_id": incident_id,
                "primary": primary.value,
                "confidence": confidence,
                "needs_review": needs_review,
            },
        )

        return ClassificationResult(
            incident_id=incident_id,
            primary_type=primary,
            secondary_type=secondary,
            confidence=confidence,
            needs_human_review=needs_review,
        )
