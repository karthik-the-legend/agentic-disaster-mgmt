// The website uses the app's own hazards, levels, advice and drawings, so they cannot disagree.
import { h, icon, svg, glyphPath, HAZARDS, SEVERITIES } from "../web/js/ui.js";
import { LEVELS, guidanceFor, guideOf } from "../web/js/guidance.js";
import { scene } from "../web/js/scenes.js";
import { drawFlow } from "./flow.js";
import { makeGlobe } from "./globe.js";

const $ = (id) => document.getElementById(id);
const press = (box, on) => { for (const b of box.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === on)); };
const ICONS = { critical: "octagon-alert", high: "triangle-alert", medium: "circle-alert", low: "info" };

$("level-list").append(...SEVERITIES.map((s) => h("li", { class: s }, h("i", {}, icon(ICONS[s])), h("b", {}, LEVELS[s].name), h("span", {}, LEVELS[s].colour))));

/* Advice */
let kind = "flood";
function showAdvice() {
  for (const b of $("kinds").children) b.setAttribute("aria-pressed", String(b.dataset.kind === kind));
  const g = guideOf(kind) ?? guidanceFor({ disaster_type: kind, title: "" });
  const list = (cls, title, items, mark) => h("div", {}, h("h4", {}, title), h("ul", { class: cls }, items.map((t) => h("li", {}, icon(mark), h("span", {}, t)))));
  $("answer").replaceChildren(scene(kind), h("div", {}, h("h3", {}, HAZARDS[kind]),
    h("div", { class: "two" }, list("do", "Do", g.dos, "check"), list("do dont", "Do not", g.donts, "x")),
    h("p", { class: "muted small" }, g.from ? ["Source named in ADMS: ", h("a", { href: g.from.url }, g.from.name), ". "] : "No source is recorded for this advice. ",
      "No review date is recorded, and no agency has checked this page. If it differs from an official instruction, follow the official instruction.")));
}
$("kinds").append(...Object.entries(HAZARDS).map(([k, name]) => h("button", { "data-kind": k, onclick: () => { kind = k; showAdvice(); } }, svg(glyphPath(k)), name)));
showAdvice();

/* Download */
for (const b of $("os-pick").children) b.onclick = () => { press($("os-pick"), b); for (const x of document.querySelectorAll("[data-steps]")) x.hidden = !x.dataset.steps.split(" ").includes(b.dataset.os); };
if (/Mac|Linux/.test(navigator.platform) && !/Android|iPhone|iPad/.test(navigator.userAgent)) $("os-pick").querySelector(/Mac/.test(navigator.platform) ? "[data-os=mac]" : "[data-os=linux]").click();
$("copy").onclick = async () => {
  try { await navigator.clipboard.writeText($("commands").textContent); $("copy").textContent = "Copied"; } catch { $("copy").textContent = "Select the text to copy it"; }
  setTimeout(() => { $("copy").textContent = "Copy the commands"; }, 2500);
};

/* The recorded alerts */
const { taken, alerts, compare } = await (await fetch("snapshot.json")).json();
const when = `${new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(taken))} IST`;
$("taken").textContent = `Historical record, not live. Taken ${when}.`;
$("earth-stamp").textContent = `Historical demonstration, not live. Recorded ${when}.`;
const hidden = new Set();
let region = "IN";
function showFlow() {
  const items = alerts.filter((a) => region === "ALL" || a.india).map((a) => ({ disaster_type: a.type, severity: a.severity }));
  drawFlow($("flow"), items, hidden, {
    toggle: (r, hide) => { for (const t of r.types) hide ? hidden.add(t) : hidden.delete(t); showFlow(); },
    open: (r) => { kind = r.types[0]; showAdvice(); $("hazards").scrollIntoView(); },
  });
  const n = (t, s) => items.filter((i) => (!t || i.disaster_type === t) && (!s || i.severity === s)).length;
  const line = (name, t) => h("tr", {}, h("th", { scope: "row" }, name), SEVERITIES.map((s) => h("td", {}, String(n(t, s)))), h("td", {}, h("b", {}, String(n(t)))));
  $("flow-table").querySelector(".scroll").replaceChildren(h("table", {}, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Hazard"), SEVERITIES.map((s) => h("th", { scope: "col" }, LEVELS[s].name)), h("th", { scope: "col" }, "All"))),
    h("tbody", {}, Object.entries(HAZARDS).filter(([k]) => n(k)).map(([k, name]) => line(name, k)), line("All hazards", null))));
}
for (const b of document.querySelectorAll("[data-region]")) b.onclick = () => { region = b.dataset.region; hidden.clear(); press(b.parentElement, b); showFlow(); };
new IntersectionObserver(([e], o) => { if (e.isIntersecting) { $("flow").classList.add("run"); o.disconnect(); } }, { threshold: 0.3 }).observe($("flow"));
showFlow();
new ResizeObserver(() => $("flow").redraw()).observe($("flow"));

