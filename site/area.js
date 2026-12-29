// One real warning area three ways: the agency's outline, ADMS's estimate, a point.
/** @param c  the "compare" part of snapshot.json */
export function areaSvg(c) {
  const all = [...c.official, ...c.estimate].flat(), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const W = [Math.min(...xs) - 0.08, Math.max(...xs) + 0.08, Math.min(...ys) - 0.05, Math.max(...ys) + 0.05], squash = Math.cos((33.2 * Math.PI) / 180);
  const k = 640 / ((W[1] - W[0]) * squash), at = ([x, y]) => [((x - W[0]) * squash * k).toFixed(1), ((W[3] - y) * k).toFixed(1)], high = Math.round((W[3] - W[2]) * k);
  const path = (rings) => rings.map((r) => `M${r.map((p) => at(p).join(" ")).join("L")}Z`).join(""), [px, py] = at(c.point), grid = [];
  for (let x = Math.ceil(W[0] * 5) / 5; x < W[1]; x += 0.2) grid.push(`M${at([x, W[2]]).join(" ")}V0`);
  for (let y = Math.ceil(W[2] * 5) / 5; y < W[3]; y += 0.2) grid.push(`M0 ${at([W[0], y])[1]}H640`);
  const real = path(c.official), guess = path(c.estimate), km = k / 111.2;
  return `<svg viewBox="0 0 640 ${high}" role="img" aria-label="Reasi district: the agency's outline and the circle that ADMS would estimate do not match"><defs><pattern id="hatch" width="11" height="11" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0v11" stroke="var(--high)" stroke-width="2.5"/></pattern><clipPath id="left"><rect id="wipe-left" width="640" height="${high}"/></clipPath><clipPath id="right"><rect id="wipe-right" width="640" height="${high}"/></clipPath></defs>
    <path class="grid" d="${grid.join("")}"/>
    <g class="real" clip-path="url(#left)"><path class="solid" pathLength="1" d="${real}"/></g>
    <g class="est" clip-path="url(#right)"><path class="guess" d="${guess}"/></g>
    <path class="edge" id="wipe-edge" d="M0 0V${high}"/><circle class="point" cx="${px}" cy="${py}" r="8"/><text x="${+px + 15}" y="${+py + 6}">Reasi</text>
    <path class="scale" d="M20 ${high - 20}h${(km * 20).toFixed(1)}"/><text x="20" y="${high - 30}">20 km</text></svg>`;
}
