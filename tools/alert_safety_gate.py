"""
tools/alert_safety_gate.py — formalizes the "never auto-broadcast" rule.

Composes the checks already computed elsewhere in the pipeline (human
review, claim grounding, source conflicts) into a single, inspectable
`broadcast_ready` flag on the AlertPackage. This pipeline has no public
broadcast integration at all — nothing in this codebase can actually send
an alert to the public — but the flag documents *why* an incident's
drafts aren't broadcast-ready in a way a future integration (or a human
reviewer) can act on, rather than that being true only by omission.

broadcast_ready can only become True once a human has explicitly set
incident.human_verified — nothing in this pipeline sets that itself.
"""

from config.schemas import AlertPackage, IncidentReport


def evaluate_broadcast_readiness(
    pkg: AlertPackage,
    incident: IncidentReport,
) -> tuple[bool, list[str]]:
    """
    Determine whether an AlertPackage's drafts are broadcast-ready.
    Returns (broadcast_ready, blockers).
    """
    blockers: list[str] = []

    if pkg.requires_human_review:
        blockers.append("REQUIRES_HUMAN_REVIEW")

    if incident.has_source_conflict:
        blockers.append("UNRESOLVED_SOURCE_CONFLICT")

    if pkg.claim_validation is not None and not pkg.claim_validation.supported:
        blockers.append("UNSUPPORTED_NUMERIC_CLAIMS")

    if len(pkg.alert_sms) > 160:
        blockers.append("SMS_OVER_CHARACTER_LIMIT")

    if not incident.human_verified:
        blockers.append("NOT_HUMAN_VERIFIED")

    return (len(blockers) == 0, blockers)
