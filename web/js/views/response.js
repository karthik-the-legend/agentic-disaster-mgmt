// The response team's workspace: one incident, taken from the source's words to
// a named person's decision. Nothing on this page can send a message to anyone.
import { h, icon, placard, patch, num, clock, words, sourceName, toast, confirmBox } from "../ui.js";
import { api, state, saved, loadFeed, loadRecords } from "../store.js";
import { nav, href } from "../nav.js";
import { pageHead, card, empty, skeleton, level, phase, phaseText, byWorst, RANK, hazardName, inRegion, seg } from "../alerts.js";
import { loadAlert, instruction, message, factsList, whereList } from "../drawer.js";
import { analyse, runSteps } from "../plan.js";

const REASONS = {
  CLASSIFICATION_UNAVAILABLE: "The AI could not confirm the hazard type",
  LOW_CLASSIFICATION_CONFIDENCE: "The AI is not sure of the hazard type",
  COMPOUND_EVENT: "More than one hazard may be involved",
  SOURCE_CONFLICT_SEVERITY: "The AI rated this lower than the official source. The official level was kept",
  HIGH_SEVERITY_INCIDENT: "High-severity incidents always need a person",
  LOW_RELIABILITY_SOURCE_HIGH_SEVERITY: "Serious claim from an unverified source",
  UNVERIFIED_REPORT: "Only one unverified report. Confirm it with a second source",
  HIGH_ESTIMATED_POPULATION_IMPACT: "50,000 or more people live in the area",
  UNCERTAIN_GEOSPATIAL_LOCATION: "The location could not be pinned down",
  UNRESOLVED_SOURCE_DISAGREEMENT: "Sources disagree about severity",
  UNSUPPORTED_NUMERIC_CLAIMS: "The summary contains numbers the source does not",
  PLUGIN_VALIDATION_WARNING: "Details expected for this hazard are missing",
  REVIEW_EVALUATION_FAILED: "The automatic checks did not finish",
  UNRESOLVED_SOURCE_CONFLICT: "Sources disagree about severity",
  SMS_OVER_CHARACTER_LIMIT: "The SMS is longer than 160 characters",
  NOT_HUMAN_VERIFIED: "Not approved by a person",
  REQUIRES_HUMAN_REVIEW: "Waiting for review",
};
const DRAFTS = { alert_sms: "SMS", alert_social: "Social post", alert_official: "Official report" };
const KEY = { alert_sms: "sms", alert_social: "social" };
const GROUPS = [
  ["Medical support", ["medical_teams"]], ["Rescue services", ["search_rescue_teams", "rescue_boats", "fire_trucks", "heavy_machinery"]],
  ["Transport", ["evacuation_buses", "helicopters"]], ["Shelter", ["shelters", "relief_camps"]], ["Food and water", ["food_water_packs"]],
  ["Communication", ["communication_units"]], ["Essential supplies", ["supplies", "relief_supplies"]],
];
const ai = (text = "AI-generated") => h("span", { class: "tag ai" }, icon("sparkles"), text);

let el = {}, now = null, queue = null; // null until the person picks a list
function mount(root, params) {
  now = params.id ? { id: params.id, item: state.byId.get(params.id), draft: "alert_sms", edits: {}, editing: false, lang: "", notes: "" } : null;
  el = { queue: h("div", { class: "card queue" }), work: h("div", { class: "work" }) };
  root.append(pageHead("Response Centre", "Plan, draft and decide. ADMS never sends a message to the public.", h("button", { class: "btn primary", onclick: () => nav.report() }, icon("plus"), "New incident report")),
    h("div", { class: `centre ${now ? "has-work" : ""}` }, el.queue, el.work));
  drawQueue();
  draw();
  if (now) load(now);
}

