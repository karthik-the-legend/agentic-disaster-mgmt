"""
tools/official_message.py: the full CAP message behind a SACHET alert.

The list feed carries one line of text and a centre point. The alert's own CAP
file also has the English and local wording, the agency's instruction, its own
severity words and the outline it drew. These are shown exactly as published.

The outline also decides which places ADMS counts as covered (see api.main._near).
"""

import logging
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from xml.etree import ElementTree as ET

import requests

from config.constants import HTTP_USER_AGENT
from tools.database import Database

logger = logging.getLogger(__name__)

MESSAGE_URL = "https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile?identifier={}"
OUTLINE_URL = "https://sachet.ndma.gov.in/cap_public_website/FetchPolygonXMLFile?identifier={}"
NS = "{urn:oasis:names:tc:emergency:cap:1.2}"
MAX_BYTES = 5_000_000
# Outlines run to tens of thousands of points. About 100 m of tolerance keeps
# the shape and makes it light enough to draw and to compare places with.
SIMPLIFY_DEG = 0.001


def _get(url: str) -> ET.Element:
    resp = requests.get(url, headers={"User-Agent": HTTP_USER_AGENT}, timeout=20)
    resp.raise_for_status()
    if len(resp.content) > MAX_BYTES or b"<!DOCTYPE" in resp.content[:2000] or b"<!ENTITY" in resp.content:
        raise ValueError("Unexpected CAP file")
    return ET.fromstring(resp.content)


def parse_message(root: ET.Element) -> dict:
    def text(node, name):
        return " ".join((node.findtext(f"{NS}{name}") or "").split()) or None

    infos = [
        {k: text(i, k) for k in (
            "language", "event", "urgency", "severity", "certainty", "effective", "expires",
            "headline", "description", "instruction", "web", "contact",
        )}
        | {"area": text(i.find(f"{NS}area"), "areaDesc") if i.find(f"{NS}area") is not None else None}
        for i in root.findall(f"{NS}info")
    ]
    if not infos:
        raise ValueError("CAP file has no info block")
    # Some alerts publish the same block twice.
    unique = [i for n, i in enumerate(infos) if i not in infos[:n]]
    # An update names the messages it replaces as "sender,identifier,sent".
    earlier = sorted(r.rsplit(",", 1)[-1] for r in (text(root, "references") or "").split() if r.count(",") >= 2)
    sent = text(root, "sent")
    return {"sender": text(root, "sender"), "sent": sent, "first_sent": earlier[0] if earlier else sent, "type": text(root, "msgType"), "info": unique}


def parse_outline(root: ET.Element) -> dict | None:
    from shapely import make_valid
    from shapely.geometry import Polygon, mapping
    from shapely.ops import unary_union

    shapes = []
    for node in root.iter():
        if not node.tag.endswith("polygon"):
            continue
        points = []
        for pair in re.split(r"\s+", (node.text or "").strip()):
            lat, _, lon = pair.partition(",")
            try:
                points.append((float(lon), float(lat)))
            except ValueError:
                continue
        if len(points) >= 3:
            shapes.append(make_valid(Polygon(points)))
    if not shapes:
        return None
    area = unary_union(shapes).simplify(SIMPLIFY_DEG)
    # Repairing a self-crossing outline can leave stray lines behind.
    parts = [g for g in getattr(area, "geoms", [area]) if g.geom_type in ("Polygon", "MultiPolygon")]
    return mapping(unary_union(parts)) if parts else None


def fetch(identifier: str) -> dict:
    """Message and outline of one alert. A missing outline is not an error."""
    out = parse_message(_get(MESSAGE_URL.format(identifier)))
    out["outline"], out["outline_checked"] = None, True
    try:
        out["outline"] = parse_outline(_get(OUTLINE_URL.format(identifier)))
    except (requests.RequestException, ET.ParseError, ValueError) as e:
        logger.warning(f"No outline for SACHET {identifier}: {type(e).__name__}")
        out["outline_checked"] = False
    out["fetched_at"] = datetime.now(timezone.utc).isoformat()
    return out


class OfficialMessages:
    """Fetched once per alert and kept, so an expired alert keeps its wording."""

    def __init__(self, db: Database):
        self._db = db
        self._cache: dict[str, dict] = db.load_messages()

    def known(self, incident_id: str) -> dict | None:
        return self._cache.get(incident_id)

    def get(self, incident_id: str) -> dict | None:
        """None when this alert has no CAP file ADMS can read. Raises if it is unreachable."""
        if not incident_id.startswith("sachet-"):
            return None
        hit = self._cache.get(incident_id)
        if hit and hit["outline_checked"]:
            return hit
        out = fetch(incident_id.removeprefix("sachet-"))
        self._cache[incident_id] = out
        self._db.save_message(incident_id, out)
        return out

    def fill(self, incident_ids: list[str], limit: int = 60) -> int:
        """Fetch what is missing, a few at a time. Failures are retried next round."""
        todo = [i for i in incident_ids if i.startswith("sachet-") and not (self._cache.get(i) or {}).get("outline_checked")]

        def one(incident_id: str) -> bool:
            try:
                return self.get(incident_id) is not None
            except Exception as e:
                logger.warning(f"Official message for {incident_id} not read: {type(e).__name__}")
                return False

        with ThreadPoolExecutor(max_workers=4) as pool:
            return sum(pool.map(one, todo[:limit]))
