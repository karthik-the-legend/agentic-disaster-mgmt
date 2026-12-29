// The alert diagram: severity on the left, hazard on the right. Colour always
// means severity, never decoration.
import { h, HAZARDS, SEVERITIES, num } from "../web/js/ui.js";
import { LEVELS } from "../web/js/guidance.js";

const NS = "http://www.w3.org/2000/svg";
const draw = (tag, attrs, ...kids) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
};
const MAX_ROWS = 6;

/** One row per hazard, worst first. Rarer hazards share the last row. */
export function flowRows(items) {
  const groups = Map.groupBy ? Map.groupBy(items, (i) => i.disaster_type)
    : items.reduce((m, i) => m.set(i.disaster_type, [...(m.get(i.disaster_type) ?? []), i]), new Map());
  const rows = [...groups].map(([type, list]) => row([type], HAZARDS[type] ?? type, list))
    .sort((a, b) => a.rank - b.rank || b.total - a.total);
  if (rows.length <= MAX_ROWS) return rows;
  const rest = rows.slice(MAX_ROWS - 1);
  return [...rows.slice(0, MAX_ROWS - 1), row(rest.flatMap((r) => r.types), "Other hazards", rest.flatMap((r) => r.list))];
}
function row(types, label, list) {
  const count = Object.fromEntries(SEVERITIES.map((s) => [s, list.filter((i) => i.severity === s).length]));
  const rank = SEVERITIES.findIndex((s) => count[s]);
  return { types, label, list, count, rank, worst: SEVERITIES[rank], total: list.length };
}

/** Severity on the left runs to hazards on the right; width is the number of alerts.
 *  A level on the left can be followed: its ribbons stay bright and the numbers show only that level. */
export function drawFlow(box, items, hidden, { toggle, open }) {
  const follow = (level) => {
    const on = box.dataset.follow === level ? "" : level;
    box.dataset.follow = on;
    for (const b of box.querySelectorAll(".flow-in button")) b.setAttribute("aria-pressed", String(b.dataset.level === on));
    rows.forEach((r, n) => { box.querySelectorAll(".port b")[n].textContent = on ? `${num(r.count[on])} of ${num(r.total)}` : num(r.total); });
  };
  box.dataset.follow = "";
  const rows = flowRows(items);
  const off = (r) => r.types.every((t) => hidden.has(t));
  const focus = box.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  const totals = SEVERITIES.map((s) => [s, items.filter((i) => i.severity === s).length]);
  const art = draw("svg", { "aria-hidden": "true" });
  box.replaceChildren(
    h("div", { class: "flow-in" },
      h("b", {}, num(items.length)), h("span", {}, items.length === 1 ? "alert" : "alerts"),
      h("ul", {}, totals.filter(([, n]) => n).map(([s, n]) => h("li", { class: s }, h("button", { "data-level": s, "aria-pressed": "false", "data-key": `l${s}`, onclick: () => follow(s) }, h("i"), `${num(n)} ${LEVELS[s].name.toLowerCase()}`))))),
    h("div", { class: "flow-art" }, art),
    h("ul", { class: "ports" }, rows.map((r) => h("li", { class: off(r) ? "off" : r.worst },
      h("button", { class: "port", "data-key": `o${r.label}`, onclick: () => open(r) }, h("span", {}, r.label), h("b", {}, num(r.total))),
      h("button", { class: "switch", role: "switch", "data-key": `s${r.label}`, "aria-checked": String(!off(r)), "aria-label": `Show ${r.label.toLowerCase()} in the diagram`, onclick: () => toggle(r, !off(r)) }, h("i"))))));
  if (focus) box.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus();
  box.redraw = () => ribbons(art, rows, off);
  box.redraw();
}

function ribbons(art, rows, off) {
  const { width: w, height: hgt } = art.getBoundingClientRect();
  if (!w || !hgt || !rows.length) return;
  art.setAttribute("viewBox", `0 0 ${w} ${hgt}`);
  const slot = hgt / rows.length;
  const total = rows.reduce((n, r) => n + r.total, 0);
  const unit = Math.min((hgt * 0.7) / total, (slot * 0.62) / Math.max(...rows.map((r) => r.total)));
  const thick = (n) => Math.max(2, n * unit);
  const links = rows.flatMap((r, y) => SEVERITIES.filter((s) => r.count[s]).map((s) => ({ r, y, s, t: thick(r.count[s]) })));
  const gap = 4;
  const used = SEVERITIES.filter((s) => links.some((l) => l.s === s));
  const stack = links.reduce((n, l) => n + l.t, 0) + gap * (used.length - 1);
  const parts = [draw("defs", {}, ...SEVERITIES.map((s) =>
    draw("linearGradient", { id: `flow-${s}` },
      draw("stop", { offset: 0, "stop-color": `var(--${s})` }), draw("stop", { offset: 1, "stop-color": `var(--${s})`, "stop-opacity": 0.5 }))))];
  const nextRight = rows.map((r, y) => slot * (y + 0.5) - links.filter((l) => l.r === r).reduce((n, l) => n + l.t, 0) / 2);
  const bar = 12, end = w - 5, mid = bar + (end - bar) * 0.5;
  let left = (hgt - stack) / 2;
  for (const s of used) {
    const top = left;
    for (const l of links.filter((x) => x.s === s)) {
      const a = left, b = nextRight[l.y], t = l.t;
      parts.push(draw("path", {
        d: `M${bar} ${a}C${mid} ${a} ${mid} ${b} ${end} ${b}V${b + t}C${mid} ${b + t} ${mid} ${a + t} ${bar} ${a + t}Z`,
        fill: off(l.r) ? "var(--off)" : `url(#flow-${s})`, class: `ribbon ${s}`,
      }));
      left += t;
      nextRight[l.y] += t;
    }
    parts.push(draw("rect", { x: 0, y: top, width: bar - 2, height: left - top, rx: 2, fill: `var(--${s})` }));
    left += gap;
  }
  rows.forEach((r, y) => parts.push(draw("rect", { x: w - 4, y: slot * y + slot * 0.16, width: 4, height: slot * 0.68, rx: 2, fill: off(r) ? "var(--off)" : `var(--${r.worst})` })));
  art.replaceChildren(...parts);
}
