// The panel for one alert: what the agency said, where, when, and what is not known.
import { h, icon, placard, patch, sourceName, clock, ago, num, safeUrl, toast, isLater } from "./ui.js";
import { LEVELS, HELPLINES, guidanceFor } from "./guidance.js";
import { api, state, saved, on } from "./store.js";
import { nav, href } from "./nav.js";
import { hazardName, level, originalLink, phase, phaseText, issued, when, agency, place, geometryTag, GEOMETRY, disclaimer, skeleton } from "./alerts.js";
import { selectedPlace, assess } from "./places.js";
import * as map from "./map.js";

const root = document.getElementById("drawer");
let now = null; // { id, item, context, official, officialError, weather, failed }
export const openId = () => now?.id ?? null;
const head = h("header", { class: "d-head" }), body = h("div", { class: "d-body" }), scroll = h("div", { class: "d-scroll", tabindex: "-1" }, body);

/* The left edge can be dragged, or moved with the arrow keys. */
const WIDTH = [380, 820];
const setWidth = (w, keep) => {
  w = Math.round(Math.max(WIDTH[0], Math.min(WIDTH[1], w)));
  root.style.setProperty("--drawer", `${w}px`);
  grip.setAttribute("aria-valuenow", w);
  if (keep) { saved.set("drawerWidth", w); map.resizeMap(); }
};
const grip = h("div", { class: "grip", role: "separator", tabindex: "0", "aria-orientation": "vertical", "aria-label": "Width of the alert panel", "aria-valuemin": WIDTH[0], "aria-valuemax": WIDTH[1],
  onpointerdown: (e) => { grip.setPointerCapture(e.pointerId); e.preventDefault(); },
  onpointermove: (e) => { if (grip.hasPointerCapture(e.pointerId)) setWidth(innerWidth - e.clientX); },
  onpointerup: () => setWidth(root.offsetWidth, true),
  onkeydown: (e) => { const d = { ArrowLeft: 40, ArrowRight: -40 }[e.key]; if (d) { e.preventDefault(); setWidth(root.offsetWidth + d, true); } } });
setWidth(saved.get("drawerWidth", 480));

export function open(id) {
  hush();
  now = { id, item: state.byId.get(id) };
  root.hidden = false;
  root.classList.remove("peek");
  head.replaceChildren();
  body.replaceChildren();
  if (!grip.isConnected) root.append(grip, head, scroll);
  redraw();
  scroll.scrollTop = 0;
  if (nav.isSmall()) root.focus();
  load(now, true);
}
export function close() {
  if (!now) return;
  hush();
  now = null;
  root.hidden = true;
}
on("feed", () => { if (!now) return; now.item = state.byId.get(now.id) ?? (now.item && { ...now.item, ended: true }); redraw(); });
on("offline", () => redraw());

/** early: gets the agency's message as soon as it is here. It must never wait for towns and hospitals. */
export async function loadAlert(id, early) {
  const base = `/incidents/${encodeURIComponent(id)}`, message = api(`${base}/official`);
  if (early) message.then((official) => early({ official, officialError: false }), () => {});
  const [context, official] = await Promise.allSettled([api(`${base}/context`), message]);
  return {
    context: context.value, failed: context.reason?.message ?? null,
    official: official.value ?? null, officialError: official.status === "rejected",
  };
}
async function load(mine, fit) {
  api(`/incidents/${encodeURIComponent(mine.id)}/weather`).then(({ weather }) => { mine.weather = weather; if (now === mine) redraw(); }).catch(() => {});
  Object.assign(mine, await loadAlert(mine.id, (part) => {
    Object.assign(mine, part);
    if (now !== mine || !mine.item) return;
    redraw();
    if (part.official?.outline) { showAreas(mine, fit); fit = false; }
  }));
  if (now !== mine) return; // another alert was opened meanwhile
  mine.item = state.byId.get(mine.id) ?? (mine.context && { ...mine.context.incident, ended: true, geometry: mine.official?.outline ? "official" : mine.context.incident.metrics?.area_km2 ? "estimate" : "point" });
  redraw();
  showAreas(mine, fit);
}
function showAreas(mine, fit) {
  const c = mine.context, outline = mine.official?.outline;
  const same = c?.zone_is_official;
  map.setAreas([outline && { geometry: outline, official: true }, !same && c?.zone && { geometry: c.zone, official: false }].filter(Boolean), mine.item?.severity, fit);
  map.setPlaces(c?.facilities ?? []);
}
on("theme", () => { if (now?.context) showAreas(now, false); });

