// The background pictures behind the alerts, and how each one looks.
// Everything here is free, needs no key, and is credited on the map itself.
const VECTOR = {
  light: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
};
const NASA = '<a href="https://earthdata.nasa.gov/gibs" target="_blank" rel="noopener">NASA GIBS / ESDIS, Blue Marble</a>';
const TERRAIN = '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Terrain Tiles: Mapzen, USGS, NOAA and others</a>';

export const LOOKS = {
  standard: ["Standard", "Borders and towns. Follows the light or dark theme."],
  dark: ["Dark", "The standard map in dark colours, whatever the theme."],
  satellite: ["Satellite", "NASA's Blue Marble, a cloud-free picture put together from many days. It is not a current photograph."],
  terrain: ["Terrain", "The standard map with hills and valleys shaded from height data."],
};

const PALETTE = {
  dark: { land: "#1a2c44", water: "#0a1829", river: "#0f2238", green: "#1d3149", road: "#29405d", border: "#7f9bba", text: "#d2ddec", halo: "#0c1524" },
  light: { land: "#f5f8fb", water: "#c3d8ec", river: "#b3cde6", green: "#e8f0ee", road: "#dde5ee", border: "#7d93ac", text: "#33465e", halo: "#ffffff" },
};
const paint = (l, values) => { l.paint = { ...l.paint, ...values }; };

function tint(style, dark) {
  const c = PALETTE[dark ? "dark" : "light"];
  for (const l of style.layers) {
    const of = l["source-layer"];
    if (l.type === "background") paint(l, { "background-color": c.land });
    else if (of === "water" && l.type === "fill") paint(l, { "fill-color": c.water });
    else if (of === "waterway" && l.type === "line") paint(l, { "line-color": c.river });
    else if (["landcover", "landuse", "park"].includes(of) && l.type === "fill") paint(l, { "fill-color": c.green });
    else if (of === "boundary" && l.type === "line") paint(l, { "line-color": c.border });
    else if (of === "transportation" && l.type === "line") paint(l, { "line-color": c.road });
    else if (l.type === "symbol" && l.layout?.["text-field"]) paint(l, { "text-color": of === "water_name" ? c.border : c.text, "text-halo-color": c.halo, "text-halo-width": 1.4 });
  }
  return style;
}

const localEarth = () => ({ type: "raster", tiles: [`${location.origin}/web/earth/{z}/{x}/{y}.webp`], tileSize: 256, maxzoom: 3, attribution: NASA });
/** Kept inside ADMS, so there is a map with no connection at all. No borders and no labels. */
export const localStyle = () => ({
  version: 8, sources: { local: localEarth() },
  layers: [{ id: "bg", type: "background", paint: { "background-color": "#0a1829" } }, { id: "local", type: "raster", source: "local" }],
});

// The far view is the real Earth, down to about the size of a country. Closer in, flat
// colours and borders take over, because warning areas are easier to read on them.
export const FAR = 5.2, NEAR = 6.2;
export const byZoom = (far, near) => ["interpolate", ["linear"], ["zoom"], FAR, far, NEAR, near];
// Words change colour at once, halfway: a mix of white and dark would be an unreadable grey.
const SWAP = (FAR + NEAR) / 2;
export const swap = (far, near) => ["step", ["zoom"], far, SWAP, near];
const gibs = (minzoom) => ({ type: "raster", tiles: ["https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg"], tileSize: 256, minzoom, maxzoom: 8, attribution: NASA });
// Lifts the ocean out of near-black and calms the land, so that marks stay the brightest thing.
const grade = (dark) => (dark ? { "raster-brightness-min": 0.05, "raster-brightness-max": 0.8, "raster-saturation": -0.22, "raster-contrast": 0.06 } : { "raster-brightness-min": 0.16, "raster-brightness-max": 1, "raster-saturation": 0.12, "raster-contrast": 0.02 });
function earthBelow(style, dark) {
  Object.assign(style.sources, { local: localEarth(), earth: gibs(4) });
  for (const l of style.layers) if (l.type === "fill" && ["water", "landcover", "landuse", "park"].includes(l["source-layer"])) paint(l, { "fill-opacity": byZoom(0, 1) });
  const at = style.layers.findIndex((l) => l.type === "background"), look = { ...grade(dark), "raster-opacity": byZoom(1, 0), "raster-fade-duration": 0 };
  // The picture kept in ADMS is always underneath, so a missing tile is only a little less sharp.
  style.layers.splice(at + 1, 0, { id: "local", type: "raster", source: "local", maxzoom: NEAR, paint: look }, { id: "earth", type: "raster", source: "earth", minzoom: 2.6, maxzoom: NEAR, paint: { ...look } });
}

