// Small charts. Colour means warning level; anything else is drawn in one blue.
// A gap in the data is drawn as a gap, never as zero.
import { h, num, SEVERITIES } from "./ui.js";
import { LEVELS } from "./guidance.js";

const NS = "http://www.w3.org/2000/svg";
export const draw = (tag, attrs, ...kids) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  el.append(...kids.flat());
  return el;
};

let tipBox;
/** A label that follows the pointer, and shows on keyboard focus too. */
export function tip(el, text) {
  const show = (e) => {
    tipBox ??= document.body.appendChild(h("div", { class: "tip", "aria-hidden": "true" }));
    tipBox.textContent = text;
    tipBox.hidden = false;
    const r = el.getBoundingClientRect(), x = e.clientX || r.left + r.width / 2, y = e.clientX ? e.clientY : r.top;
    tipBox.style.left = `${Math.min(innerWidth - tipBox.offsetWidth - 8, Math.max(8, x + 12))}px`;
    tipBox.style.top = `${Math.max(8, y - tipBox.offsetHeight - 10)}px`;
  };
  const hide = () => { if (tipBox) tipBox.hidden = true; };
  for (const e of ["pointerenter", "pointermove", "focus"]) el.addEventListener(e, show);
  for (const e of ["pointerleave", "blur", "click"]) el.addEventListener(e, hide);
  return el;
}

export const countLevels = (items) => Object.fromEntries(SEVERITIES.map((s) => [s, items.filter((i) => i.severity === s).length]));
export const legend = (rows) => h("ul", { class: "key" }, rows.map(([cls, text]) => h("li", { class: cls }, h("i"), text)));
export const levelLegend = () => legend(SEVERITIES.map((s) => [s, `${LEVELS[s].name} (${LEVELS[s].colour.toLowerCase()})`]));

/** The same numbers as a table, for screen readers and for copying. */
export const asTable = (head, rows) => h("details", { class: "table-view" }, h("summary", {}, "Show as table"),
  h("div", { class: "scroll-x", tabindex: "0", role: "region", "aria-label": "Chart data" }, h("table", {}, h("thead", {}, h("tr", {}, head.map((t) => h("th", { scope: "col" }, t)))), h("tbody", {}, rows.map((r) => h("tr", {}, r.map((c) => h("td", {}, c))))))));

/** Horizontal bars, split by level when `items` are given. */
export function bars(rows, { onclick, name = "Name", limit = 12 } = {}) {
  const shown = rows.slice(0, limit), rest = rows.slice(limit);
  if (rest.length) shown.push({ label: `${rest.length} more`, items: rest.flatMap((r) => r.items), fold: true });
  const max = Math.max(1, ...shown.map((r) => r.items.length));
  return [h("ul", { class: "bars" }, shown.map((r) => {
    const n = countLevels(r.items);
    const text = `${r.label}: ${num(r.items.length)} (${SEVERITIES.filter((s) => n[s]).map((s) => `${num(n[s])} ${LEVELS[s].name.toLowerCase()}`).join(", ")})`;
    const body = [h("span", { class: "bar-name" }, r.label), h("span", { class: "bar-track", "aria-hidden": "true" }, SEVERITIES.filter((s) => n[s]).map((s) => h("i", { class: s, style: `width:${(n[s] / max) * 100}%` }))), h("b", {}, num(r.items.length))];
    return h("li", {}, tip(onclick && !r.fold ? h("button", { "aria-label": text, onclick: () => onclick(r) }, body) : h("div", {}, body), text));
  })), asTable([name, ...SEVERITIES.map((s) => LEVELS[s].name), "Total"], rows.map((r) => { const n = countLevels(r.items); return [r.label, ...SEVERITIES.map((s) => num(n[s])), num(r.items.length)]; }))];
}