export function redraw() {
  if (!now) return;
  const { item, failed } = now;
  const shut = h("button", { class: "icon-btn", "aria-label": "Close alert", onclick: () => nav.closeAlert() }, icon("x"));
  if (!item) {
    patch(head, h("div", { class: "grow" }, h("h1", {}, failed ? "Alert not found" : "Loading alert")), shut);
    return patch(body, failed ? h("p", {}, "It may have ended before this copy of ADMS saved it. Choose another from the list.") : skeleton(5));
  }
  const onMap = nav.view === "map", fact = (k, v) => h("div", {}, h("dt", {}, k), h("dd", {}, v));
  patch(head, placard(item.disaster_type, item.severity, true),
    h("div", { class: "grow" }, h("h1", {}, item.title), h("p", { class: "muted small" }, `${hazardName(item)} · ${agency(item)}`)), shut);
  patch(body,
    h("div", { class: "row" }, level(item.severity, true), h("span", { class: `tag phase-${phase(item)}` }, icon("clock"), phaseText(item)), geometryTag(item.geometry)),
    h("dl", { class: "facts three" }, fact(item.source === "manual" ? "Reported" : isLater(item) ? "Starts" : "In force from", when(item.timestamp)), fact("Expires", when(item.expires, "No end time supplied")), fact("Region", place(item))),
    item.source === "manual" && h("p", { class: "note warn" }, "Unverified report typed by a person. Confirm it with a second source."),
    item.has_source_conflict && h("p", { class: "note warn" }, "These sources disagree about how severe this is. The higher level is shown."),
    phase(item) === "ended" && h("p", { class: "note" }, "This alert is no longer in force. You are looking at the saved record."),
    instruction(now),
    placeNote(now),
    message(now),
    h("div", { class: "d-acts no-print" },
      "speechSynthesis" in window && h("button", { class: "btn", id: "listen", onclick: () => listen(now) }, icon(speaking ? "square" : "volume-2"), speaking ? "Stop" : "Listen"),
      h("button", { class: "btn", id: "share", onclick: () => share(item) }, icon("share-2"), "Share"),
      item.lat != null && h("button", { class: "btn", id: "show-map", onclick: () => { if (nav.isSmall()) root.classList.toggle("peek", onMap && !root.classList.contains("peek")); onMap ? map.fitSelected() : nav.go("map", { a: item.id }); } }, icon("map"), onMap ? "Centre on map" : "View on map"),
      originalLink(item, "Original source"),
      h("a", { class: "btn", href: href("response", { id: item.id }) }, icon("siren"), "Response Centre")),
    block("Where", whereList(now)),
    block("Details", factsList(now)),
    advice(item, now.context),
    disclaimer());
}
const block = (title, ...kids) => h("section", { class: "d-block" }, h("h2", {}, title), ...kids);

