// The right-hand panel: what the source says, what is nearby, what the agents
// drafted, and the human decision.
import { h, icon, placard, HAZARDS, sourceName, cap, words, timing, isLater, shortTime, clock, num, safeUrl, toast } from "./ui.js";
import { LEVELS, HELPLINES, guidanceFor } from "./guidance.js";
import { api, state, saved, on, loadFeed } from "./store.js";
import * as map from "./map.js";

const root = document.getElementById("detail");
let current = null; // { id, item, context, pkg, tab, language, drafts }
let onClose = () => {};
export const setOnClose = (fn) => { onClose = fn; };
let onShowMap = () => {};
export const setOnShowMap = (fn) => { onShowMap = fn; };

const STEPS = {
  locate: ["Locate", "Coordinates and current weather"],
  understand: ["Understand", "Summary and hazard type, two agents at once"],
  map: ["Map the area", "Official polygon, or an estimate"],
  plan: ["Plan resources", "Compared with similar past incidents"],
  draft: ["Draft alerts", "SMS, social post and official report"],
  check: ["Check", "Flags anything a person must verify"],
};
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

on("run", (run) => {
  if (run.incident_id !== current?.id) return;
  if (run.state === "done") load(false);
  else render();
});
on("reviewed", (d) => { if (d.incident_id === current?.id) load(false); });

export function openDetail(id, view = "alert") {
  hush();
  root.classList.remove("peek");
  current = { view, id, item: state.byId.get(id), tab: "alert_sms", drafts: {} };
  root.hidden = false;
  render();
  root.scrollTop = 0;
  load(true);
}
export function closeDetail() {
  hush();
  current = null;
  root.hidden = true;
  root.replaceChildren();
}
export const detailId = () => current?.id;

async function load(fit) {
  const mine = current;
  const base = `/incidents/${encodeURIComponent(mine.id)}`;
  // Unknown items may be older, analysed incidents that have left the feed.
  const analysed = !mine.item || mine.item.analysed || state.runs.get(mine.id)?.state === "done";
  if (!mine.weather) {
    api(`${base}/weather`).then(({ weather }) => {
      mine.weather = weather;
      if (current === mine && mine.context) render();
    }).catch(() => {});
  }
  const [context, pkg] = await Promise.allSettled([api(`${base}/context`), analysed ? api(base) : Promise.reject()]);
  if (current !== mine) return; // another incident was opened meanwhile
  mine.failed = context.status === "rejected" ? context.reason.message : null;
  if (context.status === "fulfilled") {
    mine.context = context.value;
    if (context.value.run?.state === "running") state.runs.set(mine.id, context.value.run);
  }
  if (pkg.status === "fulfilled") { mine.pkg = pkg.value; mine.drafts = {}; }
  mine.item = state.byId.get(mine.id) ?? summarise(mine);
  render();
  const zone = mine.pkg?.impact_zone_geojson ?? mine.context?.zone;
  const official = mine.pkg ? !mine.pkg.impact_zone_is_estimate : mine.context?.zone_is_official;
  map.setZone(zone, official, mine.item?.severity ?? "medium", fit);
  map.setPlaces(mine.context?.facilities ?? []);
}

// An incident that has left the live feed but was analysed earlier.
function summarise({ context, pkg }) {
  const i = pkg?.incident ?? context?.incident;
  return i && { ...i, severity: pkg?.severity_assessment?.final_severity ?? i.severity, ended: true };
}

const section = (title, ...children) => h("section", { class: "section" }, title && h("h2", {}, title), ...children);

function render() {
  const { item, context, pkg, failed } = current;
  const run = state.runs.get(current.id);
  // Keep focus and scroll when live updates redraw the panel.
  const active = root.contains(document.activeElement) ? document.activeElement.id : null;
  const scroll = root.scrollTop;
  if (!item) {
    root.replaceChildren(
      header({ title: failed ? "Incident not found" : "Loading incident", severity: "low", disaster_type: "unknown" }),
      section(null, failed
        ? h("p", {}, "It may have ended and left the live feed. Choose another from the list.")
        : [h("div", { class: "loading" }), h("div", { class: "loading" })]),
    );
    return;
  }
  root.replaceChildren(...[
    header(item),
    viewSwitch(pkg, run),
    ...(current.view === "alert" || printing
      ? [timeSection(item), sourceSection(item, context), adviceSection(item, context), factsSection(item, context, failed), facilitySection(context)]
      : []),
    ...(current.view === "response" || printing
      ? [actionSection(item, pkg, run),
        ...(pkg && run?.state !== "running"
          ? [summarySection(pkg), planSection(pkg), draftSection(pkg), reviewSection(pkg), evidenceSection(pkg)]
          : [])]
      : []),
  ].filter(Boolean));
  root.scrollTop = scroll;
  if (active) document.getElementById(active)?.focus({ preventScroll: true });
}

