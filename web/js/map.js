import * as maplibregl from "../vendor/maplibre-gl.mjs";
import { glyphPath } from "./ui.js";

// Free vector tiles, no key: openfreemap.org (© OpenMapTiles © OpenStreetMap)
const STYLES = {
  light: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
};
const INDIA = [[67.5, 6.2], [97.8, 36.2]];
const RANK = { low: 1, medium: 2, high: 3, critical: 4 };
const EMPTY = { type: "FeatureCollection", features: [] };

let map, starting = null, handlers = {}, ready = false, pickHandler = null;
let incidents = EMPTY, zones = EMPTY, zone = EMPTY, places = EMPTY, home = EMPTY, selectedId = "";
let allZones = [], view = { official: true, estimate: true, point: true, home: true };
let radar = null; // { tiles, time } while the rain layer is on

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const isDark = () => document.documentElement.hasAttribute("data-dark");

async function loadStyle() {
  try {
    const res = await fetch(STYLES[isDark() ? "dark" : "light"]);
    if (!res.ok) throw new Error(res.status);
    note("");
    return tint(await res.json());
  } catch {
    // Incidents still plot on a blank ground, so the picture survives a tile outage.
    note("Background map unavailable. Incidents are still shown.");
    return { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": css("--ground") } }] };
  }
}

/** The dark base map is neutral grey. Give it the app's navy, and quieter land. */
function tint(style) {
  if (!isDark()) return style;
  const paint = (l, key, value) => { l.paint = { ...l.paint, [key]: value }; };
  for (const l of style.layers) {
    const of = l["source-layer"];
    if (l.type === "background") paint(l, "background-color", "#1d1f23");
    else if (l.type === "fill" && of === "water") paint(l, "fill-color", "#0e0f11");
    else if (l.type === "line" && of === "waterway") paint(l, "line-color", "#121316");
    else if (l.type === "fill" && ["landcover", "landuse", "park"].includes(of)) paint(l, "fill-color", "#22252a");
    else if (l.type === "line" && of === "boundary") paint(l, "line-color", "#6b727c");
  }
  return style;
}

function note(text) {
  const el = document.getElementById("map-note");
  el.textContent = text;
  el.hidden = !text;
}

export const setHandlers = (on) => { handlers = on; };
const wrap = document.getElementById("map-wrap");
/** The one map moves between pages; making a new one each time is slow. */
export function mountMap(slot, { region = "IN", padding } = {}) {
  slot.append(wrap);
  starting ??= initMap();
  return starting.then(() => { if (!slot.isConnected) return; map?.resize(); setHome(handlers.home?.()); if (region) viewRegion(region, padding); });
}
export const parkMap = () => { cancelPick(); document.getElementById("map-park").append(wrap); };

async function initMap() {
  const style = await loadStyle();
  try {
    map = new maplibregl.Map({
      container: "map", style, bounds: INDIA, fitBoundsOptions: { padding: 20 },
      attributionControl: { compact: true }, maxPitch: 0,
    });
  } catch {
    note("This browser cannot draw the map (WebGL is off). The incident list still works.");
    return;
  }
  map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: false }), "top-right");
  map.addControl(new maplibregl.ScaleControl(), "bottom-right");
  map.setMissingStyleImageResolver(addPlacard);
  map.on("style.load", addLayers);
  // Credits start folded behind the (i) button instead of covering the map.
  map.once("load", () => document.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"));

  map.on("click", (e) => {
    if (pickHandler) {
      const done = pickHandler;
      cancelPick();
      done(e.lngLat.wrap());
      return;
    }
    const hits = map.queryRenderedFeatures(e.point, { layers: ["incidents", "clusters", "zones-official", "zones-estimate"].filter((l) => map.getLayer(l)) });
    const hit = hits.find((f) => ["incidents", "clusters"].includes(f.layer.id)) ?? hits[0];
    if (!hit) return;
    if (hit.layer.id === "clusters") expandCluster(hit);
    else handlers.select(hit.properties.id);
  });
  const label = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 16, className: "map-label" });
  for (const layer of ["incidents", "clusters", "zones-official", "zones-estimate"]) {
    map.on("mousemove", layer, (e) => {
      map.getCanvas().style.cursor = "pointer";
      const name = e.features[0].properties.title;
      if (name) label.setLngLat(e.lngLat).setText(name).addTo(map);
    });
    map.on("mouseleave", layer, () => { map.getCanvas().style.cursor = ""; label.remove(); });
  }
}

async function expandCluster(feature) {
  const center = feature.geometry.coordinates;
  const zoom = await map.getSource("incidents").getClusterExpansionZoom(feature.properties.cluster_id);
  map.easeTo({ center, zoom: zoom + 0.3 });
}