/* The chosen place against the agency's own outline. */
function placeNote({ item, official }) {
  const p = selectedPlace(), outline = official?.outline;
  if (!p || !outline || phase(item) === "ended") return null;
  const inside = inShape(outline, p.lon, p.lat), edge = !inside && assess(p).inside.some((r) => r.id === item.id && r.edge);
  return h("p", { class: `note ${inside || edge ? "bad" : ""}` }, icon("map-pin"), inside
    ? `The agency's own outline includes ${p.name}.`
    : edge ? `${p.name} is at the edge of the agency's outline, so this warning may cover it.`
    : `The agency's outline, as drawn, does not include ${p.name}. Outlines are rough near their edges, so this does not mean there is no danger.`);
}
export function inShape(geometry, x, y) {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
  const inRing = (ring) => ring.reduce((hit, [ax, ay], n) => { const [bx, by] = ring.at(n - 1); return (ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !hit : hit; }, false);
  return polygons.some(([outer, ...holes]) => inRing(outer) && !holes.some(inRing));
}

/** What the agency tells people to do, in its own words, before anything ADMS adds. */
export function instruction({ official }) {
  const texts = [...new Set((official?.message?.info ?? []).map((i) => i.instruction).filter(Boolean))];
  return texts.length > 0 && h("section", { class: "d-block told" }, h("h2", {}, "What the agency says to do"), texts.map((t) => h("p", { dir: "auto" }, t)));
}
const LANG = new Intl.DisplayNames("en", { type: "language" });
const langName = (code) => { try { return LANG.of((code ?? "en").replace("_", "-")); } catch { return code; } };
/** The source's words, unchanged. When ADMS put the sentence together, it says so. */
export function message({ item, context, official, officialError, failed }) {
  const info = official?.message?.info;
  const names = [...new Set((item.sources?.length ? item.sources : [item.source]).map(sourceName))].join(" and ");
  const url = safeUrl(item.source_url);
  const link = url && h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, icon("external-link"), item.source === "sachet" ? "Open the original alert file" : "Open the source's page");
  if (info) {
    return block("Original message", info.map((i) => h("blockquote", { lang: i.language ?? undefined, dir: "auto" },
      info.length > 1 && h("cite", {}, langName(i.language)), h("p", {}, i.headline ?? "No headline given"), i.description && i.description !== i.headline && h("p", {}, i.description))),
      h("p", { class: "small muted" }, "Shown exactly as published. ", link));
  }
  const text = context?.incident?.raw_text;
  const assembled = ["usgs", "gdacs", "eonet"].includes(item.source);
  return block(item.source === "manual" ? "The report" : assembled ? "What the source reported" : "Original message",
    text ? h("blockquote", { dir: "auto" }, h("p", { class: "prose" }, text)) : failed ? h("p", { class: "note bad" }, failed) : skeleton(2),
    officialError && item.source === "sachet" && h("p", { class: "note warn" }, "The agency's full alert file could not be read just now, so its instruction and outline are missing here."),
    h("p", { class: "small muted" }, assembled ? `ADMS put this sentence together from figures published by ${names}. ` : item.source === "manual" ? "Typed by a person into this copy of ADMS. " : `Text supplied by ${names}. `, link));
}

const row = (name, value, note) => value && h("div", {}, h("dt", {}, name), h("dd", {}, value, note && h("small", {}, note)));
const PROCESS = (i) => (i.running ? "AI agents are working on it" : i.review_status === "APPROVED" ? "Drafts approved by a person. Not sent" : i.review_status === "REJECTED" ? "Drafts rejected" : i.analysed ? "Drafts awaiting review" : "Not analysed");
export function factsList({ item, context, official }) {
  const t = issued(item), cap = official?.message?.info?.[0], m = item.metrics ?? {};
  const read = context?.incident?.ingested_timestamp ?? item.ingested_timestamp;
  return h("dl", { class: "facts" },
    row("ADMS level", level(item.severity), "ADMS's own category, not an official one"),
    row("Severity in the source's words", item.source_severity ?? h("span", { class: "muted" }, "Not supplied"),
      cap?.severity ? `Alert file: ${cap.severity}, ${[cap.urgency && `urgency ${cap.urgency.toLowerCase()}`, cap.certainty && `certainty ${cap.certainty.toLowerCase()}`].filter(Boolean).join(", ")}` : item.source === "usgs" ? "ADMS set the level from the magnitude" : null),
    row("Issued by", agency(item), `Through ${[...new Set((item.sources?.length ? item.sources : [item.source]).map(sourceName))].join(", ")}`),
    row(t.label, when(official?.message?.sent ?? t.at), (official?.message?.sent ?? t.at) && ago(official?.message?.sent ?? t.at)),
    t.label !== "Event time" && item.source !== "manual" && row(isLater(item) ? "Starts" : "In force from", when(item.timestamp)),
    row("Expires", when(item.expires, "No end time supplied")),
    row("Last updated by the source", when(item.updated_timestamp)),
    row("Retrieved by ADMS", when(read), read && ago(read)),
    m.magnitude && row("Magnitude", m.magnitude.toFixed(1), m.depth_km !== undefined && `${m.depth_km} km deep`),
    m.wind_kmh && row("Peak wind", `${num(m.wind_kmh)} km/h`),
    row("Processing in ADMS", PROCESS(item)),
    row("ADMS record", h("code", {}, item.id)));
}
export function whereList({ item, context, official, weather, failed }) {
  if (!context && !failed) return skeleton(3);
  const c = context ?? {}, pop = c.population, near = c.nearest_place, w = weather;
  const mine = c.zone && !c.zone_is_official;
  return [h("dl", { class: "facts" },
    row("Location", item.location, place(item)),
    row("Area information", GEOMETRY[official?.outline ? "official" : item.geometry].label, GEOMETRY[official?.outline ? "official" : item.geometry].text),
    mine && row("ADMS circle", `About ${num(Math.round(c.radius_km))} km radius`, "An estimate. Not an official boundary"),
    near && row("Nearest town to the centre", near.name, `${num(Math.round(near.distance_km))} km away, ${near.country}`),
    w && row("Weather at the centre now", `${Math.round(w.temperature_c)}°C, ${w.condition.toLowerCase()}`, `Wind ${Math.round(w.wind_speed_kmh)} km/h, rain ${w.rainfall_1h_mm} mm`),
    pop && row(`People in towns inside ${mine ? "the ADMS circle" : "the area"}`, pop.places ? num(pop.population) : "None recorded", pop.places ? `${pop.largest.map((p) => p.name).join(", ")}${pop.places > pop.largest.length ? ` and ${num(pop.places - pop.largest.length)} more` : ""}. Scattered rural homes are not counted` : "No town in the GeoNames database falls inside it")),
  mine && official?.outline && h("p", { class: "note warn" }, "This circle is only used for planning. ADMS checks your saved places against the agency's own outline.")];
}

