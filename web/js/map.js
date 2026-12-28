// The one map of the app: a globe or a flat map, with the alerts on it. Pages
// borrow it in turn, because making a new one each time is slow. The drawing
// library is only fetched when a page first asks for a map.
import { glyphPath, h, icon, toast } from "./ui.js";
import { saved } from "./store.js";
import { composeStyle, localStyle } from "./basemap.js";
import { flatMap } from "./flat.js";

let gl; // the MapLibre library
const INDIA = [[67.5, 6.2], [97.8, 36.2]];
const RANK = { low: 1, medium: 2, high: 3, critical: 4 };
const EMPTY = { type: "FeatureCollection", features: [] };

let map, flat = null, starting = null, handlers = {}, ready = false, pickHandler = null;
let incidents = EMPTY, zones = EMPTY, zone = EMPTY, places = EMPTY, home = EMPTY, homePlace = null, here = null, selectedId = "";
let allZones = [], view = { official: true, estimate: true, point: true, home: true };
let radar = null; // { tiles, time } while the rain layer is on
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
const sky = () => ({ "sky-color": isDark() ? "#0b1a2e" : "#a9c9ea", "horizon-color": isDark() ? "#38698f" : "#e6f0fa", "fog-color": isDark() ? "#0c1524" : "#ffffff", "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.85, 4, 0.7, 7, 0] });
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
export function mountMap(slot, { region = "IN", padding } = {}) {
  slot.append(wrap);
  starting ??= initMap();
  return starting.then(() => {
    if (!slot.isConnected) return;
    const full = slot.classList.contains("full");
    // Inside a page the wheel and one finger scroll the page, not the map.
    if (map) full ? map.cooperativeGestures.disable() : map.cooperativeGestures.enable();
    resizeMap();
    setHome(handlers.home?.());
    if (region) viewRegion(region, padding, false);
  });
}
export const parkMap = () => { cancelPick(); document.getElementById("map-park").append(wrap); };

/* Buttons on the map */
const tool = (id, ic, label, onclick, more) => h("button", { class: `m-${id}`, "aria-label": label, title: label, onclick, ...more }, icon(ic));
function controls() {
  const mode = h("button", { class: "m-mode", onclick: () => setMode(settings().mode === "3d" ? "2d" : "3d") });
  wrap.append(h("div", { class: "map-tools", role: "group", "aria-label": "Map controls" },
    tool("in", "plus", "Zoom in", () => (flat ? flat.zoom(1) : map.zoomIn({ duration: still() ? 0 : 300 }))), tool("out", "minus", "Zoom out", () => (flat ? flat.zoom(-1) : map.zoomOut({ duration: still() ? 0 : 300 }))),
    !flat && mode,
    !flat && tool("north", "compass", "Turn north up and look straight down", () => fly((o) => map.easeTo({ bearing: 0, pitch: 0, ...o }), 500)),
    tool("home", "globe", "Show the whole region", () => viewRegion(saved.get("region", "IN"))),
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
  map.on("moveend", () => handlers.moved?.());
  measure();

  const LAYERS = ["incidents", "clusters", "zones-official", "zones-estimate"];
  map.on("click", (e) => {
    if (pickHandler) {
      const done = pickHandler;
      cancelPick();
      done(e.lngLat.wrap());
      return;
    }
    const hits = map.queryRenderedFeatures(e.point, { layers: LAYERS.filter((l) => map.getLayer(l)) });
    const hit = hits.find((f) => ["incidents", "clusters"].includes(f.layer.id)) ?? hits[0];
    if (!hit) return;
    if (hit.layer.id === "clusters") expandCluster(hit);
    else handlers.select(hit.properties.id);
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
async function expandCluster(feature) {
  const zoom = await map.getSource("incidents").getClusterExpansionZoom(feature.properties.cluster_id);
  fly((o) => map.easeTo({ center: feature.geometry.coordinates, zoom: zoom + 0.3, ...o }), 700);
}
export function flyTo(lon, lat, zoom = 6) {
  if (flat) return flat.fly(lon, lat, zoom);
  fly((o) => map.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), zoom), ...o }), 1200);
}
export function viewRegion(region, padding = 20, moving = true) {
  if (flat) return flat.region(region);
  if (!map) return;
  const w = wrap.clientWidth, hgt = wrap.clientHeight, lat = 20;
  const whole = Math.max(0, Math.log2((Math.min(w, hgt) * 0.84 * Math.PI * Math.cos((lat * Math.PI) / 180)) / 512));
  const flatWhole = Math.max(0, Math.log2(w / 512));
  fly((o) => (region === "IN" ? map.fitBounds(INDIA, { padding, bearing: 0, pitch: 0, ...o }) : map.easeTo({ center: settings().mode === "3d" ? [72, lat] : [30, lat], zoom: settings().mode === "3d" ? whole : flatWhole, bearing: 0, pitch: 0, ...o })), moving ? 1100 : 0, moving);
}
function boundsOf(list) {
  const b = new gl.LngLatBounds();
  for (const a of list) (function walk(c) { typeof c[0] === "number" ? b.extend(c) : c.forEach(walk); })(a.geometry.coordinates ?? a.geometry.geometries.flatMap((g) => g.coordinates));
  return b;
}
/** The open alert's area, or its point when the source gave no area. */
export function fitSelected() {
  if (!wrap.closest(".page,.drawer")) return;
  if (map && zone.features.length) return fly((o) => map.fitBounds(boundsOf(zone.features), { padding: Math.min(60, wrap.clientHeight / 6), maxZoom: 11, ...o }), 1000);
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
  const text = night ? "#f5f8fc" : "#102039", halo = night ? "#070d18" : "#ffffff", ring = "#ffffff";
  const font = map.getStyle().glyphs ? ["Noto Sans Regular"] : null;
  const words = { "text-color": text, "text-halo-color": halo, "text-halo-width": 1.8 };
  // Every live area, quietly; then the open alert's areas, clearly.
  map.addSource("zones", { type: "geojson", data: zones });
  map.addLayer({ id: "zones-official", type: "fill", source: "zones", filter: ["get", "official"], paint: { "fill-color": ["get", "color"], "fill-opacity": 0.15 } });
  map.addLayer({ id: "zones-official-line", type: "line", source: "zones", filter: ["get", "official"], paint: { "line-color": ["get", "color"], "line-width": 1.3, "line-opacity": 0.85 } });
  map.addLayer({ id: "zones-estimate", type: "fill", source: "zones", filter: ["!", ["get", "official"]], paint: { "fill-pattern": ["concat", "hatch|", ["get", "severity"]] } });
  map.addLayer({ id: "zones-estimate-line", type: "line", source: "zones", filter: ["!", ["get", "official"]], paint: { "line-color": ["get", "color"], "line-width": 1.3, "line-dasharray": [3, 2] } });
  map.addSource("zone", { type: "geojson", data: zone });
  map.addLayer({ id: "zone-fill", type: "fill", source: "zone", filter: ["get", "official"], paint: { "fill-color": ["get", "color"], "fill-opacity": 0.26 } });
  map.addLayer({ id: "zone-hatch", type: "fill", source: "zone", filter: ["!", ["get", "official"]], paint: { "fill-pattern": ["concat", "hatch|", ["get", "severity"]] } });
  // Solid = drawn by the issuing agency. Dashed = estimated by ADMS.
  map.addLayer({ id: "zone-official", type: "line", source: "zone", filter: ["get", "official"], paint: { "line-color": ["get", "color"], "line-width": 3 } });
  map.addLayer({ id: "zone-estimate", type: "line", source: "zone", filter: ["!", ["get", "official"]], paint: { "line-color": ["get", "color"], "line-width": 2.2, "line-dasharray": [3, 2] } });
  if (font) map.addLayer({ id: "zone-name", type: "symbol", source: "zone", layout: { "text-field": ["case", ["get", "official"], "Drawn by the agency", "Estimated by ADMS"], "text-font": font, "text-size": 12, "symbol-placement": "line", "symbol-spacing": 340, "text-offset": [0, -0.9] }, paint: words });

  addRadar();
  map.addSource("places", { type: "geojson", data: places });
  map.addLayer({ id: "places", type: "circle", source: "places", paint: { "circle-radius": 6, "circle-color": ["match", ["get", "kind"], "ndrf_base", text, "#679cff"], "circle-stroke-width": 2, "circle-stroke-color": halo } });
  if (font) map.addLayer({ id: "places-label", type: "symbol", source: "places", layout: { "text-field": ["get", "name"], "text-font": font, "text-size": 12, "text-offset": [0, 0.9], "text-anchor": "top", "text-optional": true }, paint: words });

  map.addSource("incidents", {
    type: "geojson", data: incidents, cluster: true, clusterRadius: 40, clusterMaxZoom: 8,
    clusterProperties: { worst: ["max", ["get", "rank"]] },
  });
  map.addLayer({ id: "selected", type: "circle", source: "incidents", filter: ["==", ["get", "id"], selectedId], paint: { "circle-radius": 25, "circle-radius-transition": { duration: still() ? 0 : 450 }, "circle-color": "#38c8f5", "circle-opacity": 0.18, "circle-stroke-width": 3, "circle-stroke-color": "#38c8f5" } });
  map.addLayer({
    id: "clusters", type: "circle", source: "incidents", filter: ["has", "point_count"],
    paint: {
      "circle-radius": ["step", ["get", "point_count"], 16, 10, 20, 50, 25],
      "circle-color": halo, "circle-stroke-width": 4,
      "circle-stroke-color": ["match", ["get", "worst"], 4, css("--critical"), 3, css("--high"), 2, css("--medium"), css("--low")],
    },
  });
  map.addLayer({ id: "cluster-count", type: "symbol", source: "incidents", filter: ["has", "point_count"], layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": font ?? ["sans-serif"], "text-size": 13, "text-allow-overlap": true }, paint: { "text-color": text } });
  map.addLayer({
    id: "incidents", type: "symbol", source: "incidents", filter: ["!", ["has", "point_count"]],
    layout: {
      "icon-image": ["concat", "placard|", ["get", "type"], "|", ["get", "severity"], "|", ["get", "geometry"]],
      "icon-size": ["match", ["get", "severity"], "critical", 0.95, "high", 0.84, "medium", 0.74, 0.62],
      "icon-allow-overlap": true, "symbol-sort-key": ["get", "rank"],
    },
  });
  // Names appear once there is room, and never on top of each other.
  if (font) map.addLayer({ id: "incident-names", type: "symbol", source: "incidents", minzoom: 5.2, filter: ["!", ["has", "point_count"]], layout: { "text-field": ["get", "title"], "text-font": font, "text-size": 12, "text-max-width": 14, "text-variable-anchor": ["top", "bottom", "left", "right"], "text-radial-offset": 1.6, "symbol-sort-key": ["-", 0, ["get", "rank"]] }, paint: words });
  map.addSource("home", { type: "geojson", data: home });
  map.addLayer({ id: "home", type: "circle", source: "home", paint: { "circle-radius": 7, "circle-color": "#38c8f5", "circle-stroke-width": 3, "circle-stroke-color": ring } });
  if (font) map.addLayer({ id: "home-label", type: "symbol", source: "home", layout: { "text-field": ["get", "name"], "text-font": font, "text-size": 13, "text-offset": [0, 0.9], "text-anchor": "top" }, paint: words });
}

const setData = (id, data) => { if (ready) map.getSource(id)?.setData(data); };

let listed = [];
const shown = () => listed.filter((i) => view[i.geometry] !== false);
export function showIncidents(list) {
  listed = list;
  incidents = {
    type: "FeatureCollection",
    features: shown().filter((i) => i.lat !== null && i.lon !== null).map((i) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [i.lon, i.lat] },
      properties: { id: i.id, title: i.title, type: i.disaster_type, severity: i.severity, rank: RANK[i.severity], geometry: i.geometry },
    })),
  };
  setData("incidents", incidents);
  flat?.show(shown());
  drawZones();
}
/** Areas for the listed alerts. The open one is drawn in full elsewhere. */
export function setZones(features) { allZones = features; drawZones(); }
function drawZones() {
  const by = new Map(listed.map((i) => [i.id, i]));
  zones = { type: "FeatureCollection", features: allZones.filter((f) => by.has(f.properties.id) && f.properties.id !== selectedId && view[f.properties.official ? "official" : "estimate"])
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
  if (ready && map.getLayer("selected")) {
    map.setFilter("selected", ["==", ["get", "id"], selectedId]);
    if (id && !still()) { map.setPaintProperty("selected", "circle-radius", 12); setTimeout(() => map.getLayer("selected") && map.setPaintProperty("selected", "circle-radius", 25), 40); }
  }
  if (!id) { setAreas([]); setPlaces([]); }
  drawZones();
}

/** The open alert's areas: [{ geometry, official }]. Fits them if asked. */
export function setAreas(areas, severity = "medium", fit = false) {
  const list = areas.filter((a) => a.geometry?.type);
  zone = { type: "FeatureCollection", features: list.map((a) => ({ type: "Feature", geometry: a.geometry, properties: { official: !!a.official, severity, color: css(`--${severity}`) } })) };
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
