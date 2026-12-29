import { h, icon, patch, num, placard, HAZARDS, SEVERITIES, glyphPath, svg, shortTime, toast } from "../ui.js";
import { api, state, saved, hasRead } from "../store.js";
import { nav } from "../nav.js";
import { phase, seg, inRegion, hazardName, level, alertLine, agency, byWorst, empty } from "../alerts.js";
import { selectedPlace, addPlace } from "../places.js";
import { countLevels } from "../charts.js";
import { countIn } from "../history.js";
import { LOOKS, loadIndia } from "../basemap.js";
import * as map from "../map.js";

let el = {}, region = "IN", radarTimer = null, radarTime = null, zonesFor = null, tab = "layers", only = false, text = "", states = null;
let f = { off: new Set(), hide: new Set(), soon: true }; // for this visit only, so nothing stays hidden unnoticed
const TABS = [["layers", "Layers"], ["list", "List"], ["time", "Time"]];

function mount(root) {
  region = saved.get("region", "IN");
  f = { off: new Set(), hide: new Set(), soon: true };
  tab = nav.isSmall() ? "list" : "layers"; only = false; text = "";
  stop();
  T.at = null;
  D.on = false; D.id = null;
  if (!states) loadIndia().then((d) => { if (d) { states = d.states; if (nav.view === "map" && el.body?.isConnected) drawBody(); } });
  const find = h("input", { type: "search", placeholder: "Go to a town", "aria-label": "Go to a town" });
  el = { slot: h("div", { class: "map-slot full" }), body: h("div", { class: "map-body", id: "map-body", role: "tabpanel", tabindex: "-1" }), stamp: h("p", { class: "stamp-past", role: "status", hidden: true }), time: h("section", { class: "time", "aria-label": "Look back in time" }) };
  el.card = h("section", { class: "demo-card", "aria-label": "Recorded alert", hidden: true });
  el.tabs = h("div", { class: "map-tabs", role: "tablist", "aria-label": "Map panel" });
  el.side = h("section", { class: `map-side${nav.isSmall() ? " shut" : ""}`, "aria-label": "Map panel" },
    h("div", { class: "map-find" }, h("form", { onsubmit: async (e) => {
      e.preventDefault();
      const name = find.value.trim();
      if (!name) return;
      try {
        const g = await api(`/geocode?q=${encodeURIComponent(name)}`);
        map.flyTo(g.lon, g.lat, 8);
        toast(`Showing ${name}${g.state ? `, ${g.state}` : ""}. Press to save it as a place.`, { onclick: () => addPlace({ name, lat: g.lat, lon: g.lon, state: g.state, country: g.country }) });
      } catch (err) { toast(err.message, { error: true }); }
    } }, h("label", { class: "field-icon" }, icon("search"), find))), el.tabs, el.body);
  root.append(h("h1", { class: "sr" }, "Disaster Map"), h("div", { class: "map-page" }, el.slot, el.stamp, el.side, el.card, el.time));
  // The search box follows the top of the page, so it never covers a notice that appears there.
  const page = root.parentElement, place = () => page.style.setProperty("--map-top", `${el.slot.getBoundingClientRect().top}px`);
  place();
  new ResizeObserver(place).observe(el.slot);
  drawTabs();
  const a = nav.params.a;
  map.mountMap(el.slot, { region: a ? null : region, padding: { top: 30, bottom: 90, left: nav.isSmall() ? 20 : 350, right: 60 } }).then(() => { if (a) map.fitSelected(); });
  zonesFor = null;
  draw();
}
function drawTabs() {
  const shut = el.side.classList.contains("shut");
  patch(el.tabs, TABS.filter(([k]) => k !== "time" || nav.isSmall()).map(([k, t]) => h("button", { role: "tab", "data-key": `tab-${k}`, "aria-controls": "map-body", "aria-selected": String(!shut && k === tab), onclick: () => {
    const small = nav.isSmall(), again = k === tab && !el.side.classList.contains("shut");
    tab = k;
    el.side.classList.toggle("shut", small && again); // pressing the open tab puts the sheet away
    el.side.parentElement.style.setProperty("--sheet", small && !again ? "min(62%,520px)" : "52px");
    drawTabs();
    draw();
  } }, t)));
}
const check = (label, on, onchange, extra, mark) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: on, "data-key": `c-${typeof label === "string" ? label : label.textContent}`, onchange: (e) => onchange(e.target.checked) }), mark, h("span", {}, label), extra !== undefined && h("b", {}, extra));

