import { h, icon } from "../ui.js";
import { state, saved } from "../store.js";
import { nav } from "../nav.js";
import { inRegion, phase } from "../alerts.js";
import { placeForm } from "../places.js";
import * as map from "../map.js";

const done = (view = "overview", region) => { saved.set("welcomed", true); if (region) saved.set("region", region); nav.go(view); };
const live = () => state.incidents.filter((i) => inRegion(i, "ALL") && phase(i) !== "ended");
function mount(root) {
  const slot = h("div", { class: "map-slot" });
  root.append(h("div", { class: "welcome" },
    h("div", { class: "welcome-ask" },
      h("h1", {}, "Stay aware of what is happening around you."),
      h("p", { class: "lead" }, "ADMS brings published disaster warnings onto one screen and compares them with the places you care about."),
      h("section", { class: "card" }, h("h2", {}, "Which place would you like to monitor?"),
        placeForm({ submit: "Monitor", onadd: () => done() }),
        h("p", { class: "small muted" }, "Your place is kept in this browser. To find warnings, a point rounded to about 1 km goes to the copy of ADMS you are using, and to nobody else. A town that is not in the built-in list is looked up with OpenStreetMap.")),
      h("div", { class: "row" }, h("button", { class: "btn", onclick: () => done("map", "IN") }, icon("map"), "Explore India"), h("button", { class: "btn", onclick: () => done("map", "ALL") }, icon("globe"), "Explore the world"),
        h("button", { class: "link", onclick: () => done() }, "Continue without location")),
      h("p", { class: "small muted" }, "ADMS is not an official warning service. In an emergency in India, call ", h("a", { href: "tel:112" }, "112"), ".")),
    slot));
  map.mountMap(slot, { region: "ALL" });
  map.showIncidents(live());
}
export default { mount, update: (e) => { if (e === "feed") map.showIncidents(live()); } };
