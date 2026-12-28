"""Makes site/snapshot.json, the dated record of alerts that the website shows.

    python scripts/site_snapshot.py

It reads the sample kept for testing (scripts/ui_check/practice-data.json.gz), with its
original times. The website says that the record is historical and when it was taken.
"""

import gzip
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from shapely.geometry import mapping, shape  # noqa: E402

from config.schemas import IncidentReport  # noqa: E402
from tools.zone_mapper import zone_from_incident  # noqa: E402

COMPARE = "Avalanche: Reasi district of Jammu and Kashmir"


def rings(geometry) -> list:
    shapes = geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]]
    return [[[round(x, 3), round(y, 3)] for x, y in poly[0]] for poly in shapes]


def main() -> None:
    sample = json.loads(gzip.decompress((ROOT / "scripts/ui_check/practice-data.json.gz").read_bytes()))
    messages = {row[0]: json.loads(row[1]) for row in sample["tables"]["messages"]}
    alerts, compare = [], None
    for _, body, _ in sample["tables"]["feed"]:
        i = IncidentReport(**json.loads(body))
        if i.source == "manual" or i.lat is None:
            continue
        message = messages.get(i.id, {})
        alerts.append({
            "title": i.title, "type": str(i.disaster_type), "severity": str(i.severity), "lat": round(i.lat, 2),
            "lon": round(i.lon, 2), "india": i.country_code == "IN", "by": message.get("sender") or i.source.upper(),
        })
        if i.title == COMPARE and message.get("outline") and not compare:
            own = shape(message["outline"]).simplify(0.01)
            compare = {"title": i.title, "official": rings(mapping(own)), "estimate": rings(zone_from_incident(i)[0]),
                       "point": [i.lon, i.lat]}
    alerts.sort(key=lambda a: ["critical", "high", "medium", "low"].index(a["severity"]))
    out = ROOT / "site/snapshot.json"
    out.write_text(json.dumps({"taken": sample["taken"], "alerts": alerts, "compare": compare}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(len(alerts), "alerts,", out.stat().st_size, "bytes, compare:", bool(compare))


if __name__ == "__main__":
    main()