/** Alerts for the time shown: the live list, or what ADMS held at a past moment. */
function pool() {
  if (D.on) return D.data.alerts.filter((i) => inRegion(i, region));
  if (T.at === null) return state.incidents.filter((i) => inRegion(i, region) && phase(i) !== "ended");
  return (T.data?.incidents ?? []).filter((i) => inRegion(i, region) && +new Date(i.first_seen) <= T.at && +new Date(i.last_seen) >= T.at - 6 * 60000);
}
const soonAt = (i) => +new Date(i.timestamp) > (D.on ? +new Date(D.data.taken) : T.at ?? Date.now()) + 60000;
let shown = [];
function draw() {
  const all = pool();
  shown = all.filter((i) => !f.off.has(i.severity) && !f.hide.has(i.disaster_type) && (f.soon || !soonAt(i)));
  map.showIncidents(shown);
  drawBody(all);
  drawTime();
  if (!D.on && T.at === null && zonesFor !== state.updatedAt) {
    zonesFor = state.updatedAt;
    api("/zones").then((z) => map.setZones(z.features)).catch(() => { zonesFor = null; toast("Warning areas could not be loaded. Only the points are shown.", { error: true }); });
  }
}
function drawBody(all = pool()) {
  if (tab === "time" && nav.isSmall()) return patch(el.body, el.time);
  if (el.time.parentElement === el.body) el.side.after(el.time);
  tab === "list" ? drawList() : drawLayers(all);
}
function drawList() {
  if (el.body.contains(document.activeElement) && document.activeElement.type === "search") return patch(el.results, lines());
  const find = h("input", { type: "search", placeholder: "Search this list", "aria-label": "Search the alerts on the map", oninput: (e) => { text = e.target.value; patch(el.results, lines()); } });
  find.value = text;
  el.results = h("div", { class: "stack tight" });
  patch(el.body, h("label", { class: "field-icon" }, icon("search"), find), check("Only what the map shows now", only, (on) => { only = on; patch(el.results, lines()); }), el.results);
  patch(el.results, lines());
}
function lines() {
  const t = text.trim().toLowerCase(), list = shown.filter((i) => (!t || `${i.title} ${i.location} ${hazardName(i)}`.toLowerCase().includes(t)) && (!only || map.inView(i))).sort(byWorst);
  return [h("p", { class: "small muted", role: "status" }, `${num(list.length)} alert${list.length === 1 ? "" : "s"}`),
    list.length ? h("ul", { class: "map-list" }, list.slice(0, 80).map(D.on ? demoLine : alertLine)) : T.at === null && !D.on && !pool().length && !hasRead(region) ? empty("Not known", "The source has not answered, so ADMS cannot say whether there are alerts.") : empty("Nothing to list", "Show more levels or hazards under Layers, or choose World."), list.length > 80 && h("p", { class: "small muted" }, "The first 80 are listed. Search to find others.")];
}
function drawLayers(all) {
  const n = countLevels(all), lost = shown.filter((i) => i.geometry === "none").length, v = map.getView(), s = map.settings();
  const flip = (set, key, on) => { on ? set.delete(key) : set.add(key); draw(); };
  const kinds = [...new Set(all.map((i) => i.disaster_type))].sort((a, b) => HAZARDS[a].localeCompare(HAZARDS[b]));
  const part = (title, ...kids) => h("section", { class: "stack tight" }, h("h2", {}, title), ...kids.flat());
  patch(el.body,
    h("div", { class: "row spread" }, seg("Region", [["IN", "India"], ["ALL", "World"]], region, (r) => { region = r; saved.set("region", r); draw(); map.viewRegion(r); }),
      map.supported() && seg("Shape", [["3d", "3D"], ["2d", "2D"]], s.mode, (m) => map.setMode(m))),
    h("p", { class: "small muted", role: "status" }, T.at === null && !D.on && !all.length && !hasRead(region) ? "Not known. The source has not answered." : `${num(shown.length)} of ${num(all.length)} alerts shown.`, lost > 0 && [` ${num(lost)} ha${lost > 1 ? "ve" : "s"} no location and cannot be drawn. `, h("button", { class: "link", id: "map-lost", onclick: () => { tab = "list"; text = ""; drawTabs(); draw(); } }, "See the list")]),
    region === "IN" && states && h("label", { class: "stack tight" }, h("span", { class: "small muted" }, "Go to a state"), h("select", { id: "map-state", onchange: (e) => { const box = states[e.target.value]; if (box) map.viewBox(box, { maxZoom: 9 }); else map.viewRegion("IN"); } }, h("option", { value: "" }, "All of India"), Object.keys(states).map((n) => h("option", { value: n }, n)))),
    demoPart(part),
    map.supported() && part("Background", h("div", { class: "looks", role: "group", "aria-label": "Background" }, Object.entries(LOOKS).map(([k, [name, what]]) => h("button", { class: `look-${k}`, title: what, "data-key": `look-${k}`, "aria-pressed": String(!s.light && s.look === k), onclick: () => map.setLook({ look: k, light: false }) }, name))),
      h("p", { class: "small muted" }, s.light ? "Low-data picture: no borders or names, and nothing is downloaded." : LOOKS[s.look][1]),
      check("Low-data map", s.light, (on) => map.setLook({ light: on }))),
    part("Level", h("div", { class: "checks" }, SEVERITIES.map((x) => check(level(x), !f.off.has(x), (on) => flip(f.off, x, on), num(n[x]))))),
    part("Hazard", h("div", { class: "checks" }, kinds.length ? kinds.map((k) => check(HAZARDS[k], !f.hide.has(k), (on) => flip(f.hide, k, on), num(all.filter((i) => i.disaster_type === k).length), h("span", { class: "glyph" }, svg(glyphPath(k))))) : h("p", { class: "muted small" }, "No alerts to filter."))),
    part("Layers", h("div", { class: "checks" },
      check("Source-issued areas", v.official, (on) => { map.setView({ official: on }); draw(); }), check("ADMS-estimated areas", v.estimate, (on) => { map.setView({ estimate: on }); draw(); }), check("Point events", v.point, (on) => { map.setView({ point: on }); draw(); }),
      check("Scheduled warnings", f.soon, (on) => { f.soon = on; draw(); }),
      selectedPlace() && check(`My place: ${selectedPlace().name}`, v.home, (on) => { map.setView({ home: on }); draw(); }),
      map.supported() && check(radarTime ? `Rain radar, picture from ${shortTime(radarTime)}` : "Rain radar", !!radarTime, setRadar))),
    part("How to read this map", h("ul", { class: "keys" },
      [["k-official", "Solid area", "drawn by the agency"], ["k-estimate", "Dashed and hatched", "estimated by ADMS"], ["k-point", "Round marker", "a point only, no area given"], ["k-square", "Square marker", "centre of a stated area"], ["k-home", "Blue dot", "your selected place"]].map(([c, b, t]) => h("li", {}, h("i", { class: c }), h("span", {}, h("b", {}, b), `: ${t}`)))),
      h("p", { class: "small muted" }, "A second ring marks the severe level. Areas can miss places that are covered. Borders come from OpenStreetMap, and the bright outline of India from Natural Earth's Indian version. Neither is the Government of India's official boundary. Dotted borders are disputed. The light on the globe is for depth only and does not show day or night.")));
}
async function setRadar(on) {
  clearInterval(radarTimer);
  try {
    radarTime = await map.toggleRadar(on);
    if (radarTime) radarTimer = setInterval(() => setRadar(true), 600000);
  } catch { radarTime = null; toast("The rain radar is not available right now.", { error: true }); }
  if (nav.view === "map") draw();
}

