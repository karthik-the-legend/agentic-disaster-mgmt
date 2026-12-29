// The one map of the app: a globe or a flat map, with the alerts on it. Pages
// borrow it in turn, because making a new one each time is slow. The drawing
// library is only fetched when a page first asks for a map.
import { glyphPath, h, icon, placard, toast } from "./ui.js";
import { saved } from "./store.js";
import { byZoom, composeStyle, loadIndia, localStyle, swap } from "./basemap.js";
import { apart, boxOf, unwrap } from "./geo.js";
import { lightLayer } from "./light.js";
import { flatMap } from "./flat.js";

let gl; // the MapLibre library
const INDIA = [[67.8, 6.4], [97.6, 37.2]];
const RANK = { low: 1, medium: 2, high: 3, critical: 4 };
const CLOSEST = 11; // up to this zoom, marks that touch are counted together
const EMPTY = { type: "FeatureCollection", features: [] };

let map, flat = null, starting = null, handlers = {}, ready = false, pickHandler = null;
let incidents = EMPTY, zones = EMPTY, zone = EMPTY, places = EMPTY, home = EMPTY, chosen = EMPTY, homePlace = null, here = null, selectedId = "";
let allZones = [], view = { official: true, estimate: true, point: true, home: true };
let radar = null; // { tiles, time } while the rain layer is on
let focus = "IN", pad = {}; // the region set apart, and the edges covered by panels
const trail = []; // earlier camera positions, for "back"

const root = document.documentElement;
const css = (name) => getComputedStyle(root).getPropertyValue(name).trim();
const isDark = () => root.dataset.theme === "dark";
const still = () => root.dataset.motion === "reduce";
const lean = () => saved.get("lowBandwidth", navigator.connection?.saveData ?? false);
export const settings = () => ({ mode: saved.get("mapMode", "3d"), look: saved.get("mapStyle", "standard"), quality: saved.get("mapQuality", "auto"), light: lean() });
export const supported = () => !flat;

function note(text) {
  const el = document.getElementById("map-note");
  el.textContent = text;
  el.hidden = !text;
}
// The library's own haze is switched off: light.js draws it, with the right edge.
const sky = () => ({ "sky-color": isDark() ? "#0b1a2e" : "#a9c9ea", "horizon-color": isDark() ? "#24486a" : "#dceaf8", "fog-color": isDark() ? "#0c1524" : "#f2f7fc", "atmosphere-blend": 0 });
let again = 0;
/** While the simple picture is shown, looks for the detailed map every half minute. */
function lookAgain() {
  clearTimeout(again);
  again = setTimeout(async () => {
    const s = settings();
    try { await composeStyle({ look: s.look, dark: isDark(), light: s.light }); } catch { return lookAgain(); }
    restyleMap();
  }, 30000);
}
async function loadStyle() {
  const s = settings();
  let style;
  clearTimeout(again);
  try {
    style = await composeStyle({ look: s.look, dark: isDark(), light: s.light });
    note("");
  } catch {
    note("The detailed map is not reachable. This is the simple picture kept in ADMS, without borders or names.");
    style = localStyle();
    lookAgain();
  }
  wrap.dataset.look = s.light ? "low" : s.look;
  return { ...style, projection: { type: s.mode === "3d" ? "globe" : "mercator" }, sky: sky() };
}

export const setHandlers = (on) => { handlers = on; };
const wrap = document.getElementById("map-wrap");
export function mountMap(slot, { region = "IN", padding = {} } = {}) {
  slot.append(wrap);
  starting ??= initMap();
  return starting.then(() => {
    if (!slot.isConnected) return;
    const full = slot.classList.contains("full");
    // Inside a page the wheel and one finger scroll the page, not the map.
    if (map) full ? map.cooperativeGestures.disable() : map.cooperativeGestures.enable();
    pad = { top: 0, bottom: 0, left: 0, right: 0, ...padding };
    resizeMap();
    map?.setPadding(pad);
    flat?.pad(pad);
    setHome(handlers.home?.());
    if (region) viewRegion(region, false);
  });
}
export const parkMap = () => { cancelPick(); closeCrowd(); demo = null; document.getElementById("map-park").append(wrap); };

