"""Makes the dated record of alerts: site/snapshot.json for the website, web/demo.json for
the map's demonstration.

    python scripts/site_snapshot.py

It reads the sample kept for testing (scripts/ui_check/practice-data.json.gz), with its
original times. Both places say that the record is historical and when it was taken.
"""

import gzip
import json
import math
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from shapely.geometry import Polygon, mapping, shape  # noqa: E402
from shapely.ops import unary_union  # noqa: E402

from config.schemas import IncidentReport  # noqa: E402
from tools.zone_mapper import zone_from_incident  # noqa: E402

def compared(official: list, estimate: list) -> dict:
    """How far the estimate is from the agency's own area, on flat ground around Reasi."""
    wide, high = 111.32 * math.cos(math.radians(33.2)), 110.9
    real, guess = (unary_union([Polygon([(x * wide, y * high) for x, y in ring]).buffer(0) for ring in area]) for area in (official, estimate))
    return {"official_km2": round(real.area), "estimate_km2": round(guess.area), "missed_km2": round(real.difference(guess).area),
            "extra_km2": round(guess.difference(real).area)}


COMPARE = "Avalanche: Reasi district of Jammu and Kashmir"


def rings(geometry) -> list:
    shapes = geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]]
    return [[[round(x, 3), round(y, 3)] for x, y in poly[0]] for poly in shapes]


def main() -> None:
    sample = json.loads(gzip.decompress((ROOT / "scripts/ui_check/practice-data.json.gz").read_bytes()))
    messages = {row[0]: json.loads(row[1]) for row in sample["tables"]["messages"]}
    alerts, compare, demo, zones, words, areas = [], None, [], [], Counter(), []
    for _, body, _ in sample["tables"]["feed"]:
        i = IncidentReport(**json.loads(body))
        if i.source == "manual" or i.lat is None:
            continue
        message = messages.get(i.id, {})
        outline = i.official_area_geojson or message.get("outline")
        geometry = "official" if outline else "estimate" if i.metrics.get("area_km2") else "point"
        if geometry != "point":
            area = shape(outline or zone_from_incident(i)[0]).simplify(0.02)
            zones.append({"type": "Feature", "geometry": {"type": "MultiPolygon", "coordinates": [[r] for r in rings(mapping(area))]},
                          "properties": {"id": i.id, "official": bool(outline)}})
        demo.append({
            "id": i.id, "title": i.title, "location": i.location, "lat": round(i.lat, 4), "lon": round(i.lon, 4),
            "disaster_type": str(i.disaster_type), "severity": str(i.severity), "source_severity": i.source_severity,
            "source": i.source, "sender": message.get("sender"), "country_code": i.country_code, "state": i.state,
            "timestamp": i.timestamp.isoformat(), "geometry": geometry,
        })
        words[(str(i.severity), i.source, i.source_severity or "")] += 1
        alerts.append({
            "title": i.title, "type": str(i.disaster_type), "severity": str(i.severity), "lat": round(i.lat, 2),
            "lon": round(i.lon, 2), "india": i.country_code == "IN", "by": message.get("sender") or i.source.upper(),
        })
        if i.disaster_type == "avalanche" and message.get("outline"):
            areas.append([str(i.severity), [[[round(x, 2), round(y, 2)] for x, y in ring] for ring in rings(mapping(shape(message["outline"]).simplify(0.03)))]])
        if i.title == COMPARE and message.get("outline") and not compare:
            own = shape(message["outline"]).simplify(0.01)
            compare = {"title": i.title, "official": rings(mapping(own)), "estimate": rings(zone_from_incident(i)[0]),
                       "point": [i.lon, i.lat]}
            compare["size"] = compared(compare["official"], compare["estimate"])
    alerts.sort(key=lambda a: ["critical", "high", "medium", "low"].index(a["severity"]))
    out = ROOT / "site/snapshot.json"
    out.write_text(json.dumps({"taken": sample["taken"], "alerts": alerts, "compare": compare, "areas": areas,
                               "words": [[*key, count] for key, count in words.most_common()]}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    record = ROOT / "web/demo.json"
    example = compare and {"id": next(d["id"] for d in demo if d["title"] == COMPARE), "estimate": {
        "type": "MultiPolygon", "coordinates": [[r] for r in compare["estimate"]]}}
    record.write_text(json.dumps({"taken": sample["taken"], "alerts": demo, "zones": zones, "example": example}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(len(demo), "in the demonstration,", record.stat().st_size, "bytes")
    print(len(alerts), "alerts,", out.stat().st_size, "bytes, compare:", bool(compare))


if __name__ == "__main__":
    main()
