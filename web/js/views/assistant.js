import { h, icon, patch, num, words, clock } from "../ui.js";
import { api, state } from "../store.js";
import { nav, href } from "../nav.js";
import { pageHead, card, empty, phase, byWorst, inRegion } from "../alerts.js";
import { STEPS, analyse } from "../plan.js";

// What each step is given, what it returns, and what happens when it fails.
const MORE = {
  locate: ["map-pin", "The alert's place name or coordinates.", "Coordinates, and the weather there now from Open-Meteo.", "The incident goes on without a location and is flagged for the reviewer.", [], false],
  understand: ["file-text", "The source's own text.", "A short summary with key facts, and the kind of hazard. Two agents work at once.", "The source's text is used as it is, and the reviewer is told that the AI could not confirm the hazard.", ["summarizer", "classifier"], true],
  map: ["layers", "The location and level. For US warnings, also the agency's outline.", "An estimated circle, marked as an estimate, or the agency's own area for US warnings. An outline from SACHET is shown beside the drafts, but the plan does not use it yet.", "No area is drawn and the plan uses the point only.", [], false],
  plan: ["truck", "The summary, the area and similar past incidents.", "Suggested teams and supplies. Never deployments, and never real stock.", "A standard planning baseline is used and labelled as one.", ["allocator"], true],
  draft: ["pencil", "The summary and the plan.", "An SMS, a social post and an official report, all as drafts.", "Standard templates are used and labelled as templates.", ["alert-generator"], true],
  check: ["shield-check", "Everything above.", "A list of points a person must verify, such as numbers that are not in the source.", "The reviewer is told that the checks did not finish.", [], false],
};
const LABEL = { waiting: "Waiting", running: "Working", done: "Finished", degraded: "Finished with a fallback", failed: "Failed" };
let el = {}, text = "", pick = "", chosen = "locate", last = null, seen = "";
function mount(root, params) {
  text = "";
  seen = "";
  last = null;
  chosen = STEPS[params.step] ? params.step : "locate";
  el = { status: h("div"), pipe: h("div", { class: "card pipe-card" }), start: h("div", { class: "stack" }), runs: h("div") };
  root.append(pageHead("AI Assistant", "Six steps that summarise an alert, suggest resources and draft messages. It is not a chat, and it starts only when you ask."),
    el.status, el.pipe, h("div", { class: "split" }, card("Start an analysis", {}, el.start), card("Recent analyses", {}, el.runs)),
    card("Limits", {}, h("ul", { class: "bullets" }, ["Everything it writes is marked as AI-generated and waits for a named person to approve or reject it.", "It can be wrong. ADMS flags numbers that are not in the source text, but it cannot catch every mistake.", "The alert's text, title and any report you type are sent to Groq, an outside AI company, for processing.", "Resource suggestions are starting points. ADMS does not know what is available.", "It cannot send a warning to anyone. ADMS has no sending feature."].map((t) => h("li", {}, t)))));
  draw();
}
const running = () => [...state.runs.values()].filter((r) => r.state === "running");
/** The run being shown: one in progress, else the newest one of this visit. */
const current = () => running()[0] ?? [...state.runs.values()].at(-1) ?? null;
/** With no run in this visit, the newest saved analysis says how long its agents took. */
async function loadLast() {
  const r = state.records[0];
  if (!r || seen === r.id) return;
  seen = r.id;
  last = await api(`/incidents/${encodeURIComponent(r.id)}`).catch(() => null);
  if (el.pipe?.isConnected) drawPipe();
}
function drawPipe() {
  const run = current(), title = run ? state.byId.get(run.incident_id)?.title ?? run.incident_id : null;
  const info = (k) => run?.steps[k] ?? { state: "waiting", detail: "" }, took = (s) => (s.started_at && s.ended_at ? `${((new Date(s.ended_at) - new Date(s.started_at)) / 1000).toFixed(1)} s` : null);
  const [ic, input, output, fail, names, ai] = MORE[chosen], s = info(chosen);
  const agents = !run ? (last?.agent_executions ?? []).filter((a) => names.includes(a.agent)) : [];
  patch(el.pipe,
    h("div", { class: "card-head" }, h("h2", {}, run ? (run.state === "running" ? `Working on: ${title}` : `Last run: ${title}`) : "How an analysis runs"), run && h("a", { href: href("response", { id: run.incident_id }) }, "Open in Response Centre")),
    run?.state === "failed" && h("p", { class: "note bad" }, icon("circle-x"), "This analysis did not finish. Try again. If it keeps failing, check the ADMS window for the error."),
    h("ol", { class: "pipe" }, Object.entries(STEPS).map(([k, [name]], n) => {
      const x = info(k), st = run ? x.state : "idle";
      return h("li", { class: st }, h("button", { "data-key": `p-${k}`, "aria-pressed": String(k === chosen), onclick: () => { chosen = k; drawPipe(); } },
        h("i", {}, icon({ done: "check", degraded: "triangle-alert", running: "loader-circle", failed: "x" }[st] ?? MORE[k][0])), h("span", {}, h("b", {}, `${n + 1}. ${name}`), h("small", {}, run ? [LABEL[st], took(x)].filter(Boolean).join(", ") : MORE[k][5] ? "Uses the AI" : "No AI"))));
    })),
    h("div", { class: "pipe-more", "aria-live": "polite" }, h("h3", {}, icon(ic), STEPS[chosen][0]),
      h("dl", { class: "facts three" }, h("div", {}, h("dt", {}, "It is given"), h("dd", {}, input)), h("div", {}, h("dt", {}, "It returns"), h("dd", {}, output)), h("div", {}, h("dt", {}, "If it fails"), h("dd", {}, fail))),
      ai && state.system?.ai_configured === false && h("p", { class: "note warn" }, icon("info"), "No AI key is set, so this step uses its fallback."),
      run && s.detail && h("p", { class: "note" }, `Reported by this run: ${s.detail}`), run && s.started_at && h("p", { class: "small muted" }, `Started ${clock(s.started_at)}${took(s) ? `, took ${took(s)}` : ""}`),
      agents.length > 0 && h("p", { class: "small muted" }, `In the newest saved analysis: ${agents.map((a) => `${words(a.agent.replaceAll("-", " "))} ${a.success ? `took ${a.duration_s?.toFixed(1) ?? "?"} s` : `failed (${a.error ?? "no reason recorded"})`}`).join(", ")}.`)));
}
function draw() {
  const s = state.system, ready = s?.ai_configured;
  loadLast();
  patch(el.status, h("p", { class: `note ${ready ? "good" : "warn"}` }, icon(ready ? "circle-check" : "info"), !s ? "Checking whether an AI key is set." : ready ? "An AI key is set. Each analysis uses your own Groq account and its limits." : "No AI key is set, so summaries and translations are unavailable. An analysis still gives a standard planning baseline and template drafts, clearly marked. Add GROQ_API_KEY to the .env file and restart ADMS to turn the AI on."));
  drawPipe();
  const list = state.incidents.filter((i) => inRegion(i, "IN") && phase(i) !== "ended").sort(byWorst);
  if (!list.some((i) => i.id === pick)) pick = list[0]?.id ?? "";
  const area = h("textarea", { id: "ai-text", rows: 4, placeholder: "Paste a field report or message", "aria-label": "Field report", oninput: (e) => { text = e.target.value; } });
  area.value = text;
  patch(el.start, h("h3", {}, "From an alert"), list.length ? h("div", { class: "ai-pick" }, h("select", { id: "ai-pick", "aria-label": "Alert to analyse", onchange: (e) => { pick = e.target.value; } }, list.map((i) => h("option", { value: i.id, selected: i.id === pick }, `${i.title}${i.analysed ? " (already analysed)" : ""}`))),
    h("button", { class: "btn primary", id: "ai-go", "data-live": true, disabled: state.offline, onclick: async () => { const i = state.byId.get(pick); if (i.analysed) nav.go("response", { id: pick }); else if (await analyse(pick)) { drawPipe(); el.pipe.scrollIntoView({ block: "nearest" }); } } }, icon("sparkles"), "Analyse")) : h("p", { class: "muted" }, "No active alerts for India to choose from. Open any alert to analyse it."),
  h("h3", {}, "From a report"), area, h("div", {}, h("button", { class: "btn", "data-live": true, disabled: state.offline, onclick: () => nav.report(text) }, "Continue with this report")));
  patch(el.runs, state.records.length ? h("ul", { class: "lines" }, state.records.slice(0, 8).map((r) => h("li", {}, h("a", { class: "line", href: href("response", { id: r.id }) }, h("span", { class: "line-main" }, h("b", {}, r.title), h("span", { class: "muted" }, `${r.pipeline_duration_s ? `Took ${Math.round(r.pipeline_duration_s)} s · ` : ""}${num(r.resources)} resource suggestions`)), h("span", { class: "line-end" }, r.review_status ? words(r.review_status) : "Awaiting review")))))
    : empty("No analyses yet", "Choose an alert and press Analyse."));
}
export default { mount, update: (e) => { if (e === "run") return drawPipe(); if (["feed", "system", "records", "offline"].includes(e)) draw(); } };
