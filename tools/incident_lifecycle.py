"""
tools/incident_lifecycle.py — incident status state machine.

Guards against arbitrary status jumps (e.g. DETECTED straight to CLOSED,
skipping validation). Every transition is logged to the incident's
timeline so the full status history is auditable.
"""

from config.constants import INCIDENT_STATUS_TRANSITIONS, IncidentStatus
from config.schemas import IncidentReport


class InvalidStatusTransition(ValueError):
    pass


def transition_status(
    incident: IncidentReport,
    new_status: IncidentStatus,
    reason: str = "",
) -> IncidentReport:
    """
    Move `incident` to `new_status` if the transition is allowed from its
    current status. Raises InvalidStatusTransition otherwise. Mutates and
    returns the incident, recording the change on its timeline.
    """
    current = IncidentStatus(incident.status)
    target = IncidentStatus(new_status)

    if current == target:
        return incident  # no-op, not an error

    allowed = INCIDENT_STATUS_TRANSITIONS.get(current, set())
    if target not in allowed:
        raise InvalidStatusTransition(
            f"Cannot transition incident {incident.id} from {current.value} "
            f"to {target.value}. Allowed from {current.value}: "
            f"{sorted(s.value for s in allowed) or 'none'}."
        )

    incident.status = target
    incident.add_timeline_event(
        "status_changed",
        f"{current.value} -> {target.value}" + (f" ({reason})" if reason else ""),
    )
    return incident


def confirm_from_corroboration(incident: IncidentReport, source_count: int) -> IncidentReport:
    """
    Convenience: run an incident from DETECTED through VALIDATING to
    CONFIRMED when it has enough corroborating evidence — either multiple
    independent sources, or a single tier-1 authoritative source (USGS/NWS
    reports are treated as self-confirming; they don't need corroboration
    from a second source).
    """
    from config.constants import SourceTier, get_source_reliability

    tier, _ = get_source_reliability(incident.source)
    is_authoritative = tier == SourceTier.TIER1_AUTHORITATIVE
    is_corroborated = source_count >= 2

    if not (is_authoritative or is_corroborated):
        return incident

    current = IncidentStatus(incident.status)
    if current == IncidentStatus.DETECTED:
        transition_status(
            incident,
            IncidentStatus.VALIDATING,
            reason="authoritative source" if is_authoritative else "corroborating sources found",
        )
        current = IncidentStatus.VALIDATING
    if current == IncidentStatus.VALIDATING:
        transition_status(
            incident,
            IncidentStatus.CONFIRMED,
            reason="authoritative source" if is_authoritative else f"{source_count} corroborating sources",
        )
    return incident
