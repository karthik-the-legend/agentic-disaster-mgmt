"""
tools/claim_validator.py — deterministic numeric-claim grounding check.

An LLM must never invent casualty counts, displaced-people figures, or
other numbers with no basis in the source material. This module is a
conservative, coarse safety net: it extracts numbers from AI-generated
text and checks that each one is traceable back to the incident's source
raw_text — or to a value the system itself computed and labeled as an
estimate (e.g. PopulationEstimate), which is fine because that number is
already tagged with a confidence/error-margin, not presented as fact.

This is NOT full semantic grounding (an LLM could still invent a false
claim using a number that happens to appear in the source text for an
unrelated reason) — it catches the common, high-impact failure mode of a
fabricated figure with zero textual basis, cheaply and deterministically.
"""

import re

from config.schemas import (
    ClaimValidationResult,
    IncidentReport,
    PopulationEstimate,
    SummaryResult,
)

# Matches integers/decimals, with or without thousands-separator commas,
# e.g. "50,000", "999999", "6.5", "200". Deliberately simple — see module
# docstring. Must handle plain digit runs too: an LLM won't always bother
# formatting a number with separator commas.
_NUMBER_PATTERN = re.compile(r"\b\d+(?:,\d{3})*(?:\.\d+)?\b")

# Numbers this small are almost always structural (list indices, small
# counts of resource types, "3 hospitals") rather than casualty/impact
# figures worth grounding-checking, and flagging them produces noise.
_MIN_CLAIM_VALUE = 10


def _extract_numbers(text: str) -> set[str]:
    return {n for n in _NUMBER_PATTERN.findall(text or "") if _normalize(n) >= _MIN_CLAIM_VALUE}


def _normalize(number_str: str) -> float:
    try:
        return float(number_str.replace(",", ""))
    except ValueError:
        return 0.0


def validate_summary_claims(
    summary: SummaryResult | None,
    incident: IncidentReport,
    population_estimate: PopulationEstimate | None = None,
) -> ClaimValidationResult:
    """
    Check that numeric claims in the AI summary are traceable to the
    source text (or to the system's own labeled population estimate).
    """
    if summary is None:
        return ClaimValidationResult(supported=True, checked_fields=[])

    source_numbers = {_normalize(n) for n in _extract_numbers(incident.raw_text)}
    if population_estimate is not None:
        source_numbers.add(float(population_estimate.estimated_population))

    claim_text = summary.summary + " " + " ".join(summary.key_facts)
    claimed_numbers = _extract_numbers(claim_text)

    unsupported = sorted(
        {n for n in claimed_numbers if _normalize(n) not in source_numbers},
        key=_normalize,
    )

    return ClaimValidationResult(
        supported=not unsupported,
        unsupported_numbers=unsupported,
        checked_fields=["summary", "key_facts"],
    )
