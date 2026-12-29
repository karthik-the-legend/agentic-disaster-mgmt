// Small sums about places on the round Earth.

/** Keeps a shape in one piece where it crosses the 180° line: 179, -179 becomes 179, 181. */
export function unwrap(geometry) {
  const line = (points) => { let before = points[0]?.[0]; return points.map(([x, y]) => { while (x - before > 180) x -= 360; while (x - before < -180) x += 360; before = x; return [x, y]; }); };
  const near = (points, x0) => { const by = Math.round((x0 - points[0][0]) / 360) * 360; return by ? points.map(([x, y]) => [x + by, y]) : points; };
  const poly = (rings, x0) => { const first = near(line(rings[0]), x0 ?? rings[0][0][0]); return [first, ...rings.slice(1).map((r) => near(line(r), first[0][0]))]; };
  if (geometry.type === "Polygon") return { ...geometry, coordinates: poly(geometry.coordinates) };
  if (geometry.type === "MultiPolygon") { const x0 = geometry.coordinates[0]?.[0][0][0]; return { ...geometry, coordinates: geometry.coordinates.map((p) => poly(p, x0)) }; }
  if (geometry.type === "GeometryCollection") return { ...geometry, geometries: geometry.geometries.map(unwrap) };
  return geometry;
}
/** [west, south, east, north] of some shapes; east can be over 180. */
export function boxOf(shapes) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c) => { if (typeof c[0] === "number") { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); } else c.forEach(walk); };
  for (const g of shapes) (g.geometries ?? [g]).forEach((x) => walk(x.coordinates));
  return b;
}
/** Angle between two places, in degrees. */
export function apart([ax, ay], [bx, by]) {
  const r = Math.PI / 180, s = Math.sin(ay * r) * Math.sin(by * r) + Math.cos(ay * r) * Math.cos(by * r) * Math.cos((ax - bx) * r);
  return Math.acos(Math.max(-1, Math.min(1, s))) / r;
}
