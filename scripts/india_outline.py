"""Makes web/india.json: India's outline and a view box for each state, for the map.

    python -I scripts/india_outline.py <folder with ne_10m_admin_0_countries_ind.*> <ne_50m_admin_1_states_provinces.geojson>

Both files are Natural Earth, in the public domain (https://www.naturalearthdata.com). The
outline is their "Indian point of view" version. It is a drawing aid, not an official boundary.
"""

import json
import struct
import sys
from pathlib import Path

from shapely.geometry import MultiPolygon, Polygon, shape

NAME = "ne_10m_admin_0_countries_ind"


def india_row(dbf: bytes) -> int:
    count, head, size = struct.unpack("<IHH", dbf[4:12])
    at, offset = 32, 1
    while dbf[at] != 13:
        length = dbf[at + 16]
        if dbf[at:at + 11].split(b"\0")[0] == b"ADM0_A3":
            break
        offset, at = offset + length, at + 32
    return next(i for i in range(count) if dbf[head + i * size + offset:][:length].strip(b" \0") == b"IND")


def rings(shp: bytes, row: int) -> list[Polygon]:
    at = 100
    for _ in range(row):
        at += 8 + struct.unpack(">I", shp[at + 4:at + 8])[0] * 2
    body = shp[at + 8:]
    parts, points = struct.unpack("<II", body[36:44])
    starts = [*struct.unpack(f"<{parts}I", body[44:44 + 4 * parts]), points]
    xy = struct.unpack(f"<{2 * points}d", body[44 + 4 * parts:44 + 4 * parts + 16 * points])
    pairs = list(zip(xy[::2], xy[1::2], strict=True))
    return [Polygon(pairs[a:b]).buffer(0) for a, b in zip(starts, starts[1:], strict=False)]


def main() -> None:
    folder = Path(sys.argv[1])
    found = rings((folder / f"{NAME}.shp").read_bytes(), india_row((folder / f"{NAME}.dbf").read_bytes()))
    outer = [p for p in found if p.area > 0.0004 and not any(q is not p and q.contains(p) for q in found)]
    outline = MultiPolygon(outer).simplify(0.012)
    states = {}
    for f in json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))["features"]:
        if f["properties"].get("adm0_a3") == "IND":
            states[f["properties"]["name"]] = [round(v, 2) for v in shape(f["geometry"]).bounds]
    out = Path(__file__).resolve().parents[1] / "web/india.json"
    out.write_text(json.dumps({
        "outline": [[[round(x, 3), round(y, 3)] for x, y in p.exterior.coords] for p in outline.geoms],
        "states": dict(sorted(states.items())),
    }, separators=(",", ":")), encoding="utf-8")
    print(len(outline.geoms), "pieces,", len(states), "states,", out.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
