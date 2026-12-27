import { h, icon, placard, patch, num, HAZARDS, SEVERITIES, SOURCES, cap } from "../ui.js";
import { LEVELS } from "../guidance.js";
import { api, state, saved, distanceKm } from "../store.js";
import { nav } from "../nav.js";
import { phase, phaseText, level, issued, whenShort, ZONE, agency, place, countryName, empty, pageHead, skeleton, byWorst, disclaimer } from "../alerts.js";
import { selectedPlace } from "../places.js";

const PAGE = 25;
const PHASES = [["active", "Active now"], ["upcoming", "Scheduled"], ["ended", "Expired or ended"]];
let el = {}, f = {}, past = null, pastFailed = false;
const fresh = () => ({ phase: "active", text: "", hazard: "", off: [], country: "", state: "", source: "", from: "", to: "", sort: "severity", page: 0 });

function mount(root, params) {
  f = { ...fresh(), country: saved.get("region", "IN") === "IN" ? "IN" : "" };
  if (params.phase) f.phase = params.phase;
  if (params.level) f.off = SEVERITIES.filter((s) => s !== params.level);
  if (params.hazard) f.hazard = params.hazard;
  if (params.country !== undefined) f.country = params.country;
  if (params.state) f.state = params.state;
  if (params.source) f.source = params.source;
  el = { phases: h("div", { class: "tabs", role: "group", "aria-label": "Status" }), filters: h("div", { class: "filters" }), levels: h("div", { class: "levels", role: "group", "aria-label": "Levels shown" }), list: h("div", { class: "alert-list" }) };
  root.append(pageHead("Live Alerts", "Every alert ADMS has read, with the source's own times and wording."), el.phases, el.filters, el.levels, el.list, disclaimer());
  drawFilters();
  draw();
  loadPast();
}
async function loadPast() {
  try { past = (await api("/history?days=90")).incidents.filter((i) => phase(i) === "ended"); pastFailed = false; } catch { pastFailed = true; }
  draw();
}
const set = (patchWith) => { Object.assign(f, { page: 0 }, patchWith); draw(); };
const pool = () => (f.phase === "ended" ? past ?? [] : state.incidents.filter((i) => phase(i) === f.phase));

function pick(id, label, options, value, onchange) {
  return h("label", {}, label, h("select", { id: `f-${id}`, onchange: (e) => onchange(e.target.value) }, h("option", { value: "" }, "All"), options.map(([v, t]) => h("option", { value: v, selected: v === value }, t))));
}
function drawFilters() {
  const search = h("input", { type: "search", id: "f-text", placeholder: "Place, hazard or agency", oninput: (e) => set({ text: e.target.value }) });
  search.value = f.text;
  const date = (key, label) => { const i = h("input", { type: "date", id: `f-${key}`, onchange: (e) => set({ [key]: e.target.value }) }); i.value = f[key]; return h("label", {}, label, i); };
  const all = [...state.incidents, ...(past ?? [])];
  const uniq = (fn) => [...new Set(all.map(fn).filter(Boolean))];
  const near = selectedPlace();
  patch(el.filters,
    h("label", { class: "wide" }, "Search", search),
    pick("hazard", "Hazard", uniq((i) => i.disaster_type).map((k) => [k, HAZARDS[k] ?? cap(k)]).sort((a, b) => a[1].localeCompare(b[1])), f.hazard, (v) => set({ hazard: v })),
    pick("country", "Country", uniq((i) => i.country_code).map((k) => [k, countryName(k)]).sort((a, b) => a[1].localeCompare(b[1])), f.country, (v) => { set({ country: v, state: "" }); drawFilters(); }),
    ["", "IN"].includes(f.country) && pick("state", "State (India)", uniq((i) => i.state).sort().map((k) => [k, k]), f.state, (v) => set({ state: v })),
    pick("source", "Source", uniq((i) => i.source).map((k) => [k, SOURCES[k] ?? k]), f.source, (v) => set({ source: v })),
    date("from", "Issued from"), date("to", "Issued to"),
    h("label", {}, "Sort by", h("select", { id: "f-sort", onchange: (e) => set({ sort: e.target.value }) }, [["severity", "Most severe"], ["new", "Newest"], ["end", "Ending soonest"], ["near", near ? `Nearest to ${near.name}` : "Nearest to my place"]].map(([k, t]) => h("option", { value: k, selected: k === f.sort, disabled: k === "near" && !near }, t)))),
    h("button", { class: "btn", onclick: () => { f = { ...fresh(), phase: f.phase }; drawFilters(); draw(); } }, "Clear"));
}
const timeOf = (i) => new Date(issued(i).at ?? i.timestamp);
function matching(list) {
  const t = f.text.trim().toLowerCase(), to = f.to && new Date(`${f.to}T23:59:59`), from = f.from && new Date(`${f.from}T00:00:00`);
  return list.filter((i) => (!f.hazard || i.disaster_type === f.hazard) && (!f.country || i.country_code === f.country || (f.country === "IN" && i.source === "manual")) && (!f.state || i.state === f.state) && (!f.source || i.source === f.source)
    && (!from || timeOf(i) >= from) && (!to || timeOf(i) <= to)
    && (!t || `${i.title} ${i.location} ${i.headline ?? ""} ${agency(i)} ${HAZARDS[i.disaster_type]} ${i.state ?? ""}`.toLowerCase().includes(t)));
}
const SORT = {
  severity: byWorst, new: (a, b) => timeOf(b) - timeOf(a),
  end: (a, b) => (a.expires ? +new Date(a.expires) : Infinity) - (b.expires ? +new Date(b.expires) : Infinity),
  near: (a, b) => { const p = selectedPlace(), d = (i) => (i.lat == null ? 1e9 : distanceKm(p.lat, p.lon, i.lat, i.lon)); return d(a) - d(b); },
};

