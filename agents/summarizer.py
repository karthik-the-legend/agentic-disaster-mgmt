import logging
from config.constants import GROQ_MODEL_FAST as MODEL_FAST, Severity
from config.schemas import IncidentReport, SummaryResult
from agents.base import BaseAgent

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = """You are a disaster response intelligence analyst.
Your job: read a raw disaster alert and extract structured intelligence.

CRITICAL RULES:
1. ONLY state verified facts from the source text — never speculate
2. If casualties are mentioned, quote the exact text — do not paraphrase numbers
3. Immediate risk must be ONE of: LOW, MEDIUM, HIGH, CRITICAL
4. Use CRITICAL when: thousands displaced, mass casualties, magnitude 7+, cyclone wind speed above 120 km/h, major tsunami watch issued, air support requested, or storm surge above 2m
5. Use HIGH when: evacuation advisory issued, fatalities, magnitude 6+, severe flooding, forest fire above 100 hectares with evacuation ordered, tsunami watch with coastal evacuation ordered regardless of wave height
6. Use MEDIUM when: warnings issued, moderate damage, injuries reported, water levels near warning threshold, highway blocked with vehicles stranded, tsunami watch with waves under 1m
7. Use LOW when: advisories only, no damage, no casualties, no blockages
8. immediate_action must be a single sentence starting with a verb, and no stronger than the source. Only say "evacuate" if the source orders or advises it; otherwise give the precaution the source implies, such as avoiding the area
9. If information is not explicitly stated in the source text, do not include it
10. Respond ONLY with valid JSON matching the schema — no other text

JSON SCHEMA:
{
  "summary": "2-5 sentence factual summary",
  "key_facts": ["fact 1", "fact 2", "fact 3"],
  "immediate_risk": "HIGH",
  "location_refined": "More precise location or null",
  "casualties_mentioned": "Exact quote or null",
  "immediate_action": "Stay away from the riverbank and follow official instructions"
}"""


USER_TEMPLATE = """INCIDENT REPORT:
Title: {title}
Location: {location}
Disaster Type: {disaster_type}
Current Severity: {severity}
Source: {source}

RAW TEXT:
{raw_text}

Extract structured intelligence from this incident."""


class SummarizerAgent(BaseAgent):
    """
    Extracts factual, action-oriented intelligence from raw incident text.
    Returns a SummaryResult object — the first enriched output in the pipeline.
    """

    def __init__(self):
        super().__init__(name="summarizer", model=MODEL_FAST, temperature=0.1)

    def run(self, input_data: dict) -> dict:
        """Standard sync interface — wraps _process."""
        incident = input_data.get("incident")
        if not incident:
            return {"error": "No incident provided"}
        result = self._process(incident)
        return result.dict() if result else {"error": "Summarization failed"}

    def summarize(self, incident: IncidentReport) -> SummaryResult | None:
        """Public method — preferred interface for the Coordinator."""
        return self._process(incident)

    async def summarize_async(self, incident: IncidentReport) -> SummaryResult | None:
        """Async version for parallel execution in Coordinator."""
        prompt = self._build_prompt({"incident": incident})
        try:
            raw = await self._call_llm_async(prompt, SYSTEM_PROMPT, json_mode=True)
            return self._parse_to_result(incident.id, raw)
        except Exception as e:
            self.log(
                "summarize_async_failed",
                {"incident_id": incident.id, "error": str(e)},
                level="ERROR",
            )
            return None

    def _process(self, incident: IncidentReport) -> SummaryResult | None:
        prompt = self._build_prompt({"incident": incident})
        try:
            raw = self._call_llm(prompt, system_prompt=SYSTEM_PROMPT, json_mode=True)
            return self._parse_to_result(incident.id, raw)
        except Exception as e:
            self.log("summarize_failed", {"error": str(e)}, level="ERROR")
            return None

    def _build_prompt(self, input_data: dict) -> str:
        inc = input_data["incident"]
        return USER_TEMPLATE.format(
            title=inc.title,
            location=inc.location,
            disaster_type=inc.disaster_type,
            severity=inc.severity,
            source=inc.source,
            raw_text=inc.raw_text[:1500],
        )

    def _parse_to_result(self, incident_id: str, raw: str) -> SummaryResult | None:
        data = self._parse_json_response(raw)
        if not data or "summary" not in data:
            self.log("bad_llm_output", {"raw_preview": raw[:100]}, level="WARNING")
            return None

        # Map string risk -> Severity enum safely
        risk_map = {s.value: s for s in Severity}
        risk_str = data.get("immediate_risk", "MEDIUM").lower()
        immediate_risk = risk_map.get(risk_str, Severity.MEDIUM)

        return SummaryResult(
            incident_id=incident_id,
            summary=data.get("summary", ""),
            key_facts=data.get("key_facts", []),
            immediate_risk=immediate_risk,
            location_refined=data.get("location_refined"),
            casualties_mentioned=data.get("casualties_mentioned"),
            immediate_action=data.get("immediate_action"),
        )
