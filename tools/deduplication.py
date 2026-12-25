"""
tools/deduplication.py — incident deduplication + basic event correlation.

The same underlying disaster is frequently reported by multiple sources
(USGS + several news articles about the same quake, an NWS flood warning
plus a wire story about the same flood). Without this module, each report
became a separate IncidentReport, fragmenting the incident feed and the
dashboard.

This is pure, deterministic logic — no LLM calls — so it is fast, testable,
and reproducible. Matching uses:
  - same hazard type (or one side UNKNOWN, which never blocks a match)
  - time proximity (published within `time_window_hours` of each other)
  - AND EITHER: spatial proximity (both have coordinates within
    `distance_km`) OR matching location strings OR meaningful text overlap
    between titles/raw text (Jaccard similarity on word sets — cheap,
    deterministic, no embeddings required)

Merging keeps the most reliable source's identity as the canonical
incident, accumulates `sources` and `correlated_incident_ids` from every
report that was folded in, and never lets a lower-confidence duplicate
silently reduce the merged incident's severity — the max of the two is
kept (mirrors the same "never silently downgrade" principle used in
tools/severity_engine.py).
"""

from __future__ import annotations

import logging
from datetime import timedelta

from config.constants import SEVERITY_ORDER, IncidentStatus, Severity, get_source_reliability
from config.schemas import IncidentReport
from tools.geo_utils import haversine_distance_km
from tools.incident_lifecycle import confirm_from_corroboration, transition_status

logger = logging.getLogger(__name__)

DEFAULT_TIME_WINDOW_HOURS = 6
DEFAULT_DISTANCE_KM = 50.0
DEFAULT_TEXT_SIMILARITY_THRESHOLD = 0.35
SEVERITY_CONFLICT_GAP = 2  # SEVERITY_ORDER levels apart to count as a real conflict

_STOPWORDS = {
    "the", "a", "an", "in", "on", "at", "of", "for", "and", "or", "to",
    "is", "are", "was", "were", "with", "by", "from", "as", "has", "have",
}


# These agencies give every event its own ID, so two different IDs from the
# same one are two different events. Without this rule, neighbouring counties'
# flood warnings (near-identical text) and aftershock sequences collapsed
# into a single incident.
_SELF_DEDUPLICATED_SOURCES = {"usgs", "nws", "gdacs", "eonet", "sachet"}


def _distinct_by_source(a: IncidentReport, b: IncidentReport) -> bool:
    return a.source == b.source and a.source in _SELF_DEDUPLICATED_SOURCES and a.id != b.id


def _word_set(text: str) -> set[str]:
    words = {w.strip(".,!?:;\"'()").lower() for w in text.split()}
    return {w for w in words if w and w not in _STOPWORDS}


def _text_similarity(a: IncidentReport, b: IncidentReport) -> float:
    """Jaccard similarity over title+raw_text word sets. 0.0-1.0."""
    wa = _word_set(f"{a.title} {a.raw_text[:300]}")
    wb = _word_set(f"{b.title} {b.raw_text[:300]}")
    if not wa or not wb:
        return 0.0
    intersection = len(wa & wb)
    union = len(wa | wb)
    return intersection / union if union else 0.0


def are_likely_duplicates(
    a: IncidentReport,
    b: IncidentReport,
    time_window_hours: float = DEFAULT_TIME_WINDOW_HOURS,
    distance_km: float = DEFAULT_DISTANCE_KM,
    text_similarity_threshold: float = DEFAULT_TEXT_SIMILARITY_THRESHOLD,
) -> bool:
    """
    Determine whether two IncidentReports likely describe the same
    underlying event. Deterministic — no LLM involved.

    Requires: matching hazard type (or either side UNKNOWN) AND time
    proximity. Given those hold, either spatial proximity, an exact
    location-string match, or sufficient text overlap confirms the match.
    """
    if _distinct_by_source(a, b):
        return False

    type_a, type_b = str(a.disaster_type), str(b.disaster_type)
    if type_a != "unknown" and type_b != "unknown" and type_a != type_b:
        return False

    delta = abs((a.timestamp - b.timestamp).total_seconds())
    if delta > timedelta(hours=time_window_hours).total_seconds():
        return False

    if a.has_coordinates() and b.has_coordinates():
        if haversine_distance_km(a.lat, a.lon, b.lat, b.lon) <= distance_km:
            return True
        # Both have coordinates but are far apart — not the same event,
        # even if the text happens to be similar (e.g. two separate
        # magnitude-5 quakes reported the same day).
        return False

    loc_a, loc_b = a.location.strip().lower(), b.location.strip().lower()
    if loc_a and loc_b and loc_a == loc_b and loc_a != "location unknown":
        return True

    return _text_similarity(a, b) >= text_similarity_threshold


