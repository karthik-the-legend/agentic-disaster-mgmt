import logging
import re
from datetime import datetime, timedelta, timezone
from config.constants import GROQ_MODEL_FAST as MODEL_FAST
from config.schemas import IncidentReport, SummaryResult, ClassificationResult
from agents.base import BaseAgent

logger = logging.getLogger(__name__)

SMS_LIMIT = 160
SOCIAL_LIMIT = 280
HELPLINE = "1078"  # India NDMA helpline
IST = timezone(timedelta(hours=5, minutes=30))


_LEVELS = "low|medium|high|critical"


def _correct_severity(text: str, level: str) -> str:
    """
    Models sometimes swap in a level from the source's wording ("danger level
    high"). Put back the reconciled one wherever a draft states the severity:
    as a capitalised label, "X severity" or "severity: X".
    """
    def swap(m: re.Match) -> str:
        word = m.group(1)
        return m.group(0).replace(word, level.upper() if word.isupper() else
                                  level.capitalize() if word[0].isupper() else level)

    text = re.sub(rf"\b({_LEVELS.upper()})\b", swap, text)
    text = re.sub(rf"(?i)\b({_LEVELS})(?= severity\b)", swap, text)
    return re.sub(rf"(?i)\bseverity(?: level)?(?: is|:) ({_LEVELS})\b", swap, text)


def _timing(incident: IncidentReport, in_india: bool) -> str:
    """When the event itself applies. Warnings are often issued days ahead."""
    zone, label = (IST, "IST") if in_india else (timezone.utc, "UTC")

    def aware(moment: datetime) -> datetime:
        return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)

    def show(moment: datetime) -> str:
        moment = aware(moment)
        return f"{moment.astimezone(zone):%d %b %Y, %H:%M} {label}"

    ahead = aware(incident.timestamp) > datetime.now(timezone.utc)
    text = f"{'STARTS IN THE FUTURE, on' if ahead else 'Started'} {show(incident.timestamp)}"
    return text + (f". In force until {show(incident.expires)}" if incident.expires else "")


def _is_in_india(incident: IncidentReport) -> bool:
    if incident.country_code:
        return incident.country_code == "IN"
    if incident.has_coordinates():
        from tools.places import country_at

        return country_at(incident.lat, incident.lon) == "IN"
    return "india" in incident.location.lower()

SYSTEM_PROMPT = """You are an emergency communications officer.
Generate THREE alert formats for the same incident.

FORMAT RULES — CRITICAL:
1. SMS: MAXIMUM 160 characters total (including spaces). Must include: disaster type, location, severity, ONE action, and the contact line given in the incident details. Never write any other phone number
2. SOCIAL: MAXIMUM 280 characters. More descriptive than SMS. Include #DisasterAlert hashtag.
3. OFFICIAL: 250-400 words. NDMA format. Sections: Overview | Affected Areas | Current Status | Recommended Resources (not yet deployed) | Next Update Time

4. These are drafts for an official to review. Resources are RECOMMENDED, not deployed: never say help has been sent, deployed or is on the way.
5. Use only facts in the incident details. Do not invent casualty figures, place names, road names or shelters. If something is not given, such as casualties or damage, write "not stated in the source". Never write that there are none, and never describe what an agency is doing. Never tell people to evacuate unless the incident details do.
6. Take event times from "Timing". If it starts in the future, say when it starts and never describe it as happening now. "Report written" is only the time of writing.
7. In the official report, set NEXT UPDATE to "To be set by the duty officer".

Respond ONLY with JSON:
{
  "sms_alert": "FLOOD - Chennai HIGH from 14:30 IST 12 Nov. Move to high ground now. Helpline 1078",
  "social_alert": "FLOOD ALERT Chennai | High severity | Adyar river flooding critical zones. Leave low-lying areas now and follow official instructions. #DisasterAlert #Chennai",
  "official_report": "INCIDENT OVERVIEW: ...\\n\\nAFFECTED AREAS: ...\\n\\nCURRENT STATUS: ...\\n\\nRECOMMENDED RESOURCES (NOT YET DEPLOYED): ...\\n\\nNEXT UPDATE: To be set by the duty officer\\n\\nAI DISCLAIMER: These are AI-generated alerts. Verify with local authorities."
}"""

USER_TEMPLATE = """INCIDENT DETAILS:
Disaster: {disaster_type} | Severity: {severity}
Location: {location}
Timing: {timing}
Report written: {timestamp}
Contact line: {contact}
Summary: {summary}
Immediate Action: {action}
Resources recommended, not yet deployed: {resources_summary}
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

        in_india = _is_in_india(incident)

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
            timing=_timing(incident, in_india),
            # This used to print the UTC clock with an "IST" label.
            timestamp=(
                datetime.now(IST).strftime("%d %b %Y, %H:%M IST")
                if in_india
                else datetime.now(timezone.utc).strftime("%d %b %Y, %H:%M UTC")
            ),
            contact=f"Helpline {HELPLINE}" if in_india else "Follow local authorities (no phone number)",
            action=(summary.immediate_action if summary else None)
            or "Take precautions and follow local authority guidance",
            summary=summary.summary if summary else incident.title,
            resources_summary=resources_summary,
            needs_review=classification.needs_human_review if classification else "Unknown",
        )

        try:
            raw = self._call_llm(prompt, system_prompt=SYSTEM_PROMPT, json_mode=True)
            data = self._parse_json_response(raw)
            if not data.get("sms_alert"):
                raise ValueError("model returned no SMS text")
        except Exception as e:
            self.log("generate_failed", {"error": str(e)}, level="ERROR")
            return self._fallback_alerts(
                incident, effective_severity=severity_for_alert, summary=summary, resources=resources
            )

        level = str(getattr(severity_for_alert, "value", severity_for_alert))
        sms = self._enforce_limit(_correct_severity(data.get("sms_alert", ""), level), SMS_LIMIT)
        social = self._enforce_limit(
            _correct_severity(data.get("social_alert", ""), level), SOCIAL_LIMIT
        )
        report = _correct_severity(data.get("official_report", ""), level)

        # Review flags are shown beside the draft, not written into it: they
        # would otherwise still be in the text after a person approves it.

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

    def _fallback_alerts(
        self, incident: IncidentReport, effective_severity=None, summary=None, resources=None
    ) -> dict:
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
            f"{incident.location[:40]}. Take precautions and follow local authorities."
            + (f" Helpline {HELPLINE}" if _is_in_india(incident) else "")
        )[:SMS_LIMIT]
        now = datetime.now(IST) if _is_in_india(incident) else datetime.now(timezone.utc)
        report = "\n\n".join([
            f"INCIDENT OVERVIEW: {incident.title}. Severity: {sev.upper()}. Type: {dtype}.",
            f"AFFECTED AREAS: {incident.location}",
            f"TIMING: {_timing(incident, _is_in_india(incident))}",
            f"CURRENT STATUS: {summary.summary if summary else incident.raw_text[:600]}",
            f"RECOMMENDED RESOURCES (NOT YET DEPLOYED): {self._format_resources(resources or [])}",
            f"PREPARED: {now:%d %b %Y, %H:%M} {'IST' if _is_in_india(incident) else 'UTC'}. "
            "Follow local authority guidance.",
            "This draft was filled in from a template. Verify with local authorities.",
        ])
        return {
            "alert_sms": sms,
            "alert_social": sms + " #DisasterAlert",
            "alert_official": report,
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