function draw() {
  const count = (k) => (k === "ended" ? past && matching(past).length : matching(state.incidents.filter((i) => phase(i) === k)).length);
  patch(el.phases, PHASES.map(([k, t]) => h("button", { "aria-pressed": String(k === f.phase), "data-value": k, onclick: () => set({ phase: k }) }, t, h("b", {}, count(k) == null ? "" : num(count(k))))));
  const found = matching(pool()), shown = found.filter((i) => !f.off.includes(i.severity)).sort(SORT[f.sort]);
  patch(el.levels, SEVERITIES.map((s) => h("button", { class: s, "data-value": s, "aria-pressed": String(!f.off.includes(s)), onclick: () => set({ off: f.off.includes(s) ? f.off.filter((x) => x !== s) : [...f.off, s] }) }, h("i"), `${LEVELS[s].colour}, ${LEVELS[s].name.toLowerCase()}`, h("b", {}, num(found.filter((i) => i.severity === s).length)))),
    h("p", { class: "muted small" }, `Levels are ADMS's own. The source's severity is on each alert. Times are ${ZONE}.`));
  if (f.phase === "ended" && !past) return patch(el.list, pastFailed ? empty("The record of past alerts could not be loaded", "Check that ADMS is running, then open this page again.") : skeleton(5));
  if (f.phase !== "ended" && !state.updatedAt && !state.incidents.length) return patch(el.list, empty("Getting the first alerts", "The sources are being checked now. This takes up to a minute after ADMS starts."), skeleton(4));
  if (!shown.length) {
    const any = pool().length > 0;
    return patch(el.list, empty(any ? "Nothing matches these filters" : f.phase === "ended" ? "No ended alerts on record yet" : "Nothing here at the last check",
      any ? "Clear the filters to see everything in this tab." : f.phase === "ended" ? "ADMS keeps a record from the first time this version runs. Alerts from before that are not available." : "This is what the sources reported, not a promise that nothing is happening."));
  }
  const pages = Math.ceil(shown.length / PAGE);
  f.page = Math.min(f.page, pages - 1);
  const turn = (d) => { f.page += d; draw(); el.phases.scrollIntoView({ block: "start" }); };
  patch(el.list,
    h("div", { class: "alert-cols", "aria-hidden": "true" }, ["Alert", "Level", "Issued by", "Issued", "Last updated", "Status"].map((t) => h("span", {}, t))),
    h("ul", {}, shown.slice(f.page * PAGE, (f.page + 1) * PAGE).map(rowOf)),
    h("div", { class: "pager" }, h("p", { class: "muted" }, `${num(f.page * PAGE + 1)} to ${num(Math.min(shown.length, (f.page + 1) * PAGE))} of ${num(shown.length)}`),
      pages > 1 && [h("button", { class: "btn", id: "page-back", disabled: f.page === 0, onclick: () => turn(-1) }, icon("arrow-left"), "Back"), h("button", { class: "btn", id: "page-next", disabled: f.page >= pages - 1, onclick: () => turn(1) }, "Next", icon("arrow-right"))]));
}
function rowOf(i) {
  const t = issued(i);
  return h("li", {}, h("button", { class: `alert ${i.severity}`, "data-id": i.id, "data-open": nav.params.a === i.id, onclick: () => nav.openAlert(i.id) },
    h("span", { class: "a-main" }, placard(i.disaster_type, i.severity), h("span", {}, h("b", {}, i.title), h("small", {}, [HAZARDS[i.disaster_type], place(i)].join(" · ")))),
    h("span", { class: "a-level" }, level(i.severity), h("small", {}, i.source_severity ? `Source: ${i.source_severity}` : "No source severity")),
    h("span", { class: "a-by" }, agency(i), i.sources?.length > 1 && h("small", {}, `and ${i.sources.length - 1} more source${i.sources.length > 2 ? "s" : ""}`)),
    h("span", { class: "a-time" }, h("em", {}, `${t.label} `), whenShort(t.at)),
    h("span", { class: `a-upd${i.updated_timestamp ? "" : " gone"}` }, h("em", {}, "Updated "), whenShort(i.updated_timestamp)),
    h("span", { class: `a-end phase-${phase(i)}` }, phaseText(i), i.expires && h("small", {}, phase(i) === "ended" ? "" : "ends ", whenShort(i.expires)))));
}

export default { mount, update(e) {
  if (e === "feed") { drawFilters(); draw(); loadPast(); } else if (e === "places" || e === "offline") { drawFilters(); draw(); }
} };
