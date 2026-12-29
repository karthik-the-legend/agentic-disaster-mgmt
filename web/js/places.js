// The places a person saved in this browser, and what ADMS can say about each.
import { api, state, saved, emit, distanceKm, isStale, dataTime } from "./store.js";
import { byWorst, phase } from "./alerts.js";
import { toast, h, icon } from "./ui.js";

export const places = () => saved.get("watches", []);
export const keyOf = (p) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`;
export function selectedPlace() {
  const all = places(), key = saved.get("place", null);
  return all.find((p) => keyOf(p) === key) ?? all[0] ?? null;
}
export function selectPlace(p) { saved.set("place", keyOf(p)); emit("places"); }
export function removePlace(p) { saved.set("watches", places().filter((x) => keyOf(x) !== keyOf(p))); emit("places"); }
export function updatePlace(p, patch) { saved.set("watches", places().map((x) => (keyOf(x) === keyOf(p) ? { ...x, ...patch } : x))); emit("places"); }
export function addPlace(p) {
  if (places().some((x) => distanceKm(x.lat, x.lon, p.lat, p.lon) < 1)) { toast(`${p.name} is already saved`); return false; }
  saved.set("watches", [...places(), { km: 100, min: "medium", ...p }]);
  saved.set("place", keyOf(p));
  checkPlaces();
  emit("places");
  return true;
}

const near = new Map(); // key -> { rows, at } or { failed: true }
export async function checkPlaces() {
  await Promise.all(places().map(async (p) => {
    // Two decimals (about 1 km) is enough, and keeps the exact spot off the wire.
    try { near.set(keyOf(p), { rows: (await api(`/near?lat=${p.lat.toFixed(2)}&lon=${p.lon.toFixed(2)}`)).incidents, at: state.offline ? dataTime() : new Date().toISOString() }); }
    catch { near.set(keyOf(p), { failed: true }); }
  }));
  emit("near");
}

/** The official source a place depends on most, so a gap in it can be named. */
const mainSource = (p) => {
  const id = !p.country || p.country === "India" ? "sachet" : p.country === "United States" ? "nws" : null;
  return state.system?.sources.find((s) => s.id === id);
};

export function assess(p) {
  const hit = near.get(keyOf(p));
  if (!hit) return { kind: "loading", inside: [], upcoming: [], active: [] };
  if (hit.failed) return { kind: "unknown", inside: [], upcoming: [], active: [] };
  const rows = hit.rows.map((r) => ({ ...r, item: state.byId.get(r.id) })).filter((r) => r.item && phase(r.item) !== "ended");
  const inside = rows.filter((r) => r.inside).sort((a, b) => byWorst(a.item, b.item));
  const source = mainSource(p);
  // Old data, unknown sources, or a match that is not in the list yet: "none found" would be a guess.
  const unsure = !state.system || isStale() || hit.rows.some((r) => r.inside && !state.byId.has(r.id));
  const gap = source && source.ok !== true ? source.name : null;
  return {
    kind: inside.length ? "covered" : gap || unsure ? "unknown" : "none", gap, at: hit.at, inside,
    // The worst warning leads, even when a milder one is already in force: a
    // red warning for tonight must not hide behind today's yellow.
    top: inside[0]?.item, topOfficial: inside[0]?.official, topEdge: inside[0]?.edge,
    active: inside.filter((r) => phase(r.item) === "active"), upcoming: inside.filter((r) => phase(r.item) === "upcoming"),
    nearest: rows.find((r) => !r.inside), nearby: rows.filter((r) => !r.inside).slice(0, 2), unsupported: p.country && !["India", "United States"].includes(p.country),
  };
}
/** Never says a place is safe: ADMS cannot know that. */
export function coverageText(a) {
  if (a.kind === "loading") return "Checking the available warnings.";
  if (a.kind === "unknown") return "Coverage cannot be determined from available data.";
  if (a.kind === "covered") return a.topEdge ? "This place is at the edge of the area the agency drew, so the warning may cover it." : a.topOfficial ? "This place is inside the area the agency drew for this warning." : "An available warning may cover this location. ADMS estimates possible coverage.";
  return "No available warning was matched to this location. That does not mean there is no danger.";
}

export function placeForm({ submit = "Add place", onadd } = {}) {
  const input = h("input", { placeholder: "Town or district", required: true, "aria-label": "Town or district", autocomplete: "address-level2" });
  const add = (p) => { if (addPlace(p)) { input.value = ""; onadd?.(p); } };
  return h("form", { class: "place-form", onsubmit: async (e) => {
    e.preventDefault();
    const name = input.value.trim();
    try {
      const g = await api(`/geocode?q=${encodeURIComponent(name)}`);
      add({ name, lat: g.lat, lon: g.lon, state: g.state, country: g.country });
    } catch (err) { toast(err.message, { error: true }); }
  } },
    h("label", { class: "field-icon" }, icon("search"), input),
    h("button", { class: "btn primary", "data-live": true, disabled: state.offline }, submit),
    h("button", { class: "btn", type: "button", onclick: () => {
      if (!navigator.geolocation) return toast("This browser cannot share a location. Type a place name instead.", { error: true });
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => add({ name: "My location", lat: coords.latitude, lon: coords.longitude }),
        () => toast("Your location is not available. Type a place name instead.", { error: true }));
    } }, icon("locate-fixed"), "Use my location"));
}