/* Demonstration. Real alerts from one recorded moment, never mixed with live ones. */
const D = { on: false, data: null, id: null, estimate: false };
const when = () => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(D.data.taken));
const TOUR = [
  ["Earthquakes worldwide", () => { onlyKinds("earthquake"); map.viewRegion("ALL"); }],
  ["Many warnings, northern India", () => { onlyKinds(); map.viewBox([73.5, 27.5, 81, 36.5]); }],
  ["Flood warning area", () => show((i) => i.disaster_type === "flood" && i.geometry === "official")],
  ["Avalanche warning area", () => show((i) => i.id === D.data.example.id)],
  ["The same, if only estimated", () => show((i) => i.id === D.data.example.id, true)],
  ["A point with no area", () => show((i) => i.disaster_type === "cyclone")],
];
function onlyKinds(kind) { pickDemo(null); f.hide = new Set(kind ? D.data.alerts.map((i) => i.disaster_type).filter((k) => k !== kind) : []); region = "ALL"; draw(); }
function show(test, estimate = false) { f.hide = new Set(); region = "ALL"; draw(); const i = D.data.alerts.find(test); if (i) pickDemo(i.id, estimate); }
function pickDemo(id, estimate = false) {
  Object.assign(D, { id, estimate });
  map.markSelected(id);
  const i = D.data.alerts.find((x) => x.id === id), z = D.data.zones.find((x) => x.properties.id === id);
  if (i) { map.setAreas(estimate ? [{ geometry: D.data.example.estimate, official: false }] : z ? [{ geometry: z.geometry, official: z.properties.official }] : [], i.severity); drawCard(); map.fitSelected(el.card.offsetHeight - 40); }
  else drawCard();
}
function drawCard() {
  const i = D.on && D.data.alerts.find((x) => x.id === D.id);
  el.card.hidden = !i;
  if (!i) return;
  const area = D.estimate ? "Example of an estimate. The agency did draw the real area. This is what ADMS would show if it had given only a size."
    : { official: "Area drawn by the agency.", estimate: "Area estimated by ADMS from the size stated.", point: "The source gave a point only, so no area is drawn." }[i.geometry];
  patch(el.card, h("div", { class: "row spread" }, h("span", { class: "tag" }, "Recorded, not live"), h("button", { class: "icon-btn", "aria-label": "Close", onclick: () => pickDemo(null) }, icon("x"))),
    h("h2", {}, i.title), h("p", {}, level(i.severity)), h("p", { class: "small" }, `${agency(i)}${i.source_severity ? `. Its own level: ${i.source_severity}` : ""}`), h("p", { class: "small muted" }, `${area} Recorded ${when()}.`));
}
const demoLine = (i) => h("li", {}, h("button", { class: "line", "data-id": i.id, onclick: () => pickDemo(i.id) }, placard(i.disaster_type, i.severity), h("span", { class: "line-main" }, h("b", {}, i.title), h("span", { class: "muted" }, `Recorded · ${agency(i)}`))));
async function demo(on) {
  stop();
  try { if (on) D.data ??= await fetch("/web/demo.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }); } catch { return toast("The demonstration record could not be opened.", { error: true }); }
  if (nav.view !== "map") return;
  nav.closeAlert();
  D.on = on; D.id = null;
  T.at = null; f.hide = new Set();
  map.markSelected(null);
  map.setDemo(on ? { select: (id) => pickDemo(id), zones: D.data.zones } : null);
  if (!on) { region = saved.get("region", "IN"); zonesFor = null; }
  drawCard();
  draw();
  map.viewRegion(region);
}
const demoPart = (part) => part("Demonstration", D.on
  ? [h("p", { class: "small muted" }, `These are real alerts ADMS held on ${when()}. They are out of date. Do not act on them.`), h("div", { class: "tour" }, TOUR.map(([t, go]) => h("button", { class: "btn small-btn", "data-key": `tour-${t}`, onclick: go }, t))), h("button", { class: "btn primary", id: "demo-off", onclick: () => demo(false) }, "Back to live alerts")]
  : [h("p", { class: "small muted" }, "See how the map shows earthquakes, floods and avalanches, using a dated record of real alerts."), h("button", { class: "btn small-btn", id: "demo-on", onclick: () => demo(true) }, icon("play"), "Open the demonstration")]);

/* Looking back. Shows what ADMS held at each moment, and only that. */
const MIN = 60000;
const RANGES = { 1: ["Last hour", 5 * MIN], 6: ["Last 6 hours", 15 * MIN], 24: ["Last 24 hours", 60 * MIN], 168: ["Last 7 days", 360 * MIN], own: ["Choose dates", 0] };
const T = { at: null, range: "24", from: 0, to: 0, step: 60 * MIN, data: null, timer: null, speed: 1, own: null };
const full = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
function stop() { clearInterval(T.timer); T.timer = null; }
function frame() {
  if (T.range === "own" && T.own) { [T.from, T.to] = T.own; T.step = Math.max(30 * MIN, Math.ceil((T.to - T.from) / 60 / (30 * MIN)) * 30 * MIN); } else { T.to = Date.now(); T.from = T.to - (+T.range || 24) * 60 * MIN; T.step = RANGES[T.range]?.[1] || 60 * MIN; }
}
async function begin(at) {
  frame();
  const days = Math.min(365, Math.ceil((Date.now() - T.from) / 864e5) + 1);
  if (!T.data || T.data.days < days) {
    try { T.data = await api(`/history?days=${days}`); } catch (e) { toast(e.message, { error: true }); return false; }
  }
  T.at = Math.max(T.from, Math.min(T.to, at ?? T.from));
  return true;
}
function live() { stop(); T.at = null; T.data = null; zonesFor = null; draw(); }
const read = (at, n) => { const from = Math.floor(at / 36e5) * 36e5; return countIn(T.data?.checks ?? [], { from: from + 36e5 - 1, to: from + 36e5 }, n, { region }) !== null; };
function go(at) {
  if (at >= T.to) { stop(); at = T.to; }
  T.at = Math.max(T.from, at);
  draw();
}
async function play() {
  if (T.timer) { stop(); return drawTime(); }
  if (T.at === null || T.at >= T.to) { if (!(await begin())) return; }
  T.timer = setInterval(() => (nav.view === "map" && !document.hidden ? go(T.at + T.step) : stop()), 1100 / T.speed);
  draw();
}
const step = (d) => async () => { stop(); if (T.at === null) { if (!(await begin(Date.now() - RANGES[T.range][1]))) return; draw(); } else go(T.at + d * T.step); };
function drawTime() {
  const past = T.at !== null;
  el.time.hidden = D.on;
  if (!past) frame();
  el.time.classList.toggle("past", past);
  const gap = past && !read(T.at, pool().length);
  el.stamp.hidden = !past && !D.on;
  el.stamp.textContent = D.on ? `Demonstration. Recorded ${when()}. Not live.` : past ? `Historical: ${full.format(new Date(T.at))}` : "";
  const b = (id, ic, label, onclick) => h("button", { class: "icon-btn", id: `t-${id}`, "aria-label": label, title: label, onclick }, icon(ic));
  const n = Math.max(1, Math.round((T.to - T.from) / T.step)), marks = past && T.data ? Array.from({ length: n }, (_, k) => { const at = T.from + (k + 0.5) * T.step; const n = T.data.incidents.filter((i) => inRegion(i, region) && +new Date(i.first_seen) <= at && +new Date(i.last_seen) >= at - 6 * MIN).length; return { at, n: read(at, n) ? n : null }; }) : [];
  const top = Math.max(1, ...marks.map((m) => m.n ?? 0));
  const slider = past && h("input", { type: "range", id: "t-range", "aria-label": "Moment shown", "aria-valuetext": full.format(new Date(T.at)), min: String(T.from), max: String(T.to), step: String(T.step), value: String(T.at), oninput: (e) => { stop(); go(+e.target.value); } });
  const day = (ms) => new Date(ms - new Date().getTimezoneOffset() * MIN).toISOString().slice(0, 10);
  const own = !past && T.range === "own" && h("form", { class: "time-row", onsubmit: async (e) => {
    e.preventDefault();
    const [a, z] = [...e.target.querySelectorAll("input")].map((i) => i.value);
    const from = +new Date(`${a}T00:00:00`), to = Math.min(Date.now(), +new Date(`${z}T23:59:59`));
    if (!(from < to)) return toast("Choose a first day that is before the last day.", { error: true });
    T.own = [from, to];
    if (await begin()) draw();
  } }, h("label", { class: "inline" }, "From", h("input", { type: "date", required: true, max: day(Date.now()), value: day(Date.now() - 2 * 864e5) })), h("label", { class: "inline" }, "to", h("input", { type: "date", required: true, max: day(Date.now()), value: day(Date.now()) })), h("button", { class: "btn small-btn" }, "Show"));
  patch(el.time,
    h("div", { class: "time-row" },
      h("p", { role: "status" }, past ? [h("b", {}, "Historical. "), gap ? "ADMS was not reading then, so there is no data." : `${num(shown.length)} alerts held by ADMS`] : state.updatedAt ? `${state.offline ? "Saved copy" : "Alerts"} as of ${shortTime(state.updatedAt)}` : "Waiting for data"),
      h("select", { id: "t-pick", "aria-label": "Period to look back over", onchange: (e) => { stop(); T.range = e.target.value; T.at = null; T.data = null; draw(); } }, Object.entries(RANGES).map(([k, [t]]) => h("option", { value: k, selected: k === T.range }, t))),
      b("back", "skip-back", "Earlier", step(-1)), b("play", T.timer ? "pause" : "play", T.timer ? "Pause" : "Play", play), b("next", "skip-forward", "Later", step(1)),
      past && h("select", { id: "t-speed", "aria-label": "Speed", onchange: (e) => { T.speed = +e.target.value; if (T.timer) { stop(); play(); } } }, [1, 2, 4].map((x) => h("option", { value: String(x), selected: x === T.speed }, `${x}×`))),
      past && h("button", { class: "btn small-btn", id: "t-live", onclick: live }, "Back to live")),
    own, past && h("div", { class: "time-track", "aria-hidden": "true" }, marks.map((m) => h("i", { class: `${m.n === null ? "gap" : ""} ${Math.abs(m.at - T.at) <= T.step / 2 ? "on" : ""}`, style: `height:${m.n === null ? 100 : Math.max(6, (m.n / top) * 100)}%` }))), slider,
    past && h("p", { class: "small muted" }, "Steps through ADMS's own record. Nothing is filled in between checks, and hatched stretches have no data. Drawn areas are the latest known."));
  if (past) { const s = el.time.querySelector("#t-range"); if (s) s.value = String(T.at); }
}

export default { mount, update: (e) => {
  if (["feed", "places", "offline"].includes(e) && T.at === null && !D.on) draw();
  if (e === "looks") drawBody();
  if (e === "moved") {
    const pick = el.body?.querySelector("#map-state"), box = states?.[pick?.value];
    if (box && !map.inView({ lon: (box[0] + box[2]) / 2, lat: (box[1] + box[3]) / 2 })) pick.value = "";
  }
  if (e === "moved" && tab === "list" && only && el.results?.isConnected) patch(el.results, lines());
} };
