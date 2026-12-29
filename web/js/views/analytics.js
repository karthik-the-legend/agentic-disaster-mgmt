import { h, icon, patch, num, clock, HAZARDS, SOURCES, saveCsv } from "../ui.js";
import { api, state, saved } from "../store.js";
import { nav } from "../nav.js";
import { pageHead, card, seg, skeleton, empty, inRegion, countryName, phase, levelName, agency } from "../alerts.js";
import { bars, donut, line, strips, legend, levelLegend, grid } from "../charts.js";
import { slotsFor, inSlot, countIn } from "../history.js";
import * as map from "../map.js";

const PERIODS = [["now", "In force now"], ["1", "24 hours"], ["7", "7 days"], ["30", "30 days"], ["90", "90 days"]];
let el = {}, f, data = null, failed = false;
function mount(root) {
  f = { region: saved.get("region", "IN"), period: "7", source: "" };
  el = { ring: h("div"), tools: h("div", { class: "filters one" }), note: h("p", { class: "muted", role: "status" }), body: h("div", { class: "charts" }), slot: h("div", { class: "map-slot" }) };
  root.append(pageHead("Hazard Analytics", "Counts of the alerts this copy of ADMS has read. Not a measure of risk, damage or how many disasters happened.", h("button", { class: "btn", id: "an-csv", onclick: save }, icon("download"), "Export CSV")), el.tools, el.note, el.body);
  drawTools();
  load();
}
function drawTools() {
  const src = h("select", { id: "an-source", "aria-label": "Source", onchange: (e) => { f.source = e.target.value; draw(); } }, h("option", { value: "" }, "All sources"), (state.system?.sources ?? []).map((s) => h("option", { value: s.id, selected: s.id === f.source }, s.name)));
  patch(el.tools, seg("Region", [["IN", "India"], ["ALL", "World"]], f.region, (r) => { f.region = r; saved.set("region", r); draw(); map.viewRegion(r); }),
    seg("Period", PERIODS, f.period, (p) => { f.period = p; load(); }), src);
}
async function load() {
  data = null;
  draw();
  const want = f.period;
  try { const d = await api(`/history?days=${want === "now" ? 1 : want}`); if (want === f.period) { data = d; failed = false; } } catch { failed = true; }
  draw();
}
let chosenList = [], share = false;
const drawRing = () => patch(el.ring, donut(chosenList, chosenList.length === 1 ? "alert" : "alerts", share));
const save = () => saveCsv(`adms-record-${f.period}`, ["Title", "Hazard", "ADMS level (not official)", "Source severity", "Issued by", "Source", "Location", "Country", "First read by ADMS", "Last read by ADMS", "In force from", "Expires"], chosenList.map((i) => [i.title, HAZARDS[i.disaster_type], levelName(i.severity), i.source_severity, agency(i), SOURCES[i.source] ?? i.source, i.location, i.country_code, i.first_seen, i.last_seen, i.timestamp, i.expires]));
const groups = (list, key, name) => [...list.reduce((m, i) => m.set(key(i), [...(m.get(key(i)) ?? []), i]), new Map())].map(([k, items]) => ({ key: k, label: name(k), items })).sort((a, b) => b.items.length - a.items.length);

