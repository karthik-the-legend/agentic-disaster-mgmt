// The website uses the app's own hazards, levels and advice, so they cannot disagree.
import { h, icon, svg, glyphPath, HAZARDS, SEVERITIES } from "../web/js/ui.js";
import { LEVELS, guidanceFor, guideOf } from "../web/js/guidance.js";
import { drawFlow } from "./flow.js";

const $ = (id) => document.getElementById(id);
const glyph = (type) => svg(glyphPath(type));

$("sample-mark").append(glyph("avalanche"));
$("level-list").append(...SEVERITIES.map((s) => h("li", { class: s }, h("i"), h("b", {}, LEVELS[s].colour), h("span", {}, LEVELS[s].name))));

/* Advice */
let kind = "flood";
function showAdvice() {
  for (const b of $("kinds").children) b.setAttribute("aria-pressed", String(b.dataset.kind === kind));
  const g = guideOf(kind) ?? guidanceFor({ disaster_type: kind, title: "" });
  $("answer").replaceChildren(
    h("h3", {}, HAZARDS[kind]),
    h("ul", { class: "do" }, g.dos.map((t) => h("li", {}, icon("check"), t)), g.donts.map((t) => h("li", { class: "dont" }, icon("x"), t))),
    h("p", { class: "muted" }, g.from ? ["Source named in ADMS: ", h("a", { href: g.from.url }, g.from.name), ". "] : "No source is recorded for this advice. ",
      "No agency has checked this page. If it differs from an official instruction, follow the official instruction."));
}
$("kinds").append(...Object.entries(HAZARDS).map(([k, name]) => h("button", { "data-kind": k, onclick: () => { kind = k; showAdvice(); } }, glyph(k), name)));
showAdvice();

/* The recorded alerts */
const { taken, rows } = await (await fetch("snapshot.json")).json();
$("taken").textContent = `Historical snapshot, not live. Recorded ${new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(taken))} IST.`;
const hidden = new Set();
let region = "IN";
function showFlow() {
  const items = rows.filter((r) => region === "ALL" || r.india)
    .flatMap((r) => Array.from({ length: r.count }, () => ({ disaster_type: r.type, severity: r.severity })));
  drawFlow($("flow"), items, hidden, {
    toggle: (r, hide) => { for (const t of r.types) hide ? hidden.add(t) : hidden.delete(t); showFlow(); },
    open: (r) => { kind = r.types[0]; showAdvice(); $("hazards").scrollIntoView(); },
  });
}
for (const b of document.querySelectorAll("[data-region]")) {
  b.onclick = () => {
    region = b.dataset.region;
    hidden.clear();
    for (const x of document.querySelectorAll("[data-region]")) x.setAttribute("aria-pressed", String(x === b));
    showFlow();
  };
}
showFlow();
new ResizeObserver(() => $("flow").redraw()).observe($("flow"));
