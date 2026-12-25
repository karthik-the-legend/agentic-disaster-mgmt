import { h, icon, placard, SEVERITIES, HAZARDS, sourceName, cap, ago, timing, isLater, shortTime, clock, num, toast } from "./ui.js";
import { LEVELS } from "./guidance.js";
import { api, state, saved, on, loadFeed, loadSystem, connect, distanceKm } from "./store.js";
import * as map from "./map.js";
import { openDetail, closeDetail, setOnClose, setOnShowMap, detailId } from "./detail.js";

const $ = (id) => document.getElementById(id);
const panel = $("panel");
const small = matchMedia("(max-width:860px)");
const PAGE = 60;

let tab = "live";
let shown = PAGE;
const filters = { region: "IN", hazard: "", text: "", off: [], sort: "severity", ...saved.get("filters", {}), text: "" };
const RANK = Object.fromEntries(SEVERITIES.map((s, i) => [s, 4 - i]));

/* ── Theme ── */
const systemDark = matchMedia("(prefers-color-scheme:dark)");
function applyTheme(redraw) {
  const chosen = document.documentElement.dataset.theme;
  const dark = chosen ? chosen === "dark" : systemDark.matches;
  document.documentElement.toggleAttribute("data-dark", dark);
  $("theme").replaceChildren(icon(dark ? "sun" : "moon"));
  if (redraw) map.restyleMap();
}
$("theme").onclick = () => {
  const next = document.documentElement.hasAttribute("data-dark") ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("adms.theme", next);
  applyTheme(true);
};
systemDark.addEventListener("change", () => { if (!document.documentElement.dataset.theme) applyTheme(true); });

/* ── Selection and tabs ── */
function select(id, view) {
  if (location.hash.slice(1) !== encodeURIComponent(id)) history.replaceState(null, "", `#${encodeURIComponent(id)}`);
  const item = state.byId.get(id);
  if (item?.lat != null) map.flyTo(item.lon, item.lat, 5);
  map.markSelected(id);
  openDetail(id, view ?? (tab === "review" ? "response" : "alert"));
  $("back-to-alert").hidden = true;
  map.resizeMap();
  markCurrent();
  if (small.matches) $("detail").focus();
}
function deselect() {
  $("back-to-alert").hidden = true;
  const last = detailId();
  history.replaceState(null, "", location.pathname);
  closeDetail();
  map.markSelected(null);
  map.resizeMap();
  markCurrent();
  panel.querySelector(`[data-id="${CSS.escape(last ?? "")}"]`)?.focus();
}
setOnClose(deselect);

/* On a phone the alert covers the map, so it can be folded away and back. */
function peek(on) {
  $("detail").classList.toggle("peek", on);
  $("back-to-alert").hidden = !on;
  document.body.dataset.tab = on ? "map" : tab;
  if (on) { map.resizeMap(); $("back-to-alert").focus(); } else $("detail").focus();
}
$("back-to-alert").append(icon("arrow-left"), "Back to the alert");
$("back-to-alert").onclick = () => peek(false);
setOnShowMap(() => peek(true));

function markCurrent() {
  for (const el of panel.querySelectorAll(".item")) el.setAttribute("aria-current", String(el.dataset.id === detailId()));
}

