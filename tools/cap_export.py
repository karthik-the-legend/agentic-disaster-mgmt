"""
tools/cap_export.py — Common Alerting Protocol 1.2 export (OASIS standard).

CAP is the format NDMA's SACHET, the US IPAWS and most national systems
accept, so a reviewed draft can be carried into an official system without
retyping. Status is always "Draft": CAP defines that as "not actionable in
its current form", and only an alerting authority can issue an "Actual" one.
"""

import re
from datetime import datetime, timedelta, timezone
from xml.etree import ElementTree as ET

from config.schemas import AlertPackage

_NS = "urn:oasis:names:tc:emergency:cap:1.2"
_CATEGORY = {
    "flood": "Met", "cyclone": "Met", "storm": "Met", "heatwave": "Met", "drought": "Met",
    "earthquake": "Geo", "tsunami": "Geo", "landslide": "Geo", "avalanche": "Geo", "volcano": "Geo",
    "fire": "Fire",
}
_SEVERITY = {"low": "Minor", "medium": "Moderate", "high": "Severe", "critical": "Extreme"}


def _time(dt: datetime) -> str:
    # CAP needs a numeric offset and forbids "Z" and fractions of a second.
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S-00:00")


def _outer_ring(geometry: dict | None) -> list | None:
    if not geometry:
        return None
    if geometry["type"] == "Polygon":
        return geometry["coordinates"][0]
    if geometry["type"] == "MultiPolygon":
        return max((p[0] for p in geometry["coordinates"]), key=len)
    return None


def build_cap(pkg: AlertPackage) -> str:
    inc = pkg.incident
    now = datetime.now(timezone.utc)
    severity = pkg.severity_assessment.final_severity if pkg.severity_assessment else inc.severity
    severity = getattr(severity, "value", severity)
    hazard = getattr(inc.disaster_type, "value", inc.disaster_type)
    # Only the source can say how certain the event is. Approving a draft
    # does not make it "Observed".
    certainty = re.search(r"Certainty: (Observed|Likely|Possible|Unlikely)", inc.raw_text or "")

    ET.register_namespace("", _NS)
    alert = ET.Element(f"{{{_NS}}}alert")

    def add(parent, tag, text):
        el = ET.SubElement(parent, f"{{{_NS}}}{tag}")
        el.text = str(text)
        return el

    # CAP identifiers may not contain spaces, commas, < or &.
    add(alert, "identifier", f"adms-{inc.id}-{now:%Y%m%d%H%M%S}")
    add(alert, "sender", "adms-draft")
    add(alert, "sent", _time(now))
    add(alert, "status", "Draft")
    add(alert, "msgType", "Alert")
    add(alert, "scope", "Restricted")
    add(alert, "restriction", "Draft for review by an authorised alerting authority")
    add(alert, "note", pkg.ai_disclaimer)

    info = ET.SubElement(alert, f"{{{_NS}}}info")
    add(info, "language", "en-IN" if inc.country_code == "IN" else "en")
    add(info, "category", _CATEGORY.get(hazard, "Other"))
    add(info, "event", hazard.title())
    add(info, "urgency", "Unknown")
    add(info, "severity", _SEVERITY.get(severity, "Unknown"))
    add(info, "certainty", certainty.group(1) if certainty else "Unknown")
    add(info, "onset", _time(inc.timestamp))
    add(info, "expires", _time(inc.expires or now + timedelta(hours=6)))
    add(info, "headline", inc.title[:160])
    add(info, "description", pkg.summary.summary if pkg.summary else inc.raw_text[:1000])
    if pkg.alert_sms:
        add(info, "instruction", pkg.alert_sms)

    area = ET.SubElement(info, f"{{{_NS}}}area")
    # Another system would draw this area as a warning area, so it says whose it is.
    estimate = " (ADMS estimate, not an official boundary)" if pkg.impact_zone_is_estimate else ""
    add(area, "areaDesc", inc.location + estimate)
    ring = _outer_ring(pkg.impact_zone_geojson)
    if ring:
        add(area, "polygon", " ".join(f"{pt[1]:.4f},{pt[0]:.4f}" for pt in ring))
    elif inc.has_coordinates():
        add(area, "circle", f"{inc.lat:.4f},{inc.lon:.4f} {pkg.affected_radius_km:g}")

    ET.indent(alert)
    return ET.tostring(alert, encoding="unicode", xml_declaration=True)
