import { h, icon, placard, patch, num, HAZARDS, SEVERITIES, SOURCES, cap, saveCsv } from "../ui.js";
import { LEVELS } from "../guidance.js";
import { api, state, saved, distanceKm, hasRead } from "../store.js";
import { nav } from "../nav.js";
import { phase, phaseText, level, levelName, LEVEL_ICON, GEOMETRY, issued, whenShort, ZONE, agency, place, countryName, empty, pageHead, skeleton, byWorst, disclaimer } from "../alerts.js";
import { places, selectedPlace, assess } from "../places.js";

const PAGE = 25;
const PHASES = [["active", "Active now"], ["upcoming", "Scheduled"], ["ended", "Expired"]];
let el = {}, f = {}, past = null, pastFailed = false;
const fresh = () => ({ phase: "active", text: "", hazard: "", off: [], country: "", state: "", source: "", area: "", place: "", from: "", to: "", sort: "severity", down: false, page: 0 });

function mount(root, params) {
  f = { ...fresh(), country: saved.get("region", "IN") === "IN" ? "IN" : "" };
  if (params.phase) f.phase = params.phase;
  if (params.level) f.off = SEVERITIES.filter((s) => s !== params.level);
  if (params.hazard) f.hazard = params.hazard;
  if (params.country !== undefined) f.country = params.country;
  if (params.place) f.place = params.place;
  if (params.state) f.state = params.state;
  if (params.source) f.source = params.source;
  el = { phases: h("div", { class: "tabs", role: "group", "aria-label": "Status" }), filters: h("div", { class: "filters" }), chips: h("div", { class: "chips" }), levels: h("div", { class: "levels", role: "group", "aria-label": "Levels shown" }), list: h("div", { class: "alert-list" }) };
  const search = h("input", { type: "search", id: "f-text", placeholder: "Place, hazard or agency", "aria-label": "Search alerts", oninput: (e) => set({ text: e.target.value }) });
  root.append(pageHead("Live Alerts", "Every alert ADMS has read, with the source's own times and wording.", h("button", { class: "btn", id: "export", onclick: save }, icon("download"), "Export CSV")),
    el.phases, h("div", { class: "find-row" }, h("div", { class: "field-icon" }, icon("search"), search), h("button", { class: "btn only-phone", id: "open-filters", onclick: sheet }, icon("sliders-horizontal"), "Filters")),
    el.filters, el.levels, el.chips, el.list, disclaimer());
  drawFilters();
  draw();
  const list = el.list;
  new ResizeObserver(() => { if (list.isConnected && list === el.list && el.cards !== undefined && el.cards !== narrow()) draw(); }).observe(list);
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
/** The same fields in the page on a computer and in a sheet on a phone. */
function fields(v, change) {
  const date = (key, label) => { const i = h("input", { type: "date", id: `f-${key}`, onchange: (e) => change({ [key]: e.target.value }) }); i.value = v[key]; return h("label", {}, label, i); };
  const all = [...state.incidents, ...(past ?? [])], uniq = (fn) => [...new Set(all.map(fn).filter(Boolean))], near = selectedPlace();
  return [
    pick("hazard", "Hazard", uniq((i) => i.disaster_type).map((k) => [k, HAZARDS[k] ?? cap(k)]).sort((a, b) => a[1].localeCompare(b[1])), v.hazard, (x) => change({ hazard: x })),
    pick("country", "Country", uniq((i) => i.country_code).map((k) => [k, countryName(k)]).sort((a, b) => a[1].localeCompare(b[1])), v.country, (x) => change({ country: x, state: "" }, true)),
    ["", "IN"].includes(v.country) && pick("state", "State (India)", uniq((i) => i.state).sort().map((k) => [k, k]), v.state, (x) => change({ state: x })),
    pick("source", "Source", uniq((i) => i.source).map((k) => [k, SOURCES[k] ?? k]), v.source, (x) => change({ source: x })),
    pick("area", "Area type", Object.entries(GEOMETRY).map(([k, g]) => [k, g.label]), v.area, (x) => change({ area: x })),
    places().length > 0 && pick("place", "May cover my place", places().map((p) => [p.name, p.name]), v.place, (x) => change({ place: x })),
    date("from", "Issued from"), date("to", "Issued to"),
    h("label", {}, "Sort by", h("select", { id: "f-sort", onchange: (e) => change({ sort: e.target.value, down: false }) }, [["severity", "Most severe"], ["new", "Newest"], ["end", "Ending soonest"], ["title", "Name"], ["agency", "Agency"], ["near", near ? `Nearest to ${near.name}` : "Nearest to my place"]].map(([k, t]) => h("option", { value: k, selected: k === v.sort, disabled: k === "near" && !near }, t))))];
}
function drawFilters() { patch(el.filters, fields(f, (x, again) => { set(x); if (again) drawFilters(); })); }
function sheet() {
  let v = { ...f, off: [...f.off] };
  const body = h("div", { class: "filters in-sheet" }), show = () => patch(body, fields(v, (x, again) => { Object.assign(v, x); if (again) show(); count(); })), apply = h("button", { class: "btn primary grow", onclick: () => { set(v); drawFilters(); box.close(); } });
  const count = () => { apply.textContent = `Show ${num(matching(pool(), v).filter((i) => !v.off.includes(i.severity)).length)} alerts`; };
  const box = h("dialog", { class: "ask sheet", "aria-labelledby": "sheet-title" }, h("div", { class: "sheet-head" }, h("h1", { id: "sheet-title" }, "Filters"), h("button", { class: "icon-btn", "aria-label": "Close without applying", onclick: () => box.close() }, icon("x"))),
    body, h("div", { class: "row nowrap" }, h("button", { class: "btn", onclick: () => { v = { ...fresh(), phase: f.phase, text: f.text }; show(); count(); } }, "Reset"), apply));
  box.addEventListener("close", () => box.remove());
  document.body.append(box);
  show();
  count();
  box.showModal();
}
/** What is narrowing the list, each with its own way out. */
function drawChips() {
  const on = [["text", f.text && `"${f.text}"`], ["hazard", HAZARDS[f.hazard]], ["country", f.country && countryName(f.country)], ["state", f.state], ["source", SOURCES[f.source] ?? f.source], ["area", GEOMETRY[f.area]?.label], ["place", f.place && `May cover ${f.place}`], ["from", f.from && `From ${f.from}`], ["to", f.to && `To ${f.to}`]].filter(([, t]) => t);
  const clear = (x) => { set(x); if ("text" in x) document.getElementById("f-text").value = ""; drawFilters(); };
  patch(el.chips, on.map(([k, t]) => h("button", { "data-key": `chip-${k}`, "aria-label": `Remove filter: ${t}`, onclick: () => clear({ [k]: "" }) }, t, icon("x"))),
    on.length + f.off.length > 1 && h("button", { class: "clear", onclick: () => clear({ ...fresh(), phase: f.phase, country: "" }) }, "Clear all"));
}
function save() {
  const rows = found().map((i) => [i.title, HAZARDS[i.disaster_type], levelName(i.severity), i.source_severity, agency(i), SOURCES[i.source] ?? i.source, i.location, i.country_code, phase(i), issued(i).at, i.timestamp, i.expires, GEOMETRY[i.geometry]?.label, i.lat, i.lon, i.source_url, i.id]);
  saveCsv(`adms-alerts-${f.phase}`, ["Title", "Hazard", "ADMS level (not official)", "Source severity", "Issued by", "Source", "Location", "Country", "Status", "Issued", "In force from", "Expires", "Area information", "Latitude", "Longitude", "Original message", "ADMS record"], rows);
}
const timeOf = (i) => new Date(issued(i).at ?? i.timestamp);
function matching(list, v = f) {
  const t = v.text.trim().toLowerCase(), to = v.to && new Date(`${v.to}T23:59:59`), from = v.from && new Date(`${v.from}T00:00:00`), p = v.place && places().find((x) => x.name === v.place), inside = p && new Set(assess(p).inside.map((r) => r.id));
  return list.filter((i) => (!v.hazard || i.disaster_type === v.hazard) && (!v.country || i.country_code === v.country || (v.country === "IN" && i.source === "manual")) && (!v.state || i.state === v.state) && (!v.source || i.source === v.source)
    && (!v.area || i.geometry === v.area) && (!inside || inside.has(i.id)) && (!from || timeOf(i) >= from) && (!to || timeOf(i) <= to)
    && (!t || `${i.title} ${i.location} ${i.headline ?? ""} ${agency(i)} ${HAZARDS[i.disaster_type]} ${i.state ?? ""}`.toLowerCase().includes(t)));
}
const found = () => { const list = matching(pool()).filter((i) => !f.off.includes(i.severity)).sort(SORT[f.sort]); return f.down ? list.reverse() : list; };
const SORT = {
  severity: byWorst, title: (a, b) => a.title.localeCompare(b.title), agency: (a, b) => agency(a).localeCompare(agency(b)), new: (a, b) => timeOf(b) - timeOf(a),
  end: (a, b) => (a.expires ? +new Date(a.expires) : Infinity) - (b.expires ? +new Date(b.expires) : Infinity),
  near: (a, b) => { const p = selectedPlace(), d = (i) => (i.lat == null ? 1e9 : distanceKm(p.lat, p.lon, i.lat, i.lon)); return d(a) - d(b); },
};

function draw() {
  const count = (k) => (k === "ended" ? past && matching(past).length : matching(state.incidents.filter((i) => phase(i) === k)).length);
  patch(el.phases, PHASES.map(([k, t]) => h("button", { "aria-pressed": String(k === f.phase), "data-value": k, onclick: () => set({ phase: k }) }, t, h("b", {}, count(k) == null ? "" : num(count(k))))));
  const all = matching(pool()), shown = found();
  drawChips();
  patch(el.levels, SEVERITIES.map((s) => h("button", { class: s, "data-value": s, "aria-pressed": String(!f.off.includes(s)), onclick: () => set({ off: f.off.includes(s) ? f.off.filter((x) => x !== s) : [...f.off, s] }) }, icon(LEVEL_ICON[s]), LEVELS[s].name, h("b", {}, num(all.filter((i) => i.severity === s).length)))),
    h("p", { class: "muted small" }, `Levels are ADMS's own. The source's severity is on each alert. Times are ${ZONE}.`));
  if (f.phase === "ended" && !past) return patch(el.list, pastFailed ? empty("The record of past alerts could not be loaded", "Check that ADMS is running, then open this page again.") : skeleton(5));
  if (f.phase !== "ended" && !state.updatedAt && !state.incidents.length) return patch(el.list, empty("Getting the first alerts", "The sources are being checked now. This takes up to a minute after ADMS starts."), skeleton(4));
  if (!shown.length) {
    const any = pool().length > 0;
    return patch(el.list, empty(!any && f.phase !== "ended" && !hasRead(f.country) ? "Not known. The source has not answered" : any ? "Nothing matches these filters" : f.phase === "ended" ? "No ended alerts on record yet" : "Nothing here at the last check",
      any ? "Clear the filters to see everything in this tab." : f.phase === "ended" ? "ADMS keeps a record from the first time this version runs. Alerts from before that are not available." : "This is what the sources reported, not a promise that nothing is happening."));
  }
  const pages = Math.ceil(shown.length / PAGE);
  f.page = Math.min(f.page, pages - 1);
  const turn = (d) => { f.page += d; draw(); el.phases.scrollIntoView({ block: "start" }); };
  patch(el.list,
    (el.cards = narrow()) ? h("ul", { class: "cards" }, shown.slice(f.page * PAGE, (f.page + 1) * PAGE).map(cardOf)) : table(shown.slice(f.page * PAGE, (f.page + 1) * PAGE)),
    h("div", { class: "pager" }, h("p", { class: "muted" }, `${num(f.page * PAGE + 1)} to ${num(Math.min(shown.length, (f.page + 1) * PAGE))} of ${num(shown.length)}`),
      pages > 1 && [h("button", { class: "btn", id: "page-back", disabled: f.page === 0, onclick: () => turn(-1) }, icon("arrow-left"), "Back"), h("button", { class: "btn", id: "page-next", disabled: f.page >= pages - 1, onclick: () => turn(1) }, "Next", icon("arrow-right"))]));
}
// Cards when the table would not fit: a small window, or large text.
const narrow = () => el.list.clientWidth < 45 * parseFloat(getComputedStyle(document.documentElement).fontSize);
const COLS = [["title", "Alert"], ["severity", "Level"], ["agency", "Issued by"], ["new", "Issued"], [null, "Updated"], ["end", "Status"]];
function table(rows) {
  const by = (k) => () => { set({ sort: k, down: f.sort === k && !f.down }); drawFilters(); };
  return h("table", { class: "alert-table" }, h("caption", { class: "sr" }, `Alerts, ${PHASES.find(([k]) => k === f.phase)[1].toLowerCase()}. Press a heading to sort.`),
    h("thead", {}, h("tr", {}, COLS.map(([k, t]) => h("th", { scope: "col", class: `c-${k ?? "upd"}`, "aria-sort": k ? (f.sort === k ? (f.down ? "descending" : "ascending") : "none") : null }, k ? h("button", { "data-key": `sort-${k}`, onclick: by(k) }, t, icon("chevron-down")) : t)))),
    h("tbody", { onkeydown: (e) => { const d = { ArrowDown: "nextElementSibling", ArrowUp: "previousElementSibling" }[e.key], row = d && e.target.closest("tr")?.[d]; if (row) { e.preventDefault(); row.querySelector("button").focus(); } } }, rows.map(rowOf)));
}
const title = (i) => h("button", { class: "alert", "data-id": i.id, onclick: (e) => { e.stopPropagation(); nav.openAlert(i.id); } }, i.title);
function rowOf(i) {
  return h("tr", { class: i.severity, onclick: () => { if (!String(getSelection())) nav.openAlert(i.id); } },
    h("th", { scope: "row" }, h("div", { class: "a-main" }, placard(i.disaster_type, i.severity), h("div", {}, title(i), h("small", {}, [HAZARDS[i.disaster_type], place(i)].join(" · "))))),
    h("td", {}, level(i.severity), h("small", {}, i.source_severity ? `Source: ${i.source_severity}` : "No source severity")),
    h("td", {}, agency(i), i.sources?.length > 1 && h("small", {}, `and ${i.sources.length - 1} more source${i.sources.length > 2 ? "s" : ""}`)),
    h("td", {}, whenShort(issued(i).at)), h("td", { class: "c-upd" }, whenShort(i.updated_timestamp)),
    h("td", { class: `phase-${phase(i)}` }, phaseText(i), i.expires && h("small", {}, phase(i) === "ended" ? "" : "ends ", whenShort(i.expires))));
}
function cardOf(i) {
  const t = issued(i);
  return h("li", {}, h("article", { class: `alert-card ${i.severity}`, onclick: () => nav.openAlert(i.id) }, placard(i.disaster_type, i.severity),
    h("div", {}, title(i), h("p", { class: "muted small" }, `${place(i)} · ${agency(i)}`),
      h("div", { class: "row" }, level(i.severity, true), h("span", { class: `tag phase-${phase(i)}` }, icon("clock"), phaseText(i))),
      h("p", { class: "muted small" }, `${t.label} `, whenShort(t.at), i.source_severity && ` · Source: ${i.source_severity}`))));
}

export default { mount, update(e) {
  if (e === "feed") { drawFilters(); draw(); loadPast(); } else if (e === "places" || e === "offline") { drawFilters(); draw(); }
} };
