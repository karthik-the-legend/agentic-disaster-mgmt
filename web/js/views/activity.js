import { h, icon, patch, num, clock, ago, cap } from "../ui.js";
import { api } from "../store.js";
import { nav } from "../nav.js";
import { pageHead, empty, skeleton } from "../alerts.js";

const ICON = { approved: "user-check", rejected: "circle-x", reported: "file-text", analysed: "sparkles", translated: "languages" };
let el = {}, rows = null, failed = false, f = { action: "", who: "", text: "" }, limit = 60;
function mount(root) {
  f = { action: "", who: "", text: "" };
  limit = 60;
  el = { tools: h("div", { class: "filters one" }), list: h("div", { class: "stack" }) };
  root.append(pageHead("Activity History", "What people and the AI agents did in this copy of ADMS. The newest 500 entries, kept on this computer."), el.tools, el.list);
  draw();
  load();
}
async function load() { try { rows = (await api("/audit?limit=500")).entries; failed = false; } catch { failed = true; } draw(); }
const who = (r) => (r.actor === "agents" ? "AI agents" : r.actor);
function draw() {
  const uniq = (fn) => [...new Set((rows ?? []).map(fn))].filter(Boolean).sort();
  const search = h("input", { type: "search", id: "ac-text", placeholder: "Person, alert or note", oninput: (e) => { f.text = e.target.value; list(); } });
  search.value = f.text;
  const pick = (id, label, key, options) => h("label", {}, label, h("select", { id, onchange: (e) => { f[key] = e.target.value; list(); } }, h("option", { value: "" }, "All"), options.map((k) => h("option", { value: k, selected: k === f[key] }, cap(k)))));
  patch(el.tools, h("label", { class: "grow" }, "Search", search), pick("ac-kind", "Action", "action", uniq((r) => r.action)), pick("ac-who", "By", "who", uniq(who)));
  list();
}
// The record reads "title; the reviewer's note; edited sms".
const split = (text) => { const [title, ...rest] = (text ?? "").split("; "); return [title, rest.join(". ").replace("edited sms", "Edited: SMS").replace("edited ", "Edited: ")]; };
const DAY = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
function dayName(at) {
  const d = new Date(at).toDateString(), now = new Date(), before = new Date(now - 864e5);
  return d === now.toDateString() ? "Today" : d === before.toDateString() ? "Yesterday" : DAY.format(new Date(at));
}
function list() {
  if (!rows) return patch(el.list, h("div", { class: "card" }, failed ? empty("The history could not be loaded", "Check that ADMS is running, then open this page again.") : skeleton(6)));
  const t = f.text.toLowerCase(), shown = rows.filter((r) => (!f.action || r.action === f.action) && (!f.who || who(r) === f.who) && (!t || `${r.actor} ${r.detail} ${r.incident_id}`.toLowerCase().includes(t)));
  if (!shown.length) return patch(el.list, h("div", { class: "card" }, rows.length ? empty("Nothing matches", "Change the search or the filters.") : empty("Nothing yet", "Analyses, reports, approvals and rejections are recorded here.")));
  const days = shown.slice(0, limit).reduce((m, r) => m.set(dayName(r.at), [...(m.get(dayName(r.at)) ?? []), r]), new Map());
  patch(el.list, h("p", { class: "muted small", role: "status" }, `${num(shown.length)} entries`),
    [...days].map(([day, items]) => h("section", { class: "card" }, h("h2", {}, day), h("ol", { class: "timeline" }, items.map((r) => {
      const [title, note] = split(r.detail);
      return h("li", { class: `t-${r.action}` }, h("i", {}, icon(ICON[r.action] ?? "activity")), h("div", {}, h("p", {}, h("b", {}, who(r)), ` ${r.action} `, r.incident_id ? h("button", { class: "link", onclick: () => nav.go("response", { id: r.incident_id }) }, title || r.incident_id) : r.detail),
        h("p", { class: "muted small" }, `${clock(r.at)}, ${ago(r.at)}`),
        r.incident_id && h("details", { class: "small" }, h("summary", {}, `Details, ${title || r.incident_id}`), note && h("p", {}, note), h("p", { class: "mono" }, r.incident_id))));
    })))), shown.length > limit && h("button", { class: "btn", id: "ac-more", onclick: () => { limit += 100; list(); } }, "Show more"));
}
export default { mount, update: (e) => { if (["reviewed", "records"].includes(e)) load(); } };