/* Queue */
const statusOf = (r) => (state.runs.get(r.id)?.state === "running" || r.running ? "running" : r.review_status === "APPROVED" ? "approved" : r.review_status === "REJECTED" ? "rejected" : "waiting");
const STATUS = { running: ["AI working", "cyan"], waiting: ["Awaiting review", "wait"], approved: ["Approved", "good"], rejected: ["Rejected", "bad"], none: ["Not analysed", ""] };
const statusTag = (s) => h("span", { class: `tag st-${STATUS[s][1]}` }, STATUS[s][0]);
function drawQueue() {
  const records = [...state.records], waiting = records.filter((r) => !r.review_status).sort((a, b) => RANK[b.severity] - RANK[a.severity]), decided = records.filter((r) => r.review_status);
  const at = queue ?? (waiting.length || now ? "waiting" : "new");
  const list = at === "waiting" ? waiting : at === "decided" ? decided : state.incidents.filter((i) => inRegion(i, "IN") && !i.analysed && phase(i) !== "ended").sort(byWorst);
  patch(el.queue, seg("Queue", [["waiting", `Review ${waiting.length}`], ["decided", `Decided ${decided.length}`], ["new", "Alerts"]], at, (q) => { queue = q; drawQueue(); }),
    list.length ? h("ul", { class: "lines" }, list.slice(0, 40).map((r) => h("li", {}, h("a", { class: "line", href: href("response", { id: r.id }), "aria-current": r.id === now?.id ? "true" : null }, placard(r.disaster_type, r.severity),
      h("span", { class: "line-main" }, h("b", {}, r.title), h("span", { class: "muted" }, at === "new" ? phaseText(r) : r.review_reasons?.length ? `${r.review_reasons.length} point${r.review_reasons.length > 1 ? "s" : ""} to check` : "No flags raised")), at !== "new" && statusTag(statusOf(r))))))
      : at === "new" ? empty("No new alerts for India", "Alerts that have not been analysed appear here.") : empty(at === "waiting" ? "Nothing waiting" : "No decisions yet", at === "waiting" ? "Pick an alert under Alerts, or add an incident report." : "Approved and rejected drafts appear here."));
}

/* One incident */
async function load(mine) {
  const base = `/incidents/${encodeURIComponent(mine.id)}`;
  // The context can take several seconds the first time, so the drafts do not wait for it.
  const slow = loadAlert(mine.id);
  const [pkg, log] = await Promise.all([state.byId.get(mine.id)?.analysed === false && state.runs.get(mine.id)?.state !== "done" ? null : api(base).catch((e) => (e.status === 404 ? null : "failed")), api(`/audit?limit=50&incident_id=${encodeURIComponent(mine.id)}`).catch(() => null)]);
  if (now !== mine) return;
  // Not the same as "not analysed": offering a first analysis here could replace a decided draft.
  if (pkg === "failed") return patch(el.work, h("div", { class: "card" }, empty("The drafts could not be loaded", "Check that ADMS is running, then open this incident again.")));
  mine.log = log?.entries;
  if (pkg && pkg.pipeline_start !== mine.pkg?.pipeline_start) Object.assign(mine, { edits: {}, editing: false, lang: "" });
  mine.pkg = pkg;
  if (pkg && mine.item) { mine.ready = true; draw(); }
  const alert = await slow;
  if (now !== mine) return;
  Object.assign(mine, alert);
  mine.ready = true;
  if (mine.context?.run?.state === "running") state.runs.set(mine.id, mine.context.run);
  const base2 = mine.context?.incident;
  mine.item = state.byId.get(mine.id) ?? (base2 && { ...base2, severity: pkg?.severity_assessment?.final_severity ?? base2.severity, ended: base2.source !== "manual", geometry: mine.official?.outline ? "official" : base2.metrics?.area_km2 ? "estimate" : base2.lat == null ? "none" : "point", analysed: !!pkg, review_status: pkg?.review?.status });
  draw();
}

