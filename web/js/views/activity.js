import { h, patch, num, clock, ago, cap } from "../ui.js";
import { api } from "../store.js";
import { nav } from "../nav.js";
import { pageHead, empty, skeleton } from "../alerts.js";

let el = {}, rows = null, failed = false, f = { action: "", text: "" };
function mount(root) {
  f = { action: "", text: "" };
  el = { tools: h("div", { class: "filters one" }), list: h("div", { class: "card" }) };
  root.append(pageHead("Activity History", "What people and the AI agents did in this copy of ADMS. The newest 500 entries, kept on this computer."), el.tools, el.list);
  draw();
  load();
}
async function load() { try { rows = (await api("/audit?limit=500")).entries; failed = false; } catch { failed = true; } draw(); }
function draw() {
  const kinds = [...new Set((rows ?? []).map((r) => r.action))].sort();
  const search = h("input", { type: "search", id: "ac-text", placeholder: "Person, alert or note", oninput: (e) => { f.text = e.target.value; list(); } });
  search.value = f.text;
  patch(el.tools, h("label", {}, "Search", search), h("label", {}, "Action", h("select", { id: "ac-kind", onchange: (e) => { f.action = e.target.value; list(); } }, h("option", { value: "" }, "All"), kinds.map((k) => h("option", { value: k, selected: k === f.action }, cap(k))))));
  list();
}
// The record reads "title; the reviewer's note; edited sms".
const split = (text) => { const [title, ...rest] = (text ?? "").split("; "); return [title, rest.join(". ").replace("edited sms", "Edited: SMS").replace("edited ", "Edited: ")]; };
function list() {
  if (!rows) return patch(el.list, failed ? empty("The history could not be loaded", "Check that ADMS is running, then open this page again.") : skeleton(6));
  const t = f.text.toLowerCase(), shown = rows.filter((r) => (!f.action || r.action === f.action) && (!t || `${r.actor} ${r.detail} ${r.incident_id}`.toLowerCase().includes(t)));
  patch(el.list, shown.length ? [h("p", { class: "muted small" }, `${num(shown.length)} entries`), h("ol", { class: "timeline" }, shown.map((r) => h("li", { class: `t-${r.action}` }, h("i"), h("div", {}, h("p", {}, h("b", {}, r.actor === "agents" ? "AI agents" : r.actor), ` ${r.action} `, r.incident_id ? h("button", { class: "link", onclick: () => nav.go("response", { id: r.incident_id }) }, split(r.detail)[0] || r.incident_id) : r.detail), r.incident_id && split(r.detail)[1] && h("p", { class: "small" }, split(r.detail)[1]), h("p", { class: "muted small" }, `${clock(r.at)}, ${ago(r.at)}`)))))]
    : rows.length ? empty("Nothing matches", "Change the search or the action.") : empty("Nothing yet", "Analyses, reports, approvals and rejections are recorded here."));
}
export default { mount, update: (e) => { if (["reviewed", "records"].includes(e)) load(); } };
