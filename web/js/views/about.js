import { h, icon } from "../ui.js";
import { state } from "../store.js";
import { pageHead, card, disclaimer, GEOMETRY, level } from "../alerts.js";
import { SEVERITIES } from "../ui.js";

const link = (url, text) => h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, text);
function mount(root) {
  root.append(pageHead("About ADMS", "Agentic Disaster Management System, version 3. It runs on your own computer."), disclaimer(),
    h("div", { class: "split" },
      card("What it does", {}, h("ul", { class: "bullets" }, h("li", {}, "Reads published disaster alerts from five public sources every few minutes and puts them on one screen."), h("li", {}, "Estimates which alerts may cover the places you save."), h("li", {}, "Helps a response team summarise, plan and draft, with a named person deciding on every draft."))),
      card("What it does not do", {}, h("ul", { class: "bullets" }, h("li", {}, "It does not issue warnings, and it never sends anything to the public."), h("li", {}, "It does not know that a place is safe."), h("li", {}, "It does not check anything while it is closed."), h("li", {}, "It is not run or approved by NDMA, IMD or any of its sources."))),
      card("Levels", {}, h("p", {}, "ADMS sorts every alert into four levels so that different sources can share one list. They are not official. The source's own severity is shown on each alert."), h("ul", { class: "level-list" }, SEVERITIES.map((s) => h("li", {}, level(s, true))))),
      card("Where a warning applies", {}, h("dl", { class: "defs" }, Object.values(GEOMETRY).map((g) => [h("dt", {}, icon(g.icon), g.label), h("dd", {}, g.text)])), h("p", { class: "muted small" }, "Your places are compared with the agency's outline when ADMS has it, and with ADMS's estimate when it does not. A place within 2 km of an outline counts as covered. Either way, a covered place can be missed.")),
      card("Data and credits", {}, h("ul", { class: "bullets" }, (state.system?.sources ?? []).map((s) => h("li", {}, link(s.url, s.name), `: ${s.covers}`)),
        h("li", {}, "Towns: ", link("https://www.geonames.org", "GeoNames"), " (CC BY 4.0)"), h("li", {}, "Weather: ", link("https://open-meteo.com", "Open-Meteo"), " (CC BY 4.0)"), h("li", {}, "Rain radar: ", link("https://www.rainviewer.com", "RainViewer")),
        h("li", {}, "Map: ", link("https://openfreemap.org", "OpenFreeMap"), ", ", link("https://www.openstreetmap.org/copyright", "OpenStreetMap contributors"), ". Its borders are not the Government of India's official boundaries."),
        h("li", {}, "Drawn with MapLibre GL, Lucide icons and the Inter typeface"))),
      card("Privacy", {}, h("ul", { class: "bullets" }, h("li", {}, "No account and no tracking. Your places stay in this browser."), h("li", {}, "Place searches may go to OpenStreetMap's search service when the town is not in the built-in list."), h("li", {}, "The map and radar pictures come from their own servers, which see which area you look at."), h("li", {}, "The AI steps send alert and report text to Groq, only when you start them.")))));
}
export default { mount, update() {} };