function draw() {
  if (!now) return idle();
  const { item, pkg, failed } = now, run = state.runs.get(now.id);
  if (!item) return patch(el.work, h("div", { class: "card" }, failed ? empty("Incident not found", "It may have ended before this copy of ADMS saved it.") : skeleton(6)));
  const running = run?.state === "running", status = running ? "running" : pkg ? statusOf({ id: now.id, review_status: pkg.review?.status }) : now.ready ? "none" : null;
  patch(el.work,
    h("header", { class: "card inc" }, h("a", { class: "back only-narrow", href: href("response") }, icon("arrow-left"), "Queue"), placard(item.disaster_type, item.severity, true),
      h("div", { class: "grow" }, h("h2", {}, item.title), h("p", { class: "muted small" }, `${hazardName(item)} · ${item.location} · `, h("code", {}, item.id)), h("div", { class: "row" }, level(item.severity), h("span", { class: `tag phase-${phase(item)}` }, phaseText(item)), status && statusTag(status))),
      h("div", { class: "row no-print" }, now.ready && analyseButton(pkg, running), pkg && !running && [h("button", { class: "btn small-btn", onclick: () => print() }, icon("printer"), "Print"), h("a", { class: "btn small-btn", href: `/incidents/${encodeURIComponent(now.id)}/cap.xml`, download: "" }, icon("download"), "CAP draft")])),
    pkg && item.analysis_outdated && h("p", { class: "note warn" }, icon("triangle-alert"), "The source has changed this alert since the drafts were written. Analyse it again before deciding."),
    stages(pkg, running),
    h("div", { class: "bench" }, h("div", { class: "bench-main" },
      stage(1, "Incident information", {}, item.source === "manual" && h("p", { class: "note warn" }, "Unverified report typed by a person. Confirm it with a second source."), instruction(now), message(now),
        h("details", {}, h("summary", {}, "Times, severity and source"), factsList(now)), h("details", {}, h("summary", {}, "Location and people"), whereList(now)), facilities(now.context)),
      running ? stage(2, "AI analysis", { tag: ai("AI working") }, runSteps(run)) : !pkg && stage(2, "AI analysis", {}, now.ready ? before(run) : skeleton(2)),
      pkg && !running && [summary(pkg), resources(pkg), drafts(pkg), translation(pkg), evidence(pkg)]),
    h("aside", { class: "bench-side" }, pkg && !running ? decision(pkg) : card("Human review", {}, h("p", { class: "muted" }, "Opens when there are drafts to decide on.")), history(pkg))));
}
function idle() {
  const count = (s) => state.records.filter((r) => statusOf(r) === s).length;
  const recent = state.records.filter((r) => r.review_status).slice(0, 6);
  patch(el.work, h("div", { class: "card" }, empty("Choose an incident", "Take one from the list, or add a report from the field. Every incident goes through the same steps, and a named person makes the last one."), stageList()),
    h("ul", { class: "stats three" }, [["Awaiting review", count("waiting")], ["Approved", count("approved")], ["Rejected", count("rejected")]].map(([t, n]) => h("li", {}, h("div", {}, h("span", {}, t), h("b", {}, num(n)))))),
    recent.length > 0 && card("Latest decisions", {}, h("ul", { class: "lines" }, recent.map((r) => h("li", {}, h("a", { class: "line", href: href("response", { id: r.id }) }, placard(r.disaster_type, r.severity), h("span", { class: "line-main" }, h("b", {}, r.title), h("span", { class: "muted" }, r.location)), statusTag(statusOf(r))))))));
}
const stage = (n, title, { tag } = {}, ...kids) => h("section", { class: "card stage", id: `stage-${n}` }, h("div", { class: "card-head" }, h("h2", {}, title), tag), ...kids);
const NAMES = ["Incident", "AI analysis", "Summary", "Resources", "Draft", "Translate", "Check", "Review", "Decision"];
const stageList = () => h("ol", { class: "stages idle", "aria-label": "Workflow" }, NAMES.map((n, k) => h("li", {}, h("i", {}, String(k + 1)), h("span", {}, n))));
function stages(pkg, running) {
  const t = pkg && Object.keys(pkg.translations ?? {}).length > 0, d = !!pkg?.review;
  const done = [true, !!pkg && !running, !!pkg?.summary && !running, !!pkg?.resources?.length && !running, !!pkg && !running, t, t, d, d];
  const at = running ? 1 : done.findIndex((x, n) => !x && ![5, 6].includes(n));
  const to = [1, 2, 3, 4, 5, 6, 6, 7, 7];
  return h("ol", { class: "stages no-print", "aria-label": "Workflow" }, NAMES.map((n, k) => h("li", { class: done[k] ? "done" : k === at ? "at" : [5, 6].includes(k) && pkg ? "optional" : "", "aria-current": k === at ? "step" : null },
    h("button", { "data-key": `st${k}`, "aria-label": `${n}${done[k] ? ", done" : k === at ? ", current step" : ""}`, onclick: () => (document.getElementById(`stage-${to[k]}`) ?? document.getElementById("stage-2"))?.scrollIntoView({ block: "start" }) }, h("i", {}, done[k] ? icon("check") : String(k + 1)), h("span", {}, n)))));
}
function analyseButton(pkg, running) {
  return !running && h("button", { id: "analyse", class: `btn ${pkg ? "small-btn" : "primary"}`, "data-live": true, disabled: state.offline, onclick: async () => {
    if (pkg && !(await confirmBox({ title: "Analyse again?", text: "This replaces the current summary, resources, drafts and translations. Any approval or rejection is cleared and a new review is needed.", yes: "Analyse again" }))) return;
    analyse(now.id);
  } }, icon("sparkles"), pkg ? "Analyse again" : "Analyse");
}
const before = (run) => [run?.state === "failed" && h("p", { class: "note bad" }, "The last analysis did not finish. Try again. If it keeps failing, check the ADMS window for the error."),
  h("p", {}, "The AI steps summarise the report, suggest resources and draft messages. The text is sent to Groq for processing. Nothing is sent to the public."),
  state.system?.ai_configured === false && h("p", { class: "note warn" }, "No AI key is set. You will get a standard planning baseline and template drafts.")];