/** Draws the same placard used in the list, so a marker and its row match. */
function addPlacard(id) {
  const [kind, type, severity, geometry] = id.split("|");
  if (map.hasImage(id)) return;
  if (kind === "hatch") return void map.addImage(id, hatch(type));
  // The dark base map names a dot icon that its own sprite lacks.
  if (kind !== "placard") return void map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
  const size = 64;
  const c = Object.assign(document.createElement("canvas"), { width: size, height: size });
  const g = c.getContext("2d");
  g.beginPath();
  // Round = the source gave only a point. Square = it stated an area.
  g.roundRect(3, 3, 58, 58, geometry === "point" ? 29 : 12);
  g.fillStyle = css(`--${severity}`);
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = css("--surface");
  g.stroke();
  const inner = geometry === "point" ? 32 : 38;
  g.translate(32 - inner / 2, 32 - inner / 2);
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
  g.globalAlpha = 0.5;
  g.lineWidth = 2;
  for (const d of [-size, 0, size]) { g.beginPath(); g.moveTo(d - 2, size + 2); g.lineTo(d + size + 2, -2); g.stroke(); }
  return g.getImageData(0, 0, size, size);
}

function addLayers() {
  ready = true;
  const font = map.getStyle().glyphs ? ["Noto Sans Regular"] : null;
  // Every live area, quietly; then the open alert's areas, clearly.
  map.addSource("zones", { type: "geojson", data: zones });
  map.addLayer({ id: "zones-official", type: "fill", source: "zones", filter: ["get", "official"], paint: { "fill-color": ["get", "color"], "fill-opacity": 0.14 } });
  map.addLayer({ id: "zones-official-line", type: "line", source: "zones", filter: ["get", "official"], paint: { "line-color": ["get", "color"], "line-width": 1.2, "line-opacity": 0.8 } });
  map.addLayer({ id: "zones-estimate", type: "fill", source: "zones", filter: ["!", ["get", "official"]], paint: { "fill-pattern": ["concat", "hatch|", ["get", "severity"]] } });
  map.addLayer({ id: "zones-estimate-line", type: "line", source: "zones", filter: ["!", ["get", "official"]], paint: { "line-color": ["get", "color"], "line-width": 1.2, "line-dasharray": [3, 2] } });
  map.addSource("zone", { type: "geojson", data: zone });
  map.addLayer({ id: "zone-fill", type: "fill", source: "zone", filter: ["get", "official"], paint: { "fill-color": ["get", "color"], "fill-opacity": 0.22 } });
  map.addLayer({ id: "zone-hatch", type: "fill", source: "zone", filter: ["!", ["get", "official"]], paint: { "fill-pattern": ["concat", "hatch|", ["get", "severity"]] } });
  // Solid = drawn by the issuing agency. Dashed = estimated by ADMS.
  map.addLayer({ id: "zone-official", type: "line", source: "zone", filter: ["get", "official"], paint: { "line-color": ["get", "color"], "line-width": 2.5 } });
  map.addLayer({ id: "zone-estimate", type: "line", source: "zone", filter: ["!", ["get", "official"]], paint: { "line-color": ["get", "color"], "line-width": 2, "line-dasharray": [3, 2] } });

  addRadar();
  map.addSource("places", { type: "geojson", data: places });
  map.addLayer({ id: "places", type: "circle", source: "places", paint: { "circle-radius": 6, "circle-color": ["match", ["get", "kind"], "ndrf_base", css("--ink"), css("--accent-ink")], "circle-stroke-width": 2, "circle-stroke-color": css("--surface") } });
  if (font) map.addLayer({ id: "places-label", type: "symbol", source: "places", layout: { "text-field": ["get", "name"], "text-font": font, "text-size": 12, "text-offset": [0, 0.9], "text-anchor": "top", "text-optional": true }, paint: { "text-color": css("--ink"), "text-halo-color": css("--surface"), "text-halo-width": 1.5 } });

  map.addSource("incidents", {
    type: "geojson", data: incidents, cluster: true, clusterRadius: 38, clusterMaxZoom: 8,
    clusterProperties: { worst: ["max", ["get", "rank"]] },
  });
  map.addLayer({
    id: "clusters", type: "circle", source: "incidents", filter: ["has", "point_count"],
    paint: {
      "circle-radius": ["step", ["get", "point_count"], 15, 10, 19, 50, 24],
      "circle-color": css("--surface"),
      "circle-stroke-width": 4,
      "circle-stroke-color": ["match", ["get", "worst"], 4, css("--critical"), 3, css("--high"), 2, css("--medium"), css("--low")],
    },
  });
  if (font) map.addLayer({ id: "cluster-count", type: "symbol", source: "incidents", filter: ["has", "point_count"], layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": font, "text-size": 13, "text-allow-overlap": true }, paint: { "text-color": css("--ink") } });
  map.addLayer({
    id: "incidents", type: "symbol", source: "incidents", filter: ["!", ["has", "point_count"]],
    layout: {
      "icon-image": ["concat", "placard|", ["get", "type"], "|", ["get", "severity"], "|", ["get", "geometry"]],
      "icon-size": ["match", ["get", "severity"], "critical", 0.95, "high", 0.85, "medium", 0.75, 0.62],
      "icon-allow-overlap": true, "symbol-sort-key": ["get", "rank"],
    },
  });
  map.addSource("home", { type: "geojson", data: home });
  map.addLayer({ id: "home", type: "circle", source: "home", paint: { "circle-radius": 7, "circle-color": css("--cyan"), "circle-stroke-width": 3, "circle-stroke-color": css("--surface") } });
  if (font) map.addLayer({ id: "home-label", type: "symbol", source: "home", layout: { "text-field": ["get", "name"], "text-font": font, "text-size": 13, "text-offset": [0, 0.9], "text-anchor": "top" }, paint: { "text-color": css("--ink"), "text-halo-color": css("--surface"), "text-halo-width": 2 } });
  map.addLayer({ id: "selected", type: "circle", source: "incidents", filter: ["==", ["get", "id"], selectedId], paint: { "circle-radius": 24, "circle-color": "transparent", "circle-stroke-width": 3, "circle-stroke-color": css("--cyan") } });
}

const setData = (id, data) => { if (ready) map.getSource(id)?.setData(data); };

let listed = [];
export function showIncidents(list) {
  listed = list;
  incidents = {
    type: "FeatureCollection",
    features: list.filter((i) => i.lat !== null && i.lon !== null && view[i.geometry] !== false).map((i) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [i.lon, i.lat] },
      properties: { id: i.id, title: i.title, type: i.disaster_type, severity: i.severity, rank: RANK[i.severity], geometry: i.geometry },
    })),
  };
  setData("incidents", incidents);
  drawZones();
}
/** Areas for the listed alerts. The open one is drawn in full elsewhere. */
export function setZones(features) { allZones = features; drawZones(); }
function drawZones() {
  const by = new Map(listed.map((i) => [i.id, i]));
  zones = { type: "FeatureCollection", features: allZones.filter((f) => by.has(f.properties.id) && f.properties.id !== selectedId && view[f.properties.official ? "official" : "estimate"])
    .map((f) => { const i = by.get(f.properties.id); return { ...f, properties: { ...f.properties, title: i.title, severity: i.severity, color: css(`--${i.severity}`) } }; }) };
  setData("zones", zones);
}
export function setView(patch) {
  view = { ...view, ...patch };
  showIncidents(listed);
  if (ready) for (const l of ["home", "home-label"]) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", view.home ? "visible" : "none");
}
export const getView = () => view;