function header(item) {
  return h("header", { class: "d-head" },
    placard(item.disaster_type, item.severity, true),
    h("div", { class: "body" },
      h("h1", {}, item.title),
      item.source && h("p", { class: "small" },
        h("span", { class: `sev ${item.severity}` }, cap(item.severity)), ` · ${HAZARDS[item.disaster_type] ?? "Incident"} · ${timing(item)}`)),
    h("button", { class: "icon-btn", "aria-label": "Close incident", onclick: () => onClose() }, icon("x")));
}

// On paper there are no views to switch, so a printed report holds both.
let printing = false;
for (const [event, on] of [["beforeprint", true], ["afterprint", false]]) {
  addEventListener(event, () => { if (current) { printing = on; render(); } });
}

// Advice for the public and tools for responders are separate jobs, so they
// are separate views instead of one long page.
function viewSwitch(pkg, run) {
  const note = run?.state === "running" ? "working" : pkg && !pkg.review ? "to review" : null;
  const tab = (key, label, extra) => h("button", { id: `view-${key}`, "aria-pressed": String(current.view === key), onclick: () => { current.view = key; root.scrollTop = 0; render(); } }, label, extra && h("span", { class: "tag" }, extra));
  return h("div", { class: "views no-print" }, h("div", { class: "seg", role: "group", "aria-label": "Alert view" }, tab("alert", "What to know"), tab("response", "Response plan", note)));
}

function timeSection(item) {
  const level = LEVELS[item.severity];
  const from = +new Date(item.timestamp), to = item.expires ? +new Date(item.expires) : null, now = Date.now();
  const lead = item.ended ? "No longer in the live feed" : isLater(item) ? `Starts ${shortTime(item.timestamp)}` : to ? (to > now ? `In force until ${shortTime(to)}` : `Ended ${shortTime(to)}`) : `Reported ${shortTime(item.timestamp)}`;
  let bar = null;
  if (to && to > from) {
    const a = Math.min(from, now), span = Math.max(to, now) - a;
    const at = (t) => `${(((t - a) / span) * 100).toFixed(1)}%`;
    bar = h("div", { class: "when", "aria-hidden": "true" },
      h("div", { class: "track" }, h("i", { style: `left:${at(from)};width:${(((to - from) / span) * 100).toFixed(1)}%` }), h("b", { style: `left:${at(now)}` })),
      h("div", { class: "ends" }, h("span", {}, from < now ? shortTime(from) : "Now"), h("span", {}, shortTime(to))));
  }
  return h("section", { class: `section level ${item.severity}` },
    h("p", { class: "act" }, h("span", { class: "chip" }, `${level.colour}: ${level.act}`), h("b", {}, lead)), bar);
}

