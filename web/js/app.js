// The frame around every view: navigation, status bar, banners and routing.
import { h, icon, patch, toast, ago, clock, span, cap } from "./ui.js";
import { state, saved, on, emit, loadFeed, loadSystem, loadRecords, refreshNow, connect, distanceKm, isStale, dataTime } from "./store.js";
import { nav, href, parse } from "./nav.js";
import { RANK } from "./alerts.js";
import { places, selectedPlace, selectPlace, checkPlaces, keyOf, assess } from "./places.js";
import * as map from "./map.js";
import * as drawer from "./drawer.js";
import { openReport, reopenReport } from "./report.js";
import overview from "./views/overview.js";
import alerts from "./views/alerts.js";
import mapView from "./views/map.js";
import placesView from "./views/places.js";
import analytics from "./views/analytics.js";
import safety from "./views/safety.js";
import response from "./views/response.js";
import assistant from "./views/assistant.js";
import activity from "./views/activity.js";
import sources from "./views/sources.js";
import settings from "./views/settings.js";
import about from "./views/about.js";

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const small = matchMedia("(max-width:860px)");

const VIEWS = { overview, alerts, map: mapView, places: placesView, analytics, safety, response, assistant, activity, sources, settings, about };
const MENU = [
  ["Monitor", [["overview", "layout-dashboard", "Overview"], ["alerts", "triangle-alert", "Live Alerts"], ["map", "map", "Disaster Map"], ["places", "map-pin", "My Places"], ["analytics", "chart-column", "Hazard Analytics"]]],
  ["Prepare and respond", [["safety", "shield-check", "Safety Information"], ["response", "siren", "Response Centre"], ["assistant", "bot", "AI Assistant"]]],
  ["System", [["activity", "history", "Activity History"], ["sources", "database", "Data Sources"], ["settings", "settings", "Settings"], ["about", "info", "About ADMS"]]],
];
const OLD_TABS = { dash: "overview", live: "alerts", map: "map", review: "response", watch: "places", system: "sources" };

/* Theme */
function applyTheme(theme) {
  if (theme) { root.dataset.theme = theme; localStorage.setItem("adms.theme", theme); }
  const dark = root.dataset.theme === "dark";
  root.toggleAttribute("data-dark", dark);
  $("theme").replaceChildren(icon(dark ? "sun" : "moon"));
  document.querySelector("meta[name=theme-color]").content = dark ? "#101113" : "#f3f5f7";
  if (theme) { map.restyleMap(); emit("theme"); }
}
$("theme").onclick = () => applyTheme(root.dataset.theme === "dark" ? "light" : "dark");
on("set-theme", applyTheme);

/* Navigation */
const MAIN = ["overview", "alerts", "map", "places"], LABEL = Object.fromEntries(MENU.flatMap(([, i]) => i).map(([v, , label]) => [v, label]));
const link = ([view, ic, label]) => h("a", { href: href(view), "data-view": view }, icon(ic), h("span", {}, label), view === "response" && h("b", { class: "count", "data-waiting": "", hidden: true }));
$("side").append(...MENU.map(([group, items]) => h("div", { class: "side-group" }, h("p", {}, group), items.map(link))),
  h("div", { class: "side-foot" }, h("p", { id: "local", title: "This copy of ADMS runs on your own computer. It is not a public service." }), h("p", {}, "Not an official warning service."), h("p", {}, "Emergency in India: ", h("a", { href: "tel:112" }, "112"))));
$("quick").append(...[["overview", "layout-dashboard", "Overview"], ["alerts", "triangle-alert", "Alerts"], ["map", "map", "Map"], ["places", "map-pin", "Places"]].map(link),
  h("button", { onclick: () => fold(false), "aria-controls": "side" }, icon("ellipsis"), h("span", {}, "More")));
$("top-nav").append(...MAIN.map((v) => h("a", { href: href(v), "data-view": v }, LABEL[v])), h("button", { id: "menu", "aria-controls": "side" }, h("span", {}, "More"), icon("chevron-down")));
$("gear").append(icon("settings"));

/** The panel that lists every page: a drop-down on a computer, a sheet on a phone. */
function fold(on) {
  root.toggleAttribute("data-folded", on);
  $("menu").setAttribute("aria-expanded", String(!on));
  $("scrim").hidden = on;
  $("side").inert = on;
  if (!on) ($("side").querySelector("[aria-current]") ?? $("side").querySelector("a")).focus();
}
$("menu").onclick = () => fold(!root.hasAttribute("data-folded"));
$("scrim").onclick = () => fold(true);