function go(next) {
  tab = next;
  shown = PAGE;
  document.body.dataset.tab = tab;
  for (const b of document.querySelectorAll("[data-go]")) {
    if (b.dataset.go === tab) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  if (small.matches && detailId()) deselect();
  panel.scrollTop = 0;
  if (tab === "map") map.resizeMap(); else renderPanel();
}
document.querySelectorAll("[data-go]").forEach((b) => { b.onclick = () => go(b.dataset.go); });
small.addEventListener("change", () => { if (!small.matches && tab === "map") go("live"); });

/* ── Live list ── */
const home = () => watches()[0];
const fromHome = (i) => { const p = home(); return p && i.lat != null ? distanceKm(p.lat, p.lon, i.lat, i.lon) : null; };
const SORTS = {
  severity: null, // the server's own order
  near: (a, b) => (fromHome(a) ?? 1e9) - (fromHome(b) ?? 1e9),
  new: (a, b) => new Date(b.updated_timestamp ?? b.timestamp) - new Date(a.updated_timestamp ?? a.timestamp),
};
const inRegion = (i) => filters.region !== "IN" || i.country_code === "IN" || i.source === "manual";
function matches(i) {
  if (!inRegion(i)) return false;
  if (filters.hazard && i.disaster_type !== filters.hazard) return false;
  const t = filters.text.toLowerCase();
  return !t || `${i.title} ${i.location}`.toLowerCase().includes(t);
}

function itemRow(i, stateText) {
  const away = fromHome(i);
  const covers = near?.some((r) => r.inside && r.id === i.id);
  return h("button", { class: "item", "data-id": i.id, "aria-current": String(i.id === detailId()), onclick: () => select(i.id) },
    placard(i.disaster_type, i.severity),
    h("span", { class: "body" },
      h("strong", {}, i.title),
      h("span", { class: "meta" }, h("span", { class: `sev ${i.severity}` }, cap(i.severity)), ` · ${timing(i)}`, away !== null && away < 1000 && ` · ${num(Math.round(away))} km away`),
      h("span", { class: "meta" }, `${sourceName(i.source)}${i.sources?.length > 1 ? ` and ${i.sources.length - 1} more` : ""}`),
      covers && h("span", { class: "covers" }, icon("map-pin"), `May cover ${home()?.name}`),
      stateText && h("span", { class: "state" }, stateText)));
}
const progressText = (i) =>
  i.running ? "Agents at work" : i.review_status === "APPROVED" ? "Drafts approved" : i.review_status === "REJECTED" ? "Drafts rejected" : i.analysed ? "Drafts waiting for review" : null;

function liveView() {
  const setFilter = (patch) => {
    Object.assign(filters, patch);
    saved.set("filters", { region: filters.region, hazard: filters.hazard, off: filters.off, sort: filters.sort });
    shown = PAGE;
    updateLive();
  };
  const hazards = [...new Set(state.incidents.map((i) => i.disaster_type))].sort();
  const search = h("input", { id: "search", type: "search", placeholder: "Search place or event", "aria-label": "Search incidents", class: "grow", oninput: (e) => setFilter({ text: e.target.value }) });
  search.value = filters.text;
  const sort = h("select", { id: "sort", "aria-label": "Sort by", onchange: (e) => setFilter({ sort: e.target.value }) },
    [["severity", "Most severe first"], ["near", home() ? `Nearest to ${home().name}` : "Nearest to my place"], ["new", "Newest first"]].map(([k, l]) => h("option", { value: k, selected: k === filters.sort, disabled: k === "near" && !home() }, l)));
  return [
    h("div", { id: "area" }, areaCard()),
    h("div", { class: "panel-head" },
      h("h1", {}, "All alerts"),
      h("div", { class: "seg", role: "group", "aria-label": "Region" }, [["IN", "India"], ["ALL", "World"]].map(([k, label]) =>
        h("button", { "data-region": k, onclick: () => { setFilter({ region: k }); map.viewRegion(k); } }, label))),
      h("div", { class: "sev-filter", id: "sev-filter", role: "group", "aria-label": "Show severity" }, SEVERITIES.map((s) =>
        h("button", { class: s, "data-sev": s, onclick: () => setFilter({ off: filters.off.includes(s) ? filters.off.filter((x) => x !== s) : [...filters.off, s] }) }, h("b", {}, "0"), cap(s)))),
      search,
      h("div", { class: "row two" }, sort,
        h("select", { id: "hazard", "aria-label": "Hazard type", onchange: (e) => setFilter({ hazard: e.target.value }) },
          h("option", { value: "" }, "All hazards"), hazards.map((k) => h("option", { value: k, selected: k === filters.hazard }, HAZARDS[k] ?? k))))),
    h("div", { id: "list" }),
  ];
}

function updateLive() {
  const candidates = state.incidents.filter(matches);
  let visible = candidates.filter((i) => !filters.off.includes(i.severity));
  if (SORTS[filters.sort]) visible = visible.sort(SORTS[filters.sort]);
  // What applies now comes before what is only forecast.
  visible = [...visible.filter((i) => !isLater(i)), ...visible.filter(isLater)];
  const later = visible.findIndex(isLater);
  map.showIncidents(visible);
  if (tab !== "live" || !$("list")) return;
  for (const b of panel.querySelectorAll("[data-region]")) b.setAttribute("aria-pressed", String(b.dataset.region === filters.region));
  for (const b of $("sev-filter").children) {
    const s = b.dataset.sev;
    b.setAttribute("aria-pressed", String(!filters.off.includes(s)));
    b.firstChild.textContent = num(candidates.filter((i) => i.severity === s).length);
  }
  const focused = document.activeElement?.dataset?.id;
  $("list").replaceChildren(...(visible.length
    ? [...visible.slice(0, shown).flatMap((i, n) => [
      n === 0 && later !== 0 && h("h2", { class: "group" }, `In force now (${num(later < 0 ? visible.length : later)})`),
      n === later && h("h2", { class: "group" }, `Starting later (${num(visible.length - later)})`),
      itemRow(i, progressText(i))]),
      visible.length > shown && h("div", { class: "more" }, h("button", { class: "btn", onclick: () => { shown += PAGE; updateLive(); } }, `Show more (${num(visible.length - shown)} left)`))].filter(Boolean)
    : [emptyLive()]));
  if (focused) panel.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus();
}

function emptyLive() {
  if (!state.updatedAt && !state.incidents.length) {
    return h("div", { class: "empty" }, h("h2", {}, "Getting the first alerts"), h("p", {}, "The sources are being checked now. This takes up to a minute after the server starts."));
  }
  const filtered = filters.text || filters.hazard || filters.off.length;
  return h("div", { class: "empty" },
    h("h2", {}, filtered ? "Nothing matches these filters" : "No current alerts for India"),
    h("p", {}, filtered ? "Clear them to see every incident in this region." : "The sources report nothing in force right now. Check the System tab to confirm they are all reachable."),
    filtered
      ? h("button", { class: "btn", onclick: () => { Object.assign(filters, { text: "", hazard: "", off: [] }); saved.set("filters", filters); renderPanel(); } }, "Clear filters")
      : h("button", { class: "btn", onclick: () => { filters.region = "ALL"; saved.set("filters", filters); updateLive(); map.viewRegion("ALL"); } }, "Show the world"));
}

/* ── My area: the first question people bring to a warning app ── */
let near = null; // rows from /near for the first saved place, or null if unknown
async function loadNear() {
  const p = home();
  map.setHome(p);
  if (p) {
    // Two decimals (about 1 km) is enough, and keeps the exact spot off the wire.
    try { near = (await api(`/near?lat=${p.lat.toFixed(2)}&lon=${p.lon.toFixed(2)}`)).incidents; } catch { near = null; }
  } else near = null;
  $("area")?.replaceChildren(areaCard());
  if (tab === "live") updateLive();
}

function areaCard() {
  const p = home();
  if (!p) return placeForm({ title: "Is your area affected?", hint: "Enter your town or district. Your place is saved only in this browser.", submit: "Check" });
  const find = (rows) => rows.map((r) => ({ ...r, item: state.byId.get(r.id) })).filter((r) => r.item);
  const rows = near && find(near);
  const change = h("button", { class: "link", onclick: () => go("watch") }, "Change place");
  if (!rows) return h("section", { class: "area" }, h("h2", {}, p.name), h("p", {}, state.updatedAt ? "This place could not be checked just now." : "Checking for warnings."), change);
  const inside = rows.filter((r) => r.inside)
    .sort((a, b) => RANK[b.item.severity] - RANK[a.item.severity] || new Date(a.item.timestamp) - new Date(b.item.timestamp));
  // The worst warning sets the colour, even when a milder one is already in
  // force: a red warning for tonight must not hide behind today's yellow.
  const top = inside[0]?.item;
  const sachet = state.system?.sources.find((s) => s.id === "sachet");
  const gap = sachet?.ok !== true && h("p", { class: "small" }, "NDMA's warnings have not been read just now, so one could be missing. Check sachet.ndma.gov.in.");
  if (!top) {
    const next = rows.find((r) => !r.inside);
    return h("section", { class: "area" },
      h("p", { class: "area-place" }, icon("map-pin"), p.name),
      h("h2", {}, gap ? "Not fully checked" : "No warning found here"),
      next && h("p", { class: "small" }, "Nearest: ", h("button", { class: "link", onclick: () => select(next.id) }, next.item.title), `, ${num(next.distance_km)} km away.`),
      gap, h("p", { class: "small muted" }, "Not a guarantee of safety. Follow your district's instructions."), change);
  }
  return h("section", { class: `area on ${top.severity}` },
    h("p", { class: "area-place" }, icon("map-pin"), p.name),
    h("h2", {}, isLater(top) ? `${LEVELS[top.severity].colour} warning from ${shortTime(top.timestamp)}` : LEVELS[top.severity].act),
    h("p", { class: "small" }, inside.length === 1 ? "1 warning may cover this place." : `${inside.length} warnings may cover this place.`),
    h("ul", { class: "area-list" }, inside.slice(0, 3).map((r) => h("li", {}, h("button", { onclick: () => select(r.id) }, h("b", {}, r.item.title), h("span", {}, `${LEVELS[r.item.severity].colour}, ${timing(r.item)}`))))),
    inside.length > 3 && h("p", { class: "small" }, `And ${inside.length - 3} more, marked in the list below.`),
    !inside.some((r) => r.official) && h("p", { class: "small" }, "Warning areas here are estimates. Check with your district."),
    gap, change);
}

function addPlace(w) {
  if (watches().some((x) => distanceKm(x.lat, x.lon, w.lat, w.lon) < 1)) return toast(`${w.name} is already saved`);
  saved.set("watches", [...watches(), w]);
  map.flyTo(w.lon, w.lat, 6);
  renderPanel();
  loadNear();
}

function placeForm({ title, hint, submit, extra, options = () => ({ km: 100, min: "medium" }) }) {
  const place = h("input", { id: "w-place", placeholder: "Town or district", required: true, "aria-label": "Town or district", autocomplete: "address-level2" });
  return h("form", { class: "area", onsubmit: async (e) => {
    e.preventDefault();
    try { const g = await api(`/geocode?q=${encodeURIComponent(place.value)}`); addPlace({ name: place.value.trim(), lat: g.lat, lon: g.lon, ...options() }); } catch (err) { toast(err.message, { error: true }); }
  } },
    h("h2", {}, title), hint && h("p", { class: "small muted" }, hint),
    h("div", { class: "row nowrap" }, place, h("button", { class: "btn primary" }, submit)), extra,
    h("button", { class: "btn", type: "button", onclick: () => {
      if (!navigator.geolocation) return toast("This browser cannot share a location. Type a place name instead.", { error: true });
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => addPlace({ name: "My location", lat: coords.latitude, lon: coords.longitude, ...options() }),
        () => toast("Your location is not available. Type a place name instead.", { error: true }));
    } }, icon("locate-fixed"), "Use my location"));
}

