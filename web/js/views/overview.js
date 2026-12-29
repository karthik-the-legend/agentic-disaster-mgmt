import { h, icon, placard, patch, num, ago, HAZARDS } from "../ui.js";
import { api, state, saved, isStale, dataTime, hasRead } from "../store.js";
import { nav, href } from "../nav.js";
import { alertLine, byWorst, phase, phaseText, level, sourceSeverity, issued, when, agency, place, geometryTag, originalLink, disclaimer, empty, skeleton, pageHead, card, seg, inRegion, NO_MATCH } from "../alerts.js";
import { places, selectedPlace, assess, coverageText, placeForm } from "../places.js";
import { bars, levelLegend, week } from "../charts.js";
import { slotsFor, countIn } from "../history.js";
import * as map from "../map.js";

let el = {}, region = "IN", past = null, pastFailed = false, day = 6;
const live = () => state.incidents.filter((i) => inRegion(i, region) && phase(i) !== "ended");
const serious = (list) => list.filter((i) => i.severity === "critical" || i.severity === "high");
const more = (to, label) => h("a", { href: to }, label);

function mount(root) {
  region = saved.get("region", "IN");
  day = 6;
  el = { focus: h("section", { class: "card focus", "aria-label": "Your place" }), metrics: h("ul", { class: "metrics" }), worst: h("div"), next: h("div"), mix: h("div", { class: "stack" }), trend: h("div", { class: "stack" }), slot: h("div", { class: "map-slot" }) };
  root.append(pageHead("Overview", null,
    seg("Region", [["IN", "India"], ["ALL", "World"]], region, (r) => { region = r; saved.set("region", r); draw(); map.viewRegion(r); }),
    h("button", { class: "btn", onclick: () => nav.report() }, icon("plus"), "Report an incident")),
  h("div", { class: "overview" }, h("div", { class: "o-left" }, el.focus, el.metrics),
    card("Where alerts are", { cls: "map-card", tools: h("a", { class: "btn small-btn", href: href("map") }, icon("maximize-2"), "Expand map") }, el.slot),
    card("Priority alerts", { cls: "o-worst", tools: more(href("alerts"), "All alerts") }, el.worst),
    card("Starting later", { cls: "o-next", tools: more(href("alerts", { phase: "upcoming" }), "All scheduled") }, el.next),
    card("Active alerts by hazard", { cls: "o-mix", tools: more(href("analytics"), "Analytics") }, el.mix),
    card("Last seven days", { cls: "o-trend" }, el.trend)),
  disclaimer());
  map.mountMap(el.slot, { region });
  draw();
  loadPast();
}
async function loadPast() {
  try { past = await api("/history?days=7"); pastFailed = false; } catch { pastFailed = true; }
  if (el.trend?.isConnected) { drawMetrics(); drawTrend(); }
}

function draw() {
  const items = live(), now = items.filter((i) => phase(i) === "active"), soon = items.filter((i) => phase(i) === "upcoming");
  const known = hasRead(region), where = region === "IN" ? "for India" : "anywhere";
  const waiting = () => (state.system?.sources.some((s) => s.ok === false) ? empty("Not known", "The source has not answered, so ADMS cannot say whether there are alerts.") : skeleton());
  drawFocus();
  drawMetrics();
  drawTrend();
  patch(el.worst, now.length ? h("ul", { class: "lines" }, [...now].sort(byWorst).slice(0, 6).map((i) => alertLine(i))) : known ? empty("No active alerts in the available data", `The sources listed nothing in force ${where} at the last check. That does not mean there is no danger.`) : waiting());
  patch(el.next, soon.length ? h("ul", { class: "lines" }, soon.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp)).slice(0, 6).map((i) => alertLine(i))) : known ? empty("Nothing scheduled", `No source has announced a warning ${where} that starts later.`) : waiting());
  const by = new Map();
  for (const i of now) by.set(i.disaster_type, [...(by.get(i.disaster_type) ?? []), i]);
  patch(el.mix, now.length ? [bars([...by].sort((a, b) => b[1].length - a[1].length).map(([k, list]) => ({ key: k, label: HAZARDS[k] ?? k, items: list })), { name: "Hazard", limit: 6, onclick: (r) => nav.go("alerts", { hazard: r.key, country: region === "IN" ? "IN" : "" }) }), levelLegend()] : known ? empty("Nothing to count") : waiting());
  map.showIncidents(items);
}

