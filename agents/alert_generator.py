import logging
from datetime import datetime, timezone
from config.constants import GROQ_MODEL_FAST as MODEL_FAST
from config.schemas import IncidentReport, SummaryResult, ClassificationResult
from agents.base import BaseAgent

logger = logging.getLogger(__name__)

SMS_LIMIT = 160
SOCIAL_LIMIT = 280
HELPLINE = "1078"  # India NDMA helpline

SYSTEM_PROMPT = """You are an emergency communications officer.
Generate THREE alert formats for the same incident.

FORMAT RULES — CRITICAL:
1. SMS: MAXIMUM 160 characters total (including spaces). Must include: disaster type, location, severity, ONE action, helpline "1078"
2. SOCIAL: MAXIMUM 280 characters. More descriptive than SMS. Include #DisasterAlert hashtag.
3. OFFICIAL: 400-600 words. NDMA format. Sections: Overview | Affected Areas | Current Status | Resources Deployed | Next Update Time

Respond ONLY with JSON:
{
  "sms_alert": "FLOOD - Chennai HIGH 14:30 IST Evacuate low areas NOW Helpline:1078",
  "social_alert": "FLOOD ALERT Chennai | High severity | Adyar river flooding critical zones. Evacuate low-lying areas immediately. NDRF deployed. Updates every 2hrs. #DisasterAlert #Chennai",
  "official_report": "INCIDENT OVERVIEW: ...\\n\\nAFFECTED AREAS: ...\\n\\nCURRENT STATUS: ...\\n\\nRESOURCES DEPLOYED: ...\\n\\nNEXT UPDATE: [time+2hours] IST\\n\\nAI DISCLAIMER: These are AI-generated alerts. Verify with local authorities."
}"""

USER_TEMPLATE = """INCIDENT DETAILS:
Disaster: {disaster_type} | Severity: {severity}
Location: {location}
Time: {timestamp} IST
Summary: {summary}
Immediate Action: Take immediate precautions and follow local authority guidance
Resources Being Deployed: {resources_summary}
Needs Human Review: {needs_review}

Generate emergency alerts for all 3 formats."""


class AlertGeneratorAgent(BaseAgent):
    """
    Generates broadcast-ready alerts in SMS, social media, and official report formats.
    Enforces character limits programmatically after LLM generation.
    """

    def __init__(self):
        # This agent asks for a 400-600 word official report PLUS an SMS and
        # a social post, all inside a single JSON object — far more output
        # than the 1000-token global default allows. Truncated output is
        # invalid JSON, which the provider rejects outright
        # (json_validate_failed), silently dropping every alert to the
        # hardcoded fallback. Reasoning-capable models make this worse,
        # since reasoning tokens also count against the budget.
        super().__init__(
            name="alert-generator", model=MODEL_FAST, temperature=0.2, max_tokens=4000
        )

    def run(self, input_data: dict) -> dict:
        return self.generate(**input_data)

    def generate(
        self,
        incident: IncidentReport,
        summary: SummaryResult | None = None,
        classification: ClassificationResult | None = None,
        resources: list = None,
        effective_severity=None,
    ) -> dict:
        """
        Generate all 3 alert formats in one LLM call.

        Args:
            effective_severity: the reconciled severity (SeverityAssessment
                .final_severity from tools/severity_engine.py), if available.
                An alert must reflect what the pipeline actually concluded,
                not the pre-reconciliation source-derived value — otherwise
                an AI-escalated severity would silently fail to appear in
                the alert draft. Falls back to incident.severity if omitted.

        Returns dict with keys:
          - alert_sms (str, <=160 chars, guaranteed)
          - alert_social (str, <=280 chars, guaranteed)
          - alert_official (str, 400-600 words)
        """
        resources = resources or []
        resources_summary = self._format_resources(resources)
        severity_for_alert = effective_severity or incident.severity

        prompt = USER_TEMPLATE.format(
            disaster_type=(
                incident.disaster_type.upper()
                if isinstance(incident.disaster_type, str)
                else incident.disaster_type.value.upper()
            ),
            severity=(
                severity_for_alert.upper()
                if isinstance(severity_for_alert, str)
                else severity_for_alert.value.upper()
            ),
            location=incident.location,
            timestamp=datetime.now(timezone.utc).strftime("%H:%M"),
            summary=summary.summary if summary else incident.title,
            resources_summary=resources_summary,
            needs_review=classification.needs_human_review if classification else "Unknown",
        )

        try:
            raw = self._call_llm(prompt, system_prompt=SYSTEM_PROMPT, json_mode=True)
            data = self._parse_json_response(raw)
        except Exception as e:
            self.log("generate_failed", {"error": str(e)}, level="ERROR")
            return self._fallback_alerts(incident, effective_severity=severity_for_alert)

        sms = self._enforce_limit(data.get("sms_alert", ""), SMS_LIMIT)
        social = self._enforce_limit(data.get("social_alert", ""), SOCIAL_LIMIT)
        report = data.get("official_report", "")

        # If needs human review, prepend warning to official report
        if classification and classification.needs_human_review:
            report = f"HUMAN REVIEW REQUIRED (low AI confidence)\n\n{report}"

        self.log(
            "alerts_generated",
            {
                "incident_id": incident.id,
                "sms_chars": len(sms),
                "social_chars": len(social),
            },
        )

        return {
            "alert_sms": sms,
            "alert_social": social,
            "alert_official": report,
            "used_fallback": False,
        }

    def _enforce_limit(self, text: str, limit: int) -> str:
        """Truncate text to limit — never trust LLM to count correctly."""
        if len(text) <= limit:
            return text
        truncated = text[: limit - 3]
        last_space = truncated.rfind(" ")
        if last_space > limit * 0.8:
            truncated = truncated[:last_space]
        return truncated + "..."

    def _format_resources(self, resources: list) -> str:
        if not resources:
            return "Pending allocation"
        top3 = resources[:3]
        return ", ".join(f"{r.quantity} {r.resource_type.replace('_', ' ')}" for r in top3)

    def _fallback_alerts(self, incident: IncidentReport, effective_severity=None) -> dict:
        """Hardcoded fallback if LLM fails — pipeline must never produce nothing."""
        dtype = (
            incident.disaster_type
            if isinstance(incident.disaster_type, str)
            else incident.disaster_type.value
        )
        severity_for_alert = effective_severity or incident.severity
        sev = (
            severity_for_alert
            if isinstance(severity_for_alert, str)
            else severity_for_alert.value
        )
        sms = (
            f"ALERT: {dtype.upper()} {sev.upper()} "
            f"{incident.location[:30]} Take precautions Helpline:{HELPLINE}"
        )[:SMS_LIMIT]
        return {
            "alert_sms": sms,
            "alert_social": sms + " #DisasterAlert",
            "alert_official": f"ALERT: {incident.title}\nLocation: {incident.location}\nPlease follow local authority guidance.",
            # Callers MUST be able to tell a real generation from this
            # canned degraded output. generate() catches its own LLM
            # errors and returns this, so without an explicit signal a
            # silent fallback is indistinguishable from success in
            # AlertPackage.agent_executions — which is exactly how a
            # total alert-generation failure went unnoticed before.
            "used_fallback": True,
        }

    def _build_prompt(self, input_data: dict) -> str:
        return ""