/* ── Review ── */
let records = [];
async function loadRecords() {
  try {
    records = (await api("/incidents?limit=200")).incidents.map((r) => ({ ...r, severity: r.final_severity ?? r.severity }));
  } catch { return; }
  const waiting = records.filter((r) => !r.review_status).length;
  $("review-count").textContent = waiting;
  $("review-count").hidden = !waiting;
  if (tab === "review") renderPanel();
}
function reviewView() {
  const waiting = records.filter((r) => !r.review_status).sort((a, b) => RANK[b.severity] - RANK[a.severity]);
  const decided = records.filter((r) => r.review_status);
  return [
    h("div", { class: "panel-head" }, h("h1", {}, "Review"), h("p", { class: "muted" }, "Drafts the agents have written. Each one needs a person's decision.")),
    waiting.length
      ? waiting.map((r) => itemRow(r, r.review_reasons.length ? `${r.review_reasons.length} point${r.review_reasons.length > 1 ? "s" : ""} to check` : "No flags raised"))
      : h("div", { class: "empty" }, h("h2", {}, "Nothing waiting"), h("p", {}, "Open an incident on the Alerts tab, choose Response plan, then Analyse. Its drafts will appear here.")),
    decided.length > 0 && h("div", { class: "block" }, h("h2", {}, "Decided")),
    decided.map((r) => itemRow(r, r.review_status === "APPROVED" ? "Approved" : "Rejected")),
  ];
}

