import { h, icon, placard, SEVERITIES, HAZARDS, sourceName, cap, ago, when, clock, num, toast } from "./ui.js";
import { api, state, saved, on, loadFeed, loadSystem, connect, distanceKm } from "./store.js";
import * as map from "./map.js";
import { openDetail, closeDetail, setOnClose, detailId } from "./detail.js";

const $ = (id) => document.getElementById(id);
const panel = $("panel");
const small = matchMedia("(max-width:860px)");
const PAGE = 60;

let tab = "live";
let shown = PAGE;
const filters = { region: "IN", hazard: "", text: "", off: [], ...saved.get("filters", {}), text: "" };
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
function select(id) {
  if (location.hash.slice(1) !== encodeURIComponent(id)) history.replaceState(null, "", `#${encodeURIComponent(id)}`);
  const item = state.byId.get(id);
  if (item?.lat != null) map.flyTo(item.lon, item.lat, 5);
  map.markSelected(id);
  openDetail(id);
  map.resizeMap();
  markCurrent();
  if (small.matches) $("detail").focus();
}
function deselect() {
  const last = detailId();
  history.replaceState(null, "", location.pathname);
  closeDetail();
  map.markSelected(null);
  map.resizeMap();
  markCurrent();
  panel.querySelector(`[data-id="${CSS.escape(last ?? "")}"]`)?.focus();
}
setOnClose(deselect);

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
const inRegion = (i) => filters.region !== "IN" || i.country_code === "IN" || i.source === "manual";
function matches(i) {
  if (!inRegion(i)) return false;
  if (filters.hazard && i.disaster_type !== filters.hazard) return false;
  const t = filters.text.toLowerCase();
  return !t || `${i.title} ${i.location}`.toLowerCase().includes(t);
}

function itemRow(i, stateText) {
  return h("button", { class: "item", "data-id": i.id, "aria-current": String(i.id === detailId()), onclick: () => select(i.id) },
    placard(i.disaster_type, i.severity),
    h("span", { class: "body" },
      h("strong", {}, i.title),
      h("span", { class: "meta" }, h("span", { class: `sev ${i.severity}` }, cap(i.severity)), ` · ${sourceName(i.source)}${i.sources?.length > 1 ? ` +${i.sources.length - 1}` : ""} · ${when(i.updated_timestamp ?? i.timestamp)}`),
      stateText && h("span", { class: "state" }, stateText)));
}
const progressText = (i) =>
  i.running ? "Agents at work" : i.review_status === "APPROVED" ? "Drafts approved" : i.review_status === "REJECTED" ? "Drafts rejected" : i.analysed ? "Drafts waiting for review" : null;

function liveView() {
  const setFilter = (patch) => {
    Object.assign(filters, patch);
    saved.set("filters", { region: filters.region, hazard: filters.hazard, off: filters.off });
    shown = PAGE;
    updateLive();
  };
  const hazards = [...new Set(state.incidents.map((i) => i.disaster_type))].sort();
  const search = h("input", { id: "search", type: "search", placeholder: "Search place or event", "aria-label": "Search incidents", class: "grow", oninput: (e) => setFilter({ text: e.target.value }) });
  search.value = filters.text;
  return [
    h("div", { class: "panel-head" },
      h("h1", {}, "Live incidents"),
      h("div", { class: "seg", role: "group", "aria-label": "Region" }, [["IN", "India"], ["ALL", "World"]].map(([k, label]) =>
        h("button", { "data-region": k, onclick: () => { setFilter({ region: k }); map.viewRegion(k); } }, label))),
      h("div", { class: "sev-filter", id: "sev-filter", role: "group", "aria-label": "Show severity" }, SEVERITIES.map((s) =>
        h("button", { class: s, "data-sev": s, onclick: () => setFilter({ off: filters.off.includes(s) ? filters.off.filter((x) => x !== s) : [...filters.off, s] }) }, h("b", {}, "0"), cap(s)))),
      h("div", { class: "row", style: "flex-wrap:nowrap" }, search,
        h("select", { id: "hazard", "aria-label": "Hazard type", style: "width:130px", onchange: (e) => setFilter({ hazard: e.target.value }) },
          h("option", { value: "" }, "All hazards"), hazards.map((k) => h("option", { value: k, selected: k === filters.hazard }, HAZARDS[k] ?? k))))),
    h("div", { id: "list" }),
  ];
}

