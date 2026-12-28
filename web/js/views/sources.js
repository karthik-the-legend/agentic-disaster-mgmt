import { h, icon, patch, num, ago, clock, safeUrl } from "../ui.js";
import { api, state } from "../store.js";
import { nav } from "../nav.js";
import { when, pageHead, card, skeleton, empty } from "../alerts.js";
import { strips, legend } from "../charts.js";
import { hours, hourKey } from "../history.js";

/** Never assumes a source is healthy: no news is "not checked", old news is "late". */
export function sourceState(x) {
  if (state.offline) return { dot: "", label: "Unknown", text: "Unknown while not connected" };
  if (x.ok === null) return { dot: "", label: "Not checked yet", text: x.last_success ? `Saved data from ${ago(x.last_success)}` : "Not checked yet" };
  if (!x.ok) return { dot: "bad", label: "Not answering", text: x.last_success ? `Not answering. Last worked ${ago(x.last_success)}` : "Not answering" };
  if (Date.now() - new Date(x.last_success) > 3000 * state.system.interval_s) return { dot: "late", label: "Late", text: `Late. Last worked ${ago(x.last_success)}` };
  return { dot: "ok", label: "Connected", text: `Updated ${ago(x.last_success)}` };
}
let el = {}, checks = null, starts = null, failed = false;
function mount(root) {
  el = { head: h("div", { class: "stack" }), grid: h("div", { class: "source-grid" }), history: h("div") };
  root.append(el.head, el.grid, card("Availability, last 24 hours", {}, el.history), card("How this works", {},
    h("p", {}, "ADMS asks each source for its public data on a timer, from this computer. If one does not answer, its last good data stays on screen for up to 6 hours, with its age, and is then removed."),
    h("p", { class: "muted" }, "ADMS has no agreement with these agencies and is not run by them. Their full lists are on their own sites.")));
  draw();
  load();
}
async function load() {
  try { const d = await api("/history?days=1"); checks = d.checks; starts = d.starts; failed = false; } catch { failed = true; }
  drawHistory();
}
function drawHistory() {
  if (failed) return patch(el.history, h("p", { class: "muted" }, "The record of checks could not be loaded."));
  if (!checks || !state.system) return patch(el.history, skeleton(3));
  const slots = hours(24), by = new Map(checks.map((c) => [`${c.source}|${c.hour}`, c]));
  const name = new Intl.DateTimeFormat("en-IN", { hour: "numeric", weekday: "short" });
  patch(el.history, strips(state.system.sources.map((s) => ({ label: s.name, cells: slots.map((d) => { const c = by.get(`${s.id}|${hourKey(d)}`); return c ? c.ok / c.tried : null; }) })), slots.map((d) => name.format(d))),
    legend([["c-full", "Answered every check"], ["c-part", "Answered some"], ["c-zero", "Did not answer"], ["c-none", "No checks made"]]),
    h("p", { class: "small" }, state.system.sources.map((s) => { const seen = slots.map((d) => by.get(`${s.id}|${hourKey(d)}`)).filter(Boolean), t = seen.reduce((n, c) => n + c.tried, 0); return `${s.name}: ${t ? `answered ${num(seen.reduce((n, c) => n + c.ok, 0))} of ${num(t)} checks` : "no checks"}`; }).join(". "), "."),
    h("p", { class: "muted small" }, `Oldest hour on the left. Blank hours are when ADMS was not running${starts ? `; the record starts ${clock(starts)}` : ""}.`));
}
function draw() {
  const s = state.system;
  patch(el.head, pageHead("Data Sources", "Five public feeds. Each is shown with its own state, because one can fail while the others work.",
    h("button", { class: "btn primary", id: "check-now", "data-live": true, disabled: state.offline || state.refreshing, onclick: () => nav.refresh() }, icon("refresh-cw"), state.refreshing ? "Checking" : "Check now")),
    s && h("div", { class: "flow-line" }, h("span", {}, h("b", {}, `${s.sources.filter((x) => x.ok).length} of ${s.sources.length}`), " answered the last check"), h("span", {}, h("b", {}, num(s.sources.reduce((n, x) => n + (x.count ?? 0), 0))), " alerts held, before merging"), h("span", {}, h("b", {}, s.automatic ? `Every ${Math.round(s.interval_s / 60)} min` : "By hand"), " while ADMS runs")));
  if (!s) return patch(el.grid, state.offline ? empty("Not connected", "Source status cannot be read while ADMS is not reachable.") : skeleton(5));
  patch(el.grid, s.sources.map((x) => {
    const st = sourceState(x), row = (k, v) => h("div", {}, h("dt", {}, k), h("dd", {}, v));
    return h("section", { class: "card source" },
      h("div", { class: "card-head" }, h("div", {}, h("h2", {}, x.name), h("p", { class: "muted small" }, x.covers)), h("span", { class: `tag src-${st.dot || "none"}` }, icon({ ok: "circle-check", bad: "circle-x", late: "clock" }[st.dot] ?? "circle-dashed"), st.label)),
      h("dl", { class: "facts" }, row("Last successful update", when(x.last_success, "None yet")), row("Latest attempt", when(x.last_attempt, "None since start")),
        row("Data age", x.last_success ? ago(x.last_success) : "No data"), row("Alerts held", x.last_success ? num(x.count) : "–"),
        row("Error", x.ok === false ? x.note : "None reported"), row("Answer time", x.took_s ? `${x.took_s} s` : "–")),
      x.ok && x.note && h("p", { class: "note" }, x.note),
      h("a", { href: safeUrl(x.url), target: "_blank", rel: "noopener noreferrer" }, icon("external-link"), "Open the source"));
  }));
}
export default { mount, update: (e) => { if (["feed", "system", "refreshing", "offline"].includes(e)) { draw(); drawHistory(); } if (e === "feed") load(); } };
