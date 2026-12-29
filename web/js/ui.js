// DOM helpers, icons and wording shared by every view.
import { ICONS } from "./icons.js";

const SVG_NS = "http://www.w3.org/2000/svg";

/** Build an element. Strings become text nodes, so feed text can never inject markup. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== "list" && typeof v !== "string") el[k] = v;
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

// 24×24 line glyphs, one per hazard.
const GLYPHS = {
  flood: "M4 12V8.5L12 3l8 5.5V12M2 15.5c2 0 2 1.5 4 1.5s2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5M2 20c2 0 2 1.5 4 1.5S8 20 10 20s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5",
  earthquake: "M2 13h4l2-6 3.5 12L15 5l2.5 8H22",
  fire: "M12 22c-4 0-7-2.8-7-6.5C5 11 9 9 9 3c4 2 5 5 5 7 1-.6 1.5-1.6 1.5-3C18 9 19 12 19 15.500c0 3.700-3 6.500-7 6.500zM12 22c-1.700 0-3-1.200-3-3 0-2 2-2.700 3-5 1 2.300 3 3 3 5 0 1.800-1.300 3-3 3z",
  cyclone: "M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM9 12c0-5 4-8 11-8-3 1.500-4.500 3-5 5.500M15 12c0 5-4 8-11 8 3-1.500 4.500-3 5-5.500",
  tsunami: "M2 20h20M2 16c5 0 4-11 12-11 4 0 6 2.500 6 5-1.500-1.500-5-1.500-5 1.500 0 2.500 2 4.500 7 4.500",
  landslide: "M3 4v17h18L3 4zM15 5.500a1.500 1.500 0 1 1 0 3 1.500 1.500 0 0 1 0-3zM19.500 10.500a1.500 1.500 0 1 1 0 3 1.500 1.500 0 0 1 0-3z",
  avalanche: "M2 21 10 5l3 5.500L15 8l7 13H2zM7 11l2.500 2 2-1.500 2.500 2.500",
  storm: "M7 15a4 4 0 0 1-.5-8A6 6 0 0 1 18 8a3.500 3.500 0 0 1 0 7M13 11l-3 5h4l-3 5.500",
  volcano: "M2 21 9 10h6l7 11H2zM12 10V7M8.500 6.500C7 5 8 3 9.500 3c.5-1.500 4-1.500 4.500 0 2 0 2.500 2.500 1 3.500",
  heatwave: "M12 7.500a4.500 4.500 0 1 1 0 9 4.500 4.500 0 0 1 0-9zM12 1.500V4M12 20v2.500M1.500 12H4M20 12h2.500M4.600 4.600l1.700 1.700M17.700 17.700l1.700 1.700M4.600 19.400l1.700-1.700M17.700 6.300l1.700-1.700",
  drought: "M3 3h18v18H3zM11 3l-2 6 4 3-3 4 1 5M3 11l6-2M13 12l8-2M10 16l-7 1M12 16.500l5 4.500",
  unknown: "M12 4v10M12 18.500v.5",
};
export const glyphPath = (type) => GLYPHS[type] ?? GLYPHS.unknown;

export function svg(path, width = 2) {
  const s = document.createElementNS(SVG_NS, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(SVG_NS, "path");
  for (const [k, v] of Object.entries({
    d: path, fill: "none", stroke: "currentColor", "stroke-width": width,
    "stroke-linecap": "round", "stroke-linejoin": "round",
  })) p.setAttribute(k, v);
  s.append(p);
  return s;
}
export function icon(name) {
  const s = document.createElementNS(SVG_NS, "svg");
  for (const [k, v] of Object.entries({
    viewBox: "0 0 24 24", "aria-hidden": "true", class: "icon", fill: "none", stroke: "currentColor",
    "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round",
  })) s.setAttribute(k, v);
  for (const [tag, attrs] of ICONS[name]) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    s.append(el);
  }
  return s;
}

export const placard = (type, severity, big) =>
  h("span", { class: `placard ${severity}${big ? " big" : ""}` }, svg(glyphPath(type)));

export const SEVERITIES = ["critical", "high", "medium", "low"];
export const HAZARDS = {
  flood: "Flood", earthquake: "Earthquake", fire: "Fire", cyclone: "Cyclone", tsunami: "Tsunami",
  landslide: "Landslide", avalanche: "Avalanche", storm: "Severe weather", volcano: "Volcano",
  heatwave: "Heatwave", drought: "Drought", unknown: "Unidentified hazard",
};
export const SOURCES = {
  sachet: "NDMA SACHET", usgs: "USGS", gdacs: "GDACS", nws: "US NWS", eonet: "NASA EONET",
  manual: "Field report", newsapi: "News",
};
export const sourceName = (s) => SOURCES[s?.split(":")[0]] ?? s;
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
export const words = (s) => cap(String(s ?? "").replaceAll("_", " ").toLowerCase());

const REL = new Intl.RelativeTimeFormat("en", { numeric: "auto", style: "short" });
export function ago(iso) {
  if (!iso) return "";
  const min = (new Date(iso) - Date.now()) / 60000;
  const a = Math.abs(min);
  if (a < 1) return "just now";
  if (a < 60) return REL.format(Math.round(min), "minute");
  if (a < 60 * 36) return REL.format(Math.round(min / 60), "hour");
  // Calendar days, so that "2 days ago" never stands under the heading "Yesterday".
  const day = (t) => new Date(t).setHours(12, 0, 0, 0);
  return REL.format(Math.round((day(iso) - day(Date.now())) / 864e5), "day");
}
export const isLater = (i) => new Date(i.timestamp) - Date.now() > 60000;
const HM = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat("en-IN", { weekday: "short" });
/** "5:30 pm" today, "Sat 8:31 am" within the week, a date after that. */
export function shortTime(iso) {
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return HM.format(d);
  return Math.abs(d - Date.now()) < 6 * 864e5 ? `${DAY.format(d)} ${HM.format(d)}` : clock(iso);
}
/** The one time that matters: when it starts, else when it ends, else its age. */
export const timing = (i) =>
  isLater(i) ? `starts ${shortTime(i.timestamp)}` : i.expires ? `until ${shortTime(i.expires)}` : ago(i.updated_timestamp ?? i.timestamp);