function updateLive() {
  const candidates = state.incidents.filter(matches);
  const visible = candidates.filter((i) => !filters.off.includes(i.severity));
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
    ? [...visible.slice(0, shown).map((i) => itemRow(i, progressText(i))),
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
      : h("div", { class: "empty" }, h("h2", {}, "Nothing waiting"), h("p", {}, "Open an incident on the Live tab and choose Analyse with AI agents. Its drafts will appear here.")),
    decided.length > 0 && h("div", { class: "block" }, h("h2", {}, "Decided")),
    decided.map((r) => itemRow(r, r.review_status === "APPROVED" ? "Approved" : "Rejected")),
  ];
}

/* ── Watch areas ── */
const watches = () => saved.get("watches", []);
const watchHits = (w, list = state.incidents) => list.filter((i) =>
  i.lat !== null && RANK[i.severity] >= RANK[w.min] && distanceKm(w.lat, w.lon, i.lat, i.lon) <= w.km);

function watchView() {
  const addWatch = (w) => { saved.set("watches", [...watches(), w]); renderPanel(); map.flyTo(w.lon, w.lat, 6); };
  const place = h("input", { id: "w-place", placeholder: "Town or district", required: true });
  const km = h("select", { id: "w-km" }, [25, 50, 100, 250, 500].map((v) => h("option", { value: String(v), selected: v === 100 }, `${v} km`)));
  const min = h("select", { id: "w-min" }, [["low", "Any severity"], ["medium", "Medium and above"], ["high", "High and above"], ["critical", "Critical only"]].map(([v, l]) => h("option", { value: v, selected: v === "medium" }, l)));
  const make = (name, lat, lon) => addWatch({ name, lat, lon, km: +km.value, min: min.value });
  const permission = "Notification" in window ? Notification.permission : "unsupported";
  return [
    h("div", { class: "panel-head" }, h("h1", {}, "Watch areas"), h("p", { class: "muted" }, "Get told when a new incident appears near a place you care about.")),
    watches().map((w, n) => {
      const hits = watchHits(w);
      return h("div", { class: "block" },
        h("div", { class: "row" }, h("h2", { class: "grow" }, w.name), h("button", { class: "btn", "aria-label": `Remove ${w.name}`, onclick: () => { saved.set("watches", watches().filter((_, i) => i !== n)); renderPanel(); } }, "Remove")),
        h("p", { class: "muted small" }, `Within ${w.km} km, ${w.min === "low" ? "any severity" : `${w.min} or worse`}`),
        hits.length ? hits.slice(0, 5).map((i) => itemRow(i)) : h("p", {}, "Nothing nearby right now."),
        hits.length > 5 && h("p", { class: "small muted" }, `And ${hits.length - 5} more on the map.`));
    }),
    h("form", { class: "block", onsubmit: async (e) => {
      e.preventDefault();
      try { const g = await api(`/geocode?q=${encodeURIComponent(place.value)}`); make(place.value.trim(), g.lat, g.lon); } catch (err) { toast(err.message, { error: true }); }
    } },
      h("h2", {}, "Add a place"), h("label", {}, "Place", place),
      h("div", { class: "row" }, h("label", { class: "grow" }, "Within", km), h("label", { class: "grow" }, "Severity", min)),
      h("div", { class: "row" }, h("button", { class: "btn primary" }, "Add place"),
        h("button", { class: "btn", type: "button", onclick: () => navigator.geolocation?.getCurrentPosition(
          ({ coords }) => make("My location", coords.latitude, coords.longitude),
          () => toast("Your location is not available. Type a place name instead.", { error: true })) }, "Use my location"))),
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
        select(run.incident_id);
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
  // Redrawing a form would wipe what is being typed.
  if (tab === "live") { if ($("hazard")?.options.length > 1) updateLive(); else renderPanel(); } else updateLive();
});
on("system", () => { if (tab === "system" && !panel.contains(document.activeElement)) renderPanel(); });
addEventListener("hashchange", () => { const id = decodeURIComponent(location.hash.slice(1)); if (id && id !== detailId()) select(id); });

/* ── Start ── */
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
