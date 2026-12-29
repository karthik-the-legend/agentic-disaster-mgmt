// What an alert's fields mean, worded the same way in every view.
import { h, icon, placard, HAZARDS, SEVERITIES, sourceName, clock, ago, span, safeUrl, isLater } from "./ui.js";
import { LEVELS } from "./guidance.js";
import { nav } from "./nav.js";

export const RANK = Object.fromEntries(SEVERITIES.map((s, i) => [s, 4 - i]));
export const hazardName = (i) => HAZARDS[i.disaster_type] ?? "Unidentified hazard";
export const DISCLAIMER = "ADMS is not an official warning service. Its warning areas are mostly estimates, so it can miss places that are covered, and warnings can be late or missing. Follow official SACHET alerts and your district administration. In an emergency in India, call 112.";
export const disclaimer = (short) => h("aside", { class: "disclaimer" }, icon("info"),
  h("p", {}, short ?? DISCLAIMER, " ", h("a", { href: "https://sachet.ndma.gov.in/", target: "_blank", rel: "noopener noreferrer" }, "Open SACHET")));

/** Colour is never the only sign: each level has its own symbol and is written out. */
export const LEVEL_ICON = { critical: "octagon-alert", high: "triangle-alert", medium: "circle-alert", low: "info" };
export const levelName = (s) => `${LEVELS[s].name} (${LEVELS[s].colour.toLowerCase()})`;
export const level = (s, solid) => h("span", { class: `level ${s}${solid ? " solid" : ""}` }, icon(LEVEL_ICON[s]), levelName(s));
export const sourceSeverity = (i) => i.source_severity ?? null;

export const GEOMETRY = {
  official: { label: "Source-issued area", icon: "shield-check", text: "The agency drew this outline." },
  estimate: { label: "ADMS-estimated area", icon: "circle-help", text: "The source gave a centre and a size, but ADMS has no outline. The circle is an estimate." },
  point: { label: "Point location only", icon: "map-pin", text: "The source gave a point, not an area. Any circle is an ADMS planning radius." },
  none: { label: "Location unknown", icon: "circle-help", text: "The source gave no usable location, so this is not on the map." },
};
export const geometryTag = (kind) => h("span", { class: `tag geo-${kind}` }, icon(GEOMETRY[kind].icon), GEOMETRY[kind].label);

/** "active", "upcoming" or "ended". A saved record that left the feed counts as ended, and so does a rejected field report. */
export function phase(i) {
  if (i.active === false || i.ended || (i.source === "manual" && i.review_status === "REJECTED") || (i.expires && new Date(i.expires) <= Date.now())) return "ended";
  return isLater(i) ? "upcoming" : "active";
}
export function phaseText(i) {
  const p = phase(i);
  if (i.source === "manual") return p === "ended" ? "Report rejected" : "Report, not a warning";
  if (p === "upcoming") return `Starts in ${span(new Date(i.timestamp) - Date.now())}`;
  if (p === "active") return i.expires ? `${span(new Date(i.expires) - Date.now())} left` : "Active, no end time given";
  return i.expires && new Date(i.expires) <= Date.now() ? `Expired ${ago(i.expires)}` : "No longer in the source's feed";
}
/** When the agency issued it, or for a detected event, when it happened. */
export function issued(i) {
  if (i.source === "manual") return { label: "Reported", at: i.timestamp };
  if (i.sent || i.issued_at) return { label: "Issued", at: i.sent ?? i.issued_at };
  if (["usgs", "gdacs", "eonet"].includes(i.source)) return { label: "Event time", at: i.timestamp };
  return { label: "Issued", at: null };
}
export const when = (iso, none = "Not supplied") => (iso ? h("time", { datetime: iso, title: ago(iso) }, clock(iso)) : h("span", { class: "muted" }, none));
const SHORT = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const ZONE = new Intl.DateTimeFormat("en-IN", { timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName").value;
/** For tables whose heading already names the time zone. */
export const whenShort = (iso) => (iso ? h("time", { datetime: iso, title: `${clock(iso)}, ${ago(iso)}` }, SHORT.format(new Date(iso))) : h("span", { class: "muted" }, "Not supplied"));
export const agency = (i) => (i.sender ? i.sender.replaceAll("-", " ") : i.source === "manual" ? "Field report, unverified" : sourceName(i.source));
export const originalLink = (i, text = "Original message") => safeUrl(i.source_url)
  && h("a", { class: "btn small-btn", href: safeUrl(i.source_url), target: "_blank", rel: "noopener noreferrer" }, icon("external-link"), text);

const countries = new Intl.DisplayNames("en", { type: "region" });
export const countryName = (code) => { try { return countries.of(code); } catch { return code; } };
export const place = (i) => i.state ?? (i.country_code ? countryName(i.country_code) : "Open sea or unknown");
export const inRegion = (i, region) => region !== "IN" || i.country_code === "IN" || i.source === "manual";
export const byWorst = (a, b) => RANK[b.severity] - RANK[a.severity] || new Date(b.updated_timestamp ?? b.timestamp) - new Date(a.updated_timestamp ?? a.timestamp);

/** One line for lists: level, hazard, place and the time that matters. */
export const alertLine = (i, end = phaseText(i)) => h("li", {}, h("button", { class: "line", "data-id": i.id, onclick: () => nav.openAlert(i.id) },
  placard(i.disaster_type, i.severity),
  h("span", { class: "line-main" }, h("b", {}, i.title), h("span", { class: "muted" }, `${LEVELS[i.severity].name} · ${agency(i)}`)),
  h("span", { class: "line-end" }, end)));

/** Never says that a place is safe. */
export const NO_MATCH = "No matching warning found in the available data.";
export const empty = (title, text, ...more) => h("div", { class: "empty" }, icon("info"), h("h2", {}, title), text && h("p", {}, text), ...more);
export const skeleton = (n = 3) => Array.from({ length: n }, () => h("div", { class: "loading" }));
export const pageHead = (title, sub, ...tools) => h("header", { class: "page-head" }, h("div", {}, h("h1", {}, title), sub && h("p", {}, sub)), tools.length > 0 && h("div", { class: "row tools" }, ...tools));
export const card = (title, { tools, cls = "", id } = {}, ...body) => h("section", { class: `card ${cls}`, id },
  (title || tools) && h("div", { class: "card-head" }, h("h2", {}, title), tools), ...body);
export const seg = (label, options, value, onchange) => h("div", { class: "seg", role: "group", "aria-label": label }, options.map(([k, text]) =>
  h("button", { "aria-pressed": String(k === value), "data-value": k, onclick: (e) => {
    for (const b of e.currentTarget.parentElement.children) b.setAttribute("aria-pressed", String(b === e.currentTarget));
    onchange(k);
  } }, text)));
