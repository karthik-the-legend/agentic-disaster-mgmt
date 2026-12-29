// The website uses the app's own hazards, levels, advice and drawings, so they cannot disagree.
// Everything here adds to a page that is already complete: without scripts the words, the table,
// the advice, the boundary drawing and a still picture of the Earth are all there.
import { h, icon, svg, glyphPath, HAZARDS } from "../web/js/ui.js";
import { LEVELS, guideOf, WEATHER_KINDS } from "../web/js/guidance.js";
import { scene } from "../web/js/scenes.js";
import { drawFlow } from "./flow.js";
import { makeGlobe, project } from "./globe.js";

const $ = (id) => document.getElementById(id), all = (q, from = document) => [...from.querySelectorAll(q)];
const press = (box, on) => { for (const b of all("button", box)) b.setAttribute("aria-pressed", String(b === on)); };
const still = matchMedia("(prefers-reduced-motion:reduce)"), narrow = matchMedia("(max-width:900px)");
/** Calls back once, when at least part of an element has come into view. */
const once = (el, share, then) => new IntersectionObserver(([e], o) => { if (e.isIntersecting) { o.disconnect(); then(); } }, { threshold: share }).observe(el);

/* Where you are on the page */
{
  const links = all("#nav a, #menu nav a"), parts = [...new Set(links.map((a) => a.hash))].map((id) => document.querySelector(id)).sort((a, b) => a.offsetTop - b.offsetTop);
  let asked = 0;
  const mark = () => {
    asked = 0;
    const line = innerHeight * 0.45;
    let now = parts.findLast((p) => p.getBoundingClientRect().top < line);
    if (now === parts.at(-1) && now?.getBoundingClientRect().bottom < line) now = null;
    for (const a of links) a.hash === `#${now?.id}` ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current");
  };
  addEventListener("scroll", () => { asked ||= requestAnimationFrame(mark); }, { passive: true });
  mark();
  $("menu").addEventListener("click", (e) => { if (e.target.closest("nav a")) $("menu").open = false; });
  document.addEventListener("click", (e) => { if (!$("menu").contains(e.target)) $("menu").open = false; });
  $("menu").addEventListener("keydown", (e) => { if (e.key === "Escape") { $("menu").open = false; $("menu").firstElementChild.focus(); } });
}

/* Advice */
let kind = "flood", weather = 4;
function showAdvice() {
  for (const b of $("kinds").children) b.setAttribute("aria-pressed", String(b.dataset.kind === kind));
  const g = kind === "storm" ? WEATHER_KINDS[weather].guide : guideOf(kind);
  const list = (cls, title, items, mark) => h("div", {}, h("h4", {}, title), h("ul", { class: cls }, items.map((t) => h("li", {}, icon(mark), h("span", {}, t)))));
  $("answer").replaceChildren(scene(kind), h("div", {}, h("h3", {}, HAZARDS[kind]),
    kind === "storm" ? h("div", { class: "seg", role: "group", "aria-label": "Kind of weather" }, WEATHER_KINDS.map(({ label }, n) => h("button", { "aria-pressed": String(n === weather), onclick: () => { weather = n; showAdvice(); all(".seg button", $("answer"))[n].focus(); } }, label))) : null,
    h("div", { class: "two" }, list("do", "Do", g.dos, "check"), list("do dont", "Do not", g.donts, "x")),
    h("p", { class: "muted small" }, g.from ? ["Source named in ADMS: ", h("a", { href: g.from.url }, g.from.name), ". "] : "No source is recorded for this advice. ",
      "No review date is recorded, and no agency has checked this page. If it differs from an official instruction, follow the official instruction.")));
}
$("kinds").append(...Object.entries(HAZARDS).map(([k, name]) => h("button", { "data-kind": k, onclick: () => { kind = k; showAdvice(); } }, svg(glyphPath(k)), name)));
showAdvice();

/* The workflow: the frame shows the picture of the step you are reading. */
{
  const steps = all("#steps li"), shots = steps.map((li) => li.querySelector("img").cloneNode());
  $("frame").append(...shots);
  const show = (n) => { steps.forEach((s, k) => s.classList.toggle("on", k === n)); shots.forEach((s, k) => s.classList.toggle("on", k === n)); };
  const watch = new IntersectionObserver((seen) => { for (const e of seen) if (e.isIntersecting) show(steps.indexOf(e.target)); }, { rootMargin: "-42% 0px -56% 0px" });
  steps.forEach((s) => watch.observe(s));
  show(0);
}

