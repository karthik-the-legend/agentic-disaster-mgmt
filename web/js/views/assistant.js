import { h, icon, patch, num, words } from "../ui.js";
import { state } from "../store.js";
import { nav, href } from "../nav.js";
import { pageHead, card, empty, phase, byWorst, inRegion } from "../alerts.js";
import { STEPS, analyse, runSteps } from "../plan.js";

let el = {}, text = "", pick = "";
function mount(root) {
  text = "";
  el = { status: h("div"), start: h("div", { class: "stack tight" }), runs: h("div") };
  root.append(pageHead("AI Assistant", "Six AI steps that summarise an alert, suggest resources and draft messages. It is not a chat, and it starts only when you ask."),
    el.status, h("div", { class: "split" }, card("Start an analysis", {}, el.start), card("Recent analyses", {}, el.runs)),
    card("What the steps do", {}, h("ol", { class: "how" }, Object.values(STEPS).map(([t, d]) => h("li", {}, h("b", {}, t), h("span", { class: "muted" }, d))))),
    card("Limits", {}, h("ul", { class: "bullets" }, ["Everything it writes is marked as AI-generated and waits for a named person to approve or reject it.", "It can be wrong. ADMS flags numbers that are not in the source text, but it cannot catch every mistake.", "The alert's text, title and any report you type are sent to Groq, an outside AI company, for processing.", "Resource suggestions are starting points. ADMS does not know what is available.", "It cannot send a warning to anyone. ADMS has no sending feature."].map((t) => h("li", {}, t)))));
  draw();
}
function draw() {
  const s = state.system, ready = s?.ai_configured;
  patch(el.status, h("p", { class: `note ${ready ? "good" : "warn"}` }, icon("bot"), !s ? "Checking whether an AI key is set." : ready ? "An AI key is set. Each analysis uses your own Groq account and its limits." : "No AI key is set, so summaries and translations are unavailable. An analysis still gives a standard planning baseline and template drafts, clearly marked. Add GROQ_API_KEY to the .env file and restart ADMS to turn the AI on."));
  const list = state.incidents.filter((i) => inRegion(i, "IN") && phase(i) !== "ended").sort(byWorst);
  if (!list.some((i) => i.id === pick)) pick = list[0]?.id ?? "";
  const area = h("textarea", { id: "ai-text", rows: 4, placeholder: "Paste a field report or message", oninput: (e) => { text = e.target.value; } });
  area.value = text;
  patch(el.start, h("h3", {}, "From an alert"), list.length ? h("div", { class: "row nowrap" }, h("select", { id: "ai-pick", "aria-label": "Alert to analyse", class: "grow", onchange: (e) => { pick = e.target.value; } }, list.map((i) => h("option", { value: i.id, selected: i.id === pick }, `${i.title}${i.analysed ? " (already analysed)" : ""}`))),
    h("button", { class: "btn primary", "data-live": true, disabled: state.offline, onclick: async () => { const i = state.byId.get(pick); if (i.analysed || (await analyse(pick))) nav.go("response", { id: pick }); } }, icon("sparkles"), "Open and analyse")) : h("p", { class: "muted" }, "No active alerts for India to choose from. Open any alert to analyse it."),
  h("h3", {}, "From a report"), area, h("div", {}, h("button", { class: "btn", "data-live": true, disabled: state.offline, onclick: () => nav.report(text) }, "Continue with this report")));
  const running = [...state.runs.values()].filter((r) => r.state === "running");
  patch(el.runs, running.map((r) => h("div", { class: "run" }, h("a", { href: href("response", { id: r.incident_id }) }, state.byId.get(r.incident_id)?.title ?? r.incident_id), runSteps(r))),
    state.records.length ? h("ul", { class: "lines" }, state.records.slice(0, 8).map((r) => h("li", {}, h("a", { class: "line", href: href("response", { id: r.id }) }, h("span", { class: "line-main" }, h("b", {}, r.title), h("span", { class: "muted" }, `${r.pipeline_duration_s ? `Took ${Math.round(r.pipeline_duration_s)} s · ` : ""}${num(r.resources)} resource suggestions`)), h("span", { class: "line-end" }, r.review_status ? words(r.review_status) : "Awaiting review")))))
      : !running.length && empty("No analyses yet", "Choose an alert and press the button."));
}
export default { mount, update: (e) => { if (["feed", "system", "run", "records", "offline"].includes(e)) draw(); } };
