import { h, patch, num, clock, HAZARDS, SOURCES } from "../ui.js";
import { api, state, saved } from "../store.js";
import { nav } from "../nav.js";
import { pageHead, card, seg, skeleton, empty, inRegion, countryName, phase } from "../alerts.js";
import { bars, donut, line, strips, legend, levelLegend } from "../charts.js";
import { hours, hourKey } from "./sources.js";
import * as map from "../map.js";

const PERIODS = [["now", "In force now"], ["1", "24 hours"], ["7", "7 days"], ["30", "30 days"], ["90", "90 days"]];
let el = {}, f, data = null, failed = false;
function mount(root) {
  f = { region: saved.get("region", "IN"), period: "7", source: "" };
  el = { tools: h("div", { class: "filters one" }), note: h("p", { class: "muted", role: "status" }), body: h("div", { class: "charts" }), slot: h("div", { class: "map-slot" }) };
  root.append(pageHead("Hazard Analytics", "Counts of the alerts this copy of ADMS has read. Not a measure of risk, damage or how many disasters happened."), el.tools, el.note, el.body);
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
const groups = (list, key, name) => [...list.reduce((m, i) => m.set(key(i), [...(m.get(key(i)) ?? []), i]), new Map())].map(([k, items]) => ({ key: k, label: name(k), items })).sort((a, b) => b.items.length - a.items.length);

function draw() {
  if (failed && !data) return patch(el.body, empty("The record could not be loaded", "Check that ADMS is running, then choose a period again."));
  if (!data) return patch(el.body, card("", {}, skeleton(6)));
  const all = data.incidents.filter((i) => inRegion(i, f.region) && (!f.source || i.source === f.source || i.sources?.includes(f.source)));
  const list = f.period === "now" ? all.filter((i) => i.active && phase(i) !== "ended") : all;
  const days = f.period === "now" ? 1 : +f.period, starts = data.starts && new Date(data.starts);
  const short = starts && starts > Date.now() - days * 864e5;
  el.note.textContent = `${num(list.length)} alerts, ${f.region === "IN" ? "India" : "world"}, ${PERIODS.find(([k]) => k === f.period)[1].toLowerCase()}. Source: ${f.source ? SOURCES[f.source] : "all five feeds"}, as read by ADMS.${short ? ` The record starts ${clock(starts)}, so earlier days are missing, not zero.` : ""}`;
  if (!list.length) { map.parkMap(); return patch(el.body, empty("No alerts on record for this choice", "Choose a longer period or another source.")); }
  const inWorld = f.region !== "IN";
  const open = (params) => nav.go("alerts", { country: f.region === "IN" ? "IN" : "", ...params });
  map.parkMap();
  patch(el.body,
    card("By level", {}, donut(list, list.length === 1 ? "alert" : "alerts"), h("p", { class: "muted small" }, "ADMS's levels, set from each source's own severity.")),
    card("By hazard", { cls: "wide" }, bars(groups(list, (i) => i.disaster_type, (k) => HAZARDS[k] ?? k), { name: "Hazard", onclick: (r) => open({ hazard: r.key }) }), levelLegend()),
    card(inWorld ? "By country" : "By state", { cls: "tall" }, bars(groups(list, (i) => (inWorld ? i.country_code ?? "" : i.state ?? ""), (k) => (k ? (inWorld ? countryName(k) : k) : inWorld ? "Open sea or unknown" : "State not known")), { name: inWorld ? "Country" : "State", onclick: (r) => (r.key ? open(inWorld ? { country: r.key } : { state: r.key }) : open({})) }),
      h("p", { class: "muted small" }, inWorld ? "The world view leans towards the United States, because ADMS reads its national warnings but not most other countries'." : "Placed by the centre of each warning. One that covers several states counts once.")),
    card("Where", { cls: "wide tall" }, el.slot, h("p", { class: "muted small" }, "Each marker is one alert at its centre.")),
    card("Alerts held over time", { cls: "wide" }, overTime(list, days)),
    card("By source", {}, bars(groups(list, (i) => i.source, (k) => SOURCES[k] ?? k), { name: "Source", onclick: (r) => open({ source: r.key, country: "" }) }), h("p", { class: "muted small" }, "When two sources report one event, it counts for the main one.")),
    card("Data availability", { cls: "full" }, availability(days)));
  map.mountMap(el.slot, { region: f.region });
  map.showIncidents(list);
}
/** Hours for a day, days after that. A slot in which nothing was checked has no value. */
export function slotsFor(days) {
  if (days <= 2) return hours(24 * days).map((d) => ({ from: +d, to: +d + 36e5, label: new Intl.DateTimeFormat("en-IN", { hour: "numeric" }).format(d), full: new Intl.DateTimeFormat("en-IN", { weekday: "short", hour: "numeric" }).format(d) }));
  const midnight = new Date().setHours(0, 0, 0, 0);
  return Array.from({ length: days }, (_, n) => { const d = new Date(midnight); d.setDate(d.getDate() - days + 1 + n); const e = new Date(d); e.setDate(e.getDate() + 1); const t = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(d); return { from: +d, to: +e, label: t, full: t }; });
}
export const inSlot = (s, source, checks = data.checks) => checks.filter((c) => (!source || c.source === source) && +new Date(`${c.hour}:00:00Z`) >= s.from - 36e5 + 1 && +new Date(`${c.hour}:00:00Z`) < s.to);
function overTime(list, days) {
  const points = slotsFor(days).map((s) => ({ ...s, value: inSlot(s, f.source).some((c) => c.ok) ? list.filter((i) => +new Date(i.first_seen) < s.to && +new Date(i.last_seen) >= s.from).length : null }));
  return [line(points, { unit: "alerts", name: "Alerts in the feeds" }), h("p", { class: "muted small" }, "Alerts that were in the feeds at any time in each ", days <= 2 ? "hour" : "day", ". Hatched: no source was read, so there is no data.")];
}
function availability(days) {
  const slots = slotsFor(days), src = (state.system?.sources ?? []).filter((s) => !f.source || s.id === f.source);
  return [strips(src.map((s) => ({ label: s.name, cells: slots.map((t) => { const c = inSlot(t, s.id); const tried = c.reduce((n, x) => n + x.tried, 0); return tried ? c.reduce((n, x) => n + x.ok, 0) / tried : null; }) })), slots.map((s) => s.full)),
    legend([["c-full", "Answered every check"], ["c-part", "Answered some"], ["c-zero", "Did not answer"], ["c-none", "No checks made"]])];
}
export default { mount, update(e) { if (e === "system") drawTools(); else if (e === "feed" && data && !el.body.contains(document.activeElement)) load(); } };
