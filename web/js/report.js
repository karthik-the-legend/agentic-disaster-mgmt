// The form for a report typed by a person.
import { h, icon, toast } from "./ui.js";
import { api, state, saved, loadFeed } from "./store.js";
import { nav } from "./nav.js";
import * as map from "./map.js";

const dialog = document.body.appendChild(h("dialog", { "aria-labelledby": "report-title" }));
let point = null;
const showPoint = () => { document.getElementById("r-point").textContent = point ? `Marked at ${point.lat.toFixed(3)}, ${point.lng.toFixed(3)}` : ""; };
export function reopenReport() { showPoint(); dialog.showModal(); }

export function openReport(start = "") {
  point = null;
  const text = h("textarea", { id: "r-text", rows: 6, required: true, minLength: 10, maxLength: 5000, placeholder: "What happened, where, and who is affected. Paste a message as it arrived." });
  text.value = typeof start === "string" ? start : "";
  const loc = h("input", { id: "r-loc", maxLength: 200, placeholder: "Village, district, state" });
  const who = h("input", { id: "r-who", autocomplete: "name", maxLength: 80 });
  who.value = saved.get("reviewer", "");
  const submit = h("button", { class: "btn primary", "data-live": true, disabled: state.offline }, "Save and analyse");
  dialog.replaceChildren(h("form", { onsubmit: async (e) => {
    e.preventDefault();
    if (!loc.value.trim() && !point) { loc.focus(); return toast("Add a place name, or mark it on the map.", { error: true }); }
    submit.disabled = true;
    try {
      const run = await api("/reports", { method: "POST", body: { text: text.value, location: loc.value, reporter: who.value, lat: point?.lat, lon: point?.lng } });
      state.runs.set(run.incident_id, run);
      dialog.close();
      await loadFeed();
      nav.go("response", { id: run.incident_id });
    } catch (err) { toast(err.message, { error: true }); }
    submit.disabled = false;
  } },
    h("h1", { id: "report-title" }, "New incident report"),
    h("p", { class: "muted small" }, state.system?.ai_configured === false
      ? "The report is saved on this computer. No AI key is set, so you will get a standard planning baseline and template drafts."
      : "The report is saved on this computer, and its text is sent to Groq for the AI analysis. Leave out names and phone numbers."),
    h("label", {}, "What is happening?", text), h("label", {}, "Where?", loc),
    h("div", { class: "row" }, h("button", { class: "btn", type: "button", onclick: () => {
      dialog.close();
      nav.go("map");
      setTimeout(() => {
        if (map.pickPoint((p) => { point = p; reopenReport(); })) return;
        reopenReport();
        toast("The map is not available. Type the place name instead.", { error: true });
      }, 400);
    } }, icon("map-pin"), "Mark on map"), h("span", { class: "muted small", id: "r-point" })),
    h("label", {}, "Your name (optional)", who),
    h("div", { class: "row end" }, h("button", { class: "btn", type: "button", onclick: () => dialog.close() }, "Cancel"), submit)));
  dialog.showModal();
}
