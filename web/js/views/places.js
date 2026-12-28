import { h, icon, patch, num, ago, clock, toast, saveCsv } from "../ui.js";
import { state, saved, dataTime } from "../store.js";
import { nav } from "../nav.js";
import { alertLine, level, levelName, empty, pageHead, card, disclaimer, skeleton, phaseText, agency, NO_MATCH } from "../alerts.js";
import { places, selectedPlace, selectPlace, removePlace, updatePlace, assess, coverageText, placeForm, keyOf } from "../places.js";
import * as map from "../map.js";

const KINDS = [["", "No label", "map-pin"], ["home", "Home", "house"], ["family", "Family", "users"], ["work", "Workplace", "briefcase"], ["site", "Project site", "building-2"]];
const kindOf = (p) => KINDS.find(([k]) => k === (p.kind ?? "")) ?? KINDS[0];
let list, slot, compare;
function mount(root) {
  list = h("div", { class: "place-grid" });
  slot = h("div", { class: "map-slot" });
  compare = h("div");
  root.append(pageHead("My Places", "Home, family, a project site. Places are kept only in this browser."),
    h("div", { class: "places-top" }, h("div", { class: "stack" }, card("Add a place", {}, placeForm()),
      h("div", { class: "note" }, icon("info"), h("p", {}, "ADMS compares each place with the area the agency drew. When it has no outline, it uses a rougher estimate of its own, which can miss places that are covered. A missing warning here is not a sign of safety."))), slot),
    list, compare, disclaimer());
  map.mountMap(slot, { region: null }).then(() => { const p = selectedPlace(); p ? map.flyTo(p.lon, p.lat, 6) : map.viewRegion("IN"); });
  draw();
}
const NEAR = [25, 50, 100, 250, 500], LEAST = [["low", "Any level"], ["medium", "Moderate or worse"], ["high", "High or worse"], ["critical", "Severe only"]];
const known = (a) => !(["loading", "unknown"].includes(a.kind) && !a.inside.length);
function draw() {
  const chosen = selectedPlace(), all = places();
  map.showIncidents([...new Map(all.flatMap((p) => { const a = assess(p); return [...a.inside, a.nearest].filter(Boolean); }).map((r) => [r.id, r.item])).values()]);
  patch(list, all.length ? all.map((p) => {
    const a = assess(p), on = keyOf(p) === keyOf(chosen), key = keyOf(p);
    return h("section", { class: `card place ${on ? "on" : ""}` },
      h("div", { class: "card-head" }, h("div", { class: "place-name" }, h("span", { class: "place-ic" }, icon(kindOf(p)[2])), h("div", {}, h("h2", {}, p.name), h("p", { class: "muted small" }, [kindOf(p)[0] && kindOf(p)[1], p.state, p.country].filter(Boolean).join(" · ") || `${p.lat.toFixed(2)}, ${p.lon.toFixed(2)}`))),
        on ? h("span", { class: "tag cyan" }, icon("check"), "Selected") : h("button", { class: "btn small-btn", "data-key": `s${key}`, onclick: () => { selectPlace(p); map.flyTo(p.lon, p.lat, 6); } }, "Select")),
      h("div", { class: "place-sum" }, h("b", {}, known(a) ? num(a.inside.length) : "–"), h("span", {}, a.inside.length === 1 ? "warning may cover it" : "warnings may cover it"), a.top && level(a.top.severity, true)),
      h("p", { class: "small" }, a.kind === "none" ? `${NO_MATCH} That does not mean there is no danger.` : coverageText(a)),
      a.gap && h("p", { class: "note warn" }, icon("triangle-alert"), `${a.gap} did not answer the last check, so a warning could be missing.`),
      a.unsupported && h("p", { class: "note" }, `ADMS has no national warning source for ${p.country}. It only sees large events there.`),
      a.kind === "loading" && skeleton(2),
      a.active.length > 0 && [h("h3", {}, "In force"), h("ul", { class: "lines" }, a.active.slice(0, 4).map((r) => alertLine(r.item)))],
      a.upcoming.length > 0 && [h("h3", {}, "Scheduled"), h("ul", { class: "lines" }, a.upcoming.slice(0, 4).map((r) => alertLine(r.item)))],
      a.inside.length > 4 && h("button", { class: "link", onclick: () => nav.go("alerts", { place: p.name, country: "" }) }, `See all ${a.inside.length} in Live Alerts`),
      !a.inside.length && a.nearest && h("p", { class: "small" }, "Nearest: ", h("button", { class: "link", onclick: () => nav.openAlert(a.nearest.id) }, a.nearest.item.title), `, about ${num(a.nearest.distance_km)} km away.`),
      h("p", { class: "muted small" }, a.at ? `Compared ${ago(a.at)}, with data from ${ago(dataTime())}` : "Not compared yet"),
      h("details", {}, h("summary", {}, "Edit and notify"), h("div", { class: "stack" },
        h("div", { class: "row two" }, h("label", {}, "Name", h("input", { value: p.name, maxLength: 60, onchange: (e) => { const name = e.target.value.trim(); e.target.blur(); if (name) updatePlace(p, { name }); } })),
          h("label", {}, "Label", h("select", { onchange: (e) => { e.target.blur(); updatePlace(p, { kind: e.target.value }); } }, KINDS.map(([k, t]) => h("option", { value: k, selected: k === (p.kind ?? "") }, t))))),
        h("div", { class: "row two" }, h("label", {}, "Tell me within", h("select", { onchange: (e) => updatePlace(p, { km: +e.target.value }) }, NEAR.map((v) => h("option", { value: String(v), selected: v === p.km }, `${v} km`)))),
          h("label", {}, "Level", h("select", { onchange: (e) => updatePlace(p, { min: e.target.value }) }, LEAST.map(([v, l]) => h("option", { value: v, selected: v === p.min }, l))))),
        h("p", { class: "small muted" }, "Notices arrive only while ADMS is open. Turn browser notifications on in Settings. This does not replace SACHET alerts on your phone."))),
      h("div", { class: "row" }, h("button", { class: "btn small-btn", onclick: () => { selectPlace(p); nav.go("map"); setTimeout(() => map.flyTo(p.lon, p.lat, 7), 900); } }, icon("map"), "Show on map"),
        h("button", { class: "btn small-btn", "aria-label": `Remove ${p.name}`, onclick: () => remove(p) }, icon("trash-2"), "Remove")));
  }) : h("div", { class: "card" }, empty("No places yet", "Add a town above to see which available warnings may cover it.")));
  drawCompare(all);
}
/** Taken away at once, with a way back, since only this browser had it. */
function remove(p) {
  const before = saved.get("watches", []), chosen = saved.get("place", null);
  removePlace(p);
  toast(`${p.name} removed. Press to undo.`, { onclick: () => { saved.set("watches", before); selectPlace(before.find((x) => keyOf(x) === chosen) ?? p); } });
}
function drawCompare(all) {
  if (all.length < 2) return patch(compare);
  const rows = all.map((p) => { const a = assess(p); return [p, a]; });
  patch(compare, card("Compare places", { tools: h("button", { class: "btn small-btn", id: "cmp-csv", onclick: () => saveCsv("adms-places", ["Place", "State", "Warnings that may cover it", "In force", "Scheduled", "Most serious", "ADMS level (not official)", "Issued by", "Match", "Compared at"], rows.map(([p, a]) => [p.name, p.state, known(a) ? a.inside.length : "not known", a.active.length, a.upcoming.length, a.top?.title, a.top && levelName(a.top.severity), a.top && agency(a.top), a.top && (a.topOfficial ? "agency outline" : "ADMS estimate"), a.at && clock(a.at)])) }, icon("download"), "Export CSV") },
    h("div", { class: "scroll-x", tabindex: "0", role: "region", "aria-label": "Places compared" }, h("table", { class: "wide-table" }, h("thead", {}, h("tr", {}, ["Place", "May cover it", "Most serious", "Time", "How it was matched"].map((t) => h("th", { scope: "col" }, t)))),
      h("tbody", {}, rows.map(([p, a]) => h("tr", {}, h("th", { scope: "row" }, h("b", {}, p.name)), h("td", {}, known(a) ? `${a.active.length} in force, ${a.upcoming.length} scheduled` : "Not known"), h("td", {}, a.top ? [h("button", { class: "link", onclick: () => nav.openAlert(a.top.id) }, a.top.title), h("div", {}, level(a.top.severity))] : a.kind === "none" ? "No match found" : "Not known"), h("td", {}, a.top ? phaseText(a.top) : "–"), h("td", {}, a.top ? (a.topOfficial ? "Agency's own area" : "Estimated by ADMS") : a.gap ? `${a.gap} did not answer` : "–")))))),
    h("p", { class: "small muted" }, "This compares the warnings ADMS found. It is not a ranking of danger.")));
}
export default { mount, update: (e) => { if (["feed", "system", "near", "places", "offline"].includes(e)) draw(); } };
