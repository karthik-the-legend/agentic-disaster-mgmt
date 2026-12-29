import { h, icon, patch } from "../ui.js";
import { state } from "../store.js";
import { pageHead, card, disclaimer, GEOMETRY, level } from "../alerts.js";
import { SEVERITIES } from "../ui.js";

const link = (url, text) => h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, text);
const REPO = "https://github.com/karthik-the-legend/agentic-disaster-mgmt";
// How data moves through ADMS. Each part says what it does and what leaves the computer.
const PARTS = [
  ["database", "Five public feeds", "NDMA SACHET, USGS, GDACS, the US National Weather Service and NASA EONET. ADMS asks each one for its public data on a timer. Nothing about you is sent."],
  ["layers", "Sort and merge", "Reports of one event from two sources are joined, and each alert gets one of four ADMS levels from the source's own severity. The rules are fixed. No AI is used."],
  ["globe", "Match and map", "Each saved place is compared with the agency's outline, or with an ADMS estimate when there is no outline. This happens on the computer that runs ADMS."],
  ["sparkles", "AI drafts, if asked", "Only when a person starts it. The alert's text goes to Groq, which returns a summary, suggested resources and draft messages."],
  ["user-check", "A person decides", "A named reviewer edits, approves or rejects. The decision is recorded here. ADMS has no way to send a draft to the public."],
];
let part = 0, diagram;
function drawDiagram() {
  patch(diagram, h("ol", { class: "pipe five" }, PARTS.map(([ic, t], n) => h("li", {}, h("button", { "data-key": `a-${n}`, "aria-pressed": String(n === part), onclick: () => { part = n; drawDiagram(); } }, h("i", {}, icon(ic)), h("span", {}, h("b", {}, t)))))),
    h("p", { class: "pipe-more", "aria-live": "polite" }, PARTS[part][2]));
}
function mount(root) {
  diagram = h("div", { class: "stack" });
  root.append(pageHead("About ADMS", "Agentic Disaster Management System, version 3. It runs on your own computer.", h("a", { class: "btn", href: REPO, target: "_blank", rel: "noopener noreferrer" }, icon("code-xml"), "Source code")), disclaimer(),
    card("How it works", {}, diagram),
    h("div", { class: "split" },
      card("What it does", {}, h("ul", { class: "bullets" }, h("li", {}, "Reads published disaster alerts from five public sources every few minutes and puts them on one screen."), h("li", {}, "Works out which alerts may cover the places you save."), h("li", {}, "Helps a response team summarise, plan and draft, with a named person deciding on every draft."))),
      card("What it does not do", {}, h("ul", { class: "bullets" }, h("li", {}, "It does not issue warnings, and it never sends anything to the public."), h("li", {}, "It does not know that a place is safe."), h("li", {}, "It does not check anything while it is closed."), h("li", {}, "It is not run or approved by NDMA, IMD or any of its sources."))),
      card("Levels", {}, h("p", {}, "ADMS sorts every alert into four levels so that different sources can share one list. They are not official. The source's own severity is shown on each alert."), h("ul", { class: "level-list" }, SEVERITIES.map((s) => h("li", {}, level(s, true))))),
      card("Where a warning applies", {}, h("dl", { class: "defs" }, Object.values(GEOMETRY).map((g) => [h("dt", {}, icon(g.icon), g.label), h("dd", {}, g.text)])), h("p", { class: "muted small" }, "Your places are compared with the agency's outline when ADMS has it, and with ADMS's estimate when it does not. A place within 2 km of an outline counts as covered. Either way, a covered place can be missed.")),
      card("Data", {}, h("ul", { class: "bullets" }, (state.system?.sources ?? []).map((s) => h("li", {}, link(s.url, s.name), `: ${s.covers}`)),
        h("li", {}, "Towns: ", link("https://www.geonames.org", "GeoNames"), " (CC BY 4.0)"), h("li", {}, "Weather: ", link("https://open-meteo.com", "Open-Meteo"), " (CC BY 4.0)"), h("li", {}, "Rain radar: ", link("https://www.rainviewer.com", "RainViewer")))),
      card("Map and open source credits", {}, h("ul", { class: "bullets" },
        h("li", {}, "Map: ", link("https://openfreemap.org", "OpenFreeMap"), ", ", link("https://openmaptiles.org", "OpenMapTiles"), ", ", link("https://www.openstreetmap.org/copyright", "OpenStreetMap contributors"), ". Its borders are not the Government of India's official boundaries."),
        h("li", {}, "Bright outline of India and the state list: ", link("https://www.naturalearthdata.com", "Natural Earth"), " (public domain), its Indian version. It is a drawing aid, not an official boundary."),
        h("li", {}, "Pictures of the Earth: we acknowledge the use of imagery from NASA's Global Imagery Browse Services (", link("https://earthdata.nasa.gov/gibs", "GIBS"), "), part of NASA's Earth Science Data and Information System (ESDIS). NASA does not endorse ADMS."),
        h("li", {}, "Terrain: ", link("https://github.com/tilezen/joerd/blob/master/docs/attribution.md", "Terrain Tiles"), " by Mapzen, with data from USGS, NOAA and others"),
        h("li", {}, "Drawing: ", link("https://maplibre.org", "MapLibre GL JS"), " (BSD). Icons: ", link("https://lucide.dev", "Lucide"), " (ISC)"),
        h("li", {}, "Type: Manrope, Inter, IBM Plex Mono and Noto Sans (SIL Open Font Licence)"),
        h("li", {}, "ADMS itself, its hazard symbols and its illustrations: MIT licence. The full list is in ", link(`${REPO}/blob/main/THIRD_PARTY_NOTICES.md`, "THIRD_PARTY_NOTICES.md")))),
      card("Privacy", {}, h("ul", { class: "bullets" }, h("li", {}, "No account and no tracking. Your places stay in this browser."), h("li", {}, "Place searches may go to OpenStreetMap's search service when the town is not in the built-in list."), h("li", {}, "The map and radar pictures come from their own servers, which see which area you look at. The low-data map asks nobody."), h("li", {}, "The AI steps send alert and report text to Groq, only when you start them.")))));
  drawDiagram();
}
export default { mount, update() {} };
