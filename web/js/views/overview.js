import { h, icon, svg, glyphPath, placard, patch, num, ago, HAZARDS } from "../ui.js";
import { api, state, saved, isStale, dataTime } from "../store.js";
import { nav, href } from "../nav.js";
import { alertLine, byWorst, phase, phaseText, level, sourceSeverity, issued, when, agency, place, geometryTag, originalLink, disclaimer, empty, skeleton, pageHead, card, seg, inRegion } from "../alerts.js";
import { places, selectedPlace, selectPlace, keyOf, assess, coverageText, placeForm } from "../places.js";
import { donut, week, tip } from "../charts.js";
import { slotsFor, inSlot } from "./analytics.js";
import * as map from "../map.js";

let el = {}, region = "IN", past = null, pastFailed = false, percent = false, day = 6;
const live = () => state.incidents.filter((i) => inRegion(i, region) && phase(i) !== "ended");
const serious = (list) => list.filter((i) => i.severity === "critical" || i.severity === "high");
const openLink = (to, label) => h("a", { class: "round-link", href: to, "aria-label": label }, icon("arrow-up-right"));

function mount(root) {
  region = saved.get("region", "IN");
  day = 6;
  const metric = () => h("section", { class: "card metric" }), tall = () => h("section", { class: "card tall" });
  el = { active: metric(), sources: metric(), mine: metric(), mix: tall(), levels: tall(), trend: tall(), focus: h("section", { class: "card focus", "aria-label": "Most serious warning for the selected location" }), worst: h("div"), next: h("div"), slot: h("div", { class: "map-slot" }) };
  root.append(pageHead("Disaster Warning Overview", null,
    seg("Region", [["IN", "India"], ["ALL", "World"]], region, (r) => { region = r; saved.set("region", r); draw(); map.viewRegion(r); }),
    h("button", { class: "btn primary", onclick: () => nav.report() }, icon("plus"), "Incident report")),
  el.dash = h("div", { class: "dash fresh" }, el.active, el.sources, el.mine, el.mix, el.levels, el.trend),
  h("div", { class: "overview" }, el.focus,
    card("Map", { cls: "map-card", tools: openLink(href("map"), "Open the full map") }, el.slot),
    card("Most serious now", { tools: openLink(href("alerts"), "All alerts") }, el.worst),
    card("Upcoming warnings", { tools: openLink(href("alerts", { phase: "upcoming" }), "All upcoming warnings") }, el.next)),
  disclaimer());
  map.mountMap(el.slot, { region });
  draw();
  loadPast();
  setTimeout(() => el.dash.classList.remove("fresh"), 1500); // grow in once, not at every check
}
async function loadPast() {
  try { past = await api("/history?days=7"); pastFailed = false; } catch { pastFailed = true; }
  if (el.trend?.isConnected) { drawMetrics(); drawTrend(); }
}

function draw() {
  const items = live(), now = items.filter((i) => phase(i) === "active"), soon = items.filter((i) => phase(i) === "upcoming");
  const known = state.updatedAt !== null;
  drawMetrics();
  drawMix(now, known);
  drawLevels(now, known);
  drawTrend();
  drawFocus();
  patch(el.worst, now.length ? h("ul", { class: "lines" }, [...now].sort(byWorst).slice(0, 6).map(alertLine)) : known ? empty("No active alerts here", region === "IN" ? "The sources list nothing in force for India at the last check." : "The sources list nothing in force.") : skeleton());
  patch(el.next, soon.length ? h("ul", { class: "lines" }, soon.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp)).slice(0, 6).map(alertLine)) : known ? empty("Nothing upcoming", "No source has announced a warning that starts later.") : skeleton());
  map.showIncidents(items);
}