/* Routing: #/view?a=<open alert>&... */
let shown = null;
function route() {
  if (!location.hash.startsWith("#/")) {
    // Links from notifications and older versions name an alert, nothing else.
    const id = decodeURIComponent(location.hash.slice(1));
    const old = new URLSearchParams(location.search);
    const view = OLD_TABS[old.get("tab")] ?? "overview";
    history.replaceState(null, "", href(view, id && id !== "main" ? { a: id } : {}));
  }
  const { view, params } = parse(location.hash);
  if (!VIEWS[view]) return location.replace(href("overview"));
  const { a, ...own } = params;
  const same = shown === view + JSON.stringify(own);
  nav.view = view;
  nav.params = params;
  if (!same) {
    const first = shown === null;
    shown = view + JSON.stringify(own);
    map.parkMap();
    document.body.dataset.view = view;
    document.title = `${LABEL[view]} · ADMS`;
    for (const el of document.querySelectorAll("[data-view]")) if (el !== document.body) el.dataset.view === view ? el.setAttribute("aria-current", "page") : el.removeAttribute("aria-current");
    const other = !MAIN.includes(view); // so the bar always names the page you are on
    $("menu").firstChild.textContent = other ? LABEL[view] : "More";
    $("menu").toggleAttribute("aria-current", other);
    if (other) $("menu").setAttribute("aria-current", "true");
    const page = $("page");
    page.replaceChildren();
    page.scrollTop = 0;
    fold(true);
    VIEWS[view].mount(page, own);
    if (!first) page.focus({ preventScroll: true });
  }
  if (a) { if (drawer.openId() !== a) drawer.open(a); } else drawer.close();
  map.markSelected(a ?? null);
  setTimeout(map.resizeMap);
  for (const el of document.querySelectorAll("[data-id]")) el.toggleAttribute("data-open", el.dataset.id === a);
}
nav.openAlert = (id, view = nav.view) => nav.go(view, { ...(view === nav.view ? nav.params : {}), a: id });
nav.closeAlert = () => {
  const { a, ...rest } = nav.params;
  nav.go(nav.view, rest);
  if (a) setTimeout(() => $("page").querySelector(`[data-id="${CSS.escape(a)}"]`)?.focus());
};
nav.report = openReport;
nav.isSmall = () => small.matches;
addEventListener("hashchange", route);
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
  if (map.cancelPick()) reopenReport();
  else if (!root.hasAttribute("data-folded")) { fold(true); $("menu").focus(); }
  else if (drawer.openId()) nav.closeAlert();
});

/* Status bar */
$("local").append(icon("monitor"), h("span", {}, ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ? "Running on this computer" : `Served from ${location.hostname}`));
function drawStatus() {
  const s = state.system, ok = s?.sources.filter((x) => x.ok).length ?? 0, stale = isStale();
  const next = s?.next_due ? new Date(s.next_due) - Date.now() : null;
  const text = state.refreshing ? "Checking sources now" : dataTime() ? `Data from ${ago(dataTime())}` : "Waiting for the first check";
  const plan = state.offline ? "not connected" : state.refreshing ? "" : next > 0 ? `next in ${span(next)}` : s && !s.automatic ? "automatic checks are off" : "";
  patch($("top-status"),
    h("button", { class: `status${state.refreshing ? " busy" : stale ? " bad" : ""}`, id: "refresh", "data-live": true, disabled: state.offline || state.refreshing, title: `Check every source now${plan ? ` (${plan})` : ""}`, onclick: refresh }, icon("refresh-cw"), h("span", {}, text)),
    h("a", { class: "status round", href: href("sources"), title: "Data sources", "aria-label": state.offline || !s ? "Source status unknown" : `${ok} of ${s.sources.length} sources answered the last check` },
      icon("database"), h("i", { class: `dot ${state.offline || !s ? "" : ok === s.sources.length ? "ok" : "bad"}` })));
}
async function refresh() {
  try { const r = await refreshNow(); toast(`Sources checked. ${r.added} new, ${r.removed} ended.`); } catch (e) { toast(e.message, { error: true }); }
}
nav.refresh = refresh;
function drawPlace() {
  const all = places(), now = selectedPlace();
  patch($("place-pick"), icon("map-pin"), all.length
    ? h("select", { "aria-label": "Selected location", id: "place-select", onchange: (e) => (e.target.value ? selectPlace(all[+e.target.value]) : nav.go("places")) },
      all.map((p, n) => h("option", { value: String(n), selected: keyOf(p) === keyOf(now) }, p.name)), h("option", { value: "" }, "Manage places"))
    : h("a", { href: href("places") }, "Add a place"));
}
function tick() { drawStatus(); drawBanners(); }