/* The translation: a changed word lights up in all three texts and in the list. */
{
  const parts = all("[data-w]", $("tr")), light = (w) => parts.forEach((p) => p.classList.toggle("on", p.dataset.w === w));
  let tour = 0;
  $("tr").addEventListener("pointerover", (e) => { const w = e.target.closest("[data-w]"); if (w) { clearInterval(tour); light(w.dataset.w); } });
  $("tr").addEventListener("pointerleave", () => light(null));
  $("tr").addEventListener("click", (e) => { const w = e.target.closest("[data-w]"); if (w) { clearInterval(tour); light(w.dataset.w); } });
  if (!still.matches) once($("changes"), 0.6, () => { let n = 0; light("0"); tour = setInterval(() => { n += 1; light(n < 3 ? String(n) : null); if (n === 3) clearInterval(tour); }, 1500); });
}

/* Download */
const system = (b) => { press($("os-pick"), b); for (const x of all("[data-steps]")) x.hidden = !x.dataset.steps.split(" ").includes(b.dataset.os); };
for (const b of $("os-pick").children) b.onclick = () => system(b);
system($("os-pick").querySelector(/Android|iPhone|iPad/.test(navigator.userAgent) ? "[data-os=win]" : /Mac/.test(navigator.platform) ? "[data-os=mac]" : /Linux/.test(navigator.platform) ? "[data-os=linux]" : "[data-os=win]"));
$("copy").onclick = async () => {
  try { await navigator.clipboard.writeText($("commands").textContent); $("copy").textContent = "Copied"; } catch { $("copy").textContent = "Select the text to copy it"; }
  setTimeout(() => { $("copy").textContent = "Copy the commands"; }, 2500);
};

/* The boundary comparison: the agency's outline left of the line, the estimate right of it. */
{
  const wide = 640, wipe = $("wipe"), svgBox = $("area-map").firstElementChild, tall = svgBox.viewBox.baseVal.height;
  const put = (v) => {
    const x = (v / 100) * wide;
    $("wipe-left").setAttribute("width", x); $("wipe-right").setAttribute("x", x); $("wipe-right").setAttribute("width", wide - x);
    $("wipe-edge").setAttribute("d", `M${x} 0V${tall}`);
    wipe.value = v;
    wipe.setAttribute("aria-valuetext", v > 95 ? "Only the agency's outline" : v < 5 ? "Only the ADMS estimate" : `Outline on the left ${Math.round(v)} percent, estimate on the rest`);
  };
  let run = 0;
  const drop = () => { cancelAnimationFrame(run); run = 0; };
  wipe.oninput = () => { drop(); put(+wipe.value); };
  let held = false;
  const drag = (e) => { const r = svgBox.getBoundingClientRect(); put(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100))); };
  svgBox.style.touchAction = "pan-y"; svgBox.style.cursor = "ew-resize";
  svgBox.addEventListener("pointerdown", (e) => { drop(); held = true; svgBox.setPointerCapture(e.pointerId); drag(e); });
  svgBox.addEventListener("pointermove", (e) => { if (held) drag(e); });
  for (const n of ["pointerup", "pointercancel"]) svgBox.addEventListener(n, () => { held = false; });
  put(50);
  if (!still.matches) once(svgBox, 0.5, () => { // sweep once, so it is clear that the line moves
    const start = performance.now(), keys = [50, 92, 12, 50];
    const step = (now) => { const t = Math.max(0, Math.min(2.999, (now - start) / 800)), n = Math.floor(t), k = (1 - Math.cos((t - n) * Math.PI)) / 2; put(keys[n] + (keys[n + 1] - keys[n]) * k); if (now - start < 2400) run = requestAnimationFrame(step); else put(50); };
    run = requestAnimationFrame(step);
  });
}