/* Buttons on the map */
const tool = (id, ic, label, onclick, more) => h("button", { class: `m-${id}`, "aria-label": label, title: label, onclick, ...more }, icon(ic));
function controls() {
  const mode = h("button", { class: "m-mode", onclick: () => setMode(settings().mode === "3d" ? "2d" : "3d") });
  wrap.append(h("div", { class: "map-tools", role: "group", "aria-label": "Map controls" },
    tool("in", "plus", "Zoom in", () => (flat ? flat.zoom(1) : map.zoomIn({ duration: still() ? 0 : 300 }))), tool("out", "minus", "Zoom out", () => (flat ? flat.zoom(-1) : map.zoomOut({ duration: still() ? 0 : 300 }))),
    !flat && mode,
    !flat && tool("north", "compass", "Turn north up and look straight down", () => fly((o) => map.easeTo({ bearing: 0, pitch: 0, ...o }), 500)),
    tool("home", "globe", "Show the whole region", () => viewRegion(wrap.closest(".page") ? saved.get("region", "IN") : "IN")),
    !flat && tool("back", "rotate-ccw", "Back to the last position", goBack, { disabled: true }),
    tool("me", "locate-fixed", "Show where I am", locate)));
  drawMode();
}
function drawMode() {
  const b = wrap.querySelector(".m-mode"), d3 = settings().mode === "3d";
  if (!b) return;
  b.textContent = d3 ? "2D" : "3D";
  b.setAttribute("aria-label", b.title = d3 ? "Switch to the flat map" : "Switch to the globe");
}