// One name for each place, in Latin letters. The second script came out as empty boxes
// for some languages and doubled the length of every label.
const NAME = ["coalesce", ["get", "name:en"], ["get", "name_en"], ["get", "name:latin"], ["get", "name"]];
/**
 * Borders and place names, the same in every look. The provider's light and dark styles
 * differ (the dark one draws disputed borders as if they were settled), so ADMS has its own.
 * Each can be read both on the picture (far) and on flat colours (near).
 */
function lettering(style, dark, onPicture) {
  const c = PALETTE[dark ? "dark" : "light"], two = (far, near) => (onPicture ? far : swap(far, near)), z = (...stops) => ["interpolate", ["linear"], ["zoom"], ...stops];
  const old = (l) => l["source-layer"] === "boundary" || (l.type === "symbol" && l["source-layer"] === "place");
  const at = style.layers.findIndex((l) => l["source-layer"] === "boundary"), source = style.layers[at].source;
  const land = ["!=", ["get", "maritime"], 1], open = ["any", ["==", ["get", "disputed"], 1], ["has", "claimed_by"]];
  const border = (id, filter, width, more) => ({ id, type: "line", source, "source-layer": "boundary", filter: ["all", land, ...filter], layout: { "line-join": "round" }, paint: { "line-color": two("#ffffffc8", c.border), "line-width": width, ...more } });
  const inner = { "line-color": two("#ffffff80", c.border), "line-dasharray": [3, 2] };
  const borders = [
    { ...border("border-district", [["match", ["get", "admin_level"], [5, 6], true, false]], z(7, 0.5, 11, 1.2), { ...inner, "line-opacity": 0.6 }), minzoom: 7 },
    { ...border("border-state", [["==", ["get", "admin_level"], 4]], z(4, 0.5, 7, 1.1, 11, 2), inner), minzoom: 4 },
    border("border-country", [["==", ["get", "admin_level"], 2], ["!", open]], z(1, 0.5, 5, 1.2, 12, 3), { "line-opacity": z(0, 0.45, 4, 1) }),
    border("border-disputed", [["==", ["get", "admin_level"], 2], open], z(1, 0.5, 5, 1.3, 12, 3), { "line-dasharray": [1, 2] }),
  ];
  const name = (id, filter, font, size, more = {}, layout = {}) => ({ id, type: "symbol", source, "source-layer": "place", filter: ["all", ...filter], ...more, layout: { "text-field": NAME, "text-font": [`Noto Sans ${font}`], "text-size": size, "text-max-width": 8, "text-padding": 6, ...layout } });
  const is = (kind) => ["==", ["get", "class"], kind], rank = ["coalesce", ["get", "rank"], 9], capital = ["==", ["get", "capital"], 2];
  const places = [
    name("name-other", [["match", ["get", "class"], ["suburb", "hamlet", "quarter", "neighbourhood"], true, false]], "Italic", z(10, 11, 14, 12), { minzoom: 10 }),
    name("name-village", [is("village")], "Regular", z(9, 11, 13, 13), { minzoom: 9 }),
    name("name-town", [is("town")], "Regular", z(6, 11, 11, 14), { minzoom: 6.6 }),
    name("name-state", [is("state")], "Italic", z(5, 11, 8, 14), { minzoom: 5, maxzoom: 8.5 }, { "text-letter-spacing": 0.06 }),
    name("name-city", [is("city"), ["!", capital]], "Regular", z(4, 11, 7, 13, 11, 18), { minzoom: 3.2 }, { "symbol-sort-key": rank }),
    name("name-capital", [is("city"), capital], "Bold", z(4, 12, 7, 14, 11, 19), { minzoom: 3.2 }),
    name("name-country", [is("country")], "Bold", z(1, 10, 3, 12, 6, 17), { maxzoom: 8 }, { "symbol-sort-key": rank, "text-padding": 9 }),
  ];
  const kept = style.layers.map((l) => (old(l) ? null : l));
  kept.splice(at, 0, ...borders);
  style.layers = [...kept.filter(Boolean), ...places];
  for (const l of style.layers) {
    const of = l["source-layer"], sea = of === "water_name";
    if (l.type === "symbol" && (sea || of === "place")) {
      if (sea) l.layout = { ...l.layout, "text-field": NAME, "text-transform": "none" };
      paint(l, { "text-color": two(sea ? "#a9d2f5" : "#ffffff", sea ? c.border : c.text), "text-halo-color": two(sea ? "#06203cb3" : "#04101ee6", c.halo), "text-halo-width": 1.3, "text-halo-blur": 0.4 });
    }
    if (!onPicture && of === "transportation" && l.type === "line") l.minzoom = Math.max(l.minzoom ?? 0, SWAP);
  }
}

