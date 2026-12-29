import { h, icon, patch, svg, glyphPath, HAZARDS, num } from "../ui.js";
import { HELPLINES, guideOf, WEATHER_KINDS } from "../guidance.js";
import { state } from "../store.js";
import { nav, href } from "../nav.js";
import { pageHead, card, disclaimer, phase, alertLine, byWorst, empty } from "../alerts.js";
import { scene } from "../scenes.js";

// What each hazard is, in one plain line. No numbers and no advice here.
const ABOUT = {
  flood: "Water covers land that is normally dry, from rivers, heavy rain, drains or dams.",
  earthquake: "The ground shakes suddenly. It cannot be forecast, so sources report it after it has happened.",
  fire: "Fire in forest, grass or scrub that spreads with wind and dry conditions.",
  cyclone: "A large rotating storm from the sea, with strong wind, heavy rain and a surge of water at the coast.",
  tsunami: "A series of sea waves, usually set off by a large earthquake under the sea.",
  landslide: "Soil, rock or mud moves down a slope, often after heavy rain or an earthquake.",
  avalanche: "Snow breaks loose and slides down a mountain slope.",
  storm: "Rain, thunderstorms, fog, snow, cold, strong wind and other weather warnings.",
  volcano: "Ash, gas, lava or mudflows from a volcano.",
  heatwave: "Unusually hot days that can make people ill.",
  drought: "A long shortage of rain or water.",
  unknown: "A report whose hazard could not be identified. The advice is general.",
};
let el = {}, chosen, text = "";
const liveOf = (k) => state.incidents.filter((i) => i.disaster_type === k && i.country_code === "IN" && phase(i) !== "ended").sort(byWorst);
function mount(root, params) {
  chosen = HAZARDS[params.hazard] ? params.hazard : null;
  text = "";
  el = { body: h("div", { class: "stack" }) };
  const calls = h("section", { class: "sos" }, h("div", {}, h("h2", {}, "Emergency in India"), h("p", {}, "ADMS is not an official warning service. Follow official SACHET alerts and your district administration.")),
    h("div", { class: "calls" }, HELPLINES.map(([n, what]) => h("a", { href: `tel:${n}`, class: n === "112" ? "main" : null }, icon("phone"), h("b", {}, n), h("span", {}, what)))));
  if (chosen) root.append(h("a", { class: "back", href: href("safety") }, icon("arrow-left"), "Safety Guide"), el.body, calls, disclaimer());
  else root.append(pageHead("Safety Guide", "General education for 12 kinds of hazard. For what to do now, follow the instructions in the warning itself. This guide also opens without a connection."), calls,
    h("div", { class: "field-icon guide-find" }, icon("search"), h("input", { type: "search", placeholder: "Search the guides, for example water or lightning", "aria-label": "Search the guides", oninput: (e) => { text = e.target.value.trim().toLowerCase(); draw(); } })), el.body, disclaimer());
  draw();
}
const partsOf = (k) => (k === "storm" ? WEATHER_KINDS : [{ label: null, guide: guideOf(k) }]);
function draw() {
  if (!chosen) {
    const hit = Object.entries(HAZARDS).filter(([k, name]) => !text || `${name} ${ABOUT[k]} ${partsOf(k).map((p) => [p.label, ...p.guide.dos, ...p.guide.donts].join(" ")).join(" ")}`.toLowerCase().includes(text));
    return patch(el.body, hit.length ? h("ul", { class: "hazards" }, hit.map(([k, name]) => {
      const n = liveOf(k).length;
      return h("li", {}, h("a", { href: href("safety", { hazard: k }) }, scene(k), h("span", { class: "hz-text" }, h("b", {}, name), h("span", { class: "muted" }, ABOUT[k]), n > 0 && h("small", {}, `${num(n)} alert${n > 1 ? "s" : ""} for India now`))));
    })) : empty("No guide mentions that", "Try another word, or clear the search."));
  }
  const live = liveOf(chosen);
  patch(el.body,
    h("header", { class: "guide-head" }, scene(chosen), h("div", {}, h("h1", {}, HAZARDS[chosen]), h("p", {}, ABOUT[chosen]),
      h("button", { class: "btn", onclick: () => nav.go("alerts", { hazard: chosen, country: "" }) }, "See current alerts"))),
    live.length > 0 && card(`In India now (${live.length})`, {}, h("p", { class: "small muted" }, "Open one to read what the agency itself says to do."), h("ul", { class: "lines" }, live.slice(0, 4).map((i) => alertLine(i)))),
    partsOf(chosen).map(({ label, guide }) => card(label ?? "Precautions", {},
      h("div", { class: "two" }, h("div", {}, h("h3", {}, "Do"), h("ul", { class: "do" }, guide.dos.map((t) => h("li", {}, icon("check"), h("span", {}, t))))),
        h("div", {}, h("h3", {}, "Do not"), h("ul", { class: "do dont" }, guide.donts.map((t) => h("li", {}, icon("x"), h("span", {}, t)))))),
      h("dl", { class: "facts three" }, h("div", {}, h("dt", {}, "Source"), h("dd", {}, guide.from ? h("a", { href: guide.from.url, target: "_blank", rel: "noopener noreferrer" }, guide.from.name) : "None recorded", h("small", {}, guide.from ? "Written in ADMS's own words" : "Treat as general advice only"))),
        h("div", {}, h("dt", {}, "Last reviewed"), h("dd", {}, "No review date recorded")), h("div", {}, h("dt", {}, "Type"), h("dd", {}, "General education", h("small", {}, "Not an instruction for a specific warning")))))),
    h("div", { class: "split" }, card("Before, during and after", {}, h("p", {}, "ADMS does not hold steps split by stage for this hazard. NDMA publishes guidance by hazard on ", h("a", { href: "https://ndma.gov.in", target: "_blank", rel: "noopener noreferrer" }, "its website"), ".")),
      card("Limits of this page", {}, h("ul", { class: "bullets" }, h("li", {}, "The advice is the same for every level and every place. It cannot know your building, road or slope."), h("li", {}, "It has not been checked or approved by NDMA, IMD or any other agency."), h("li", {}, "If it differs from an official instruction, follow the official instruction.")))));
}
export default { mount, update: (e) => { if (e === "feed") draw(); } };
