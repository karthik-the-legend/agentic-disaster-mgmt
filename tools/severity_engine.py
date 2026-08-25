"""
tools/severity_engine.py — deterministic severity reconciliation.

Design principle (non-negotiable): an LLM must never silently override or
downgrade a severity derived from an authoritative source (USGS magnitude
table, NWS alert level). This module is a pure function — no LLM calls —
that reconciles the source-derived severity already on the IncidentReport
against the AI summarizer's own `immediate_risk` assessment.

Rule:
- Tier-1 sources (usgs, nws): final severity = max(source, ai). The AI may
  escalate (e.g. add context that raises concern) but can never quietly
  pull an authoritative severity down. Any AI disagreement is recorded
  as a note, not silently discarded.
- Non-tier-1 sources (news, manual): the source severity itself is only a
  keyword heuristic, not authoritative, so the AI assessment is allowed to
  refine it — but we still never silently downgrade; final = max(source, ai)
  with severity_source="ai-refined".
"""

from config.constants import SEVERITY_ORDER, Severity, SourceTier, get_source_reliability
from config.schemas import IncidentReport, SeverityAssessment, SummaryResult


def reconcile_severity(
    incident: IncidentReport,
    summary: SummaryResult | None,
) -> SeverityAssessment:
    """
    Reconcile the incident's source-derived severity with the AI's
    inferred severity (from SummaryResult.immediate_risk, if available).

    Returns a SeverityAssessment — never mutates the incident in place,
    so the original source-derived value is always preserved and visible.
    """
    source_severity = Severity(incident.severity)
    tier, _ = get_source_reliability(incident.source)

    ai_severity = summary.immediate_risk if summary else None
    notes: list[str] = []

    if ai_severity is None:
        return SeverityAssessment(
            final_severity=source_severity,
            source_derived_severity=source_severity,
            ai_inferred_severity=None,
            severity_source="source-derived",
            notes=["No AI severity assessment available; using source-derived severity."],
        )

    ai_severity = Severity(ai_severity)
    source_rank = SEVERITY_ORDER[source_severity]
    ai_rank = SEVERITY_ORDER[ai_severity]

    if ai_rank == source_rank:
        final = source_severity
        label = "source-derived" if tier == SourceTier.TIER1_AUTHORITATIVE else "ai-refined"
    elif ai_rank > source_rank:
        # AI sees more risk than the raw source data — allowed to escalate.
        final = ai_severity
        label = "ai-refined"
        notes.append(
            f"AI assessment ({ai_severity.value}) exceeded source-derived severity "
            f"({source_severity.value}); escalated."
        )
    else:
        # AI wants to downgrade below the source-derived value.
        if tier == SourceTier.TIER1_AUTHORITATIVE:
            # Never let this happen silently for authoritative sources.
            final = source_severity
            label = "conflict-authoritative-kept"
            notes.append(
                f"AI suggested lower severity ({ai_severity.value}) than the "
                f"authoritative source-derived value ({source_severity.value}); "
                "authoritative value was kept. Flagged for human review."
            )
        else:
            # Source severity here is only a keyword heuristic — AI refinement
            # downward is allowed, but still recorded.
            final = source_severity
            label = "ai-refined"
            notes.append(
                f"AI suggested lower severity ({ai_severity.value}) than the "
                f"heuristic source severity ({source_severity.value}); "
                "kept the higher (more conservative) value."
            )

    return SeverityAssessment(
        final_severity=final,
        source_derived_severity=source_severity,
        ai_inferred_severity=ai_severity,
        severity_source=label,
        notes=notes,
    )
