// A plain map for computers that cannot draw the 3D one. It is made of ordinary
// pictures and buttons, so it needs no graphics card and works with a keyboard.
import { h, placard, icon } from "./ui.js";

const SIZE = 256, MAX = 7, WORST = { critical: 4, high: 3, medium: 2, low: 1 };
const toXY = (lon, lat) => { const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180); return [lon / 360 + 0.5, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)]; };

export function flatMap(box, { select }) {
  let c = toXY(82.6, 22), z = 3, items = [], shapes = [], home = null, drag = null, pad = {}, india = [], area = null;
  const tiles = h("div"), marks = h("div"), svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const view = h("div", { class: "flat", tabindex: "0", role: "region", "aria-label": "Simple map. Arrow keys move it, plus and minus zoom.",
    onpointerdown: (e) => { if (!e.target.closest("button")) { drag = [e.clientX, e.clientY]; view.setPointerCapture(e.pointerId); } },
    onpointermove: (e) => { if (drag) { move((drag[0] - e.clientX), (drag[1] - e.clientY)); drag = [e.clientX, e.clientY]; } },
    onpointerup: () => { drag = null; }, onpointercancel: () => { drag = null; },
    onkeydown: (e) => { const s = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] }[e.key]; if (s) move(...s); else if (e.key === "+" || e.key === "=") zoom(1); else if (e.key === "-") zoom(-1); else return; e.preventDefault(); },
  }, tiles, svg, marks);
  box.replaceChildren(view);
  const scale = () => SIZE * 2 ** z;
  function move(dx, dy) { area = null; c = [(c[0] + dx / scale() + 1) % 1, Math.max(0.05, Math.min(0.95, c[1] + dy / scale()))]; draw(); }
  function zoom(d) { area = null; z = Math.max(1, Math.min(MAX, z + d)); draw(); }
  function draw() {
    const w = view.clientWidth, hgt = view.clientHeight, s = scale(), left = (w + (pad.left ?? 0) - (pad.right ?? 0)) / 2 - c[0] * s, top = (hgt + (pad.top ?? 0) - (pad.bottom ?? 0)) / 2 - c[1] * s;
    if (!w) return;
    const tz = Math.min(3, Math.round(z)), n = 2 ** tz, t = s / n, out = [];
    for (let x = Math.floor(-left / t); x <= (w - left) / t; x++) for (let y = 0; y < n; y++) {
      const px = left + x * t, py = top + y * t;
      if (px + t > 0 && px < w && py + t > 0 && py < hgt) out.push(h("img", { src: `/web/earth/${tz}/${((x % n) + n) % n}/${y}.webp`, alt: "", draggable: "false", style: `left:${px}px;top:${py}px;width:${t + 1}px;height:${t + 1}px` }));
    }
    tiles.replaceChildren(...out);
    // Each thing is drawn on the turn of the Earth nearest to the middle of the picture.
    const turn = (lon) => Math.round(c[0] - toXY(lon, 0)[0]);
    const at = (p, by = turn(p[0])) => { const [x, y] = toXY(...p); return [left + (x + by) * s, top + y * s]; };
    const edge = document.createElementNS(svg.namespaceURI, "path");
    edge.setAttribute("class", "flat-india");
    edge.setAttribute("d", india.map((r) => `M${r.map((q) => at(q, turn(80)).map((v) => v.toFixed(1)).join(" ")).join("L")}Z`).join(""));
    svg.replaceChildren(edge, ...shapes.map((f) => {
      const g = f.geometry, polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [], p = document.createElementNS(svg.namespaceURI, "path");
      const by = polys.length ? turn(polys[0][0][0][0]) : 0;
      p.setAttribute("d", polys.flat().map((r) => `M${r.map((q) => at(q, by).map((v) => v.toFixed(1)).join(" ")).join("L")}Z`).join(""));
      p.setAttribute("class", `${f.severity} ${f.official ? "k-official" : "k-estimate"}`);
      return p;
    }));
    const seen = items.map((i) => [i, at([i.lon, i.lat])]).filter(([, [x, y]]) => x > 0 && x < w && y > 0 && y < hgt);
    // Alerts at almost the same spot are fanned out, so that each one can be pressed. A marker is
    // never pushed far from its place: what does not fit is counted, the worst levels go first.
    const used = [], drawn = [], me = view.getBoundingClientRect(), small = hgt < 500;
    const tools = view.closest("#map-wrap")?.querySelector(".map-tools")?.getBoundingClientRect();
    for (const [i, [x, y]] of seen) {
      for (let n = 0; n < 150; n++) {
        const far = 9 * Math.sqrt(n), p = [x + Math.cos(n * 2.4) * far, y + Math.sin(n * 2.4) * far];
        if (n && (p[0] < 18 || p[1] < 18 || p[0] > w - 18 || p[1] > hgt - 18)) continue;
        if (tools && p[0] > tools.left - me.left - 20 && p[0] < tools.right - me.left + 20 && p[1] < tools.bottom - me.top + 20) continue;
        if (small && p[1] > hgt - 62) continue; // room for the line below
        if (used.some(([a, b]) => Math.max(Math.abs(a - p[0]), Math.abs(b - p[1])) < 35)) continue;
        used.push(p); drawn.push([i, p]);
        break;
      }
    }
    const spare = seen.length - drawn.length;
    marks.replaceChildren(...drawn.reverse().map(([i, [x, y]]) => h("button", { "data-id": i.id, "aria-label": i.title, title: i.title, style: `left:${x}px;top:${y}px`, onclick: () => select(i.id) }, placard(i.disaster_type, i.severity))),
      ...(home ? [h("span", { class: "flat-home", title: home.name, style: `left:${at([home.lon, home.lat])[0]}px;top:${at([home.lon, home.lat])[1]}px` }, icon("map-pin"))] : []),
      ...(spare ? [h("p", { class: "flat-more", style: `left:${(pad.left ?? 0) + 10}px;bottom:${(pad.bottom ?? 0) + 10}px` }, `${spare} more. Zoom in or open Live Alerts.`)] : []));
  }
  /** The zoom at which all of India fits beside the panels. */
  const whole = () => { const w = view.clientWidth - (pad.left ?? 0) - (pad.right ?? 0), hgt = view.clientHeight - (pad.top ?? 0) - (pad.bottom ?? 0), [a, b] = [toXY(67.8, 37.2), toXY(97.6, 6.4)]; return w > 0 ? Math.max(1, Math.min(MAX, Math.log2(Math.min(w / (b[0] - a[0]), hgt / (b[1] - a[1])) / SIZE) - 0.05)) : 3; };
  new ResizeObserver(() => (area ? api.region(area) : draw())).observe(view);
  const api = {
    draw, zoom, pad(p) { pad = p; draw(); }, india(rings) { india = rings; draw(); },
    show(list) { items = list.filter((i) => i.lat != null && i.lon != null).sort((a, b) => WORST[b.severity] - WORST[a.severity]); draw(); },
    areas(list) { shapes = list; draw(); }, home(p) { home = p; draw(); },
    region(r) { area = r; c = toXY(...(r === "IN" ? [82.7, 22.8] : [40, 20])); z = r === "IN" ? whole() : 1; draw(); },
    fly(lon, lat, to) { area = null; c = toXY(lon, lat); z = Math.max(z, Math.min(MAX, to)); draw(); },
  };
  return api;
}