/** A ring and a bar for each level. `percent` shows shares in place of counts. */
export function donut(items, caption, percent) {
  const n = countLevels(items), total = items.length, R = 60, W = 10, C = 2 * Math.PI * R, used = SEVERITIES.filter((s) => n[s]);
  const share = (s) => `${Math.round((n[s] / total) * 100)}%`, most = [...used].sort((a, b) => n[b] - n[a])[0];
  let at = 0, tag;
  const arcs = used.map((s) => {
    const len = (n[s] / total) * C, round = used.length > 1 && len > W * 2, gap = used.length < 2 ? 0 : round ? W + 4 : Math.min(2, len / 2);
    const arc = draw("circle", { cx: 70, cy: 70, r: R, fill: "none", stroke: `var(--${s})`, "stroke-width": W, "stroke-linecap": round ? "round" : "butt", "stroke-dasharray": `${len - gap} ${C - len + gap}`, "stroke-dashoffset": -(at + gap / 2), transform: "rotate(-90 70 70)" });
    if (s === most) { const a = ((at + len / 2) / C) * 2 * Math.PI; tag = h("span", { class: `donut-tag ${s}`, "aria-hidden": "true", style: `left:${50 + 43 * Math.sin(a)}%;top:${50 - 43 * Math.cos(a)}%` }, h("i"), `${num(n[s])} (${share(s)})`); }
    at += len;
    return tip(arc, `${LEVELS[s].name} (${LEVELS[s].colour.toLowerCase()}): ${num(n[s])} (${share(s)})`);
  });
  return h("div", { class: "donut" },
    h("div", { class: "donut-art" }, draw("svg", { viewBox: "0 0 140 140", "aria-hidden": "true" }, draw("circle", { cx: 70, cy: 70, r: R, fill: "none", stroke: "var(--raised)", "stroke-width": W }), ...arcs), h("p", {}, h("b", {}, num(total)), h("span", {}, caption)), used.length > 1 && tag),
    h("ul", { class: "donut-key" }, SEVERITIES.map((s) => h("li", { class: s }, h("span", {}, `${LEVELS[s].name} (${LEVELS[s].colour.toLowerCase()})`), h("span", {}, h("b", {}, percent ? (total ? share(s) : "0%") : num(n[s])), !percent && h("small", {}, `/${num(total)}`)), h("div", {}, n[s] > 0 && h("i", { style: `width:${(n[s] / total) * 100}%` }))))));
}

/** A curve that never rises above or falls below the points it joins. */
function curve(p) {
  if (p.length < 2) return "";
  const m = p.slice(1).map((b, i) => (b[1] - p[i][1]) / (b[0] - p[i][0]));
  const t = p.map((_, i) => (i === 0 ? m[0] : i === p.length - 1 ? m.at(-1) : m[i - 1] * m[i] <= 0 ? 0 : (2 * m[i - 1] * m[i]) / (m[i - 1] + m[i])));
  return `M${p[0]}${p.slice(1).map((b, i) => { const a = p[i], d = (b[0] - a[0]) / 3; return `C${a[0] + d} ${a[1] + t[i] * d} ${b[0] - d} ${b[1] - t[i + 1] * d} ${b}`; }).join("")}`;
}

/** Two lines over a few days. Choosing a day shows its numbers. A day with no data breaks the lines. */
export function week(days, series, { chosen, onchoose }) {
  const max = Math.max(4, ...days.flatMap((d) => d.values ?? [])), n = days.length;
  const x = (i) => ((i + 0.5) / n) * 100, y = (v) => 92 - (v / max) * 66, day = days[chosen];
  const lines = series.flatMap((s, k) => {
    const runs = [[]];
    days.forEach((d, i) => (d.values ? runs.at(-1).push([x(i), y(d.values[k])]) : runs.push([])));
    return runs.filter((r) => r.length > 1).map((r) => draw("path", { class: s.cls, d: curve(r) }));
  });
  const alone = days.flatMap((d, i) => (d.values && i !== chosen && !days[i - 1]?.values && !days[i + 1]?.values ? series.map((s, k) => [s, i, d.values[k]]) : []));
  const dot = (s, i, v) => h("i", { class: `trend-dot ${s.cls}`, style: `left:${x(i)}%;top:${y(v) * 2.1 + 12}px` });
  return [h("div", { class: "trend-box" },
    draw("svg", { viewBox: "0 0 100 100", preserveAspectRatio: "none", "aria-hidden": "true" }, [26, 48, 70, 92].map((v) => draw("line", { class: "guide-line", x1: 0, x2: 100, y1: v, y2: v, "vector-effect": "non-scaling-stroke" })), draw("line", { class: "now", x1: x(chosen), x2: x(chosen), y1: 14, y2: 104, "vector-effect": "non-scaling-stroke" }), ...lines),
    alone.map((a) => dot(...a)), day.values && series.map((s, k) => dot(s, chosen, day.values[k])),
    h("p", { class: "trend-tip", "aria-live": "polite", style: `left:clamp(118px,${x(chosen)}%,100% - 118px)` }, day.values ? series.map((s, k) => h("span", { class: s.cls }, h("i"), `${num(day.values[k])} ${s.name}`)) : h("span", {}, "No data for this day")),
    h("div", { class: "days", role: "group", "aria-label": "Day" }, days.map((d, i) => h("button", { class: d.values ? "" : "nodata", "aria-pressed": String(i === chosen), "aria-label": `${d.full}${d.values ? "" : ", no data"}`, onclick: () => onchoose(i) }, d.label))))];
}