/** Old data is never shown without saying so. */
function drawBanners() {
  const from = dataTime() ? ` It is from ${clock(dataTime())}, ${ago(dataTime())}.` : "";
  const down = state.system?.sources.filter((s) => s.ok === false) ?? [];
  const text = state.offline ? ["STALE DATA", `ADMS is not reachable, so this is a saved copy.${from} New warnings may be missing.`]
    : isStale() ? ["STALE DATA", `${down.length === state.system?.sources.length ? "No source answered the last check, so this is older data. Check this computer's internet connection." : "The sources have not been checked on time."}${from} New warnings may be missing.`]
      : down.length ? ["SOURCE DOWN", `${new Intl.ListFormat("en").format(down.map((s) => s.name))} did not answer the last check. Earlier alerts are still shown and new ones may be missing.`] : null;
  const box = $("banners");
  const same = box.dataset.text === (text?.join() ?? "");
  if (same) return; // or a screen reader repeats it every half minute
  box.dataset.text = text?.join() ?? "";
  box.replaceChildren(...(text ? [h("p", { class: text[0] === "SOURCE DOWN" ? "warn" : "stale" }, icon(state.offline ? "wifi-off" : "triangle-alert"), h("b", {}, text[0]), h("span", {}, text[1]), h("a", { href: href("sources") }, "Data sources"))] : []));
}
function drawWaiting() {
  const n = state.records.filter((r) => !r.review_status).length;
  for (const el of document.querySelectorAll("[data-waiting]")) { el.textContent = n; el.hidden = !n; el.setAttribute("aria-label", `${n} waiting for review`); }
}

const tell = (event) => (data) => { if (shown) VIEWS[nav.view].update?.(event, data); };
on("feed", () => { tick(); checkPlaces(); loadRecords().catch(() => {}); tell("feed")(); });
on("system", () => { tick(); tell("system")(); });
on("refreshing", () => { drawStatus(); tell("refreshing")(); });
on("places", () => { drawPlace(); map.setHome(selectedPlace()); tell("places")(); drawer.redraw(); });
on("near", tell("near"));
on("records", () => { drawWaiting(); tell("records")(); });
on("run", tell("run"));
on("reviewed", tell("reviewed"));
on("theme", tell("theme"));
on("offline", (off) => {
  tick();
  for (const el of document.querySelectorAll("[data-live]")) el.disabled = off;
  tell("offline")(off);
});

/* New alerts near a saved place */
const fresh = new Map(); // id -> when it arrived. Kept a while, because an outline can follow the alert.
function tellNew() {
  const hits = new Map();
  for (const [id, at] of fresh) if (Date.now() - at > 20 * 60000) fresh.delete(id);
  for (const p of places()) {
    const covered = new Set(assess(p).inside.map((r) => r.id));
    for (const id of fresh.keys()) {
      const i = state.byId.get(id);
      if (i && RANK[i.severity] >= RANK[p.min] && (covered.has(id) || (i.lat !== null && distanceKm(p.lat, p.lon, i.lat, i.lon) <= p.km))) hits.set(id, [i, p]);
    }
  }
  for (const id of hits.keys()) fresh.delete(id);
  for (const [i, p] of [...hits.values()].slice(0, 4)) {
    toast(`New near ${p.name}: ${i.title}`, { onclick: () => nav.openAlert(i.id) });
    if ("Notification" in window && Notification.permission === "granted") {
      navigator.serviceWorker?.ready.then((r) => r.showNotification(`New alert near ${p.name}`, { body: `${cap(i.title)}. Check official SACHET alerts.`, tag: i.id, icon: "/web/icons/icon-192.png", data: { id: encodeURIComponent(i.id) } }));
    }
  }
}
on("added", (ids) => { for (const id of ids) fresh.set(id, Date.now()); tellNew(); });
on("near", tellNew);

/* Start */
applyTheme();
fold(true);
drawPlace();
tick();
map.setHandlers({ select: (id) => nav.openAlert(id), home: selectedPlace });
route();
setInterval(tick, 30000);
await Promise.all([loadFeed().catch((e) => toast(e.message, { error: true })), loadSystem().catch(() => {})]);
if (new URLSearchParams(location.search).has("report")) openReport();
connect();
navigator.serviceWorker?.register("/sw.js").catch(() => {});