/* ── Watch areas ── */
const watches = () => saved.get("watches", []);
const watchHits = (w, list = state.incidents) => list.filter((i) =>
  i.lat !== null && RANK[i.severity] >= RANK[w.min] && distanceKm(w.lat, w.lon, i.lat, i.lon) <= w.km);

function watchView() {
  const km = h("select", { id: "w-km" }, [25, 50, 100, 250, 500].map((v) => h("option", { value: String(v), selected: v === 100 }, `${v} km`)));
  const min = h("select", { id: "w-min" }, [["low", "Any severity"], ["medium", "Medium and above"], ["high", "High and above"], ["critical", "Critical only"]].map(([v, l]) => h("option", { value: v, selected: v === "medium" }, l)));
  const permission = "Notification" in window ? Notification.permission : "unsupported";
  return [
    h("div", { class: "panel-head" }, h("h1", {}, "My places"), h("p", { class: "muted" }, "Home, family, a project site. You are told when a new alert appears near one. The first place is the one checked on the Alerts tab.")),
    watches().map((w, n) => {
      const hits = watchHits(w);
      return h("div", { class: "block" },
        h("div", { class: "row" }, h("h2", { class: "grow" }, w.name),
          n > 0 && h("button", { class: "btn", "aria-label": `Put ${w.name} first`, onclick: () => { saved.set("watches", [w, ...watches().filter((_, i) => i !== n)]); renderPanel(); loadNear(); } }, "Put first"),
          h("button", { class: "btn", "aria-label": `Remove ${w.name}`, onclick: () => { saved.set("watches", watches().filter((_, i) => i !== n)); renderPanel(); loadNear(); } }, "Remove")),
        h("p", { class: "muted small" }, `Within ${w.km} km, ${w.min === "low" ? "any severity" : `${w.min} or worse`}`),
        hits.length ? hits.slice(0, 5).map((i) => itemRow(i)) : h("p", {}, "Nothing nearby right now."),
        hits.length > 5 && h("p", { class: "small muted" }, `And ${hits.length - 5} more on the map.`));
    }),
    placeForm({
      title: "Add a place", submit: "Add", options: () => ({ km: +km.value, min: min.value }),
      extra: h("div", { class: "row two" }, h("label", {}, "Tell me within", km), h("label", {}, "Severity", min)),
    }),
    h("div", { class: "block" }, h("h2", {}, "Notifications"),
      permission === "granted" ? h("p", {}, "On. They arrive while ADMS is open, including in the background.")
        : permission === "default" ? [h("p", {}, "Turn them on to be told while ADMS is open in the background."), h("div", {}, h("button", { class: "btn", onclick: () => Notification.requestPermission().then(renderPanel) }, "Turn on notifications"))]
          : h("p", {}, "Blocked for this site. Allow notifications in your browser's site settings to use them."),
      h("p", { class: "small muted" }, "Places are stored only in this browser. For official warnings on your phone, use NDMA's SACHET app.")),
  ];
}

