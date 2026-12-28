// A plain map for computers that cannot draw the 3D one. It is made of ordinary
// pictures and buttons, so it needs no graphics card and works with a keyboard.
import { h, placard, icon } from "./ui.js";

const SIZE = 256, MAX = 7, WORST = { critical: 4, high: 3, medium: 2, low: 1 };
const toXY = (lon, lat) => { const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180); return [lon / 360 + 0.5, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)]; };

export function flatMap(box, { select }) {
  let c = toXY(82.6, 22), z = 3, items = [], shapes = [], home = null, drag = null;
  const tiles = h("div"), marks = h("div"), svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const view = h("div", { class: "flat", tabindex: "0", role: "region", "aria-label": "Simple map. Arrow keys move it, plus and minus zoom.",
    onpointerdown: (e) => { if (!e.target.closest("button")) { drag = [e.clientX, e.clientY]; view.setPointerCapture(e.pointerId); } },
    onpointermove: (e) => { if (drag) { move((drag[0] - e.clientX), (drag[1] - e.clientY)); drag = [e.clientX, e.clientY]; } },
    onpointerup: () => { drag = null; }, onpointercancel: () => { drag = null; },
    onkeydown: (e) => { const s = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] }[e.key]; if (s) move(...s); else if (e.key === "+" || e.key === "=") zoom(1); else if (e.key === "-") zoom(-1); else return; e.preventDefault(); },
  }, tiles, svg, marks);
  box.replaceChildren(view);
  const scale = () => SIZE * 2 ** z;
  function move(dx, dy) { c = [(c[0] + dx / scale() + 1) % 1, Math.max(0.05, Math.min(0.95, c[1] + dy / scale()))]; draw(); }
  function zoom(d) { z = Math.max(1, Math.min(MAX, z + d)); draw(); }
  function draw() {
    const w = view.clientWidth, hgt = view.clientHeight, s = scale(), left = w / 2 - c[0] * s, top = hgt / 2 - c[1] * s;
    if (!w) return;
    const tz = Math.min(3, Math.round(z)), n = 2 ** tz, t = s / n, out = [];
    for (let x = 0; x < n; x++) for (let y = 0; y < n; y++) {
      const px = left + x * t, py = top + y * t;
      if (px + t > 0 && px < w && py + t > 0 && py < hgt) out.push(h("img", { src: `/web/earth/${tz}/${x}/${y}.webp`, alt: "", draggable: "false", style: `left:${px}px;top:${py}px;width:${t + 1}px;height:${t + 1}px` }));
    }
    tiles.replaceChildren(...out);
    const at = (p) => { const [x, y] = toXY(...p); return [left + x * s, top + y * s]; };
    svg.replaceChildren(...shapes.map((f) => {
      const g = f.geometry, polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [], p = document.createElementNS(svg.namespaceURI, "path");
      p.setAttribute("d", polys.flat().map((r) => `M${r.map((q) => at(q).map((v) => v.toFixed(1)).join(" ")).join("L")}Z`).join(""));
      p.setAttribute("class", `${f.severity} ${f.official ? "k-official" : "k-estimate"}`);
      return p;
    }));
    const seen = items.map((i) => [i, at([i.lon, i.lat])]).filter(([, [x, y]]) => x > 0 && x < w && y > 0 && y < hgt).slice(0, 120);
    // Alerts at almost the same spot are fanned out, so that each one can be pressed.
    const used = [];
    for (const [, p] of seen) {
      for (let turn = 0; turn < 40 && used.some(([a, b]) => Math.hypot(a - p[0], b - p[1]) < 34); turn++) { p[0] += Math.cos(turn * 2.4) * (6 + turn * 2); p[1] += Math.sin(turn * 2.4) * (6 + turn * 2); }
      used.push(p);
    }
    marks.replaceChildren(...seen.reverse().map(([i, [x, y]]) => h("button", { "data-id": i.id, "aria-label": i.title, title: i.title, style: `left:${x}px;top:${y}px`, onclick: () => select(i.id) }, placard(i.disaster_type, i.severity))),
      ...(home ? [h("span", { class: "flat-home", title: home.name, style: `left:${at([home.lon, home.lat])[0]}px;top:${at([home.lon, home.lat])[1]}px` }, icon("map-pin"))] : []));
  }
  new ResizeObserver(draw).observe(view);
  return {
    draw, zoom,
    show(list) { items = list.filter((i) => i.lat != null && i.lon != null).sort((a, b) => WORST[b.severity] - WORST[a.severity]); draw(); },
    areas(list) { shapes = list; draw(); }, home(p) { home = p; draw(); },
    region(r) { c = toXY(...(r === "IN" ? [82.6, 22] : [40, 20])); z = r === "IN" ? 3.4 : 1; draw(); },
    fly(lon, lat, to) { c = toXY(lon, lat); z = Math.max(z, Math.min(MAX, to)); draw(); },
  };
}
