// Search everything from one box: pages, alerts, saved places, guides and actions.
import { h, icon, placard, patch, svg, glyphPath, HAZARDS, toast } from "./ui.js";
import { api, state } from "./store.js";
import { nav } from "./nav.js";
import { phase, byWorst, agency, phaseText } from "./alerts.js";
import { places, selectPlace } from "./places.js";
import { flyTo } from "./map.js";

let box, input, list, rows = [], at = 0, extra = [];
export const setActions = (items) => { extra = items; }; // [{ name, icon, run, words }]

function results(q) {
  const t = q.trim().toLowerCase(), has = (text) => !t || t.split(/\s+/).every((w) => text.toLowerCase().includes(w));
  const alerts = t ? state.incidents.filter((i) => phase(i) !== "ended" && has(`${i.title} ${i.location} ${agency(i)} ${i.state ?? ""} ${HAZARDS[i.disaster_type]}`)).sort(byWorst).slice(0, 7) : [];
  return [
    ["Pages and actions", extra.filter((x) => has(`${x.name} ${x.words ?? ""}`)).slice(0, t ? 6 : 9).map((x) => ({ mark: icon(x.icon), name: x.name, run: x.run }))],
    ["My places", places().filter((p) => has(p.name)).slice(0, 4).map((p) => ({ mark: icon("map-pin"), name: p.name, end: p.state, run: () => { selectPlace(p); nav.go("places"); } }))],
    ["Alerts", alerts.map((i) => ({ mark: placard(i.disaster_type, i.severity), name: i.title, end: phaseText(i), run: () => nav.openAlert(i.id, "alerts") }))],
    ["Safety guides", t ? Object.entries(HAZARDS).filter(([, n]) => has(`${n} guide advice safety`)).slice(0, 4).map(([k, n]) => ({ mark: svg(glyphPath(k)), name: `${n}: what to do`, run: () => nav.go("safety", { hazard: k }) })) : []],
    ["On the map", t.length > 2 ? [{ mark: icon("map"), name: `Find the town "${q.trim()}" on the map`, run: () => town(q.trim()) }] : []],
  ].filter(([, items]) => items.length);
}
async function town(name) {
  try {
    const g = await api(`/geocode?q=${encodeURIComponent(name)}`);
    nav.go("map");
    setTimeout(() => flyTo(g.lon, g.lat, 8), 700);
  } catch (e) { toast(e.message, { error: true }); }
}
function draw() {
  rows = [];
  at = 0;
  const groups = results(input.value);
  patch(list, groups.length ? groups.map(([title, items]) => h("div", { role: "group", "aria-label": title }, h("p", { "aria-hidden": "true" }, title), items.map((r) => {
    const n = rows.push(r) - 1;
    if (r.mark.tagName === "svg") r.mark.setAttribute("class", "icon");
    return h("div", { role: "option", id: `find-${n}`, onclick: () => choose(n), onmousemove: () => mark(n) }, r.mark, h("span", {}, r.name), r.end && h("small", {}, r.end));
  }))) : h("p", {}, "Nothing found. Try a town, a hazard or an agency."));
  mark(0);
}
function mark(n) {
  if (!rows.length) return input.removeAttribute("aria-activedescendant");
  at = (n + rows.length) % rows.length;
  for (const el of list.querySelectorAll("[role=option]")) el.setAttribute("aria-selected", String(el.id === `find-${at}`));
  input.setAttribute("aria-activedescendant", `find-${at}`);
}
function choose(n) { const r = rows[n]; if (!r) return; box.close(); r.run(); }

export function openFind() {
  if (!box) {
    list = h("div", { class: "find-list", id: "find-list", role: "listbox", "aria-label": "Results" });
    input = h("input", { type: "search", role: "combobox", "aria-expanded": "true", "aria-controls": "find-list", "aria-label": "Search alerts, places, pages and guides", placeholder: "Search alerts, places, pages and guides", autocomplete: "off", oninput: draw,
      onkeydown: (e) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (step) { e.preventDefault(); mark(at + step); document.getElementById(`find-${at}`)?.scrollIntoView({ block: "nearest" }); } else if (e.key === "Enter") { e.preventDefault(); choose(at); }
      } });
    box = document.body.appendChild(h("dialog", { class: "find", "aria-label": "Search ADMS", onclick: (e) => { if (e.target === box) box.close(); } }, h("div", { class: "field-icon" }, icon("search"), input), list));
  }
  if (box.open) return box.close();
  if (document.querySelector("dialog[open]")) return;
  input.value = "";
  box.showModal();
  draw();
  input.focus();
}