async function initMap() {
  const box = document.getElementById("map");
  try {
    if (saved.get("noWebgl", false)) throw new Error("off");
    gl = await import("../vendor/maplibre-gl.mjs");
    map = new gl.Map({
      container: "map", style: await loadStyle(), bounds: INDIA, fitBoundsOptions: { padding: 20 }, attributionControl: { compact: true },
      maxPitch: settings().mode === "3d" ? 60 : 0, pixelRatio: ratio(), cooperativeGestures: true, fadeDuration: 0, refreshExpiredTiles: false,
      locale: { "Map.Title": "Map of alerts. Arrow keys move it, plus and minus zoom, Shift with arrows turns it. Every alert is also in the list." },
    });
  } catch {
    map = null;
    flat = flatMap(box, { select: (id) => handlers.select(id) });
    note("This browser cannot draw the detailed map, so this is a simple one. Every alert is also in the list.");
    setTimeout(() => note(""), 9000);
    controls();
    flat.show(shown());
    loadIndia().then((d) => d && flat.india(d.outline));
    return;
  }
  controls();
  if (settings().mode !== "3d") { map.dragRotate.disable(); map.touchZoomRotate.disableRotation(); }
  map.addControl(new gl.ScaleControl(), "bottom-left");
  map.setMissingStyleImageResolver(addPlacard);
  map.on("style.load", addLayers);
  // Credits start folded behind the (i) button instead of covering the map.
  map.once("style.load", () => document.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"));
  map.on("webglcontextlost", () => note("The graphics card stopped drawing the map. It is being restored. The list still works."));
  map.on("webglcontextrestored", () => { note(""); restyleMap(); });
  map.on("rotate", () => { const c = wrap.querySelector(".m-north .icon"); if (c) c.style.transform = `rotate(${-map.getBearing()}deg)`; });
  map.on("moveend", () => { handlers.moved?.(); awaitMarks(); });
  measure();

  const LAYERS = ["chosen", "incidents", "clusters", "zones-official", "zones-estimate"];
  map.on("click", (e) => {
    if (pickHandler) {
      const done = pickHandler;
      cancelPick();
      done(e.lngLat.wrap());
      return;
    }
    const hits = map.queryRenderedFeatures(e.point, { layers: LAYERS.filter((l) => map.getLayer(l)) });
    const marks = hits.filter((f) => ["chosen", "incidents", "clusters"].includes(f.layer.id)), hit = marks[0] ?? hits[0];
    if (!hit) return closeCrowd();
    if (hit.layer.id === "clusters") return void expandCluster(hit);
    // Several alerts can lie under one press: areas overlap. Then the person chooses.
    const ids = [...new Set((marks.length ? marks : hits).map((f) => f.properties.id))];
    ids.length > 1 ? crowd(ids, e.lngLat) : pick(ids[0]);
  });
  const label = new gl.Popup({ closeButton: false, closeOnClick: false, offset: 18, className: "map-label" });
  for (const layer of LAYERS) {
    map.on("mousemove", layer, (e) => {
      map.getCanvas().style.cursor = "pointer";
      const p = e.features[0].properties;
      if (p.title) label.setLngLat(e.lngLat).setText(p.title).addTo(map);
    });
    map.on("mouseleave", layer, () => { map.getCanvas().style.cursor = ""; label.remove(); });
  }
}

/* Drawing speed. Frames are only drawn when something changes. If they come too
   slowly while the map moves, it is drawn less finely. */
const speed = { moves: [], ratio: 1 };
const ratio = () => ({ low: 1, high: Math.min(devicePixelRatio, 2) }[settings().quality] ?? Math.min(devicePixelRatio, 1.25));
function measure() {
  let from = 0, n = 0, slow = 0;
  speed.ratio = ratio();
  map.on("movestart", () => { from = performance.now(); n = 0; });
  map.on("render", () => { n++; });
  map.on("moveend", () => {
    const ms = performance.now() - from;
    if (!from || ms < 300 || n < 4) return;
    const fps = (n / ms) * 1000;
    speed.moves = [...speed.moves.slice(-19), Math.round(fps)];
    slow = fps < 26 ? slow + 1 : 0;
    if (slow >= 2 && settings().quality === "auto" && speed.ratio > 0.75) { slow = 0; speed.ratio = Math.max(0.75, speed.ratio - 0.5); map.setPixelRatio(speed.ratio); }
  });
}
/** Frames a second in the last moves, and how finely the map is drawn. */
export const stats = () => ({ ...speed, library: gl?.getVersion?.(), mode: settings().mode, flat: !!flat, zoom: map?.getZoom(), idle: map?.loaded() });

/** The map itself, for the tests in scripts/ui_check. */
export const inspect = () => map;

/* Camera. It moves only after something the person did, and any touch stops it. */
const position = () => ({ center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() });
function fly(go, duration = 900, remember = true) {
  if (!map) return;
  if (remember) { trail.push(position()); if (trail.length > 20) trail.shift(); wrap.querySelector(".m-back").disabled = false; }
  go({ duration: still() ? 0 : duration });
}
function goBack() {
  const last = trail.pop();
  if (last) fly((o) => map.easeTo({ ...last, ...o }), 800, false);
  wrap.querySelector(".m-back").disabled = !trail.length;
}
function locate() {
  if (!navigator.geolocation) return toast("This browser cannot share a location.", { error: true });
  navigator.geolocation.getCurrentPosition(({ coords }) => { here = { name: "You are about here", lat: coords.latitude, lon: coords.longitude }; setHome(homePlace); flyTo(here.lon, here.lat, 8); },
    () => toast("Your location is not available. Search for a town instead.", { error: true }));
}
const pick = (id) => { closeCrowd(); (demo?.select ?? handlers.select)(id); };
let popup = null;
function closeCrowd() { popup?.remove(); popup = null; }
/** A short list, for alerts that lie on top of each other. */
function crowd(ids, at) {
  closeCrowd();
  const items = ids.map((id) => listed.find((i) => i.id === id)).filter(Boolean).sort((a, b) => RANK[b.severity] - RANK[a.severity]);
  const box = h("div", { class: "crowd" }, h("b", {}, `${items.length} alerts here`), h("ul", {}, items.map((i) => h("li", {}, h("button", { onclick: () => pick(i.id) }, placard(i.disaster_type, i.severity), h("span", {}, i.title))))));
  popup = new gl.Popup({ closeOnClick: false, maxWidth: "300px", className: "map-crowd" }).setLngLat(at).setDOMContent(box).addTo(map);
}
async function expandCluster(feature) {
  const source = map.getSource("incidents"), id = feature.properties.cluster_id;
  const [zoom, leaves] = await Promise.all([source.getClusterExpansionZoom(id), source.getClusterLeaves(id, feature.properties.point_count, 0)]);
  const [w, s, e, n] = boxOf(leaves.map((f) => f.geometry));
  // At the same spot, going closer would never part them.
  if (zoom > CLOSEST || Math.max(e - w, n - s) < 0.02) return crowd(leaves.map((f) => f.properties.id), feature.geometry.coordinates);
  fly((o) => map.easeTo({ center: feature.geometry.coordinates, zoom: zoom + 0.3, ...o }), 700);
}
/** A longer way takes a little longer, so the Earth turns at an even pace. */
const flight = (to, zoom) => { const c = map.getCenter(); return Math.min(2600, 650 + apart([c.lng, c.lat], to) * 14 + Math.abs(map.getZoom() - zoom) * 130); };
export function flyTo(lon, lat, zoom = 6) {
  if (flat) return flat.fly(lon, lat, zoom);
  if (!map) return;
  const z = Math.max(map.getZoom(), zoom);
  fly((o) => map.flyTo({ center: [lon, lat], zoom: z, ...o }), flight([lon, lat], z));
}
/** Shows a box: [west, south, east, north]. */
export function viewBox([w, s, e, n], { maxZoom = 11, pitch = 0, margin = 40, lift = 0 } = {}) {
  if (flat) return flat.fly((w + e) / 2, (s + n) / 2, Math.max(2, Math.min(maxZoom, Math.log2(360 / Math.max(e - w, (n - s) * 1.4)))));
  if (!map) return;
  const free = Math.min(wrap.clientWidth - pad.left - pad.right, wrap.clientHeight - pad.top - pad.bottom);
  const cam = map.cameraForBounds([[w, s], [e, n]], { padding: ((m) => ({ top: m, left: m, right: m, bottom: m + (free > 400 ? lift : 0) }))(Math.min(margin, free / 6)), maxZoom, bearing: 0 });
  if (!cam) return;
  fly((o) => map.flyTo({ ...cam, pitch: settings().mode === "3d" ? pitch : 0, bearing: 0, ...o }), flight([(w + e) / 2, (s + n) / 2], cam.zoom));
}
export function viewRegion(region, moving = true) {
  setFocus(region);
  if (flat) return flat.region(region);
  if (!map) return;
  const d3 = settings().mode === "3d", w = wrap.clientWidth - pad.left - pad.right, hgt = wrap.clientHeight - pad.top - pad.bottom, lat = 18;
  const whole = Math.max(0, Math.log2((Math.min(w, hgt) * 0.93 * Math.PI * Math.cos((lat * Math.PI) / 180)) / 512)), flatWhole = Math.max(0, Math.log2(w / 512));
  if (region !== "IN") return fly((o) => map.easeTo({ center: d3 ? [72, lat] : [20, lat], zoom: d3 ? whole : flatWhole, bearing: 0, pitch: 0, ...o }), moving ? 1400 : 0, moving);
  const cam = map.cameraForBounds(INDIA, { padding: Math.min(18, w / 20) });
  if (cam) fly((o) => map.easeTo({ ...cam, bearing: 0, pitch: 0, ...o }), moving ? 1400 : 0, moving);
}
/** Sets India apart from the land around it while the region is India. */
function setFocus(region) {
  focus = region;
  for (const l of ["india-shade", "india-glow", "india-line"]) if (ready && map?.getLayer(l)) map.setLayoutProperty(l, "visibility", focus === "IN" ? "visible" : "none");
}
/** The open alert's area, or its point when the source gave no area. */
export function fitSelected(lift = 0) {
  if (!wrap.closest(".page,.drawer")) return;
  if (map && zone.features.length) return viewBox(boxOf(zone.features.map((f) => f.geometry)), { margin: 60, lift });
  const i = listed.find((x) => x.id === selectedId);
  if (i?.lat != null) flyTo(i.lon, i.lat, 6);
}
/** Whether a point is inside the picture now. */
export const inView = (i) => !map || i.lat == null || map.getBounds().contains([i.lon, i.lat]);

/* What the map looks like */
export async function setMode(mode) {
  saved.set("mapMode", mode);
  drawMode();
  if (!map) return;
  const d3 = mode === "3d";
  if (!d3) map.jumpTo({ pitch: 0, bearing: 0 });
  map.setMaxPitch(d3 ? 60 : 0);
  d3 ? (map.dragRotate.enable(), map.touchZoomRotate.enableRotation()) : (map.dragRotate.disable(), map.touchZoomRotate.disableRotation());
  map.setProjection({ type: d3 ? "globe" : "mercator" });
  handlers.changed?.();
}
export function setLook(patch) {
  if (patch.look) saved.set("mapStyle", patch.look);
  if (patch.light !== undefined) saved.set("lowBandwidth", patch.light);
  if (patch.quality) { saved.set("mapQuality", patch.quality); if (map) map.setPixelRatio(speed.ratio = ratio()); }
  if (patch.look || patch.light !== undefined) restyleMap();
  handlers.changed?.();
}

/** Draws the same placard used in the list, so a marker and its row match. */
function addPlacard(id) {
  const [kind, type, severity, geometry] = id.split("|");
  if (map.hasImage(id)) return;
  if (kind === "hatch") return void map.addImage(id, hatch(type));
  if (kind === "count") {
    const c = Object.assign(document.createElement("canvas"), { width: 72, height: 48 }), g = c.getContext("2d");
    g.font = "700 27px Inter, system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = css(`--on-${severity}`);
    g.fillText(type, 36, 26);
    return void map.addImage(id, g.getImageData(0, 0, 72, 48), { pixelRatio: 2 });
  }
  // The dark base map names a dot icon that its own sprite lacks.
  if (kind !== "placard") return void map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
  const size = 72;
  const c = Object.assign(document.createElement("canvas"), { width: size, height: size });
  const g = c.getContext("2d"), round = geometry === "point" ? 30 : 14;
  // A second ring marks the severe level, so it does not rest on colour alone.
  if (severity === "critical") { g.beginPath(); g.roundRect(2, 2, 68, 68, round + 4); g.fillStyle = css("--critical"); g.fill(); }
  g.beginPath();
  // Round = the source gave only a point. Square = it stated an area.
  g.roundRect(7, 7, 58, 58, round);
  g.fillStyle = css(`--${severity}`);
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = "#ffffff";
  g.stroke();
  const inner = geometry === "point" ? 33 : 39;
  g.translate(36 - inner / 2, 36 - inner / 2);
  g.scale(inner / 24, inner / 24);
  g.lineWidth = 2.1;
  g.lineCap = g.lineJoin = "round";
  g.strokeStyle = css(`--on-${severity}`);
  g.stroke(new Path2D(glyphPath(type)));
  map.addImage(id, g.getImageData(0, 0, size, size), { pixelRatio: 2 });
}

/** Diagonal lines, so an estimate never looks like a solid official area. */
function hatch(severity) {
  const size = 16, c = Object.assign(document.createElement("canvas"), { width: size, height: size }), g = c.getContext("2d");
  g.strokeStyle = css(`--${severity}`);
  g.globalAlpha = 0.55;
  g.lineWidth = 2;
  for (const d of [-size, 0, size]) { g.beginPath(); g.moveTo(d - 2, size + 2); g.lineTo(d + size + 2, -2); g.stroke(); }
  return g.getImageData(0, 0, size, size);
}

function addLayers() {
  ready = true;
  const night = isDark() || ["satellite", "dark"].includes(settings().look) || settings().light;
  const text = night ? "#f5f8fc" : "#102039", halo = night ? "#070d18" : "#ffffff";
  const font = map.getStyle().glyphs ? ["Noto Sans Regular"] : null;
  const picture = settings().light || settings().look === "satellite", far = (a, b) => (picture ? a : byZoom(a, b));
  const say = (a, b) => (picture ? a : swap(a, b)), words = { "text-color": say("#ffffff", text), "text-halo-color": say("#04101ee6", halo), "text-halo-width": 1.6 };
  addIndia();
  // Place names stay above the warning colours, so an area never hides which town it covers.
  const names = map.getStyle().layers.find((l) => l.type === "symbol")?.id, under = (l) => map.addLayer(l, names);
  // Every live area, quietly; then the open alert's areas, clearly.
  map.addSource("zones", { type: "geojson", data: zones });
  under({ id: "zones-official", type: "fill", source: "zones", filter: ["get", "official"], paint: { "fill-color": ["get", "color"], "fill-opacity": far(0.24, 0.16) } });
  // A light edge under each line keeps the colour readable on the Earth picture.
  under({ id: "zones-edge", type: "line", source: "zones", paint: { "line-color": "#ffffff", "line-width": 2.6, "line-opacity": far(0.45, night ? 0 : 0.5) } });
  under({ id: "zones-official-line", type: "line", source: "zones", filter: ["get", "official"], paint: { "line-color": ["get", "color"], "line-width": 1.3, "line-opacity": 0.85 } });
  under({ id: "zones-estimate", type: "fill", source: "zones", filter: ["!", ["get", "official"]], paint: { "fill-pattern": ["concat", "hatch|", ["get", "severity"]] } });
  under({ id: "zones-estimate-line", type: "line", source: "zones", filter: ["!", ["get", "official"]], paint: { "line-color": ["get", "color"], "line-width": 1.3, "line-dasharray": [3, 2] } });
  map.addSource("zone", { type: "geojson", data: zone });
  map.addSource("zone-words", { type: "geojson", data: zone });
  under({ id: "zone-fill", type: "fill", source: "zone", filter: ["get", "official"], paint: { "fill-color": ["get", "color"], "fill-opacity": 0.3 } });
  under({ id: "zone-hatch", type: "fill", source: "zone", filter: ["!", ["get", "official"]], paint: { "fill-pattern": ["concat", "hatch|", ["get", "severity"]] } });
  under({ id: "zone-edge", type: "line", source: "zone", paint: { "line-color": night ? "#04101e" : "#ffffff", "line-width": 6, "line-opacity": 0.75 } });
  // Solid = drawn by the issuing agency. Dashed = estimated by ADMS.
  under({ id: "zone-official", type: "line", source: "zone", filter: ["get", "official"], paint: { "line-color": ["get", "color"], "line-width": 3 } });
  under({ id: "zone-estimate", type: "line", source: "zone", filter: ["!", ["get", "official"]], paint: { "line-color": ["get", "color"], "line-width": 2.2, "line-dasharray": [3, 2] } });
  if (font) map.addLayer({ id: "zone-name", type: "symbol", source: "zone-words", layout: { "text-field": ["case", ["get", "official"], "Drawn by the agency", "Estimated by ADMS"], "text-font": font, "text-size": 12, "symbol-placement": "line", "symbol-spacing": 340, "text-offset": [0, -0.9] }, paint: words });

  const firstName = map.getStyle().layers.find((l) => l.type === "symbol" || l["source-layer"] === "boundary")?.id;
  map.addLayer(lightLayer(() => isDark() || settings().look !== "standard" || settings().light), firstName ?? "zones-official");
  addRadar();
  map.addSource("places", { type: "geojson", data: places });
  map.addLayer({ id: "places", type: "circle", source: "places", paint: { "circle-radius": 6, "circle-color": ["match", ["get", "kind"], "ndrf_base", text, "#679cff"], "circle-stroke-width": 2, "circle-stroke-color": halo } });
  if (font) map.addLayer({ id: "places-label", type: "symbol", source: "places", layout: { "text-field": ["get", "name"], "text-font": font, "text-size": 12, "text-offset": [0, 0.9], "text-anchor": "top", "text-optional": true }, paint: words });

  const grouped = { type: "geojson", data: incidents, cluster: true, clusterRadius: 42, clusterMaxZoom: CLOSEST, clusterProperties: { worst: ["max", ["get", "rank"]] } };
  map.addSource("incidents", grouped);
  map.addSource("incidents-words", grouped);
  // Names appear once there is room, and never on top of each other.
  if (font) map.addLayer({ id: "incident-names", type: "symbol", source: "incidents-words", minzoom: 5.2, filter: named(), layout: { "text-field": ["get", "title"], "text-font": font, "text-size": 12, "text-max-width": 14, "text-variable-anchor": ["top", "bottom", "left", "right"], "text-radial-offset": 1.6, "symbol-sort-key": ["-", 0, ["get", "rank"]] }, paint: words });
  // A group looks like a mark: the colour of its worst level, a white edge, and a number for the sign.
  const worst = ["match", ["get", "worst"], 4, css("--critical"), 3, css("--high"), 2, css("--medium"), css("--low")], size = (more) => ["step", ["get", "point_count"], 14 + more, 10, 17 + more, 50, 21 + more];
  map.addLayer({ id: "cluster-halo", type: "circle", source: "incidents", filter: ["has", "point_count"], paint: { "circle-radius": size(6), "circle-color": worst, "circle-opacity": 0.3 } });
  map.addLayer({ id: "clusters", type: "circle", source: "incidents", filter: ["has", "point_count"], paint: { "circle-radius": size(0), "circle-color": worst, "circle-stroke-width": 2, "circle-stroke-color": "#ffffff" } });
  // The number is drawn by ADMS as a picture, so it needs no font from the map service.
  map.addLayer({ id: "cluster-count", type: "symbol", source: "incidents", filter: ["has", "point_count"], layout: { "icon-image": ["concat", "count|", ["get", "point_count_abbreviated"], "|", ["match", ["get", "worst"], 4, "critical", 3, "high", 2, "medium", "low"]], "icon-padding": 4, "icon-allow-overlap": true } });
  map.addLayer({
    id: "incidents", type: "symbol", source: "incidents", filter: ["!", ["has", "point_count"]],
    layout: {
      "icon-image": ["concat", "placard|", ["get", "type"], "|", ["get", "severity"], "|", ["get", "geometry"]],
      "icon-size": ["match", ["get", "severity"], "critical", 0.95, "high", 0.84, "medium", 0.74, 0.62],
      "icon-allow-overlap": true, "symbol-sort-key": ["get", "rank"],
    },
  });
  // The open alert is never part of a group, and always lies on top.
  map.addSource("chosen", { type: "geojson", data: chosen });
  map.addSource("chosen-words", { type: "geojson", data: chosen });
  map.addLayer({ id: "selected", type: "circle", source: "chosen", paint: { "circle-radius": 25, "circle-radius-transition": { duration: still() ? 0 : 450 }, "circle-color": "#38c8f5", "circle-opacity": 0.22, "circle-stroke-width": 3, "circle-stroke-color": "#38c8f5" } });
  map.addLayer({ id: "chosen", type: "symbol", source: "chosen", layout: { "icon-image": ["concat", "placard|", ["get", "type"], "|", ["get", "severity"], "|", ["get", "geometry"]], "icon-size": 1, "icon-allow-overlap": true, "icon-ignore-placement": true } });
  if (font) map.addLayer({ id: "chosen-name", type: "symbol", source: "chosen-words", layout: { "text-field": ["get", "title"], "text-font": font, "text-size": 13, "text-max-width": 16, "text-offset": [0, 2.3], "text-anchor": "top", "text-allow-overlap": true }, paint: { ...words, "text-halo-width": 2 } });
  map.addSource("home", { type: "geojson", data: home });
  map.addLayer({ id: "home", type: "circle", source: "home", paint: { "circle-radius": 7, "circle-color": "#38c8f5", "circle-stroke-width": 3, "circle-stroke-color": "#ffffff" } });
  if (font) map.addLayer({ id: "home-label", type: "symbol", source: "home", layout: { "text-field": ["get", "name"], "text-font": font, "text-size": 13, "text-offset": [0, 0.9], "text-anchor": "top" }, paint: words });
}

/** India's outline, and a shade over the land around it, for the country view. */
async function addIndia() {
  const style = map.style, shape = await loadIndia();
  if (!shape || map.style !== style || !ready || map.getSource("india")) return;
  const world = [[-180, -90], [180, -90], [180, 90], [-180, 90], [-180, -90]], visibility = focus === "IN" ? "visible" : "none", z = ["interpolate", ["linear"], ["zoom"]];
  const add = (geometry) => ({ type: "geojson", data: { type: "Feature", properties: {}, geometry }, tolerance: 0.2 });
  map.addSource("india-around", add({ type: "Polygon", coordinates: [world, ...shape.outline] }));
  map.addSource("india", add({ type: "MultiPolygon", coordinates: shape.outline.map((r) => [r]) }));
  const below = map.getStyle().layers.find((l) => l["source-layer"] === "boundary" || l.type === "symbol")?.id;
  map.addLayer({ id: "india-shade", type: "fill", source: "india-around", layout: { visibility }, paint: { "fill-antialias": false, "fill-color": "#04101f", "fill-opacity": [...z, 2.4, 0, 3.2, 0.42, 5, 0.36, 5.8, 0] } }, below);
  map.addLayer({ id: "india-glow", type: "line", source: "india", layout: { visibility, "line-join": "round" }, paint: { "line-color": "#7cc4ff", "line-width": [...z, 3, 5, 6, 12], "line-blur": [...z, 3, 5, 6, 12], "line-opacity": [...z, 2.4, 0, 3.2, 0.75, 5.2, 0.5, 6.4, 0] } }, below);
  map.addLayer({ id: "india-line", type: "line", source: "india", layout: { visibility, "line-join": "round" }, paint: { "line-color": "#f2f9ff", "line-width": 1.3, "line-opacity": [...z, 2.4, 0, 3.2, 0.9, 5.2, 0.7, 6.4, 0] } }, below);
}

// Words have their own copy of the data. The library holds back everything in a source until
// its letters have arrived, and a warning must never wait for a font.
const setData = (id, data) => { awaitMarks(); if (ready) for (const k of [id, `${id}-words`]) map.getSource(k)?.setData(data); };

// On a slow computer the markers can come seconds after the map. An empty map must not look
// like a place with no warnings, so the map says that they are still on their way.
const BUSY = "Drawing the warnings. Every alert is already in the list.";
let waiting = 0;
function awaitMarks(delay = 1200) {
  clearTimeout(waiting);
  waiting = setTimeout(() => {
    const words = wrap.querySelector(".map-note:not([hidden])")?.textContent, shows = words === BUSY;
    const busy = map && wrap.isConnected && wrap.offsetWidth && (!ready || ["zones", "zone", "incidents", "chosen"].some((id) => map.getSource(id) && !map.isSourceLoaded(id)));
    if (busy) { if (!words) note(BUSY); awaitMarks(300); } else if (shows) note("");
  }, delay);
}

let listed = [];
let demo = null; // { select, zones } while a record is shown in place of the live alerts
/** Shows a dated record instead of the live alerts. Leaving the page always ends it. */
export function setDemo(to) { demo = to && { ...to, zones: to.zones.map((f) => ({ ...f, geometry: unwrap(f.geometry) })) }; drawZones(); }
const shown = () => listed.filter((i) => view[i.geometry] !== false);
// A repeated notice at the same spot would print the open alert's name twice.
const named = () => ["all", ["!", ["has", "point_count"]], ["!=", ["get", "title"], listed.find((i) => i.id === selectedId)?.title ?? ""]];
const placed = (i) => Number.isFinite(i.lat) && Number.isFinite(i.lon) && Math.abs(i.lat) <= 90 && Math.abs(i.lon) <= 180;
const mark = (i) => ({ type: "Feature", geometry: { type: "Point", coordinates: [i.lon, i.lat] }, properties: { id: i.id, title: i.title, type: i.disaster_type, severity: i.severity, rank: RANK[i.severity], geometry: i.geometry } });
export function showIncidents(list) {
  listed = list;
  incidents = {
    type: "FeatureCollection",
    features: shown().filter((i) => i.id !== selectedId && placed(i)).map(mark),
  };
  const open = listed.find((i) => i.id === selectedId && placed(i));
  chosen = { type: "FeatureCollection", features: open ? [mark(open)] : [] };
  setData("chosen", chosen);
  if (ready && map.getLayer("incident-names")) map.setFilter("incident-names", named());
  setData("incidents", incidents);
  flat?.show(shown());
  drawZones();
}
/** Areas for the listed alerts. The open one is drawn in full elsewhere. */
export function setZones(features) { allZones = features.map((f) => ({ ...f, geometry: unwrap(f.geometry) })); drawZones(); }
function drawZones() {
  const by = new Map(listed.map((i) => [i.id, i]));
  zones = { type: "FeatureCollection", features: (demo?.zones ?? allZones).filter((f) => by.has(f.properties.id) && f.properties.id !== selectedId && view[f.properties.official ? "official" : "estimate"])
    .map((f) => { const i = by.get(f.properties.id); return { ...f, properties: { ...f.properties, title: i.title, severity: i.severity, color: css(`--${i.severity}`) } }; }) };
  setData("zones", zones);
  flat?.areas([...zones.features, ...zone.features].map((f) => ({ geometry: f.geometry, official: f.properties.official, severity: f.properties.severity })));
}
export function setView(patch) {
  view = { ...view, ...patch };
  showIncidents(listed);
  if (ready) for (const l of ["home", "home-label"]) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", view.home ? "visible" : "none");
}
export const getView = () => view;

export function markSelected(id) {
  selectedId = id ?? "";
  closeCrowd();
  if (ready && id && !still() && map.getLayer("selected")) { map.setPaintProperty("selected", "circle-radius", 12); setTimeout(() => map.getLayer("selected") && map.setPaintProperty("selected", "circle-radius", 25), 40); }
  if (!id) { setAreas([]); setPlaces([]); }
  showIncidents(listed);
}

/** The open alert's areas: [{ geometry, official }]. Fits them if asked. */
export function setAreas(areas, severity = "medium", fit = false) {
  const list = areas.filter((a) => a.geometry?.type);
  zone = { type: "FeatureCollection", features: list.map((a) => ({ type: "Feature", geometry: unwrap(a.geometry), properties: { official: !!a.official, severity, color: css(`--${severity}`) } })) };
  setData("zone", zone);
  if (flat) drawZones();
  if (fit) fitSelected();
}
export function setPlaces(list) {
  places = { type: "FeatureCollection", features: list.map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties: { name: p.name, kind: p.resource_type } })) };
  setData("places", places);
}
/** The chosen place, marked so warnings can be judged against it. */
export function setHome(place) {
  homePlace = place;
  home = { type: "FeatureCollection", features: [place, here].filter(Boolean).map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties: { name: p.name } })) };
  setData("home", home);
  flat?.home(place);
}

