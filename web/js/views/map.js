import { h, icon, patch, num, HAZARDS, SEVERITIES, glyphPath, svg, shortTime, toast } from "../ui.js";
import { LEVELS } from "../guidance.js";
import { api, state, saved } from "../store.js";
import { nav } from "../nav.js";
import { phase, seg, inRegion, hazardName } from "../alerts.js";
import { selectedPlace, addPlace } from "../places.js";
import { countLevels } from "../charts.js";
import * as map from "../map.js";

let el = {}, region = "IN", radarTimer = null, radarTime = null, zonesFor = null;
const f = { off: new Set(), hide: new Set(), soon: true }; // for this visit only, so nothing stays hidden unnoticed

function mount(root) {
  region = saved.get("region", "IN");
  el = { slot: h("div", { class: "map-slot full" }), levels: h("div", { class: "checks" }), hazards: h("div", { class: "checks" }), layers: h("div", { class: "checks" }), count: h("p", { class: "muted small", role: "status" }) };
  const find = h("input", { type: "search", placeholder: "Go to a town", "aria-label": "Go to a town" });
  const panel = h("details", { class: "map-panel", open: !nav.isSmall() }, h("summary", {}, icon("layers"), "Filters and layers"),
    h("div", { class: "map-panel-body" },
      h("form", { class: "place-form", onsubmit: async (e) => {
        e.preventDefault();
        try {
          const g = await api(`/geocode?q=${encodeURIComponent(find.value.trim())}`), name = find.value.trim();
          map.flyTo(g.lon, g.lat, 8);
          toast(`Showing ${name}${g.state ? `, ${g.state}` : ""}. Press to save it as a place.`, { onclick: () => addPlace({ name, lat: g.lat, lon: g.lon, state: g.state, country: g.country }) });
        } catch (err) { toast(err.message, { error: true }); }
      } }, h("label", { class: "field-icon" }, icon("search"), find), h("button", { class: "btn", "data-live": true, disabled: state.offline }, "Go")),
      seg("Region", [["IN", "India"], ["ALL", "World"]], region, (r) => { region = r; saved.set("region", r); draw(); map.viewRegion(r); }),
      el.count, h("h2", {}, "Level"), el.levels, h("h2", {}, "Hazard"), el.hazards, h("h2", {}, "Layers"), el.layers));
  root.append(h("h1", { class: "sr" }, "Disaster Map"), h("div", { class: "map-page" }, el.slot, panel, legend()));
  map.mountMap(el.slot, { region: nav.params.a ? null : region }).then(() => { if (nav.params.a) { const i = state.byId.get(nav.params.a); if (i?.lat != null) map.flyTo(i.lon, i.lat, 6); } });
  zonesFor = null;
  draw();
}
const check = (label, on, onchange, extra, mark) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: on, onchange: (e) => onchange(e.target.checked) }), mark, h("span", {}, label), extra !== undefined && h("b", {}, extra));

function draw() {
  const all = state.incidents.filter((i) => inRegion(i, region) && phase(i) !== "ended");
  const shown = all.filter((i) => !f.off.has(i.severity) && !f.hide.has(i.disaster_type) && (f.soon || phase(i) === "active"));
  const n = countLevels(all), lost = shown.filter((i) => i.geometry === "none").length, v = map.getView();
  const flip = (set, key, on) => { on ? set.delete(key) : set.add(key); draw(); };
  patch(el.count, `${num(shown.length)} of ${num(all.length)} alerts shown.`, lost > 0 && ` ${num(lost)} ha${lost > 1 ? "ve" : "s"} no location and cannot be drawn.`);
  patch(el.levels, SEVERITIES.map((s) => check(`${LEVELS[s].colour}, ${LEVELS[s].name.toLowerCase()}`, !f.off.has(s), (on) => flip(f.off, s, on), num(n[s]), h("i", { class: `swatch ${s}` }))));
  const kinds = [...new Set(all.map((i) => i.disaster_type))].sort((a, b) => HAZARDS[a].localeCompare(HAZARDS[b]));
  patch(el.hazards, kinds.length ? kinds.map((k) => check(hazardName({ disaster_type: k }), !f.hide.has(k), (on) => flip(f.hide, k, on), num(all.filter((i) => i.disaster_type === k).length), h("span", { class: "glyph" }, svg(glyphPath(k))))) : h("p", { class: "muted small" }, "No alerts to filter."));
  patch(el.layers,
    check("Source-issued areas", v.official, (on) => { map.setView({ official: on }); draw(); }), check("ADMS-estimated areas", v.estimate, (on) => { map.setView({ estimate: on }); draw(); }), check("Point events", v.point, (on) => { map.setView({ point: on }); draw(); }),
    check("Scheduled warnings", f.soon, (on) => { f.soon = on; draw(); }),
    selectedPlace() && check(`My place: ${selectedPlace().name}`, v.home, (on) => { map.setView({ home: on }); draw(); }),
    check(radarTime ? `Rain radar at ${shortTime(radarTime)}` : "Rain radar", !!radarTime, setRadar));
  map.showIncidents(shown);
  if (zonesFor !== state.updatedAt) {
    zonesFor = state.updatedAt;
    api("/zones").then((z) => map.setZones(z.features)).catch(() => { zonesFor = null; toast("Warning areas could not be loaded. Only the points are shown.", { error: true }); });
  }
}
const legend = () => h("details", { class: "map-legend", open: !nav.isSmall() }, h("summary", {}, icon("list"), "How to read this map"), h("ul", {},
  h("li", {}, h("i", { class: "k-official" }), h("span", {}, h("b", {}, "Solid area"), " Drawn by the agency")),
  h("li", {}, h("i", { class: "k-estimate" }), h("span", {}, h("b", {}, "Dashed and hatched"), " Estimated by ADMS")),
  h("li", {}, h("i", { class: "k-point" }), h("span", {}, h("b", {}, "Round marker"), " A point only, no area given")),
  h("li", {}, h("i", { class: "k-square" }), h("span", {}, h("b", {}, "Square marker"), " Centre of a stated area")),
  h("li", {}, h("i", { class: "k-home" }), h("span", {}, h("b", {}, "Blue dot"), " Your selected place"))),
h("p", { class: "small muted" }, "Areas can miss places that are covered. Map lines come from OpenStreetMap and are not the Government of India's official boundaries."));

async function setRadar(on) {
  clearInterval(radarTimer);
  try {
    radarTime = await map.toggleRadar(on);
    if (radarTime) radarTimer = setInterval(() => setRadar(true), 600000);
  } catch { radarTime = null; toast("The rain radar is not available right now.", { error: true }); }
  if (nav.view === "map") draw();
}

export default { mount, update: (e) => { if (["feed", "places", "offline"].includes(e)) draw(); } };