on("added", (ids) => {
  const fresh = ids.map((id) => state.byId.get(id)).filter(Boolean);
  const hits = new Map();
  for (const w of watches()) for (const i of watchHits(w, fresh)) hits.set(i.id, [i, w]);
  for (const [i, w] of [...hits.values()].slice(0, 4)) {
    toast(`${cap(i.severity)} near ${w.name}: ${i.title}`, { onclick: () => select(i.id) });
    if ("Notification" in window && Notification.permission === "granted") {
      navigator.serviceWorker?.ready.then((r) => r.showNotification(`${cap(i.severity)} near ${w.name}`, { body: i.title, tag: i.id, icon: "/web/icons/icon-192.png", data: { id: encodeURIComponent(i.id) } }));
    }
  }
});

/* ── System ── */
let installPrompt = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; if (tab === "system") renderPanel(); });

function systemView() {
  const s = state.system;
  const log = h("ul", { class: "log" }, h("li", { class: "muted" }, "Loading"));
  api("/audit?limit=40").then(({ entries }) => log.replaceChildren(...(entries.length
    ? entries.map((e) => h("li", {}, h("b", {}, e.actor), ` ${e.action} `, e.incident_id ? h("a", { href: `#${encodeURIComponent(e.incident_id)}` }, e.detail || e.incident_id) : e.detail, h("div", { class: "small muted" }, clock(e.at))))
    : [h("li", { class: "muted" }, "Nothing yet. Analyses, reports and review decisions are recorded here.")]))).catch(() => log.replaceChildren(h("li", { class: "muted" }, "The log could not be loaded.")));
  const refresh = h("button", { class: "btn", onclick: async () => {
    refresh.disabled = true; refresh.textContent = "Checking sources";
    try { const r = await api("/feed/refresh", { method: "POST" }); toast(`Sources checked. ${r.added} new, ${r.removed} ended.`); } catch (e) { toast(e.message, { error: true }); }
    refresh.disabled = false; refresh.textContent = "Check now";
  } }, "Check now");
  const key = h("input", { type: "password", id: "api-key", autocomplete: "off" });
  return [
    h("div", { class: "panel-head" }, h("h1", {}, "System")),
    h("div", { class: "block" }, h("div", { class: "row" }, h("h2", { class: "grow" }, "Sources"), refresh),
      s ? s.sources.map((x) => h("div", { class: "source" },
        h("i", { class: `dot ${x.ok ? "ok" : x.ok === false ? "bad" : ""}` }), h("a", { href: x.url, target: "_blank", rel: "noopener" }, x.name), h("b", {}, x.ok === false && !x.count ? "Down" : num(x.count)),
        h("p", { class: "small muted" }, x.covers), h("p", { class: "small" }, x.ok === null ? "Not checked yet" : x.ok ? `Checked ${ago(x.last_success)}` : `${x.note}. ${x.last_success ? `Last worked ${ago(x.last_success)}` : "Has not worked since the server started"}`, x.ok && x.note ? `. ${x.note}` : "")))
        : h("p", { class: "muted" }, "Source status is not available."),
      s && h("p", { class: "small muted" }, `Checked automatically every ${Math.round(s.interval_s / 60)} minutes.`)),
    h("div", { class: "block" }, h("h2", {}, "AI agents"), h("p", {}, s?.ai_configured ? "Ready. They run only when you ask for an analysis." : "No key set. Add GROQ_API_KEY to the .env file and restart to turn them on. Everything else works without it.")),
    s?.auth_required && h("form", { class: "block", onsubmit: (e) => { e.preventDefault(); sessionStorage.setItem("adms.key", key.value); key.value = ""; toast("Access key saved for this session"); } },
      h("h2", {}, "Access key"), h("label", {}, "Needed to analyse, report and review", key), h("div", {}, h("button", { class: "btn" }, "Save key"))),
    installPrompt && h("div", { class: "block" }, h("h2", {}, "Install"), h("p", {}, "Open ADMS from your home screen or taskbar, in its own window."), h("div", {}, h("button", { class: "btn primary", onclick: async () => { await installPrompt.prompt(); installPrompt = null; renderPanel(); } }, "Install ADMS"))),
    h("div", { class: "block" }, h("h2", {}, "Activity log"), log),
    h("div", { class: "block" }, h("p", { class: "small muted" }, "ADMS supports decisions; it does not make them and never sends alerts. In an emergency in India call 112. Place data: GeoNames (CC BY 4.0). Weather: Open-Meteo. Map: OpenFreeMap, OpenStreetMap contributors.")),
  ];
}