/** One line over time. `value: null` is a time with no data and breaks the line. */
export function line(points, { unit, name }) {
  const W = 720, H = 200, L = 38, B = 24, T = 10;
  const top = Math.max(4, ...points.map((p) => p.value ?? 0));
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000].find((s) => top / s <= 4) ?? 5000;
  const max = Math.ceil(top / step) * step;
  const x = (n) => L + ((W - L - 8) * (n + 0.5)) / points.length, y = (v) => T + (H - B - T) * (1 - v / max);
  const w = (W - L - 8) / points.length;
  const parts = [];
  for (let v = 0; v <= max; v += step) parts.push(draw("line", { x1: L, x2: W - 8, y1: y(v), y2: y(v), class: "grid" }), draw("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end" }, String(v)));
  let run = [];
  const flush = () => {
    if (run.length > 1) parts.push(draw("path", { class: "area", d: `M${x(run[0])} ${y(0)}${run.map((n) => `L${x(n)} ${y(points[n].value)}`).join("")}L${x(run.at(-1))} ${y(0)}Z` }), draw("path", { class: "stroke", d: `M${run.map((n) => `${x(n)} ${y(points[n].value)}`).join("L")}` }));
    else if (run.length) parts.push(draw("circle", { class: "dot", cx: x(run[0]), cy: y(points[run[0]].value), r: 4 }));
    run = [];
  };
  points.forEach((p, n) => {
    if (p.value === null) { flush(); parts.push(draw("rect", { class: "nodata", x: x(n) - w / 2, y: T, width: w, height: H - B - T })); } else run.push(n);
  });
  flush();
  const every = Math.ceil(points.length / 7);
  points.forEach((p, n) => { if (n % every === 0) parts.push(draw("text", { x: x(n), y: H - 6, "text-anchor": n ? "middle" : "start" }, p.label)); });
  points.forEach((p, n) => parts.push(tip(draw("rect", { x: x(n) - w / 2, y: 0, width: w, height: H - B, class: "hit" }), `${p.full ?? p.label}: ${p.value === null ? "no data" : `${num(p.value)} ${unit}`}`)));
  const box = h("div", { class: "scroll-x", tabindex: "0", role: "region", "aria-label": name }, draw("svg", { viewBox: `0 0 ${W} ${H}`, class: "line-chart", role: "img", "aria-label": `${name}. The numbers are in the table below.` },
    draw("defs", {}, draw("pattern", { id: "hatch", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, draw("rect", { width: 1.5, height: 6, fill: "var(--edge)" }))), ...parts));
  requestAnimationFrame(() => { box.scrollLeft = box.scrollWidth; }); // the newest hours are at the right
  return [box,
  asTable(["Time", name], points.map((p) => [p.full ?? p.label, p.value === null ? "No data" : num(p.value)]))];
}

/** Rows of cells: how often each source answered. */
export function strips(rows, labels) {
  return [h("div", { class: "scroll-x", tabindex: "0", role: "region", "aria-label": "Source availability" }, h("div", { class: "strips" }, rows.map((r) => h("div", { class: "strip" }, h("span", {}, r.label),
    h("div", { class: "cells" }, r.cells.map((c, n) => tip(h("i", { class: c === null ? "none" : c >= 0.999 ? "full" : c > 0 ? "part" : "zero" }), `${r.label}, ${labels[n]}: ${c === null ? "no checks made" : `${Math.round(c * 100)}% of checks answered`}`)))))),
    ), asTable(["Time", ...rows.map((r) => r.label)], labels.map((l, n) => [l, ...rows.map((r) => (r.cells[n] === null ? "No checks" : `${Math.round(r.cells[n] * 100)}%`))]))];
}

/** A calendar of squares. One blue, light to strong; a square with no data is hatched. */
export function grid(rows, cols, { unit }) {
  const max = Math.max(1, ...rows.flatMap((r) => r.cells.map((c) => c ?? 0)));
  return [h("div", { class: "scroll-x", tabindex: "0", role: "region", "aria-label": "Calendar of alerts" }, h("div", { class: "heat" },
    rows.map((r) => h("div", { class: "heat-row" }, h("span", {}, r.label), r.cells.map((c, n) => tip(h("i", { class: c === null ? "none" : "", style: c === null ? null : `--n:${c ? Math.round(18 + 82 * Math.sqrt(c / max)) : 0}%` }), `${r.label}, ${cols[n]}: ${c === null ? "no data" : `${num(c)} ${unit}`}`)))),
    h("div", { class: "heat-row heat-cols", "aria-hidden": "true" }, h("span"), cols.map((c, n) => h("small", {}, n % 3 ? "" : c))))),
  asTable(["Day", ...cols], rows.map((r) => [r.label, ...r.cells.map((c) => (c === null ? "No data" : num(c)))]))];
}