function addRadar() {
  if (!radar || map.getSource("radar")) return;
  map.addSource("radar", { type: "raster", tiles: [radar.tiles], tileSize: 256, maxzoom: 7, attribution: '<a href="https://www.rainviewer.com" target="_blank" rel="noopener">RainViewer</a>' });
  map.addLayer({ id: "radar", type: "raster", source: "radar", paint: { "raster-opacity": 0.65 } }, map.getLayer("zone-fill") ? "zone-fill" : undefined);
}
/** Latest rain radar picture. Returns its time, or null when switched off. */
export async function toggleRadar(on) {
  if (map?.getLayer("radar")) { map.removeLayer("radar"); map.removeSource("radar"); }
  radar = null;
  if (!on || !map) return null;
  const res = await fetch("https://api.rainviewer.com/public/weather-maps.json");
  if (!res.ok) throw new Error(`radar ${res.status}`);
  const data = await res.json();
  const last = data.radar.past.at(-1);
  radar = { tiles: `${data.host}${last.path}/256/{z}/{x}/{y}/2/1_1.png`, time: new Date(last.time * 1000) };
  if (ready) addRadar();
  return radar.time;
}

export function pickPoint(done) {
  if (!map) return false;
  pickHandler = done;
  document.getElementById("map").classList.add("picking");
  note("Press the map where the incident is. Press Esc to cancel.");
  return true;
}
export function cancelPick() {
  if (!pickHandler) return false;
  pickHandler = null;
  document.getElementById("map").classList.remove("picking");
  note("");
  return true;
}
export const resizeMap = () => { map?.resize(); flat?.draw(); };

export async function restyleMap() {
  if (!map) return;
  const style = await loadStyle();
  ready = false;
  // A whole new style also drops the placards, which are then drawn again in the new colours.
  map.setStyle(style, { diff: false });
  map.once("style.load", () => showIncidents(listed));
}