def merge_incidents(primary: IncidentReport, duplicate: IncidentReport) -> IncidentReport:
    """
    Merge `duplicate` into `primary`, returning the canonical merged
    incident. `primary` should be the higher-reliability-tier / more
    authoritative of the two (caller decides which is primary).

    Never silently loses information: sources accumulate, severity is
    the max of both (more conservative), correlated_incident_ids tracks
    everything that was folded in.
    """
    primary_rank = SEVERITY_ORDER[Severity(primary.severity)]
    duplicate_rank = SEVERITY_ORDER[Severity(duplicate.severity)]
    merged_severity = primary.severity if primary_rank >= duplicate_rank else duplicate.severity

    # A gap of 1 level (e.g. HIGH vs MEDIUM) is normal cross-source noise.
    # A gap of 2+ (e.g. LOW vs CRITICAL) is a real disagreement worth
    # surfacing explicitly rather than silently resolving by taking the max.
    if abs(primary_rank - duplicate_rank) >= SEVERITY_CONFLICT_GAP:
        primary.has_source_conflict = True

    merged_sources = list(dict.fromkeys([*primary.sources, *duplicate.sources, duplicate.source]))
    merged_correlated = list(
        dict.fromkeys([*primary.correlated_incident_ids, duplicate.id, *duplicate.correlated_incident_ids])
    )

    primary.severity = merged_severity
    primary.sources = merged_sources
    primary.correlated_incident_ids = merged_correlated
    if not primary.has_coordinates() and duplicate.has_coordinates():
        primary.lat, primary.lon = duplicate.lat, duplicate.lon
    detail = f"Merged report from '{duplicate.source}' (id={duplicate.id}) as corroborating source."
    if primary.has_source_conflict:
        detail += f" SEVERITY CONFLICT: {primary.source}={primary_rank} vs {duplicate.source}={duplicate_rank}."
    primary.add_timeline_event("merged_duplicate", detail)
    logger.info(
        f"Merged incident {duplicate.id} ({duplicate.source}) into {primary.id} ({primary.source})"
        f"{' [SEVERITY CONFLICT]' if primary.has_source_conflict else ''}"
    )
    return primary


def deduplicate(
    incidents: list[IncidentReport],
    time_window_hours: float = DEFAULT_TIME_WINDOW_HOURS,
    distance_km: float = DEFAULT_DISTANCE_KM,
    text_similarity_threshold: float = DEFAULT_TEXT_SIMILARITY_THRESHOLD,
) -> list[IncidentReport]:
    """
    Deduplicate + correlate a batch of incidents from possibly-multiple
    sources. Returns a new list where near-duplicate reports of the same
    underlying event have been merged into one canonical incident, chosen
    as whichever report has the higher source reliability score (ties
    broken by earlier timestamp — the original report).
    """
    remaining = list(incidents)
    merged: list[IncidentReport] = []

    while remaining:
        current = remaining.pop(0)
        group = [current]
        still_remaining = []
        for other in remaining:
            # Compare against every member already in the group (not just
            # `current`) so a short transitive chain (A~B, B~C) still
            # merges C in, even if A and C alone wouldn't have matched.
            if not any(_distinct_by_source(member, other) for member in group) and any(
                are_likely_duplicates(member, other, time_window_hours, distance_km, text_similarity_threshold)
                for member in group
            ):
                group.append(other)
            else:
                still_remaining.append(other)
        remaining = still_remaining

        if len(group) == 1:
            confirm_from_corroboration(current, source_count=1)
            merged.append(current)
            continue

        # Choose the most reliable report as canonical; merge the rest in.
        group.sort(key=lambda inc: get_source_reliability(inc.source)[1], reverse=True)
        canonical = group[0]
        for dup in group[1:]:
            canonical = merge_incidents(canonical, dup)

        if canonical.has_source_conflict:
            # Do NOT auto-confirm on unresolved disagreement between
            # sources — surface it as CONFLICTING and require review,
            # per "never let the pipeline silently pick a winner". Every
            # incident entering deduplicate() starts at DETECTED (no
            # persistence layer feeds prior status in yet), so DETECTED ->
            # VALIDATING -> CONFLICTING is always a valid transition here.
            transition_status(canonical, IncidentStatus.VALIDATING, reason="dedup merge")
            transition_status(
                canonical, IncidentStatus.CONFLICTING, reason="unresolved severity disagreement between sources"
            )
        else:
            confirm_from_corroboration(canonical, source_count=len(set(canonical.sources) or {canonical.source}))
        merged.append(canonical)

    return merged