export function markSelected(id) {
  selectedId = id ?? "";
  if (ready && map.getLayer("selected")) map.setFilter("selected", ["==", ["get", "id"], selectedId]);
  if (!id) { setAreas([]); setPlaces([]); }
  drawZones();
}

export function flyTo(lon, lat, zoom = 6) {
  map?.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), zoom) });
}

/** The open alert's areas: [{ geometry, official }]. Fits the first one if asked. */
export function setAreas(areas, severity = "medium", fit = false) {
  const list = areas.filter((a) => a.geometry?.type);
  zone = { type: "FeatureCollection", features: list.map((a) => ({ type: "Feature", geometry: a.geometry, properties: { official: !!a.official, severity, color: css(`--${severity}`) } })) };
  setData("zone", zone);
  if (!list.length || !fit || !map || !wrap.closest(".page")) return;
  const b = new maplibregl.LngLatBounds();
  for (const a of list) (function walk(c) { typeof c[0] === "number" ? b.extend(c) : c.forEach(walk); })(a.geometry.coordinates ?? a.geometry.geometries.flatMap((g) => g.coordinates));
  map.fitBounds(b, { padding: 60, maxZoom: 11 });
}

export function setPlaces(list) {
  places = { type: "FeatureCollection", features: list.map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties: { name: p.name, kind: p.resource_type } })) };
  setData("places", places);
}

/** The first of the user's places, marked so warnings can be judged against it. */
export function setHome(place) {
  home = place ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [place.lon, place.lat] }, properties: { name: place.name } }] } : EMPTY;
  setData("home", home);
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

export function viewRegion(region, padding = 20) {
  if (!map) return;
  if (region === "IN") map.fitBounds(INDIA, { padding });
  else map.easeTo({ center: [30, 20], zoom: wrap.clientWidth < 700 ? 0.3 : 1.2 });
}

export function pickPoint(done) {
  if (!map) return false;
  pickHandler = done;
  document.getElementById("map").classList.add("picking");
  note("Click the map where the incident is. Press Esc to cancel.");
  return true;
}
export function cancelPick() {
  if (!pickHandler) return false;
  pickHandler = null;
  document.getElementById("map").classList.remove("picking");
  note("");
  return true;
}
export const mapCentre = () => map?.getCenter().wrap();
export const resizeMap = () => map?.resize();

export async function restyleMap() {
  if (!map) return;
  ready = false;
  // Placards are drawn from theme colours, so redraw them all.
  map.listImages().filter((i) => /^(placard|hatch)\|/.test(i)).forEach((i) => map.removeImage(i));
  map.setStyle(await loadStyle(), { diff: false });
  map.once("style.load", () => showIncidents(listed));
}