function draw() {
  if (failed && !data) return patch(el.body, empty("The record could not be loaded", "Check that ADMS is running, then choose a period again."));
  if (!data) return patch(el.body, card("", {}, skeleton(6)));
  const all = data.incidents.filter((i) => inRegion(i, f.region) && (!f.source || i.source === f.source || i.sources?.includes(f.source)));
  const list = f.period === "now" ? all.filter((i) => i.active && phase(i) === "active") : all;
  chosenList = list;
  const days = f.period === "now" ? 1 : +f.period, starts = data.starts && new Date(data.starts);
  const short = starts && starts > Date.now() - days * 864e5;
  el.note.textContent = `${num(list.length)} alerts, ${f.region === "IN" ? "India" : "world"}, ${PERIODS.find(([k]) => k === f.period)[1].toLowerCase()}. Source: ${f.source ? SOURCES[f.source] : "all five feeds"}, as read by ADMS.${short ? ` The record starts ${clock(starts)}, so earlier days are missing, not zero.` : ""}`;
  if (!list.length) { map.parkMap(); return patch(el.body, countIn(data.checks, { from: Date.now() - days * 864e5, to: Date.now() }, 0, f) === null ? empty("Not known", "The source was not read in this period, so there is no data. That is not the same as no alerts.") : empty("No alerts on record for this choice", "Choose a longer period or another source.")); }
  const inWorld = f.region !== "IN";
  const open = (params) => nav.go("alerts", { country: f.region === "IN" ? "IN" : "", ...params });
  map.parkMap();
  drawRing();
  patch(el.body,
    card("By level", { cls: "third", tools: seg("Show as", [["n", "Count"], ["%", "%"]], share ? "%" : "n", (v) => { share = v === "%"; drawRing(); }) }, el.ring, h("p", { class: "muted small" }, "ADMS's levels, set from each source's own severity.")),
    card("By hazard", { cls: "wide" }, bars(groups(list, (i) => i.disaster_type, (k) => HAZARDS[k] ?? k), { name: "Hazard", onclick: (r) => open({ hazard: r.key }) }), levelLegend()),
    card(inWorld ? "By country" : "By state", { cls: "third" }, bars(groups(list, (i) => (inWorld ? i.country_code ?? "" : i.state ?? ""), (k) => (k ? (inWorld ? countryName(k) : k) : inWorld ? "Open sea or unknown" : "State not known")), { name: inWorld ? "Country" : "State", onclick: (r) => (r.key ? open(inWorld ? { country: r.key } : { state: r.key }) : open({})) }),
      h("p", { class: "muted small" }, inWorld ? "The world view leans towards the United States, because ADMS reads its national warnings but not most other countries'." : "Placed by the centre of each warning. One that covers several states counts once.")),
    card("Where", { cls: "wide" }, el.slot, h("p", { class: "muted small" }, "Each marker is one alert at its centre.")),
    card("Alerts held over time", { cls: "wide" }, overTime(list, days)),
    card("By source", { cls: "third" }, bars(groups(list, (i) => i.source, (k) => SOURCES[k] ?? k), { name: "Source", onclick: (r) => open({ source: r.key, country: "" }) }), h("p", { class: "muted small" }, "When two sources report one event, it counts for the main one.")),
    card("When alerts were first read", { cls: "full" }, calendar(list, days)),
    card("Data availability", { cls: "full" }, availability(days)));
  map.mountMap(el.slot, { region: f.region });
  map.showIncidents(list);
}
function overTime(list, days) {
  const points = slotsFor(days).map((s) => ({ ...s, value: countIn(data.checks, s, list.filter((i) => +new Date(i.first_seen) < s.to && +new Date(i.last_seen) >= s.from).length, f) }));
  return [line(points, { unit: "alerts", name: "Alerts in the feeds" }), h("p", { class: "muted small" }, "Alerts that were in the feeds at any time in each ", days <= 2 ? "hour" : "day", ". Hatched: no source was read, so there is no data.")];
}
/** Days down, hours across, or one square a day for the longer periods. */
function calendar(list, days) {
  const hour = (n) => new Intl.DateTimeFormat("en-IN", { hour: "numeric" }).format(new Date(2026, 0, 1, n)), start = data.starts ? +new Date(data.starts) : 0;
  const rows = slotsFor(Math.max(3, Math.min(days, 14))).slice(-Math.max(1, Math.min(days, 14))).reverse().map((d) => ({ label: d.label, cells: Array.from({ length: 24 }, (_, n) => {
    const from = new Date(d.from).setHours(n), to = from + 36e5;
    if (from > Date.now()) return null;
    return countIn(data.checks, { from: from + 36e5 - 1, to }, list.filter((i) => { const at = +new Date(i.first_seen); return at >= from && at < to; }).length, f);
  }) }));
  return [grid(rows, Array.from({ length: 24 }, (_, n) => hour(n)), { unit: "newly read" }), h("p", { class: "muted small" }, `Darker means more alerts were read for the first time in that hour. Hatched: ADMS was not reading.${start && Date.now() - start < days * 864e5 ? " The first hour of the record is high because everything was new to ADMS then." : ""}${days > 14 ? " The latest 14 days are shown." : ""}`)];
}
function availability(days) {
  const slots = slotsFor(days), src = (state.system?.sources ?? []).filter((s) => !f.source || s.id === f.source);
  return [strips(src.map((s) => ({ label: s.name, cells: slots.map((t) => { const c = inSlot(data.checks, t, s.id); const tried = c.reduce((n, x) => n + x.tried, 0); return tried ? c.reduce((n, x) => n + x.ok, 0) / tried : null; }) })), slots.map((s) => s.full)),
    legend([["c-full", "Answered every check"], ["c-part", "Answered some"], ["c-zero", "Did not answer"], ["c-none", "No checks made"]])];
}
export default { mount, update(e) { if (e === "system") drawTools(); else if (e === "feed" && data && !el.body.contains(document.activeElement)) load(); } };