/* The recorded alerts. Without them the table and the still Earth stay. */
const record = await fetch("snapshot.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
if (record) show(record);
else { $("flow").hidden = $("region").hidden = true; }

function show({ alerts, areas }) {
const hidden = new Set();
let region = "IN";
function showFlow() {
  drawFlow($("flow"), alerts.filter((a) => region === "ALL" || a.india).map((a) => ({ disaster_type: a.type, severity: a.severity })), hidden, {
    toggle: (r, hide) => { for (const t of r.types) hide ? hidden.add(t) : hidden.delete(t); showFlow(); },
    open: (r) => { kind = r.types[0]; showAdvice(); $("hazards").scrollIntoView(); },
  });
}
for (const b of all("[data-region]")) b.onclick = () => {
  region = b.dataset.region; hidden.clear(); press(b.parentElement, b); showFlow();
  $("flow").classList.remove("run"); $("flow").getBoundingClientRect(); $("flow").classList.add("run");
};
$("flow-table").open = false;
showFlow();
once($("flow"), 0.25, () => $("flow").classList.add("run"));
new ResizeObserver(() => $("flow").redraw()).observe($("flow"));

/* The Earth. Each chapter has its own camera, its own light and its own part of the record. */
const VIEWS = { // where to look, how large (against the height), where on the screen, the light, which alerts
  hero: { lon: 80, lat: 18, sun: [0.25, 0.6, 0.75], of: () => true },
  world: { lon: -98, lat: 24, r: 0.4, sun: [0.1, 0.6, 0.8], of: () => true },
  india: { lon: 81, lat: 22, r: 1.02, sun: [0.6, 0.45, 0.6], of: (a) => a.india },
  himalaya: { lon: 78, lat: 32.6, r: 2.8, sun: [0.7, 0.4, 0.75], of: (a) => a.type === "avalanche", areas: true },
  quakes: { lon: 128, lat: 8, r: 0.44, sun: [-0.4, 0.5, 0.75], of: (a) => a.type === "earthquake" },
};
const sky = $("sky"), pins = $("pins"), outlines = $("outlines");
let at = "hero", globe = null, chosen = null, flat = null;
sky.dataset.at = at;
/** The Earth in the still picture has a radius of 0.4 of its width, so both sit in the same place. */
function camera(name) {
  const v = VIEWS[name], box = sky.getBoundingClientRect(), small = narrow.matches, s = $("still").getBoundingClientRect();
  if (name === "hero" || !globe) return { lon: 80, lat: 18, sun: VIEWS.hero.sun, x: s.left - box.left + s.width / 2, y: s.top - box.top + s.height / 2, r: s.width * 0.4 };
  const r = small ? v.r * Math.min(box.height * 0.62, box.width * 1.02) : v.r * box.height;
  return { lon: v.lon, lat: v.lat, sun: v.sun, x: box.width * (small ? 0.5 : 0.7), y: box.height * (small ? 0.33 : 0.5), r };
}
const buttons = alerts.map((a) => h("button", { class: a.severity, tabindex: "-1", "aria-pressed": "false", "aria-label": `${a.title}, ${LEVELS[a.severity].name.toLowerCase()}`, onclick: () => pick(a) }, svg(glyphPath(a.type))));
const paths = areas.map(([level, rings]) => { const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("class", level); outlines.append(p); return [p, rings]; });
let shown = [];
/** Which markers to show from this camera: the worst first, none on top of another, none behind the words. */
function sort(cam) {
  const box = sky.getBoundingClientRect(), small = narrow.matches, gap = small ? 34 : 40, taken = [], before = new Set(shown);
  const edge = small ? 20 : at === "hero" ? box.width * 0.5 : box.width * 0.42;
  shown = [];
  alerts.forEach((a, n) => {
    const [x, y, front] = project(a.lon, a.lat, cam);
    if (!VIEWS[at].of(a) || front < 0.2 || x < edge || x > box.width - 20 || y < 70 || y > box.height - (small ? 20 : 70) || taken.some(([u, v]) => Math.hypot(u - x, v - y) < gap)) return;
    taken.push([x, y]); shown.push(n);
  });
  const fresh = shown.filter((n) => !before.has(n));
  buttons.forEach((b, n) => { b.classList.toggle("on", shown.includes(n)); b.tabIndex = -1; b.style.setProperty("--wait", `${Math.min(0.7, Math.max(0, fresh.indexOf(n)) * 0.035)}s`); });
  if (shown.length) buttons[shown.includes(chosen) ? chosen : shown[0]].tabIndex = 0;
}
function place(cam) {
  flat = cam;
  for (const n of shown) { const [x, y, front] = project(alerts[n].lon, alerts[n].lat, cam); buttons[n].style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${Math.max(0, Math.min(1, 0.6 + front * 0.45)).toFixed(2)})`; if (front < 0.05) buttons[n].classList.remove("on"); }
  if (VIEWS[at].areas && globe) for (const [p, rings] of paths) p.setAttribute("d", rings.map((ring) => `M${ring.map(([lon, lat]) => { const [x, y] = project(lon, lat, cam); return `${x.toFixed(1)} ${y.toFixed(1)}`; }).join("L")}Z`).join(""));
}
function pick(a) {
  if (chosen !== null) buttons[chosen].setAttribute("aria-pressed", "false");
  chosen = a ? alerts.indexOf(a) : null;
  $("earth-card").hidden = !a;
  if (!a) return;
  buttons[chosen].setAttribute("aria-pressed", "true");
  $("earth-card").replaceChildren(h("span", { class: `mark ${a.severity}` }, svg(glyphPath(a.type))),
    h("div", {}, h("b", {}, a.title), h("p", {}, `${LEVELS[a.severity].name} (${LEVELS[a.severity].colour.toLowerCase()}), an ADMS level. Issued by ${a.by.replaceAll("-", " ")}.`), h("p", { class: "muted" }, "Recorded on 28 December 2026. It may have ended.")),
    h("button", { "aria-label": "Close", onclick: () => { const b = buttons[chosen]; pick(null); b.focus(); } }, icon("x")));
}
let later = 0;
function go(name, ms = 1500) {
  at = name; sky.dataset.at = name;
  pick(null);
  outlines.classList.remove("on");
  const cam = camera(name);
  for (const b of buttons) b.classList.remove("on");
  shown = [];
  clearTimeout(later);
  const arrive = () => { sort(cam); place(globe ? globe.cam : cam); outlines.classList.toggle("on", !!VIEWS[name].areas && !!globe); };
  if (!globe) return arrive();
  globe.fly(cam, ms);
  later = setTimeout(arrive, still.matches || !ms ? 0 : ms * 0.8);
}
pins.append(...buttons);
pins.hidden = false;
pins.addEventListener("keydown", (e) => {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key], now = shown.indexOf(buttons.indexOf(e.target));
  if (e.key === "Escape") return pick(null);
  if (!step || now < 0) return;
  e.preventDefault();
  const next = buttons[shown[(now + step + shown.length) % shown.length]];
  e.target.tabIndex = -1; next.tabIndex = 0; next.focus();
});
const watch = new IntersectionObserver((seen) => { for (const e of seen) if (e.isIntersecting && e.target.dataset.at !== at) go(e.target.dataset.at); }, { rootMargin: "-50% 0px -49% 0px" });
all("[data-at]", document.querySelector(".chapters")).forEach((c) => watch.observe(c));

function startGlobe() {
  globe = makeGlobe($("globe"), { start: camera("hero"), moved: place, small: "img/earth-small.webp", src: "img/earth.webp", near: { src: "img/south-asia.webp", box: [60, 5, 100, 40] } });
  if (globe) {
    $("globe").hidden = false;
    globe.shown = () => sky.classList.add("drawn");
    globe.turned = () => { clearTimeout(later); later = setTimeout(() => { sort(globe.cam); place(globe.cam); }, 120); };
    const b = (name, ic, act) => h("button", { "aria-label": name, title: name, onclick: act }, icon(ic));
    $("earth-tools").append(b("Zoom in", "plus", () => globe.nudge(0, 0, 1.25)), b("Zoom out", "minus", () => globe.nudge(0, 0, 0.8)), h("button", { class: "word", onclick: () => go(at, 900) }, "Reset"));
    $("earth-tools").hidden = false;
  }
  go(at, 0);
  let wide = innerWidth;
  new ResizeObserver(() => { if (globe && innerWidth === wide && narrow.matches) return; wide = innerWidth; go(at, 0); }).observe(sky);
}
// Words first: the Earth is drawn once the page has settled.
(window.requestIdleCallback ?? setTimeout)(startGlobe, { timeout: 1200 });
}