/* The Earth: at most 36 markers, worst first, and never two on the same spot. */
const pins = [];
for (const a of [...alerts.filter((x) => x.india), ...alerts.filter((x) => !x.india)]) if (pins.length < 36 && !pins.some((p) => Math.hypot(p.lat - a.lat, p.lon - a.lon) < 5)) pins.push(a);
const card = (a) => $("earth-card").replaceChildren(h("span", { class: `mark ${a.severity}` }, svg(glyphPath(a.type))), h("div", {}, h("b", {}, a.title), h("p", {}, `${LEVELS[a.severity].name} (${LEVELS[a.severity].colour.toLowerCase()}), an ADMS level. Issued by ${a.by.replaceAll("-", " ")}.`), h("p", { class: "muted" }, "Recorded on 28 December 2026. It may have ended.")));
const buttons = pins.map((a) => h("button", { class: a.severity, "aria-label": `${a.title}, ${LEVELS[a.severity].name.toLowerCase()}`, tabindex: "-1", onclick: () => { card(a); globe?.fly(a.lon, a.lat, 1.5); tools(); } }, svg(glyphPath(a.type))));
$("pins").append(...buttons);
const put = (list) => list.forEach(([x, y, front], k) => { const b = buttons[k]; b.style.transform = `translate(-50%,-50%) translate(${(x * $("ball").clientWidth) / 100}px,${(y * $("ball").clientHeight) / 100}px) scale(${front > 0 ? 0.62 + front * 0.38 : 0})`; b.style.opacity = front > 0.08 ? 1 : 0; b.style.pointerEvents = front > 0.08 ? "auto" : "none"; });
let globe = null;
function tools() {
  const b = (name, ic, go) => h("button", { "aria-label": name, title: name, onclick: () => { go(); tools(); } }, icon(ic));
  $("earth-tools").replaceChildren(b(globe.turning ? "Stop turning" : "Turn slowly", globe.turning ? "pause" : "play", () => globe.turn(!globe.turning)), b("Zoom in", "plus", () => globe.nudge(0, 0, 1.25)), b("Zoom out", "minus", () => globe.nudge(0, 0, 0.8)),
    h("button", { class: "word", onclick: () => { globe.fly(80, 22, 1.6); tools(); } }, "India"), h("button", { class: "word", onclick: () => { globe.fly(40, 15, 0.86); tools(); } }, "World"));
}
function startGlobe() {
  globe = makeGlobe($("globe"), { points: pins.map((a) => [a.lon, a.lat]), place: put, small: "img/earth-small.webp", src: "img/earth.webp" });
  if (!globe) { // a flat picture, with the same markers
    $("earth").classList.add("flat");
    for (const [k, a] of pins.entries()) Object.assign(buttons[k].style, { left: `${((a.lon + 180) / 360) * 100}%`, top: `${((90 - a.lat) / 180) * 100}%`, transform: "translate(-50%,-50%) scale(.7)" });
    return;
  }
  $("globe").hidden = false;
  $("earth-flat").remove();
  $("earth-tools").hidden = false;
  globe.changed = tools;
  $("globe").onkeydown = (e) => { const s = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] }[e.key]; if (s) globe.nudge(...s); else if ("+=".includes(e.key)) globe.nudge(0, 0, 1.2); else if (e.key === "-") globe.nudge(0, 0, 0.83); else return; e.preventDefault(); tools(); };
  tools();
}
// Words first: the Earth is drawn once the page has settled.
(window.requestIdleCallback ?? setTimeout)(startGlobe, { timeout: 1200 });

/* One warning, three kinds of area */
const KINDS = [["official", "Agency's outline", "Source-issued area", "A solid edge. The agency drew it, and ADMS shows it as it is, slightly simplified."],
  ["estimate", "ADMS estimate", "ADMS-estimated area", "Dashed and hatched. This is the circle ADMS would draw for the same warning if it had no outline. It covers a different piece of ground, so it can be wrong."],
  ["point", "Point only", "Point location only", "A single marker. All that is known is a position, so nothing can be said about the area."]];
const xs = [...compare.official, ...compare.estimate].flat(), W = [Math.min(...xs.map((p) => p[0])) - 0.08, Math.max(...xs.map((p) => p[0])) + 0.08, Math.min(...xs.map((p) => p[1])) - 0.05, Math.max(...xs.map((p) => p[1])) + 0.05];
const squash = Math.cos((33.2 * Math.PI) / 180), SC = 640 / ((W[1] - W[0]) * squash), at = ([x, y]) => [((x - W[0]) * squash * SC).toFixed(1), ((W[3] - y) * SC).toFixed(1)], HT = Math.round((W[3] - W[2]) * SC);
const path = (list) => list.map((r) => `M${r.map((p) => at(p).join(" ")).join("L")}Z`).join("");
function showArea(kindOf) {
  const [, , title, text] = KINDS.find(([k]) => k === kindOf), [px, py] = at(compare.point), grid = [];
  for (let x = Math.ceil(W[0] * 5) / 5; x < W[1]; x += 0.2) grid.push(`M${at([x, W[2]]).join(" ")}V0`);
  for (let y = Math.ceil(W[2] * 5) / 5; y < W[3]; y += 0.2) grid.push(`M0 ${at([W[0], y])[1]}H640`);
  $("area-text").replaceChildren(h("h3", {}, title), h("p", {}, text));
  $("area-map").innerHTML = `<svg viewBox="0 0 640 ${HT}" role="img" aria-label="${title} for Reasi district"><defs><pattern id="hatch" width="11" height="11" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0v11" stroke="var(--high)" stroke-width="3"/></pattern></defs><path class="grid" d="${grid.join("")}"/>
    <path class="ghost" d="${path(compare.official)}"/>${kindOf === "official" ? `<path class="solid" d="${path(compare.official)}"/>` : kindOf === "estimate" ? `<path class="guess" d="${path(compare.estimate)}"/>` : ""}<circle class="point" cx="${px}" cy="${py}" r="9"/><text x="${+px + 16}" y="${+py + 6}">Reasi</text><path class="scale" d="M20 ${HT - 20}h${(SC / 111.2) * 20}"/><text x="20" y="${HT - 30}">20 km</text></svg>`;
}
$("area-pick").append(...KINDS.map(([k, name], n) => h("button", { "aria-pressed": String(!n), onclick: (e) => { press($("area-pick"), e.currentTarget); showArea(k); } }, name)));
showArea("official");