/* ── Read aloud and share ── */
let speaking = false;
function hush() { if (speaking) { speaking = false; speechSynthesis.cancel(); } }
function speechText(item, text) {
  const g = guidanceFor(item);
  return [`${item.title}.`, `${LEVELS[item.severity].colour} level. ${LEVELS[item.severity].act}.`,
    `${isLater(item) ? "Starts" : "Started"} ${clock(item.timestamp)}${item.expires ? `, in force until ${clock(item.expires)}` : ""}.`,
    text, "What to do.", ...g.dos, ...g.donts].join(" ");
}
function listen(item, text) {
  if (speaking) { hush(); return render(); }
  const u = new SpeechSynthesisUtterance(speechText(item, text));
  u.lang = "en-IN";
  u.rate = 0.95;
  const mine = current;
  u.onend = u.onerror = (e) => {
    if (e.type === "error" && !["canceled", "interrupted"].includes(e.error)) toast("This device could not read the alert aloud.", { error: true });
    if (!speaking) return;
    speaking = false;
    if (current === mine) render();
  };
  speechSynthesis.cancel();
  speaking = true;
  speechSynthesis.speak(u);
  render();
}
/** Shares the agency's warning, never the AI drafts, and says where it is from. */
function shareText(item) {
  const names = [...new Set((item.sources?.length ? item.sources : [item.source]).map(sourceName))].join(", ");
  const url = safeUrl(item.source_url);
  return [`${LEVELS[item.severity].colour} (${LEVELS[item.severity].act}): ${item.title}`,
    `${isLater(item) ? "Starts" : "Started"} ${clock(item.timestamp)}${item.expires ? `. In force until ${clock(item.expires)}` : ""}`,
    item.source === "manual" ? "Unverified field report. Not an official warning." : `Source: ${names}`, url].filter(Boolean).join("\n");
}
async function share(item) {
  const text = shareText(item);
  if (navigator.share) {
    try { return await navigator.share({ title: item.title, text }); } catch (e) { if (e.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(text); toast("Alert copied. Paste it into a message."); } catch { toast("Sharing is not available in this browser.", { error: true }); }
}

function adviceSection(item, context) {
  const g = guidanceFor(item);
  const india = (item.country_code ?? context?.incident?.country_code) === "IN";
  return section("What to do",
    h("ul", { class: "do" }, g.dos.map((t) => h("li", {}, icon("check"), h("span", {}, t)))),
    h("ul", { class: "do dont" }, g.donts.map((t) => h("li", {}, icon("x"), h("span", {}, t)))),
    india ? h("div", { class: "calls" }, HELPLINES.map(([n, what]) => h("a", { href: `tel:${n}` }, icon("phone"), h("b", {}, n), h("span", {}, what))))
      : h("p", { class: "small" }, "Call your local emergency number if you are in danger."),
    h("p", { class: "small muted" }, "General advice", g.from && [", based on ", h("a", { href: g.from.url, target: "_blank", rel: "noopener noreferrer" }, g.from.name)], ". Instructions from local officials come first."));
}

function sourceSection(item, context) {
  const text = context?.incident?.raw_text ?? "";
  const body = h("p", { class: "prose clamp" }, text || "Loading the source text");
  const url = safeUrl(item.source_url);
  const names = [...new Set((item.sources?.length ? item.sources : [item.source]).map(sourceName))];
  const long = text.length > 260 || text.split("\n").length > 5;
  return section(`What ${names.join(" and ")} ${names.length > 1 ? "say" : "says"}`,
    item.source === "manual" && h("p", { class: "note warn" }, "Unverified report typed by a person. Confirm it with a second source."),
    item.has_source_conflict && h("p", { class: "note warn" }, "These sources disagree about how severe this is. The higher level is shown."),
    item.ended && h("p", { class: "note" }, "This incident has left the live feed. You are looking at the saved record."),
    body,
    long && h("button", { class: "link no-print", onclick: (e) => { e.target.textContent = body.classList.toggle("clamp") ? "Show all" : "Show less"; } }, "Show all"),
    h("div", { class: "row no-print" },
      "speechSynthesis" in window && h("button", { class: "btn", id: "listen", onclick: () => listen(item, text) }, icon(speaking ? "square" : "volume-2"), speaking ? "Stop" : "Listen"),
      h("button", { class: "btn", id: "share", onclick: () => share(item) }, icon("share-2"), "Share"),
      url && h("a", { class: "btn", href: url, target: "_blank", rel: "noopener noreferrer" }, icon("external-link"), "Original"),
      item.lat != null && h("button", { class: "btn small-only", id: "show-map", onclick: () => onShowMap() }, icon("map"), "Show on map")));
}

function factsSection(item, context, failed) {
  if (!context) {
    return section("The area", failed
      ? h("p", { class: "note bad" }, failed)
      : [h("div", { class: "loading" }), h("div", { class: "loading" })]);
  }
  const { metrics = {} } = item;
  const { population: pop, nearest_place: near, radius_km: radius } = context;
  const w = current.weather;
  const fact = (label, value, small, wide) => h("div", { class: wide ? "wide" : null }, h("dt", {}, label), h("dd", {}, value, small && h("small", {}, small)));
  const facts = [
    metrics.magnitude && fact("Magnitude", metrics.magnitude.toFixed(1), metrics.depth_km !== undefined && `${metrics.depth_km} km deep`),
    metrics.wind_kmh && fact("Peak wind", `${num(metrics.wind_kmh)} km/h`),
    radius && fact("Area", context.zone_is_official ? "Official outline" : `About ${num(Math.round(radius))} km radius`,
      context.zone_is_official ? "Drawn by the issuing agency" : "Estimated by ADMS, not an official boundary"),
    near && fact("Nearest town", near.name, `${num(Math.round(near.distance_km))} km away, ${near.country}`),
    w && fact("Weather now", `${Math.round(w.temperature_c)}°C, ${w.condition.toLowerCase()}`, `Wind ${Math.round(w.wind_speed_kmh)} km/h, rain ${w.rainfall_1h_mm} mm`),
    pop && fact("People in towns inside the area", pop.places ? num(pop.population) : "None recorded",
      pop.places ? `${pop.largest.map((p) => p.name).join(", ")}${pop.places > pop.largest.length ? ` and ${num(pop.places - pop.largest.length)} more` : ""}. Scattered rural homes are not counted.` : "No town in the GeoNames database falls inside it.", true),
  ].filter(Boolean);
  return section("The area", facts.length ? h("dl", { class: "facts" }, facts) : h("p", { class: "muted" }, "This report has no coordinates, so nothing can be looked up nearby."));
}

function actionSection(item, pkg, run) {
  if (run?.state === "running") {
    const mark = { done: "✓", degraded: "!" };
    return h("section", { class: "section no-print", "aria-live": "polite" }, h("h2", {}, "Agents at work"),
      h("ol", { class: "steps" }, Object.entries(STEPS).map(([key, [title, what]]) => {
        const s = run.steps[key] ?? { state: "waiting" };
        return h("li", { class: s.state }, h("span", { class: "mark", "aria-hidden": "true" }, mark[s.state] ?? ""), h("span", {}, title), h("small", {}, s.detail || what));
      })));
  }
  const ai = state.system?.ai_configured !== false;
  const button = h("button", { id: "analyse", class: `btn no-print ${pkg ? "" : "primary"}`, onclick: analyse, disabled: state.offline }, icon("sparkles"), pkg ? "Analyse again" : "Analyse with AI agents");
  if (pkg) return h("section", { class: "section no-print" }, h("div", { class: "row" }, button, h("button", { class: "btn", onclick: () => window.print() }, icon("printer"), "Print or save PDF"), h("a", { class: "btn", href: `/incidents/${encodeURIComponent(current.id)}/cap.xml`, download: "" }, icon("download"), "Export CAP draft")),
    pkg.review && h("p", { class: "small muted" }, "Analysing again replaces these drafts, and they will need a new review."));
  return section(null,
    run?.state === "failed" && h("p", { class: "note bad" }, "The last analysis did not finish. Try again; if it keeps failing, check the server log."),
    h("p", {}, "The agents summarise the report, suggest resources and draft alerts for you to review. Nothing is ever sent."),
    !ai && h("p", { class: "note warn" }, "No AI key is set on this server. You will get a standard planning baseline and template alerts."),
    h("div", {}, button));
}

async function analyse() {
  try {
    const run = await api(`/incidents/${encodeURIComponent(current.id)}/analyse`, { method: "POST" });
    state.runs.set(run.incident_id, run);
    render();
  } catch (e) { toast(e.message, { error: true }); }
}

function summarySection(pkg) {
  const { summary, claim_validation: claims, severity_assessment: sev } = pkg;
  if (!summary) return section("Summary", h("p", { class: "note warn" }, "The AI summary is unavailable. Use the source text above."));
  return section("AI summary",
    h("p", { class: "prose" }, summary.summary),
    summary.key_facts?.length > 0 && h("ul", { class: "bullets" }, summary.key_facts.map((f) => h("li", {}, f))),
    claims && !claims.supported && h("p", { class: "note bad" }, `Not in the source text: ${claims.unsupported_numbers.join(", ")}. Check these numbers before using them.`),
    sev?.notes?.length > 0 && h("p", { class: "note" }, sev.notes.join(" ")));
}

function planSection(pkg) {
  const baseline = pkg.resources?.some((r) => r.origin === "baseline");
  return section("Suggested resources",
    h("p", { class: `note ${baseline ? "warn" : ""}` }, baseline
      ? "A generic baseline scaled only by severity, because the AI was unavailable. Adjust it before use."
      : "AI suggestions, not deployments. Quantities are starting points for the duty officer."),
    pkg.resources?.length
      ? h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Quantity"), h("th", {}, "Resource"), h("th", {}, "Priority"))),
        h("tbody", {}, pkg.resources.map((r) => h("tr", {}, h("td", { class: "num" }, num(r.quantity)), h("td", {}, h("b", {}, words(r.resource_type)), !baseline && h("div", { class: "small muted" }, r.reasoning)), h("td", { class: "num" }, r.priority)))))
      : h("p", { class: "muted" }, "No suggestions were produced."),
    pkg.plugin_aftereffects?.length > 0 && h("p", { class: "small" }, h("b", {}, "Watch next for: "), pkg.plugin_aftereffects.join(", "), "."));
}

/** SMS is 160 characters in the basic alphabet, 70 once any other script appears. */
function smsParts(text) {
  const plain = /^[\n\r\x20-\x7e£¥èéùìòÇØøÅåÄÖÑÜäöñüà§¿¡ÆæßÉ]*$/.test(text);
  const [one, many] = plain ? [160, 153] : [70, 67];
  return { length: text.length, parts: text.length <= one ? 1 : Math.ceil(text.length / many), one };
}

function draftSection(pkg) {
  const { tab, drafts } = current;
  const lang = tab === "alert_official" ? "" : current.language ?? "";
  const translated = lang && pkg.translations?.[lang];
  const value = translated ? translated[tab === "alert_sms" ? "sms" : "social"] : drafts[tab] ?? pkg[tab] ?? "";
  const counter = h("p", { class: "counter", id: "counter" });
  const count = (text) => {
    if (tab === "alert_official") return counter.replaceChildren();
    const s = smsParts(text);
    const limit = tab === "alert_sms" ? s.one : 280;
    counter.textContent = tab === "alert_sms" ? `${s.length} of ${limit} characters, ${s.parts} SMS` : `${text.length} of ${limit} characters`;
    counter.classList.toggle("over", text.length > limit);
  };
  const area = h("textarea", {
    id: "draft", rows: tab === "alert_official" ? 14 : 5, "aria-label": `${DRAFTS[tab]} draft`, readOnly: !!translated, lang: lang || "en", dir: "auto",
    oninput: (e) => { drafts[tab] = e.target.value; count(e.target.value); },
  });
  area.value = value;
  count(value);
  const languages = Object.entries(state.system?.languages ?? {});
  return section("Alert drafts",
    h("div", { class: "seg no-print", role: "group", "aria-label": "Draft format" }, Object.entries(DRAFTS).map(([k, label]) =>
      h("button", { id: `tab-${k}`, "aria-pressed": String(k === tab), onclick: () => { current.tab = k; render(); } }, label))),
    area, counter,
    pkg.agent_executions?.some((a) => a.agent === "alert-generator" && !a.success) &&
      h("p", { class: "note warn" }, "The AI writer was unavailable, so these drafts use a standard template. Edit them, or analyse again."),
    translated?.problems?.length > 0 && h("p", { class: "note bad" }, `Do not use this translation as it is: ${translated.problems.join("; ")}.`),
    translated && h("p", { class: "note warn" }, "Machine translation. Have a fluent speaker check it before use."),
    translated?.back?.[tab === "alert_sms" ? "sms" : "social"] && h("div", { id: "read-back" },
      h("p", { class: "small muted" }, "Read back into English by a second model:"),
      h("p", { lang: "en" }, translated.back[tab === "alert_sms" ? "sms" : "social"])),
    h("div", { class: "row no-print" },
      h("button", { class: "btn", onclick: async () => {
        try { await navigator.clipboard.writeText(area.value); toast("Draft copied"); } catch { area.select(); toast("Press Ctrl+C to copy"); }
      } }, "Copy"),
      tab !== "alert_official" && languages.length > 0 && h("select", { id: "language", class: "grow", "aria-label": "Language", style: "width:auto", onchange: (e) => translate(e.target.value) },
        h("option", { value: "" }, "English"), languages.map(([k, name]) => h("option", { value: k, selected: k === lang }, name)))));
}

async function translate(language) {
  const mine = current;
  mine.language = language;
  if (!language || mine.pkg.translations?.[language]) return render();
  if (Object.keys(mine.drafts).length) {
    mine.language = "";
    render();
    return toast("Approve your edits first. Translation uses the saved draft.", { error: true });
  }
  toast(`Translating into ${state.system.languages[language]}`);
  try {
    const t = await api(`/incidents/${encodeURIComponent(mine.id)}/translate`, { method: "POST", body: { language } });
    mine.pkg.translations = { ...mine.pkg.translations, [language]: t };
  } catch (e) {
    mine.language = "";
    toast(e.message, { error: true });
  }
  if (current === mine) render();
}

function reviewSection(pkg) {
  const reasons = (list) => h("ul", { class: "bullets" }, list.map((r) => h("li", {}, REASONS[r] ?? words(r))));
  const review = pkg.review;
  if (review) {
    const approved = review.status === "APPROVED";
    return section("Review",
      h("p", { class: `note ${approved ? "good" : "bad"}` }, `${approved ? "Approved" : "Rejected"} by ${review.reviewer}, ${clock(review.reviewed_at)}.`),
      approved && !pkg.broadcast_ready && h("div", {}, h("p", {}, "Still not ready to hand over:"), reasons(pkg.broadcast_blockers)),
      approved && pkg.broadcast_ready && h("p", {}, "Ready to hand to an alerting authority. Export the CAP draft or copy the text; ADMS does not send alerts."));
  }
  const name = h("input", { id: "reviewer", autocomplete: "name", required: true, maxLength: 80 });
  name.value = saved.get("reviewer", "");
  const notes = h("textarea", { id: "review-notes", rows: 2 });
  const decide = async (decision) => {
    if (!name.value.trim()) { name.focus(); return toast("Enter your name so the decision is on record.", { error: true }); }
    saved.set("reviewer", name.value.trim());
    try {
      await api(`/incidents/${encodeURIComponent(current.id)}/review`, { method: "POST", body: { reviewer: name.value.trim(), decision, notes: notes.value.trim(), ...current.drafts } });
      toast(decision === "approve" ? "Drafts approved" : "Drafts rejected");
      await Promise.all([load(false), loadFeed()]);
    } catch (e) { toast(e.message, { error: true }); }
  };
  return h("section", { class: "section no-print" }, h("h2", {}, "Your review"),
    pkg.review_reasons?.length ? [h("p", {}, "Check these before you decide:"), reasons(pkg.review_reasons)] : h("p", {}, "The automatic checks raised nothing. A person still has to approve."),
    pkg.plugin_validation_warnings?.length > 0 && h("p", { class: "note warn" }, pkg.plugin_validation_warnings.join(" ")),
    h("label", {}, "Your name", name), h("label", {}, "Notes (optional)", notes),
    h("div", { class: "row" }, h("button", { class: "btn primary", onclick: () => decide("approve") }, "Approve drafts"), h("button", { class: "btn reject", onclick: () => decide("reject") }, "Reject")));
}

function evidenceSection(pkg) {
  const c = pkg.confidence ?? {};
  const label = { source_confidence: "Source", classification_confidence: "Hazard type", geospatial_confidence: "Location", population_confidence: "Population", resource_confidence: "Resource plan" };
  return h("section", { class: "section" },
    h("details", {}, h("summary", {}, "Confidence and evidence"),
      h("table", {}, h("tbody", {}, Object.entries(label).map(([k, name]) => h("tr", {}, h("td", {}, name), h("td", {}, words(c[k])))))),
      h("p", { class: "small muted" }, pkg.rag_citations?.length ? "Past incidents the plan drew on:" : "No similar past incident was found, so the plan has no precedent behind it."),
      h("ul", { class: "bullets small" }, (pkg.rag_citations ?? []).map((r) => h("li", {}, `${Math.round(r.similarity * 100)}% similar (${sourceName(r.source)}): ${r.snippet}`)))),
    h("details", {}, h("summary", {}, "Timeline"),
      h("ul", { class: "log" }, (pkg.incident.timeline ?? []).map((t) => h("li", {}, h("b", {}, words(t.event)), ` ${clock(t.timestamp)}`, h("div", { class: "muted small" }, t.detail))))),
    h("details", {}, h("summary", {}, `Agent runs (${pkg.pipeline_duration_seconds ?? "?"} s)`),
      h("table", {}, h("tbody", {}, (pkg.agent_executions ?? []).map((a) => h("tr", {}, h("td", {}, words(a.agent.replaceAll("-", " "))), h("td", { class: "small muted" }, a.success ? a.model : a.error), h("td", {}, `${a.duration_s?.toFixed(1)} s`)))))));
}

function facilitySection(context) {
  if (!context?.zone) return null;
  const list = context.facilities ?? [];
  return section("Nearby hospitals and NDRF bases",
    list.length
      ? [h("table", {}, h("tbody", {}, list.map((f) => h("tr", {}, h("td", {}, f.name && f.name !== "Unknown" ? f.name : "Unnamed hospital", h("div", { class: "small muted" }, f.resource_type === "ndrf_base" ? "NDRF base" : "Hospital")), h("td", { class: "num" }, `${f.distance_km} km`))))),
        h("p", { class: "small muted" }, "Straight-line distances from map data. ADMS does not know whether a facility is open or has capacity, so call ahead.")]
      : h("p", { class: "muted" }, "None found nearby. ADMS only has facility locations for India."));
}