export const clock = (iso) =>
  new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" }).format(new Date(iso));
export const num = (n) => new Intl.NumberFormat("en-IN").format(n);

/** Feeds supply links; only plain web ones may become clickable. */
export const safeUrl = (u) => (/^https?:\/\//i.test(u ?? "") ? u : null);

export function toast(message, { error = false, onclick } = {}) {
  const el = h(onclick ? "button" : "div", { class: `toast${error ? " error" : ""}`, onclick: onclick && (() => { onclick(); el.remove(); }) }, message);
  const box = document.getElementById("toasts");
  if (box.children.length > 3) box.firstChild.remove();
  box.append(el);
  setTimeout(() => el.remove(), onclick ? 12000 : 5000);
}

/** Saves rows as a CSV file. A leading =, +, - or @ is defused, or a spreadsheet would run it. */
export function saveCsv(name, head, rows) {
  const cell = (v) => { const t = String(v ?? ""), safe = /^[=+\-@\t\r]/.test(t) && Number.isNaN(Number(t)) ? `'${t}` : t; return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; };
  const url = URL.createObjectURL(new Blob(["\ufeff", [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
  h("a", { href: url, download: `${name}-${new Date().toISOString().slice(0, 10)}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** "2 days 4 h", "5 h 20 min", "12 min" */
export function span(ms) {
  const min = Math.max(1, Math.round(ms / 60000)), d = Math.floor(min / 1440), hr = Math.floor((min % 1440) / 60);
  if (d) return `${d} day${d > 1 ? "s" : ""}${hr ? ` ${hr} h` : ""}`;
  return hr ? `${hr} h${min % 60 ? ` ${min % 60} min` : ""}` : `${min} min`;
}

/** A question before something that cannot be taken back. Resolves to true or false. */
export function confirmBox({ title, text, yes, danger }) {
  return new Promise((done) => {
    const box = h("dialog", { class: "ask", "aria-labelledby": "ask-title" },
      h("h1", { id: "ask-title" }, title), [].concat(text).map((t) => h("p", {}, t)),
      h("div", { class: "row end" }, h("button", { class: "btn", onclick: () => box.close() }, "Cancel"),
        h("button", { class: `btn ${danger ? "danger" : "primary"}`, onclick: () => box.close("yes") }, yes)));
    box.addEventListener("close", () => { box.remove(); done(box.returnValue === "yes"); });
    document.body.append(box);
    box.showModal();
  });
}

/** Redraws part of a page without losing focus, open folds or what is being typed. */
export function patch(el, ...kids) {
  if (!el) return;
  const now = document.activeElement, inside = now && el.contains(now);
  if (inside && now.matches("input:not([type=checkbox]),textarea,select")) return;
  const key = inside && (now.id ? `#${CSS.escape(now.id)}` : now.dataset.id ? `[data-id="${CSS.escape(now.dataset.id)}"]` : now.dataset.key ? `[data-key="${CSS.escape(now.dataset.key)}"]` : now.dataset.value ? `[data-value="${CSS.escape(now.dataset.value)}"]` : null);
  const open = new Set([...el.querySelectorAll("details[open]>summary")].map((s) => s.textContent));
  el.replaceChildren(...kids.flat(4).filter((c) => c !== null && c !== undefined && c !== false));
  for (const s of el.querySelectorAll("details>summary")) if (open.has(s.textContent)) s.parentElement.open = true;
  if (key) el.querySelector(key)?.focus({ preventScroll: true });
}