export function advice(item, context) {
  const g = guidanceFor(item), india = (item.country_code ?? context?.incident?.country_code) === "IN";
  return block("General safety information",
    h("p", { class: "small muted" }, "Educational, and the same for every warning of this kind. If it differs from the agency's instruction above, follow the agency."),
    h("ul", { class: "do" }, g.dos.map((t) => h("li", {}, icon("check"), h("span", {}, t)))),
    h("ul", { class: "do dont" }, g.donts.map((t) => h("li", {}, icon("x"), h("span", {}, t)))),
    h("p", { class: "small muted" }, g.from ? ["Based on ", h("a", { href: g.from.url, target: "_blank", rel: "noopener noreferrer" }, g.from.name), ", in ADMS's words."] : "No source is recorded for this advice."),
    india ? h("div", { class: "calls" }, HELPLINES.map(([n, what]) => h("a", { href: `tel:${n}` }, icon("phone"), h("b", {}, n), h("span", {}, what)))) : h("p", { class: "small" }, "Call your local emergency number if you are in danger."));
}

/* Read aloud and share */
let speaking = false;
function hush() { if (speaking) { speaking = false; speechSynthesis.cancel(); } }
function listen(mine) {
  if (speaking) { hush(); return redraw(); }
  const { item, context, official } = mine;
  const info = official?.message?.info?.find((i) => /^en/i.test(i.language ?? "")) ?? official?.message?.info?.[0];
  const u = new SpeechSynthesisUtterance([`${item.title}.`, `ADMS level: ${LEVELS[item.severity].name}.`, `Issued by ${agency(item)}.`,
    `${item.source === "manual" ? "Reported" : isLater(item) ? "Starts" : "Started"} ${clock(item.timestamp)}${item.expires ? `, until ${clock(item.expires)}` : ""}.`,
    info ? [info.headline, info.instruction].filter(Boolean).join(" ") : context?.incident?.raw_text, "ADMS is not an official warning service. In an emergency in India, call 1 1 2."].filter(Boolean).join(" "));
  u.lang = "en-IN";
  u.rate = 0.95;
  u.onend = u.onerror = (e) => {
    if (e.type === "error" && !["canceled", "interrupted"].includes(e.error)) toast("This device could not read the alert aloud.", { error: true });
    if (!speaking) return;
    speaking = false;
    if (now === mine) redraw();
  };
  speechSynthesis.cancel();
  speaking = true;
  speechSynthesis.speak(u);
  redraw();
}
/** Shares the agency's warning, never the AI drafts, and says where it is from. */
async function share(item) {
  const text = [item.title, `${item.source === "manual" ? "Reported" : isLater(item) ? "Starts" : "Started"} ${clock(item.timestamp)}${item.expires ? `, until ${clock(item.expires)}` : ""}`,
    item.source === "manual" ? "Unverified field report. Not an official warning." : `Issued by ${agency(item)}${item.source_severity ? `, severity ${item.source_severity}` : ""}`,
    safeUrl(item.source_url), "Check official SACHET alerts: https://sachet.ndma.gov.in"].filter(Boolean).join("\n");
  if (navigator.share) {
    try { return await navigator.share({ title: item.title, text }); } catch (e) { if (e.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(text); toast("Alert copied. Paste it into a message."); } catch { toast("Sharing is not available in this browser.", { error: true }); }
}
