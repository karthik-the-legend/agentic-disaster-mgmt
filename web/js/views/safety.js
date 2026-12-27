import { h, icon, patch, svg, glyphPath, HAZARDS, num } from "../ui.js";
import { HELPLINES, guideOf, WEATHER_KINDS } from "../guidance.js";
import { state } from "../store.js";
import { nav, href } from "../nav.js";
import { pageHead, card, disclaimer, phase } from "../alerts.js";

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
let el = {}, chosen;
function mount(root, params) {
  chosen = HAZARDS[params.hazard] ? params.hazard : null;
  el = { body: h("div", { class: "stack" }) };
  root.append(pageHead("Safety Information", "General education for 12 kinds of hazard. For what to do now, follow the instructions in the warning itself."),
    h("section", { class: "sos" }, h("div", {}, h("h2", {}, "Emergency in India"), h("p", {}, "ADMS is not an official warning service. Follow official SACHET alerts and your district administration.")),
      h("div", { class: "calls" }, HELPLINES.map(([n, what]) => h("a", { href: `tel:${n}`, class: n === "112" ? "main" : null }, icon("phone"), h("b", {}, n), h("span", {}, what))))),
    el.body, disclaimer());
  draw();
}
function draw() {
  if (!chosen) {
    return patch(el.body, h("ul", { class: "hazards" }, Object.entries(HAZARDS).map(([k, name]) => {
      const n = state.incidents.filter((i) => i.disaster_type === k && i.country_code === "IN" && phase(i) !== "ended").length;
      return h("li", {}, h("a", { href: href("safety", { hazard: k }) }, h("span", { class: "hz" }, svg(glyphPath(k), 1.6)), h("b", {}, name), h("span", { class: "muted" }, ABOUT[k]), n > 0 && h("small", {}, `${num(n)} alert${n > 1 ? "s" : ""} for India now`)));
    })));
  }
  const parts = chosen === "storm" ? WEATHER_KINDS : [{ label: null, guide: guideOf(chosen) }];
  patch(el.body, h("a", { class: "back", href: href("safety") }, icon("arrow-left"), "All hazards"),
    h("div", { class: "guide-head" }, h("span", { class: "hz big" }, svg(glyphPath(chosen), 1.6)), h("div", {}, h("h2", {}, HAZARDS[chosen]), h("p", {}, ABOUT[chosen]),
      h("button", { class: "btn small-btn", onclick: () => nav.go("alerts", { hazard: chosen, country: "" }) }, "See current alerts"))),
    parts.map(({ label, guide }) => card(label ?? "Precautions", {},
      h("div", { class: "two" }, h("div", {}, h("h3", {}, "Do"), h("ul", { class: "do" }, guide.dos.map((t) => h("li", {}, icon("check"), h("span", {}, t))))),
        h("div", {}, h("h3", {}, "Do not"), h("ul", { class: "do dont" }, guide.donts.map((t) => h("li", {}, icon("x"), h("span", {}, t)))))),
      h("dl", { class: "facts three" }, h("div", {}, h("dt", {}, "Source"), h("dd", {}, guide.from ? h("a", { href: guide.from.url, target: "_blank", rel: "noopener noreferrer" }, guide.from.name) : "None recorded", h("small", {}, guide.from ? "Written in ADMS's own words" : "Treat as general advice only"))),
        h("div", {}, h("dt", {}, "Last reviewed"), h("dd", {}, "No review date recorded")), h("div", {}, h("dt", {}, "Type"), h("dd", {}, "General education", h("small", {}, "Not an instruction for a specific warning")))))),
    card("Before, during and after", {}, h("p", {}, "ADMS does not hold steps split by stage for this hazard. NDMA publishes guidance by hazard on ", h("a", { href: "https://ndma.gov.in", target: "_blank", rel: "noopener noreferrer" }, "its website"), ".")),
    card("Limits of this page", {}, h("ul", { class: "bullets" }, h("li", {}, "The advice is the same for every level and every place. It cannot know your building, road or slope."), h("li", {}, "It has not been checked or approved by NDMA, IMD or any other agency."), h("li", {}, "If it differs from an official instruction, follow the official instruction."))));
}
export default { mount, update: (e) => { if (e === "feed") draw(); } };