function summary(pkg) {
  const { summary: s, claim_validation: c, severity_assessment: sev } = pkg;
  if (!s) return stage(3, "Summary", {}, h("p", { class: "note warn" }, "The AI summary is unavailable. Use the source's own message above."));
  const gaps = [...(c && !c.supported ? [`Numbers in the summary that are not in the source: ${c.unsupported_numbers.join(", ")}. Check them before use.`] : []),
    !s.casualties_mentioned && "No casualties are mentioned in the source.", !s.affected_population_estimate && "The source gives no figure for people affected.", now.item.geometry === "point" && "The source gave a point, not an affected area.", !now.item.expires && "The source gave no end time.", ...(pkg.plugin_validation_warnings ?? [])].filter(Boolean);
  return stage(3, "Summary", { tag: ai() }, h("p", { class: "prose" }, s.summary),
    s.key_facts?.length > 0 && [h("h3", {}, "Important information"), h("ul", { class: "bullets" }, s.key_facts.map((f) => h("li", {}, f)))],
    h("h3", {}, "Potential impact"), h("ul", { class: "bullets" }, h("li", {}, `Immediate risk, as judged by the AI: ${words(s.immediate_risk)}`), s.affected_population_estimate && h("li", {}, `People affected, from the text: ${s.affected_population_estimate}`), pkg.plugin_aftereffects?.length > 0 && h("li", {}, `What can follow this kind of hazard: ${pkg.plugin_aftereffects.join(", ")}`)),
    h("h3", {}, "Information gaps"), gaps.length ? h("ul", { class: "bullets" }, gaps.map((g) => h("li", {}, g))) : h("p", { class: "muted" }, "The automatic checks found none. There may still be some."),
    sev?.notes?.length > 0 && h("p", { class: "note" }, sev.notes.join(" ")));
}
function resources(pkg) {
  const list = pkg.resources ?? [], base = list.some((r) => r.origin === "baseline"), known = new Set(GROUPS.flatMap(([, k]) => k));
  const groups = [...GROUPS.map(([name, keys]) => [name, list.filter((r) => keys.includes(r.resource_type))]), ["Other", list.filter((r) => !known.has(r.resource_type))]];
  const none = groups.filter(([n, l]) => !l.length && n !== "Other").map(([n]) => n.toLowerCase());
  return stage(4, "Suggested resources", { tag: base ? h("span", { class: "tag" }, "Standard baseline") : ai("AI suggestion") },
    h("p", { class: `note ${base ? "warn" : ""}` }, base ? "A generic baseline scaled only by severity, because the AI was unavailable. Adjust it before use." : "AI suggestions, not available stock and not deployments. ADMS does not know what your district has."),
    list.length ? h("div", { class: "res" }, groups.filter(([, l]) => l.length).map(([name, l]) => h("div", {}, h("h3", {}, name), h("ul", {}, l.map((r) => h("li", {}, h("b", {}, num(r.quantity)), h("span", {}, words(r.resource_type), !base && h("small", {}, r.reasoning)), h("em", {}, `Priority ${r.priority}`))))))) : h("p", { class: "muted" }, "No suggestions were produced."),
    list.length > 0 && none.length > 0 && h("p", { class: "muted small" }, `Nothing was suggested for ${none.join(", ")}. That does not mean none is needed.`));
}

