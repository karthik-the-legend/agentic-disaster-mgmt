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

// From far away the standard map shows the real Earth. Borders and flat colours take over closer in.
const fade = (from, to) => ["interpolate", ["linear"], ["zoom"], 2.2, from, 4.2, to];
function earthBelow(style, dark) {
  style.sources.local = localEarth();
  for (const l of style.layers) if (l.type === "fill" && ["water", "landcover", "landuse", "park"].includes(l["source-layer"])) paint(l, { "fill-opacity": fade(0, 1) });
  const at = style.layers.findIndex((l) => l.type === "background");
  style.layers.splice(at + 1, 0, { id: "local", type: "raster", source: "local", maxzoom: 5, paint: { "raster-opacity": fade(1, 0), "raster-fade-duration": 0, ...(dark ? { "raster-brightness-max": 0.72, "raster-saturation": -0.3 } : { "raster-brightness-min": 0.12, "raster-saturation": 0.05 }) } });
}

const cache = new Map();
async function vector(dark) {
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
  const style = await vector(look === "satellite" || look === "dark" || dark);
  if (look === "satellite") {
    const keep = style.layers.filter((l) => l["source-layer"] === "boundary" || (l.type === "symbol" && ["place", "water_name"].includes(l["source-layer"])));
    for (const l of keep) if (l.type === "symbol") paint(l, { "text-color": "#fff", "text-halo-color": "#04101ecc", "text-halo-width": 1.6 }); else paint(l, { "line-color": "#ffffffb0" });
    style.sources.local = localEarth();
    style.sources.earth = { type: "raster", tiles: ["https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg"], tileSize: 256, maxzoom: 8, attribution: NASA };
    style.layers = [...localStyle().layers, { id: "earth", type: "raster", source: "earth", minzoom: 2 }, ...keep];
  }
  else earthBelow(style, look === "dark" || dark);
  if (look === "terrain") {
    style.sources.dem = { type: "raster-dem", tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"], tileSize: 512, maxzoom: 13, encoding: "terrarium", attribution: TERRAIN };
    const at = style.layers.findIndex((l) => l["source-layer"] === "boundary" || l.type === "symbol");
    style.layers.splice(at < 0 ? style.layers.length : at, 0, { id: "hills", type: "hillshade", source: "dem", minzoom: 3, paint: { "hillshade-exaggeration": 0.55, "hillshade-shadow-color": dark ? "#02070f" : "#4d6785", "hillshade-highlight-color": dark ? "#5f82a8" : "#ffffff", "hillshade-accent-color": dark ? "#0a1829" : "#9db2c8" } });
  }
  return style;
}