function drawMetrics() {
  const items = live(), known = hasRead(region), now = items.filter((i) => phase(i) === "active").length, soon = items.length - now, typed = items.filter((i) => i.source === "manual").length;
  // Only when the record is a full day old, or everything in it would look new.
  const fresh = past?.starts && new Date(past.starts) < Date.now() - 864e5 ? past.incidents.filter((i) => inRegion(i, region) && Date.now() - new Date(i.first_seen) < 864e5).length : null;
  const s = state.system, off = state.offline || !s, up = s?.sources.filter((x) => x.ok).length;
  const mine = places(), checks = mine.map(assess), sure = checks.length && checks.every((a) => a.kind !== "loading"), hit = checks.filter((a) => a.inside.length).length, partly = checks.some((a) => a.kind === "unknown" || a.gap);
  const tile = (label, value, sub, to) => h("li", {}, h("a", { href: to }, h("span", {}, label), h("b", {}, value), h("small", {}, sub)));
  patch(el.metrics,
    tile("Active alerts", known ? num(now) : "–", !known ? "Not known. The source has not answered" : typed ? `Includes ${num(typed)} unconfirmed report${typed > 1 ? "s" : ""}` : fresh ? `${num(fresh)} first read in 24 hours` : region === "IN" ? "In force in India" : "In force worldwide", href("alerts")),
    tile("Scheduled alerts", known ? num(soon) : "–", "Announced, not started", href("alerts", { phase: "upcoming" })),
    tile("Saved places with matches", sure ? `${hit}/${mine.length}` : "–", !mine.length ? "No place saved" : !sure ? "Checking" : partly ? "Not fully checked" : "By area, not by risk", href("places")),
    tile("Sources answering", off ? "–" : `${up}/${s.sources.length}`, state.offline ? "Not connected" : dataTime() ? `Last data ${ago(dataTime())}` : "Not read yet", href("sources")));
}

function drawTrend() {
  if (!past) return patch(el.trend, pastFailed ? empty("The record could not be loaded", "Check that ADMS is running.") : skeleton(5));
  const list = past.incidents.filter((i) => inRegion(i, region)), name = new Intl.DateTimeFormat("en-IN", { weekday: "short" });
  const days = slotsFor(7).map((s) => {
    const held = list.filter((i) => +new Date(i.first_seen) < s.to && +new Date(i.last_seen) >= s.from);
    return { label: name.format(new Date(s.from)), full: `${name.format(new Date(s.from))} ${s.full}`, values: countIn(past.checks, s, held.length, { region }) === null ? null : [held.length, serious(held).length] };
  });
  const again = document.activeElement?.closest(".days") && el.trend.contains(document.activeElement);
  patch(el.trend, h("p", { class: "small muted" }, "Alerts held by ADMS each day. A count of alerts, not a measure of risk.", days.some((d) => !d.values) && " Hatched days have no data."),
    ...week(days, [{ name: "alerts", cls: "s1" }, { name: "severe or high", cls: "s2" }], { chosen: day, onchoose: (i) => { day = i; drawTrend(); } }));
  if (again) el.trend.querySelector(".days [aria-pressed=true]").focus();
}