/** SMS is 160 characters in the basic alphabet, 70 once any other script appears. */
function smsParts(text) {
  const plain = /^[\n\r\x20-\x7e£¥èéùìòÇØøÅåÄÖÑÜäöñüà§¿¡ÆæßÉ]*$/.test(text), [one, many] = plain ? [160, 153] : [70, 67];
  return { one, parts: text.length <= one ? 1 : Math.ceil(text.length / many) };
}
const textOf = (pkg, key) => now.edits[key] ?? pkg[key] ?? "";
function drafts(pkg) {
  const key = now.draft, decided = !!pkg.review;
  const counter = h("p", { class: "counter" });
  const count = (t) => {
    if (key === "alert_official") return counter.replaceChildren();
    const s = smsParts(t), max = key === "alert_sms" ? s.one : 280;
    counter.textContent = key === "alert_sms" ? `${t.length} of ${max} characters, ${s.parts} SMS` : `${t.length} of ${max} characters`;
    counter.classList.toggle("over", t.length > max);
  };
  const area = h("textarea", { id: "draft", rows: key === "alert_official" ? 14 : 5, "aria-label": `${DRAFTS[key]} draft`, readOnly: !now.editing, dir: "auto", oninput: (e) => { now.edits[key] = e.target.value; count(e.target.value); } });
  area.value = textOf(pkg, key);
  count(area.value);
  const changed = Object.keys(now.edits).filter((k) => now.edits[k] !== pkg[k]);
  const fallback = pkg.agent_executions?.some((a) => a.agent === "alert-generator" && !a.success);
  return stage(5, "Message draft", { tag: fallback ? h("span", { class: "tag" }, "Template") : ai("AI-generated draft") },
    h("div", { class: "row spread" }, seg("Draft format", Object.entries(DRAFTS), key, (k) => { now.draft = k; draw(); }),
      h("div", { class: "row no-print" }, h("button", { class: "btn small-btn", onclick: async () => { try { await navigator.clipboard.writeText(area.value); toast("Draft copied. It is still a draft, not an official warning."); } catch { area.select(); toast("Press Ctrl+C to copy"); } } }, "Copy"),
        !decided && h("button", { class: "btn small-btn", id: "edit", "aria-pressed": String(now.editing), onclick: () => { now.editing = !now.editing; draw(); if (now.editing) document.getElementById("draft").focus(); } }, icon("pencil"), now.editing ? "Done" : "Edit draft"))),
    area, counter,
    fallback && h("p", { class: "note warn" }, "The AI writer was unavailable, so these drafts use a standard template. Edit them, or analyse again."),
    changed.length > 0 && h("p", { class: "note" }, `Edited: ${changed.map((k) => DRAFTS[k]).join(", ")}. Edits are saved with your decision. `, h("button", { class: "link", onclick: () => { now.edits = {}; draw(); } }, "Undo edits")),
    decided && h("p", { class: "muted small" }, "This draft has been decided on and can no longer be edited. Analyse again to start a new one."));
}

