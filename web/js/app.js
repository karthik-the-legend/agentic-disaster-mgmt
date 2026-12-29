// The frame around every view: navigation, status, banners and routing.
import { h, icon, patch, toast, ago, clock, span, cap } from "./ui.js";
import { state, saved, on, emit, loadFeed, loadSystem, loadRecords, refreshNow, connect, distanceKm, isStale, dataTime } from "./store.js";
import { nav, href, parse } from "./nav.js";
import { RANK, DISCLAIMER } from "./alerts.js";
import { HELPLINES } from "./guidance.js";
import { places, selectedPlace, selectPlace, checkPlaces, keyOf, assess } from "./places.js";
import * as map from "./map.js";
import * as drawer from "./drawer.js";
import { openReport, reopenReport } from "./report.js";
import { openFind, setActions } from "./find.js";
import welcome from "./views/welcome.js";
import overview from "./views/overview.js";

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const small = matchMedia("(max-width:860px)"), night = matchMedia("(prefers-color-scheme:dark)");

// Pages other than the first are fetched when they are opened.
const VIEWS = { welcome, overview };
const MENU = [
  ["Monitor", [["overview", "layout-dashboard", "Overview"], ["alerts", "triangle-alert", "Live Alerts"], ["map", "globe", "Disaster Map"], ["places", "map-pin", "My Places"], ["analytics", "chart-column", "Hazard Analytics"]]],
  ["Prepare and respond", [["safety", "shield-check", "Safety Guide"], ["response", "siren", "Response Centre"], ["assistant", "waypoints", "AI Assistant"]]],
  ["System", [["activity", "history", "Activity History"], ["sources", "database", "Data Sources"], ["settings", "settings", "Settings"], ["about", "info", "About ADMS"]]],
];
const LABEL = { welcome: "Welcome", ...Object.fromEntries(MENU.flatMap(([, i]) => i).map(([v, , label]) => [v, label])) };
const OLD_TABS = { dash: "overview", live: "alerts", map: "map", review: "response", watch: "places", system: "sources" };

/* Theme */
const theme = () => localStorage.getItem("adms.theme") ?? "system";
function applyTheme(next) {
  if (next) localStorage.setItem("adms.theme", next);
  const dark = theme() === "system" ? night.matches : theme() === "dark", was = root.dataset.theme;
  root.dataset.theme = dark ? "dark" : "light";
  $("theme").replaceChildren(icon(dark ? "sun" : "moon"));
  document.querySelector("meta[name=theme-color]").content = dark ? "#070d18" : "#f3f6fa";
  if (was !== root.dataset.theme) map.restyleMap();
  if (next) emit("theme");
}
night.addEventListener("change", () => applyTheme());
on("set-theme", applyTheme);

/* Navigation */
const MAIN = ["overview", "alerts", "map", "places"];
const link = ([view, ic, label]) => h("a", { href: href(view), "data-view": view, title: label, "aria-label": label }, icon(ic), h("span", {}, label), view === "response" && h("b", { class: "count", "data-waiting": "", hidden: true }));
$("side").append(h("div", { class: "side-top" }, h("a", { class: "brand", href: "#/overview", "aria-label": "ADMS overview" }, h("img", { src: "/web/icons/icon.svg", alt: "", width: "32", height: "32" }), h("b", {}, "ADMS")),
  h("button", { class: "icon-btn", id: "side-fold", onclick: () => slim(root.dataset.side !== "slim") }, icon("panel-left")),
  h("button", { class: "icon-btn sheet-only", "aria-label": "Close", onclick: () => menu(false) }, icon("x"))),
...MENU.map(([group, items]) => h("div", { class: "side-group" }, h("p", {}, group), items.map(link))),
h("div", { class: "side-foot" }, h("p", {}, "Not an official warning service."), h("p", { id: "local" }, ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ? "Running on this computer" : `Served from ${location.hostname}`)));
$("quick").append(...[["overview", "layout-dashboard", "Overview"], ["alerts", "triangle-alert", "Alerts"], ["map", "globe", "Map"], ["places", "map-pin", "Places"]].map(link),
  h("button", { id: "menu", "aria-expanded": "false", "aria-controls": "side", onclick: () => menu(true) }, icon("ellipsis"), h("span", {}, "More")));