function drawFocus() {
  const p = selectedPlace();
  el.focus.className = "card focus";
  if (!p) return patch(el.focus, h("div", { class: "focus-empty" }, h("h2", { class: "sec" }, "Which place would you like to monitor?"), h("p", {}, "Add your town to see the most serious warning that may cover it. Your places stay in this browser."), placeForm({ submit: "Monitor" })));
  const a = assess(p), i = a.top;
  if (i) el.focus.classList.add(i.severity, "hit");
  const head = h("div", { class: "focus-place" }, icon("map-pin"), h("b", {}, p.name), p.state && h("span", { class: "muted" }, p.state), h("a", { href: href("places") }, places().length > 1 ? `All ${places().length} places` : "My places"));
  const gap = a.gap && h("p", { class: "note warn" }, icon("triangle-alert"), `${a.gap} did not answer the last check, so a warning could be missing.`);
  if (!i) {
    return patch(el.focus, head, h("div", { class: "focus-empty" },
      a.kind === "loading" ? skeleton() : [h("h2", { class: "sec" }, a.kind === "unknown" ? "Not fully checked" : NO_MATCH),
        a.kind === "unknown" ? h("p", {}, coverageText(a)) : h("p", {}, "ADMS can miss places that are covered. Follow official SACHET alerts and your district administration."),
        a.unsupported && h("p", { class: "note" }, `ADMS has no national warning source for ${p.country}. It only sees large events there.`), gap,
        a.nearby?.length > 0 && h("div", {}, h("h3", { class: "small muted" }, "Nearest alerts"), h("ul", { class: "lines" }, a.nearby.map((r) => alertLine(r.item, [`about ${num(r.distance_km)} km away`, h("br"), phaseText(r.item)]))))]));
  }
  const t = issued(i), later = phase(i) === "upcoming", fact = (k, v) => h("div", {}, h("dt", {}, k), h("dd", {}, v));
  patch(el.focus, head,
    h("div", { class: "focus-main" }, placard(i.disaster_type, i.severity, true),
      h("div", {}, h("h2", { class: "sec" }, i.title), h("div", { class: "row" }, level(i.severity, true), h("span", { class: `tag phase-${phase(i)}` }, icon("clock"), phaseText(i)), isStale() && h("span", { class: "tag stale" }, "Stale data")))),
    i.headline && h("blockquote", {}, h("p", {}, i.headline), h("cite", {}, `${agency(i)}, as published`)),
    h("p", {}, coverageText(a)),
    timeBar(i),
    h("dl", { class: "facts three" }, fact(later ? "Starts" : "In force from", when(i.timestamp)), fact("Expires", when(i.expires, "No end time supplied")), fact("Source's severity", sourceSeverity(i) ?? h("span", { class: "muted" }, "Not supplied")),
      fact("Issued by", agency(i)), fact(t.label, when(t.at)), fact("Region", place(i))),
    h("div", { class: "row" }, a.topOfficial ? h("span", { class: "tag geo-official" }, icon("shield-check"), a.topEdge ? "At the edge of the agency's area" : "Inside the agency's area") : h("span", { class: "tag geo-estimate" }, icon("circle-help"), "Match estimated by ADMS"), i.geometry === "official" && !a.topOfficial ? null : !a.topOfficial && geometryTag(i.geometry)),
    gap,
    h("div", { class: "row" }, h("button", { class: "btn primary", "data-id": i.id, onclick: () => nav.openAlert(i.id) }, "What the agency says", icon("arrow-right")), originalLink(i),
      a.inside.length > 1 && h("a", { href: href("places") }, `${a.inside.length - 1} more for ${p.name}`)));
}
/** Only drawn when the source gave a valid start and end. */
function timeBar(i) {
  const from = +new Date(i.timestamp), to = i.expires ? +new Date(i.expires) : 0, now = Date.now();
  if (to <= from || to <= now) return null;
  const a = Math.min(from, now), at = (t) => `${(((t - a) / (to - a)) * 100).toFixed(1)}%`;
  return h("div", { class: "when", "aria-hidden": "true" }, h("i", { style: `left:${at(from)};right:0` }), h("b", { style: `left:${at(now)}` }));
}

export default { mount, update: (e) => { if (["feed", "system", "near", "places", "offline", "refreshing"].includes(e)) draw(); if (e === "feed") loadPast(); } };