/* Translation */
/** Words of each text, marked when the other text does not have them in the same order. */
export function diff(a, b) {
  const A = a.split(/\s+/).filter(Boolean), B = b.split(/\s+/).filter(Boolean), norm = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const L = Array.from({ length: A.length + 1 }, () => new Uint16Array(B.length + 1));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = norm(A[i]) === norm(B[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const left = [], right = [];
  let i = 0, j = 0;
  while (i < A.length || j < B.length) {
    if (i < A.length && j < B.length && norm(A[i]) === norm(B[j])) { left.push([A[i++], true]); right.push([B[j++], true]); } else if (j >= B.length || (i < A.length && L[i + 1][j] >= L[i][j + 1])) left.push([A[i++], !norm(A[i - 1])]); else right.push([B[j++], !norm(B[j - 1])]);
  }
  return [left, right];
}
const marked = (list) => list.flatMap(([w, same]) => [same ? w : h("mark", {}, w), " "]);
function translation(pkg) {
  const langs = Object.entries(state.system?.languages ?? {}), have = pkg.translations ?? {}, key = now.draft === "alert_official" ? "alert_sms" : now.draft, k = KEY[key];
  const t = have[now.lang], edited = Object.keys(now.edits).some((x) => now.edits[x] !== pkg[x]);
  const picker = h("select", { id: "language", "data-live": true, disabled: state.offline || now.busy, "aria-label": "Translate into", onchange: (e) => translate(e.target.value) }, h("option", { value: "" }, "Choose a language"), langs.map(([c, n]) => h("option", { value: c, selected: c === now.lang }, `${n}${have[c] ? " (ready)" : ""}`)));
  const back = t?.back?.[k], [left, right] = back ? diff(pkg[key], back) : [];
  const col = (title, tag, lang, body) => h("div", { class: "tr-col" }, h("h3", {}, title), tag, h("p", { lang, dir: "auto" }, body));
  return stage(6, "Translation", { tag: t && ai("AI-generated translation") },
    h("div", { class: "row spread" }, h("label", { class: "inline" }, icon("languages"), picker), key !== now.draft ? h("p", { class: "muted small" }, "The official report is not translated. Showing the SMS.") : h("p", { class: "muted small" }, `Showing the ${DRAFTS[key]}. Change it under Message draft.`)),
    now.busy && h("p", { class: "muted", role: "status" }, "Translating, then reading it back with a second model. This can take half a minute."),
    edited && h("p", { class: "note" }, "Translation uses the saved draft, not your unsaved edits. Approve with your edits first, then translate."),
    !t && !now.busy && h("p", { class: "muted" }, "12 Indian languages. Each translation is read back into English by a second model so you can compare."),
    t && [h("div", { class: "row" }, h("span", { class: "tag st-wait" }, "Human language review required"), t.problems?.length ? h("span", { class: "tag st-bad" }, `${t.problems.length} possible issue${t.problems.length > 1 ? "s" : ""}`) : h("span", { class: "tag" }, "No issue found by the automatic checks")),
      t.problems?.length > 0 && h("p", { class: "note bad" }, `Do not use this translation as it is: ${t.problems.join("; ")}.`),
      h("div", { class: "tr" }, col(state.system.languages[now.lang], h("span", { class: "tag ai" }, "AI-generated translation"), now.lang, t[k]), col("Original English", null, "en", left ? marked(left) : pkg[key]), col("Read back into English", h("span", { class: "tag ai" }, "Back-translation check"), "en", back ? marked(right) : "It could not be read back.")),
      h("p", { class: "muted small" }, h("mark", {}, "Highlighted"), " words differ between the original and the read-back. Different words can mean the same, and matching words do not prove the translation is right. A fluent speaker must check it.")]);
}
async function translate(lang) {
  const mine = now;
  mine.lang = lang;
  document.activeElement?.blur(); // the list must redraw even though it was just used
  if (!lang || mine.pkg.translations?.[lang]) return draw();
  mine.busy = true;
  draw();
  try {
    const t = await api(`/incidents/${encodeURIComponent(mine.id)}/translate`, { method: "POST", body: { language: lang } });
    mine.pkg.translations = { ...mine.pkg.translations, [lang]: t };
  } catch (e) { mine.lang = ""; toast(e.message, { error: true }); }
  mine.busy = false;
  if (now === mine) draw();
}

/* Decision */
const reasons = (list) => h("ul", { class: "bullets" }, list.map((r) => h("li", {}, REASONS[r] ?? words(r))));
function decision(pkg) {
  const r = pkg.review;
  if (r) {
    const yes = r.status === "APPROVED";
    return h("section", { class: `card verdict ${yes ? "yes" : "no"}`, id: "stage-7" }, h("h2", {}, yes ? "Approved" : "Rejected"),
      h("dl", { class: "facts" }, h("div", {}, h("dt", {}, "Reviewer"), h("dd", {}, r.reviewer)), h("div", {}, h("dt", {}, "Decided"), h("dd", {}, clock(r.reviewed_at))), r.notes && h("div", { class: "wide" }, h("dt", {}, yes ? "Note" : "Reason"), h("dd", {}, r.notes)), r.edited?.length > 0 && h("div", { class: "wide" }, h("dt", {}, "Edited by the reviewer"), h("dd", {}, r.edited.map((k) => DRAFTS[`alert_${k}`] ?? k).join(", ")))),
      h("p", { class: "note" }, h("b", {}, "Not sent. "), "ADMS has no way to send it. An alerting authority must decide and issue any public warning."),
      yes && !pkg.broadcast_ready && [h("h3", {}, "Still to resolve before handing it over"), reasons(pkg.broadcast_blockers ?? [])]);
  }
  const name = h("input", { id: "reviewer", autocomplete: "name", maxLength: 80, value: saved.get("reviewer", ""), oninput: (e) => saved.set("reviewer", e.target.value.trim()) });
  const notes = h("textarea", { id: "review-notes", rows: 3, oninput: (e) => { now.notes = e.target.value; } });
  notes.value = now.notes;
  const decide = async (choice) => {
    const reviewer = name.value.trim(), no = choice === "reject";
    if (!reviewer) { name.focus(); return toast("Enter your name so the decision is on record.", { error: true }); }
    if (no && !notes.value.trim()) { notes.focus(); return toast("Give a reason for rejecting, so the next person knows what to fix.", { error: true }); }
    const edited = Object.keys(now.edits).filter((k) => now.edits[k] !== pkg[k]);
    if (!(await confirmBox({ title: no ? "Reject this draft?" : "Approve this draft?", yes: no ? "Reject draft" : "Approve draft", danger: no,
      text: [`${reviewer} will be recorded as the reviewer${edited.length ? `, with edits to ${edited.map((k) => DRAFTS[k]).join(", ")}` : ""}.`, no ? "The draft and your reason are kept in the history." : "Approval covers the SMS, the social post and the official report as they stand now. It does not send anything, and it does not make this an official warning.",
        !no && edited.length && Object.keys(pkg.translations ?? {}).length ? "The existing translations were made from the old wording, so they will be removed." : null].filter(Boolean) }))) return;
    try {
      await api(`/incidents/${encodeURIComponent(now.id)}/review`, { method: "POST", body: { reviewer, decision: choice, draft: pkg.pipeline_start, notes: notes.value.trim(), ...now.edits } });
      Object.assign(now, { edits: {}, editing: false, notes: "", lang: "" });
      toast(no ? "Draft rejected and recorded" : "Draft approved and recorded. Nothing was sent.");
      document.activeElement?.blur();
      await Promise.all([load(now), loadFeed(), loadRecords()]);
    } catch (e) { toast(e.message, { error: true }); }
  };
  return h("section", { class: "card no-print", id: "stage-7" }, h("div", { class: "card-head" }, h("h2", {}, "Human review"), statusTag("waiting")),
    pkg.review_reasons?.length ? [h("h3", {}, "Check before you decide"), reasons(pkg.review_reasons)] : h("p", {}, "The automatic checks raised nothing. A person still has to decide."),
    h("label", {}, "Your name", name), h("label", {}, "Note, or reason for rejecting", notes),
    h("div", { class: "stack tight" }, h("button", { class: "btn primary", id: "approve", "data-live": true, disabled: state.offline, onclick: () => decide("approve") }, icon("check"), "Approve draft"), h("button", { class: "btn reject", id: "reject", "data-live": true, disabled: state.offline, onclick: () => decide("reject") }, icon("x"), "Reject draft")),
    h("p", { class: "muted small" }, "An approved draft is still not sent to anyone."));
}
function history(pkg) {
  const log = now.log ?? [];
  return card("Record", {}, log.length ? h("ol", { class: "timeline" }, log.map((e) => h("li", { class: `t-${e.action}` }, h("i", {}, icon({ approved: "user-check", rejected: "circle-x", reported: "file-text", analysed: "sparkles" }[e.action] ?? "activity")), h("div", {}, h("p", {}, h("b", {}, e.actor === "agents" ? "AI agents" : e.actor), ` ${e.action}`), h("p", { class: "muted small" }, clock(e.at)), ["approved", "rejected"].includes(e.action) && e.detail.includes("; ") && h("p", { class: "small" }, e.detail.split("; ").slice(1).join("; ")))))) : h("p", { class: "muted" }, "Nothing recorded for this incident yet."),
    pkg && h("p", { class: "muted small" }, "Shows that a draft was edited and by whom. The earlier wording is not kept."));
}
function evidence(pkg) {
  const c = pkg.confidence ?? {}, label = { source_confidence: "Source", classification_confidence: "Hazard type", geospatial_confidence: "Location", population_confidence: "Population", resource_confidence: "Resource plan" };
  return h("section", { class: "card stack tight" },
    h("details", {}, h("summary", {}, "Confidence and evidence"), h("table", {}, h("tbody", {}, Object.entries(label).map(([k, n]) => h("tr", {}, h("th", { scope: "row" }, n), h("td", {}, words(c[k])))))),
      h("p", { class: "small muted" }, pkg.rag_citations?.length ? "Past incidents the plan drew on:" : "No similar past incident was found, so the plan has no precedent behind it."), h("ul", { class: "bullets small" }, (pkg.rag_citations ?? []).map((r) => h("li", {}, `${Math.round(r.similarity * 100)}% similar (${sourceName(r.source)}): ${r.snippet}`)))),
    h("details", {}, h("summary", {}, `AI steps (${pkg.pipeline_duration_seconds ? `${Math.round(pkg.pipeline_duration_seconds)} s` : "time not recorded"})`), h("div", { class: "scroll-x", tabindex: "0", role: "region", "aria-label": "AI steps" }, h("table", {}, h("tbody", {}, (pkg.agent_executions ?? []).map((a) => h("tr", {}, h("th", { scope: "row" }, words(a.agent.replaceAll("-", " "))), h("td", { class: "small muted" }, a.success ? a.model : a.error), h("td", {}, `${a.duration_s?.toFixed(1) ?? "–"} s`))))))));
}
function facilities(context) {
  if (!context?.zone) return null;
  const list = context.facilities ?? [], missing = context.hospital_list === false;
  return h("details", {}, h("summary", {}, missing ? "Nearby NDRF bases. No hospital list installed" : `Nearby hospitals and NDRF bases (${list.length})`),
    missing && h("p", { class: "note warn" }, "This copy of ADMS has no hospital list, so hospitals are not shown. To add it, run python scripts/download_hospitals.py in the ADMS folder, then restart ADMS."),
    list.length ? [h("table", {}, h("tbody", {}, list.map((f) => h("tr", {}, h("td", {}, f.name && f.name !== "Unknown" ? f.name : "Unnamed hospital", h("div", { class: "small muted" }, f.resource_type === "ndrf_base" ? "NDRF base" : "Hospital")), h("td", { class: "num" }, `${f.distance_km} km`))))),
    h("p", { class: "small muted" }, "Straight-line distances from map data. ADMS does not know whether a facility is open or has room, so call ahead.")] : h("p", { class: "muted" }, missing ? "No NDRF base found nearby." : "None found nearby. ADMS only has facility locations for India."));
}

export default { mount, update(e, d) {
  if (["records", "feed"].includes(e)) { drawQueue(); if (!now) idle(); }
  if (e === "run" && d.incident_id === now?.id) { if (d.state === "done") load(now); draw(); drawQueue(); }
  if (e === "reviewed" && d.incident_id === now?.id) load(now);
  if (["system", "offline"].includes(e) || (e === "feed" && now && !now.item)) { if (now) now.item ??= state.byId.get(now.id); draw(); }
} };