const metricHead = (cls, ic, title, to, label) => h("div", { class: "metric-head" }, h("span", { class: `disc ${cls}` }, icon(ic)), h("h2", {}, title), openLink(to, label));
function drawMetrics() {
  const items = live(), known = state.updatedAt !== null, now = items.filter((i) => phase(i) === "active").length, soon = items.length - now;
  // Only when the record is a full day old, or everything in it would look new.
  const fresh = past?.starts && new Date(past.starts) < Date.now() - 864e5 ? past.incidents.filter((i) => inRegion(i, region) && Date.now() - new Date(i.first_seen) < 864e5).length : null;
  patch(el.active, metricHead("c2", "triangle-alert", "Active Alerts", href("alerts"), "All active alerts"),
    h("p", { class: "figure" }, known ? num(now) : "–", fresh > 0 && h("sup", {}, `+${num(fresh)} new`)),
    h("div", { class: "metric-foot" }, h("span", {}, !known ? "Waiting for the first check" : fresh > 0 ? "New means read in the last 24 hours" : "In force at the last check"), h("a", { class: "btn", href: href("alerts", { phase: "upcoming" }) }, `${known ? num(soon) : "–"} upcoming`)));

  const s = state.system, off = state.offline || !s, up = s?.sources.filter((x) => x.ok).length, all = !off && up === s.sources.length;
  patch(el.sources, metricHead(all ? "c3" : off ? "none" : "warn", "database", "Data Sources", href("sources"), "Data source details"),
    h("p", { class: "figure" }, off ? "–" : `${up}/${s.sources.length}`, !off && h("sup", {}, all ? "all answered" : `${s.sources.length - up} not answering`)),
    h("div", { class: "metric-foot" }, h("span", {}, state.offline ? "ADMS is not connected" : dataTime() ? `Last read ${ago(dataTime())}` : "Not read yet"), h("button", { class: "btn", "data-live": true, disabled: state.offline || state.refreshing, onclick: () => nav.refresh() }, state.refreshing ? "Checking" : "Check now")));

  const mine = places(), checks = mine.map(assess), p = selectedPlace(), top = p && assess(p).top;
  const sure = checks.length && !checks.some((a) => a.kind === "loading"), partly = checks.some((a) => a.kind === "unknown" || a.gap);
  patch(el.mine, metricHead("c1", "map-pin", "My Places", href("places"), "My places"),
    h("p", { class: "figure" }, sure ? num(new Set(checks.flatMap((a) => a.inside.map((r) => r.id))).size) : "–", sure ? h("sup", {}, partly ? "not fully checked" : "may affect you") : null),
    h("div", { class: "metric-foot" }, top ? h("button", { class: "link", "data-id": top.id, title: top.title, onclick: () => nav.openAlert(top.id) }, `${p.name}: ${HAZARDS[top.disaster_type] ?? "warning"}`) : h("span", {}, p ? `${p.name}: ${checks.length && !sure ? "checking" : partly ? "not fully checked" : "no match found"}` : "Add your town"),
      h("div", { class: "faces" }, h("a", { href: href("places"), "aria-label": "Add or manage places" }, icon("plus")), mine.slice(0, 2).map((x) => h("button", { title: x.name, "aria-label": `Show ${x.name}`, "aria-pressed": String(keyOf(x) === keyOf(p)), onclick: () => selectPlace(x) }, x.name.slice(0, 2))))));
}

/** The three hazards with the most alerts. Hatching is the share at red or orange. */
function drawMix(now, known) {
  const head = h("div", { class: "card-head" }, h("h2", {}, "Main Hazards"));
  if (!now.length) return patch(el.mix, head, known ? empty("No active alerts here") : skeleton());
  const by = new Map();
  for (const i of now) by.set(i.disaster_type, [...(by.get(i.disaster_type) ?? []), i]);
  const top = [...by].sort((a, b) => b[1].length - a[1].length).slice(0, 3), max = top[0][1].length;
  const pct = (list) => Math.round((serious(list).length / list.length) * 100);
  const rows = top.map(([k, list], n) => ({ k, list, cls: ["c1", "c2", "c3"][n], name: HAZARDS[k] ?? "Unidentified", part: pct(list) }));
  patch(el.mix, head, h("div", { class: "mix" },
    h("div", { class: "mix-top" }, h("div", {}, h("p", { class: "figure" }, `${pct(now)}%`), h("p", { class: "muted small" }, "of active alerts are red or orange")),
      h("ul", { class: "mix-key" }, rows.map((r) => h("li", { class: r.cls }, h("span", { class: "disc small" }, svg(glyphPath(r.k))), h("span", {}, r.name), h("b", {}, `${r.part}%`))))),
    h("div", { class: "blocks" }, [rows[0], rows[2], rows[1]].filter(Boolean).map((r) => tip(h("button", { class: r.cls, style: `height:max(42px,${(r.list.length / max) * 100}%)`, "aria-label": `${r.name}: ${num(r.list.length)} active, ${r.part}% red or orange`, onclick: () => nav.go("alerts", { hazard: r.k, country: region === "IN" ? "IN" : "" }) }, r.part > 0 && h("i", { style: `height:${r.part}%` }), h("b", {}, num(r.list.length))), `${r.name}: ${num(r.list.length)} active. Hatched: ${r.part}% red or orange.`)))));
}

function drawLevels(now, known) {
  patch(el.levels, h("div", { class: "card-head" }, h("h2", {}, "Alert Levels"), seg("Show", [["n", "Count"], ["p", "%"]], percent ? "p" : "n", (v) => { percent = v === "p"; draw(); })),
    now.length ? donut(now, now.length === 1 ? "active alert" : "active alerts", percent) : known ? empty("No active alerts here") : skeleton());
}