$("find-open").append(icon("search"), h("span", {}, "Search ADMS"), h("kbd", {}, /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K"));
$("find-open").onclick = openFind;
$("top-tools").append(h("div", { id: "top-status", class: "row nowrap" }),
  h("button", { class: "icon-btn", id: "theme", "aria-label": "Switch between light and dark", title: "Light or dark", onclick: () => applyTheme(root.dataset.theme === "dark" ? "light" : "dark") }),
  h("button", { class: "sos-btn", id: "sos", "aria-label": "Emergency numbers", onclick: emergency }, icon("phone"), h("span", {}, "Emergency")));

function slim(on) {
  if (on !== undefined) saved.set("slim", on);
  root.toggleAttribute("data-side", false);
  if (saved.get("slim", innerWidth < 1181)) root.dataset.side = "slim";
  const now = root.dataset.side === "slim";
  $("side-fold").setAttribute("aria-label", now ? "Widen the sidebar" : "Narrow the sidebar");
  $("side-fold").setAttribute("aria-expanded", String(!now));
  setTimeout(map.resizeMap, 280);
}
/** On a phone the same list of pages opens as a sheet from the bottom. */
function menu(open) {
  if (root.hasAttribute("data-menu") === open) return;
  root.toggleAttribute("data-menu", open);
  $("scrim").hidden = !open;
  $("side").classList.toggle("sheet", open);
  $("menu").setAttribute("aria-expanded", String(open));
  for (const id of ["top", "main", "quick", "banners"]) $(id).inert = open;
  if (open) ($("side").querySelector("[aria-current]") ?? $("side").querySelector("a[data-view]")).focus(); else $("menu").focus();
}
$("scrim").onclick = () => menu(false);
small.addEventListener("change", () => { menu(false); slim(); });

function emergency() {
  const box = h("dialog", { class: "ask sheet", "aria-labelledby": "sos-title" },
    h("div", { class: "sheet-head" }, h("h1", { id: "sos-title" }, "Emergency in India"), h("button", { class: "icon-btn", "aria-label": "Close", onclick: () => box.close() }, icon("x"))),
    h("div", { class: "calls" }, HELPLINES.map(([n, what]) => h("a", { href: `tel:${n}`, class: n === "112" ? "main" : null }, icon("phone"), h("b", {}, n), h("span", {}, what)))),
    h("p", { class: "small" }, "Outside India, call your local emergency number."),
    h("a", { class: "btn", href: "https://sachet.ndma.gov.in/", target: "_blank", rel: "noopener noreferrer" }, icon("external-link"), "Official SACHET alerts"),
    h("p", { class: "small muted" }, DISCLAIMER));
  box.addEventListener("close", () => box.remove());
  document.body.append(box);
  box.showModal();
}
nav.emergency = emergency;
setActions([
  ...MENU.flatMap(([, items]) => items.map(([v, ic, name]) => ({ name, icon: ic, run: () => nav.go(v) }))),
  { name: "Emergency numbers", icon: "phone", words: "112 call help sos", run: emergency },
  { name: "New incident report", icon: "plus", words: "add field report", run: () => openReport() },
  { name: "Check every source now", icon: "refresh-cw", words: "refresh update", run: () => refresh() },
  { name: "Switch between light and dark", icon: "contrast", words: "theme night", run: () => $("theme").click() },
  { name: "Set up ADMS again", icon: "globe", words: "welcome first", run: () => nav.go("welcome") },
]);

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
  if (!LABEL[view]) return location.replace(href("overview"));
  if (view === "overview" && !params.a && !places().length && !saved.get("welcomed", false)) return location.replace(href("welcome"));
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
    MAIN.includes(view) || view === "welcome" ? $("menu").removeAttribute("aria-current") : $("menu").setAttribute("aria-current", "true");
    menu(false);
    show(view, own, first);
  }
  if (a) { if (drawer.openId() !== a) drawer.open(a); } else drawer.close();
  map.markSelected(a ?? null);
  setTimeout(map.resizeMap);
  markOpen();
}
async function show(view, own, first) {
  const page = $("page"), key = shown;
  $("in").replaceChildren();
  page.scrollTop = 0;
  const slow = setTimeout(() => { if (shown === key && !$("in").childElementCount) $("in").replaceChildren(h("p", { class: "loading", role: "status" }, h("span", { class: "sr" }, "Opening the page"), h("i"), h("i"), h("i"))); }, 400);
  try { VIEWS[view] ??= (await import(`./views/${view}.js`)).default; } catch {
    if (shown === key) $("in").replaceChildren(h("div", { class: "empty" }, h("h1", {}, "This page could not be loaded"), h("p", {}, "Check that ADMS is running, then try again."), h("button", { class: "btn", onclick: () => location.reload() }, "Try again")));
    return;
  }
  finally { clearTimeout(slow); }
  if (shown !== key) return; // another page was opened meanwhile
  $("in").replaceChildren();
  VIEWS[view].mount($("in"), own);
  if (!first) page.focus({ preventScroll: true });
  markOpen();
}
const markOpen = () => { for (const el of document.querySelectorAll("#page [data-id]")) el.toggleAttribute("data-open", el.dataset.id === nav.params.a); };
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
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); return openFind(); }
  if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
  if (map.cancelPick()) reopenReport();
  else if (root.hasAttribute("data-menu")) menu(false);
  else if (drawer.openId()) nav.closeAlert();
});