const VIEWS = { live: liveView, review: reviewView, watch: watchView, system: systemView };
function renderPanel() {
  if (!VIEWS[tab]) return;
  panel.replaceChildren(...VIEWS[tab]().flat(3).filter(Boolean));
  if (tab === "live") updateLive();
}

/* ── Report an incident ── */
const dialog = $("report-dialog");
let point = null;
function openReport(keep) {
  if (!keep) {
    point = null;
    const text = h("textarea", { id: "r-text", rows: 5, required: true, minLength: 10, maxLength: 5000, placeholder: "What happened, where, and who is affected. Paste a message as it arrived." });
    const loc = h("input", { id: "r-loc", maxLength: 200, placeholder: "Village, district, state" });
    const who = h("input", { id: "r-who", autocomplete: "name", maxLength: 80 });
    who.value = saved.get("reviewer", "");
    const submit = h("button", { class: "btn primary" }, "Submit and analyse");
    dialog.replaceChildren(h("form", { onsubmit: async (e) => {
      e.preventDefault();
      if (!loc.value.trim() && !point) { loc.focus(); return toast("Add a place name, or mark it on the map.", { error: true }); }
      submit.disabled = true;
      try {
        const run = await api("/reports", { method: "POST", body: { text: text.value, location: loc.value, reporter: who.value, lat: point?.lat, lon: point?.lng } });
        state.runs.set(run.incident_id, run);
        dialog.close();
        await loadFeed();
        select(run.incident_id, "response");
      } catch (err) { toast(err.message, { error: true }); }
      submit.disabled = false;
    } },
      h("h1", { id: "report-title" }, "Report an incident"),
      h("label", {}, "What is happening?", text),
      h("label", {}, "Where?", loc),
      h("div", { class: "row" }, h("button", { class: "btn", type: "button", onclick: () => {
        if (!map.pickPoint((p) => { point = p; openReport(true); })) return toast("The map is not available. Type the place name instead.", { error: true });
        dialog.close();
        if (small.matches) go("map");
      } }, "Mark on map"), h("span", { class: "muted small", id: "r-point" })),
      h("label", {}, "Your name (optional)", who),
      h("div", { class: "row" }, submit, h("button", { class: "btn", type: "button", onclick: () => dialog.close() }, "Cancel"))));
  }
  $("r-point").textContent = point ? `Marked at ${point.lat.toFixed(3)}, ${point.lng.toFixed(3)}` : "";
  dialog.showModal();
}
$("report").onclick = () => openReport();

addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || dialog.open) return;
  if (map.cancelPick()) openReport(true);
  else if (detailId()) deselect();
});

/* ── Status line ── */
function freshness() {
  $("freshness").textContent = state.updatedAt ? `Sources checked ${ago(state.updatedAt)}` : "Checking sources";
}
setInterval(freshness, 30000);
function offlineNote(off) {
  $("offline").hidden = !off;
  $("offline").textContent = off ? `Not connected. Showing saved data${state.updatedAt ? ` from ${clock(state.updatedAt)}` : ""}. Do not treat it as current.` : "";
}
on("offline", offlineNote);

on("feed", () => {
  freshness();
  offlineNote(state.offline);
  loadRecords();
  loadNear();
  // Redrawing a form would wipe what is being typed.
  if (tab === "live") { if ($("hazard")?.options.length > 1) updateLive(); else renderPanel(); } else updateLive();
});
on("system", () => {
  $("area")?.contains(document.activeElement) || $("area")?.replaceChildren(areaCard());
  if (tab === "system" && !panel.contains(document.activeElement)) renderPanel(); });
addEventListener("hashchange", () => { const id = decodeURIComponent(location.hash.slice(1)); if (id && id !== detailId()) select(id); });

/* ── Rain radar ── */
const radarButton = $("radar");
radarButton.append(icon("cloud-rain"), h("span", {}, "Rain radar"));
let radarTimer = null;
async function setRadar(on) {
  clearInterval(radarTimer);
  try {
    const time = await map.toggleRadar(on);
    radarButton.setAttribute("aria-pressed", String(!!time));
    radarButton.lastChild.textContent = time ? `Rain at ${shortTime(time)}` : "Rain radar";
    if (time) radarTimer = setInterval(() => setRadar(true), 600000);
  } catch {
    radarButton.setAttribute("aria-pressed", "false");
    radarButton.lastChild.textContent = "Rain radar";
    toast("The rain radar is not available right now.", { error: true });
  }
}
radarButton.onclick = () => setRadar(radarButton.getAttribute("aria-pressed") !== "true");

/* ── Start ── */
for (const b of document.querySelectorAll("[data-icon]")) b.prepend(icon(b.dataset.icon));
$("legend").append(...SEVERITIES.map((s) => h("li", {}, h("i", { style: `background:var(--${s})` }), cap(s))));
applyTheme(false);
const query = new URLSearchParams(location.search);
go(VIEWS[query.get("tab")] ? query.get("tab") : "live");
await Promise.all([
  map.initMap({ select }),
  loadFeed().catch((e) => toast(e.message, { error: true })),
  loadSystem().catch(() => {}),
]);
if (filters.region !== "IN") map.viewRegion("ALL");
const initial = decodeURIComponent(location.hash.slice(1));
if (initial) select(initial);
if (query.has("report")) openReport();
connect();
navigator.serviceWorker?.register("/sw.js").catch(() => {});