function drawTrend() {
  const head = h("div", { class: "card-head" }, h("h2", {}, "Seven-Day Trend"), h("a", { class: "btn", href: href("analytics") }, icon("chart-column"), "Details"));
  if (!past) return patch(el.trend, head, pastFailed ? empty("The record could not be loaded", "Check that ADMS is running.") : skeleton(5));
  const list = past.incidents.filter((i) => inRegion(i, region)), name = new Intl.DateTimeFormat("en-IN", { weekday: "short" });
  const days = slotsFor(7).map((s) => {
    const held = list.filter((i) => +new Date(i.first_seen) < s.to && +new Date(i.last_seen) >= s.from);
    return { label: name.format(new Date(s.from)), full: `${name.format(new Date(s.from))} ${s.full}`, values: inSlot(s, "", past.checks).some((c) => c.ok) ? [held.length, serious(held).length] : null };
  });
  const series = [{ name: "alerts", cls: "c2" }, { name: "red or orange", cls: "c1" }], again = document.activeElement?.closest(".days") && el.trend.contains(document.activeElement);
  patch(el.trend, head, h("div", { class: "trend" }, ...week(days, series, { chosen: day, onchoose: (i) => { day = i; drawTrend(); } }),
    h("div", { class: "trend-sum" }, h("p", { class: "c2" }, days.some((d) => !d.values) ? "Read in 7 days (hatched: no data)" : "Read in 7 days", h("b", {}, num(list.length))), h("p", { class: "c1" }, "Red or orange", h("b", {}, num(serious(list).length))))));
  if (again) el.trend.querySelector(".days [aria-pressed=true]").focus();
}

function drawFocus() {
  const p = selectedPlace();
  if (!p) return patch(el.focus, h("div", { class: "focus-empty" }, h("h2", {}, "Which place matters to you?"), h("p", { class: "muted" }, "Add your town to see the most serious warning that may cover it. Your places stay in this browser."), placeForm({ submit: "Check" })));
  const a = assess(p), i = a.top;
  el.focus.className = `card focus ${i?.severity ?? ""}`;
  const head = h("div", { class: "focus-place" }, h("p", {}, icon("map-pin"), h("b", {}, p.name), p.state && h("span", { class: "muted" }, p.state)), h("p", { class: "muted small" }, coverageText(a)));
  const gap = a.gap && h("p", { class: "note warn" }, `${a.gap} did not answer the last check, so a warning could be missing.`);
  if (!i) {
    return patch(el.focus, head, h("div", { class: "focus-empty" },
      a.kind === "loading" ? skeleton() : [h("h2", {}, a.kind === "unknown" ? "Not fully checked" : "No matching warning found"),
        a.unsupported && h("p", { class: "note" }, `ADMS has no national warning source for ${p.country}. It only sees large events there.`), gap,
        a.nearest && h("p", {}, "Nearest: ", h("button", { class: "link", onclick: () => nav.openAlert(a.nearest.id) }, a.nearest.item.title), `, about ${num(a.nearest.distance_km)} km away.`),
        h("p", { class: "muted small" }, "ADMS can miss places that are covered. Follow official SACHET alerts and your district administration.")]));
  }
  const t = issued(i), later = phase(i) === "upcoming";
  const fact = (k, v) => h("div", {}, h("dt", {}, k), h("dd", {}, v));
  patch(el.focus, head,
    h("div", { class: "focus-main" }, placard(i.disaster_type, i.severity, true),
      h("div", {}, h("h2", {}, i.title), h("div", { class: "row" }, level(i.severity, true), h("span", { class: `tag phase-${phase(i)}` }, icon("clock"), phaseText(i)), isStale() && h("span", { class: "tag stale" }, "Stale data"))),
      i.headline && h("p", { class: "quote" }, i.headline)),
    timeBar(i),
    h("dl", { class: "facts three" }, fact("Issued by", agency(i)), fact("Region", place(i)), fact("Source's severity", sourceSeverity(i) ?? h("span", { class: "muted" }, "Not supplied")),
      fact(t.label, when(t.at)), fact(later ? "Starts" : "In force from", when(i.timestamp)), fact("Expires", when(i.expires, "No end time supplied"))),
    h("div", { class: "row" }, a.topOfficial ? h("span", { class: "tag geo-official" }, icon("shield-check"), a.topEdge ? "At the edge of the agency's area" : "Inside the agency's area") : h("span", { class: "tag geo-estimate" }, icon("circle-help"), "Match estimated by ADMS"), i.geometry === "official" && !a.topOfficial ? h("span", { class: "tag geo-official" }, icon("shield-check"), "Agency outline on the map") : geometryTag(i.geometry)),
    gap,
    h("div", { class: "row" }, h("button", { class: "btn primary", "data-id": i.id, onclick: () => nav.openAlert(i.id) }, "Full details", icon("arrow-right")), originalLink(i),
      a.inside.length > 1 && h("a", { href: href("places") }, `${a.inside.length - 1} more for ${p.name}`)),
    h("p", { class: "muted small" }, `Read by ADMS ${ago(i.ingested_timestamp)}. ${a.topOfficial ? "Outlines are rough near their edges." : "This area is an estimate and can miss covered places."}`));
}
/** Only drawn when the source gave a valid start and end. */
function timeBar(i) {
  const from = +new Date(i.timestamp), to = i.expires ? +new Date(i.expires) : 0, now = Date.now();
  if (to <= from || to <= now) return null;
  const a = Math.min(from, now), at = (t) => `${(((t - a) / (to - a)) * 100).toFixed(1)}%`;
  return h("div", { class: "when", "aria-hidden": "true" }, h("i", { style: `left:${at(from)};right:0` }), h("b", { style: `left:${at(now)}` }));
}

export default { mount, update: (e) => { if (["feed", "system", "near", "places", "offline", "refreshing"].includes(e)) draw(); if (e === "feed") loadPast(); } };
