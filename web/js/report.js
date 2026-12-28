// A report typed by a person, in four short steps. It is saved in this copy of
// ADMS only. It never contacts responders.
import { h, icon, toast, HAZARDS } from "./ui.js";
import { api, state, saved, loadFeed } from "./store.js";
import { nav } from "./nav.js";
import * as map from "./map.js";

const dialog = document.body.appendChild(h("dialog", { class: "report sheet", "aria-labelledby": "report-title" }));
const STEP = ["What happened", "Where", "More details", "Check and save"];
let r = null, step = 0;
export function openReport(start = "") {
  r = { text: typeof start === "string" ? start : "", kind: "", place: "", point: null, people: "", when: "", who: saved.get("reviewer", "") };
  step = 0;
  draw();
  dialog.showModal();
  dialog.querySelector("h2").focus();
}
export function reopenReport() { if (!r) return; draw(); dialog.showModal(); }

/** What is saved: the person's words first, then each extra on its own line. */
const whole = () => [r.text.trim(), r.kind && `Kind of incident, as reported: ${r.kind}.`, r.people.trim() && `People affected, as reported: ${r.people.trim()}`, r.when.trim() && `When, as reported: ${r.when.trim()}`].filter(Boolean).join("\n");
const field = (key, label, el, hint) => { el.id = `r-${key}`; el.value = r[key]; el.addEventListener("input", () => { r[key] = el.value; }); return h("label", {}, label, el, hint && h("small", {}, hint)); };
const BODY = [
  () => [field("text", "What is happening?", h("textarea", { rows: 6, maxLength: 4500, placeholder: "What you know, and how you know it. Paste a message as it arrived." }), "At least 10 characters. Leave out names and phone numbers."),
    field("kind", "Kind of incident (optional)", h("select", {}, h("option", { value: "" }, "Not sure"), Object.entries(HAZARDS).filter(([k]) => k !== "unknown").map(([, n]) => h("option", { value: n }, n))))],
  () => [field("place", "Village, district, state", h("input", { maxLength: 200, autocomplete: "off", placeholder: "For example Joshimath, Chamoli, Uttarakhand" })),
    h("div", { class: "row" }, h("button", { class: "btn", type: "button", onclick: pick }, icon("map-pin"), r.point ? "Change the point" : "Mark on the map"),
      r.point && [h("span", { class: "mono", id: "r-point" }, `${r.point.lat.toFixed(3)}, ${r.point.lng.toFixed(3)}`), h("button", { class: "link", type: "button", onclick: () => { r.point = null; draw(); } }, "Remove")]),
    h("p", { class: "small muted" }, "A place name or a point is needed.")],
  () => [field("people", "Who or what is affected? (optional)", h("input", { maxLength: 200, placeholder: "Only what you have been told or seen" })),
    field("when", "When did it start? (optional)", h("input", { maxLength: 80, placeholder: "For example today, about 6 am" })),
    field("who", "Your name (optional)", h("input", { maxLength: 80, autocomplete: "name" }), "Kept with the report in this copy of ADMS.")],
  () => [h("dl", { class: "facts" }, h("div", { class: "wide" }, h("dt", {}, "Report"), h("dd", { class: "prose" }, whole())), h("div", {}, h("dt", {}, "Where"), h("dd", {}, r.place || "Not named", r.point && h("small", {}, `Point ${r.point.lat.toFixed(3)}, ${r.point.lng.toFixed(3)}`))), h("div", {}, h("dt", {}, "Reported by"), h("dd", {}, r.who || "Not given"))),
    h("p", { class: "note warn" }, icon("triangle-alert"), h("span", {}, "This does not call for help and tells no responder. In an emergency in India, call ", h("a", { href: "tel:112" }, "112"), ".")),
    h("p", { class: "note" }, icon("info"), state.system?.ai_configured === false
      ? "The report is saved on the computer that runs ADMS. No AI key is set, so you will get a standard planning baseline and template drafts."
      : "The report is saved on the computer that runs ADMS, and its text is sent to Groq for the AI analysis. It is marked as unverified until a person confirms it.")],
];
const problem = () => (step === 0 && r.text.trim().length < 10 ? ["r-text", "Write at least 10 characters about what is happening."] : step === 1 && !r.place.trim() && !r.point ? ["r-place", "Add a place name, or mark it on the map."] : null);
function go(to) {
  if (to > step) { const p = problem(); if (p) { const el = document.getElementById(p[0]); el.setAttribute("aria-invalid", "true"); el.focus(); return toast(p[1], { error: true }); } }
  step = to;
  draw();
  dialog.querySelector("h2").focus();
}
function draw() {
  const last = step === 3, next = h("button", { class: "btn primary", id: "r-next", "data-live": last || null, disabled: last && state.offline }, last ? "Save and analyse" : "Next");
  dialog.replaceChildren(h("form", { onsubmit: (e) => { e.preventDefault(); last ? send(next) : go(step + 1); } },
    h("div", { class: "sheet-head" }, h("h1", { id: "report-title" }, "Report an incident"), h("button", { class: "icon-btn", type: "button", "aria-label": "Close without saving", onclick: () => dialog.close() }, icon("x"))),
    h("ol", { class: "report-steps" }, STEP.map((t, n) => h("li", { class: n < step ? "done" : n === step ? "at" : "", "aria-current": n === step ? "step" : null }, h("i", {}, n < step ? icon("check") : String(n + 1)), h("span", {}, t)))),
    h("h2", { tabindex: "-1" }, STEP[step]), BODY[step](),
    h("div", { class: "row spread" }, step ? h("button", { class: "btn", type: "button", onclick: () => go(step - 1) }, icon("arrow-left"), "Back") : h("span"), next)));
}
function pick() {
  dialog.close();
  nav.go("map");
  setTimeout(() => {
    if (map.pickPoint((p) => { r.point = p; reopenReport(); })) return;
    reopenReport();
    toast("The detailed map is not available. Type the place name instead.", { error: true });
  }, 900);
}
async function send(button) {
  button.disabled = true;
  try {
    const run = await api("/reports", { method: "POST", body: { text: whole(), location: r.place.trim(), reporter: r.who.trim(), lat: r.point?.lat, lon: r.point?.lng } });
    state.runs.set(run.incident_id, run);
    r = null;
    dialog.close();
    await loadFeed();
    nav.go("response", { id: run.incident_id });
  } catch (err) { toast(err.message, { error: true }); }
  button.disabled = false;
}
