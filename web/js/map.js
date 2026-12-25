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

let map, handlers, ready = false, pickHandler = null;
let incidents = EMPTY, zone = EMPTY, places = EMPTY, home = EMPTY, selectedId = "";
let radar = null; // { tiles, time } while the rain layer is on

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const isDark = () => document.documentElement.hasAttribute("data-dark");

async function loadStyle() {
  try {
    const res = await fetch(STYLES[isDark() ? "dark" : "light"]);
    if (!res.ok) throw new Error(res.status);
    note("");
    return await res.json();
  } catch {
    // Incidents still plot on a blank ground, so the picture survives a tile outage.
    note("Background map unavailable. Incidents are still shown.");
    return { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": css("--ground") } }] };
  }
}

function note(text) {
  const el = document.getElementById("map-note");
  el.textContent = text;
  el.hidden = !text;
}

export async function initMap(on) {
  handlers = on;
  const style = await loadStyle();
  try {
    map = new maplibregl.Map({
      container: "map", style, bounds: INDIA, fitBoundsOptions: { padding: 20 },
      attributionControl: { compact: true }, maxPitch: 0, dragRotate: false,
    });
  } catch {
    note("This browser cannot draw the map (WebGL is off). The incident list still works.");
    return;
  }
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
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
    const layers = ["incidents", "clusters"].filter((l) => map.getLayer(l));
    const [hit] = map.queryRenderedFeatures(e.point, { layers });
    if (!hit) return;
    if (hit.layer.id === "incidents") handlers.select(hit.properties.id);
    else expandCluster(hit);
  });
  for (const layer of ["incidents", "clusters"]) {
    map.on("mouseenter", layer, () => { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", layer, () => { map.getCanvas().style.cursor = ""; });
  }
}

async function expandCluster(feature) {
  const center = feature.geometry.coordinates;
  const zoom = await map.getSource("incidents").getClusterExpansionZoom(feature.properties.cluster_id);
  map.easeTo({ center, zoom: zoom + 0.3 });
}

/** Draws the same placard used in the list, so a marker and its row match. */
function addPlacard(id) {
  const [kind, type, severity] = id.split("|");
  if (map.hasImage(id)) return;
  // The dark base map names a dot icon that its own sprite lacks.
  if (kind !== "placard") return void map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
  const size = 64;
  const c = Object.assign(document.createElement("canvas"), { width: size, height: size });
  const g = c.getContext("2d");
  g.beginPath();
  g.roundRect(3, 3, 58, 58, 12);
  g.fillStyle = css(`--${severity}`);
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = css("--surface");
  g.stroke();
  g.translate(13, 13);
  g.scale(38 / 24, 38 / 24);
  g.lineWidth = 2.1;
  g.lineCap = g.lineJoin = "round";
  g.strokeStyle = severity === "medium" ? css("--on-medium") : "#fff";
  g.stroke(new Path2D(glyphPath(type)));
  map.addImage(id, g.getImageData(0, 0, size, size), { pixelRatio: 2 });
}

function addLayers() {
  ready = true;
  const font = map.getStyle().glyphs ? ["Noto Sans Regular"] : null;
  map.addSource("zone", { type: "geojson", data: zone });
  map.addLayer({ id: "zone-fill", type: "fill", source: "zone", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.16 } });
  // Solid = drawn by the issuing agency. Dashed = estimated by ADMS.
  map.addLayer({ id: "zone-official", type: "line", source: "zone", filter: ["get", "official"], paint: { "line-color": ["get", "color"], "line-width": 2.5 } });
  map.addLayer({ id: "zone-estimate", type: "line", source: "zone", filter: ["!", ["get", "official"]], paint: { "line-color": ["get", "color"], "line-width": 2, "line-dasharray": [3, 2] } });

  addRadar();
  map.addSource("places", { type: "geojson", data: places });
  map.addLayer({ id: "places", type: "circle", source: "places", paint: { "circle-radius": 6, "circle-color": ["match", ["get", "kind"], "ndrf_base", css("--ink"), css("--accent")], "circle-stroke-width": 2, "circle-stroke-color": css("--surface") } });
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
      "icon-image": ["concat", "placard|", ["get", "type"], "|", ["get", "severity"]],
      "icon-size": ["match", ["get", "severity"], "critical", 0.95, "high", 0.85, "medium", 0.75, 0.62],
      "icon-allow-overlap": true, "symbol-sort-key": ["get", "rank"],
    },
  });
  map.addSource("home", { type: "geojson", data: home });
  map.addLayer({ id: "home", type: "circle", source: "home", paint: { "circle-radius": 7, "circle-color": css("--accent"), "circle-stroke-width": 3, "circle-stroke-color": css("--surface") } });
  if (font) map.addLayer({ id: "home-label", type: "symbol", source: "home", layout: { "text-field": ["get", "name"], "text-font": font, "text-size": 13, "text-offset": [0, 0.9], "text-anchor": "top" }, paint: { "text-color": css("--ink"), "text-halo-color": css("--surface"), "text-halo-width": 2 } });
  map.addLayer({ id: "selected", type: "circle", source: "incidents", filter: ["==", ["get", "id"], selectedId], paint: { "circle-radius": 24, "circle-color": "transparent", "circle-stroke-width": 3, "circle-stroke-color": css("--accent") } });
}

const setData = (id, data) => { if (ready) map.getSource(id)?.setData(data); };

export function showIncidents(list) {
  incidents = {
    type: "FeatureCollection",
    features: list.filter((i) => i.lat !== null && i.lon !== null).map((i) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [i.lon, i.lat] },
      properties: { id: i.id, type: i.disaster_type, severity: i.severity, rank: RANK[i.severity] },
    })),
  };
  setData("incidents", incidents);
}

export function markSelected(id) {
  selectedId = id ?? "";
  if (ready && map.getLayer("selected")) map.setFilter("selected", ["==", ["get", "id"], selectedId]);
  if (!id) { setZone(null); setPlaces([]); }
}

export function flyTo(lon, lat, zoom = 6) {
  map?.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), zoom) });
}

export function setZone(geometry, official, severity, fit) {
  zone = geometry?.type
    ? { type: "FeatureCollection", features: [{ type: "Feature", geometry, properties: { official: !!official, color: css(`--${severity}`) } }] }
    : EMPTY;
  setData("zone", zone);
  if (geometry?.type && fit && map) {
    const b = new maplibregl.LngLatBounds();
    (function walk(c) { typeof c[0] === "number" ? b.extend(c) : c.forEach(walk); })(geometry.coordinates);
    map.fitBounds(b, { padding: 60, maxZoom: 11 });
  }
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

export function viewRegion(region) {
  if (!map) return;
  if (region === "IN") map.fitBounds(INDIA, { padding: 20 });
  else map.easeTo({ center: [60, 20], zoom: 1.3 });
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
  map.listImages().filter((i) => i.startsWith("placard|")).forEach((i) => map.removeImage(i));
  map.setStyle(await loadStyle(), { diff: false });
}
