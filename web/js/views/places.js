import { h, icon, patch, num, ago, toast } from "../ui.js";
import { state, dataTime } from "../store.js";
import { nav } from "../nav.js";
import { alertLine, level, empty, pageHead, card, disclaimer, skeleton } from "../alerts.js";
import { places, selectedPlace, selectPlace, removePlace, updatePlace, assess, coverageText, placeForm, keyOf } from "../places.js";

let list;
function mount(root) {
  list = h("div", { class: "place-grid" });
  root.append(pageHead("My Places", "Home, family, a project site. Places are kept only in this browser."), card("Add a place", {}, placeForm()), list,
    h("div", { class: "note warn" }, icon("info"), h("p", {}, "ADMS compares each place with an area it works out itself. For most Indian warnings that is a circle around the centre of the official area, so ADMS can miss places that are inside the official area. A missing warning here is not a sign of safety.")),
    disclaimer());
  draw();
}
const NEAR = [25, 50, 100, 250, 500], LEAST = [["low", "Any level"], ["medium", "Yellow or worse"], ["high", "Orange or worse"], ["critical", "Red only"]];
function draw() {
  const chosen = selectedPlace();
  patch(list, places().length ? places().map((p) => {
    const a = assess(p), on = keyOf(p) === keyOf(chosen);
    return h("section", { class: `card place ${on ? "on" : ""}` },
      h("div", { class: "card-head" }, h("div", {}, h("h2", {}, p.name), h("p", { class: "muted small" }, [p.state, p.country].filter(Boolean).join(", ") || `${p.lat.toFixed(2)}, ${p.lon.toFixed(2)}`)),
        on ? h("span", { class: "tag cyan" }, icon("check"), "Selected") : h("button", { class: "btn small-btn", "data-key": `s${keyOf(p)}`, onclick: () => selectPlace(p) }, "Select")),
      h("div", { class: "place-sum" }, h("div", {}, h("b", {}, ["loading", "unknown"].includes(a.kind) && !a.inside.length ? "–" : num(a.inside.length)), h("span", {}, a.inside.length === 1 ? "warning may cover it" : "warnings may cover it")), a.top && level(a.top.severity, true)),
      h("p", {}, coverageText(a)),
      a.gap && h("p", { class: "note warn" }, `${a.gap} did not answer the last check, so a warning could be missing.`),
      a.unsupported && h("p", { class: "note" }, `ADMS has no national warning source for ${p.country}. It only sees large events there.`),
      a.kind === "loading" && skeleton(2),
      a.active.length > 0 && [h("h3", {}, "In force"), h("ul", { class: "lines" }, a.active.slice(0, 4).map((r) => alertLine(r.item)))],
      a.upcoming.length > 0 && [h("h3", {}, "Upcoming"), h("ul", { class: "lines" }, a.upcoming.slice(0, 4).map((r) => alertLine(r.item)))],
      !a.inside.length && a.nearest && h("p", { class: "small" }, "Nearest: ", h("button", { class: "link", onclick: () => nav.openAlert(a.nearest.id) }, a.nearest.item.title), `, about ${num(a.nearest.distance_km)} km away.`),
      h("p", { class: "muted small" }, a.at ? `Compared ${ago(a.at)}, with data from ${ago(dataTime())}` : "Not compared yet"),
      h("details", {}, h("summary", {}, "Notify me"), h("div", { class: "row two" },
        h("label", {}, "Within", h("select", { onchange: (e) => updatePlace(p, { km: +e.target.value }) }, NEAR.map((v) => h("option", { value: String(v), selected: v === p.km }, `${v} km`)))),
        h("label", {}, "Level", h("select", { onchange: (e) => updatePlace(p, { min: e.target.value }) }, LEAST.map(([v, l]) => h("option", { value: v, selected: v === p.min }, l))))),
        h("p", { class: "small muted" }, "Only while ADMS is open. Turn browser notifications on in Settings. This does not replace SACHET alerts on your phone.")),
      h("div", { class: "row" }, h("button", { class: "btn small-btn", onclick: () => { selectPlace(p); nav.go("map"); } }, icon("map"), "Show on map"),
        h("button", { class: "btn small-btn", "aria-label": `Remove ${p.name}`, onclick: () => { removePlace(p); toast(`${p.name} removed`); } }, icon("trash-2"), "Remove")));
  }) : empty("No places yet", "Add a town above to see which available warnings may cover it."));
}
export default { mount, update: (e) => { if (["feed", "system", "near", "places", "offline"].includes(e)) draw(); } };