/* Status */
function drawStatus() {
  const s = state.system, ok = s?.sources.filter((x) => x.ok).length ?? 0, stale = isStale();
  const next = s?.next_due ? new Date(s.next_due) - Date.now() : null;
  const text = state.refreshing ? "Checking sources now" : dataTime() ? `Data from ${ago(dataTime())}` : "Waiting for the first check";
  const plan = state.offline ? "not connected" : state.refreshing ? "" : next > 0 ? `next in ${span(next)}` : s && !s.automatic ? "automatic checks are off" : "";
  patch($("top-status"),
    h("button", { class: `fresh-btn${state.refreshing ? " busy" : stale ? " bad" : ""}`, id: "refresh", "data-live": true, disabled: state.offline || state.refreshing, title: `${text}. Check every source now${plan ? ` (${plan})` : ""}`, onclick: refresh }, icon("refresh-cw"), h("span", {}, text), h("b", { class: "sr" }, ". Check now")),
    h("a", { class: "icon-btn", id: "top-sources", href: href("sources"), title: "Data sources", "aria-label": state.offline || !s ? "Source status unknown" : `${ok} of ${s.sources.length} sources answered the last check` },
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

const tell = (event) => (data) => { if (shown && $("in").firstChild) VIEWS[nav.view]?.update?.(event, data); };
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
slim();
drawPlace();
tick();
map.setHandlers({ select: (id) => nav.openAlert(id), home: selectedPlace, moved: () => tell("moved")(), changed: () => tell("looks")() });
route();
setInterval(tick, 30000);
// Times run on without new data: an alert must not stay "active" after it has expired.
setInterval(() => { if (document.hidden) return; tell("offline")(state.offline); drawer.redraw(); }, 60000);
await Promise.all([loadFeed().catch((e) => toast(e.message, { error: true })), loadSystem().catch(() => {})]);
if (new URLSearchParams(location.search).has("report")) openReport();
connect();
// The copy for offline use is over a hundred files, so it waits until the page is up.
setTimeout(() => navigator.serviceWorker?.register("/sw.js").catch(() => {}), 5000);
