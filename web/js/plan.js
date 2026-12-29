// The six agent steps: their names, their progress, and starting them.
import { h, toast } from "./ui.js";
import { api, state, emit } from "./store.js";

export const STEPS = {
  locate: ["Locate", "Coordinates and current weather"],
  understand: ["Understand", "Summary and hazard type, two agents at once"],
  map: ["Map the area", "An estimate, or a US agency's own area"],
  plan: ["Plan resources", "Compared with similar past incidents"],
  draft: ["Draft messages", "SMS, social post and official report"],
  check: ["Check", "Flags anything a person must verify"],
};
export const runSteps = (run) => h("ol", { class: "steps", "aria-live": "polite" }, Object.entries(STEPS).map(([key, [title, what]]) => {
  const s = run.steps[key] ?? { state: "waiting" };
  return h("li", { class: s.state }, h("span", { class: "mark", "aria-hidden": "true" }, { done: "✓", degraded: "!" }[s.state] ?? ""), h("span", {}, title), h("small", {}, s.detail || what));
}));
export async function analyse(id) {
  try {
    const run = await api(`/incidents/${encodeURIComponent(id)}/analyse`, { method: "POST" });
    state.runs.set(id, run);
    emit("run", run);
    return true;
  } catch (e) { toast(e.message, { error: true }); return false; }
}