const cache = new Map();
let warmed = false;
/** Asks for the letters and the tile list at once. The library would only do so later, one after the other. */
function warm() {
  if (warmed) return;
  warmed = true;
  for (const path of ["planet", ...["Bold", "Regular", "Italic"].map((f) => `fonts/Noto%20Sans%20${f}/0-255.pbf`)]) fetch(`https://tiles.openfreemap.org/${path}`).catch(() => {});
}
async function vector(dark) {
  warm();
  const url = VECTOR[dark ? "dark" : "light"];
  if (!cache.has(url)) {
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) }); // a slow provider must not leave the map empty
    if (!res.ok) throw new Error(res.status);
    cache.set(url, await res.text());
  }
  return tint(JSON.parse(cache.get(url)), dark);
}

export async function composeStyle({ look, dark, light }) {
  if (light) return localStyle();
  const night = look === "satellite" || look === "dark" || dark, style = await vector(night), picture = look === "satellite";
  lettering(style, night, picture);
  if (picture) {
    const keep = style.layers.filter((l) => l["source-layer"] === "boundary" || (l.type === "symbol" && ["place", "water_name"].includes(l["source-layer"])));
    Object.assign(style.sources, { local: localEarth(), earth: gibs(3) });
    style.layers = [...localStyle().layers, { id: "earth", type: "raster", source: "earth", minzoom: 2, paint: { "raster-brightness-min": 0.04, "raster-fade-duration": 0 } }, ...keep];
  }
  else earthBelow(style, night);
  if (look === "terrain") {
    style.sources.dem = { type: "raster-dem", tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"], tileSize: 512, maxzoom: 13, encoding: "terrarium", attribution: TERRAIN };
    const at = style.layers.findIndex((l) => l["source-layer"] === "boundary" || l.type === "symbol");
    style.layers.splice(at < 0 ? style.layers.length : at, 0, { id: "hills", type: "hillshade", source: "dem", minzoom: 3, paint: { "hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 3, 0.25, 6, 0.55], "hillshade-shadow-color": dark ? "#02070f" : "#4d6785", "hillshade-highlight-color": dark ? "#5f82a8" : "#ffffff", "hillshade-accent-color": dark ? "#0a1829" : "#9db2c8" } });
  }
  return style;
}

let india;
/** India's outline (Natural Earth, Indian point of view) and a view box for each state. */
export const loadIndia = () => (india ??= fetch("/web/india.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).catch(() => { india = null; return null; }));
