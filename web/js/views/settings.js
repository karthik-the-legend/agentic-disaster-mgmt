import { h, patch, toast } from "../ui.js";
import { state, saved, emit } from "../store.js";
import { pageHead, card, seg } from "../alerts.js";
import { href } from "../nav.js";

let installPrompt = null, root;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; if (root?.isConnected) draw(); });
function mount(page) { root = page.appendChild(h("div", { class: "stack" })); draw(); }
function draw() {
  const s = state.system, permission = "Notification" in window ? Notification.permission : "unsupported";
  const key = h("input", { type: "password", id: "api-key", autocomplete: "off" });
  patch(root, pageHead("Settings", "Kept in this browser only."),
    card("Appearance", {}, h("div", { class: "setting" }, h("p", {}, "Theme"), seg("Theme", [["dark", "Dark"], ["light", "Light"]], document.documentElement.dataset.theme === "light" ? "light" : "dark", (t) => emit("set-theme", t)))),
    card("Default region", {}, h("div", { class: "setting" }, h("p", {}, "Used by Overview, Live Alerts, the map and Analytics"), seg("Default region", [["IN", "India"], ["ALL", "World"]], saved.get("region", "IN"), (r) => saved.set("region", r)))),
    card("Notifications", {}, permission === "granted" ? h("p", {}, "On. They arrive while ADMS is open, including in the background.")
      : permission === "default" ? h("div", { class: "setting" }, h("p", {}, "Be told about new alerts near your places while ADMS is open."), h("button", { class: "btn", onclick: () => Notification.requestPermission().then(draw) }, "Turn on"))
        : h("p", {}, "Blocked for this site. Allow notifications in your browser's site settings to use them."),
      h("p", { class: "muted small" }, "Set the distance and level for each place in ", h("a", { href: href("places") }, "My Places"), ". For official warnings on your phone, use NDMA's SACHET app.")),
    card("AI key", {}, h("p", {}, !s ? "Not known while the status is loading." : s.ai_configured ? "Set. The AI steps run only when you ask." : "Not set. Add GROQ_API_KEY to the .env file in the ADMS folder, then restart ADMS. Everything except AI writing and translation works without it."), h("p", { class: "muted small" }, "The key stays in the .env file in the ADMS folder. It cannot be seen or changed here.")),
    s?.auth_required && card("Access key", {}, h("form", { class: "setting", onsubmit: (e) => { e.preventDefault(); sessionStorage.setItem("adms.key", key.value); key.value = ""; toast("Access key saved for this session"); } }, h("label", {}, "Needed to analyse, report and review", key), h("button", { class: "btn" }, "Save key"))),
    installPrompt && card("Install", {}, h("div", { class: "setting" }, h("p", {}, "Open ADMS in its own window, from your taskbar or home screen."), h("button", { class: "btn primary", onclick: async () => { await installPrompt.prompt(); installPrompt = null; draw(); } }, "Install"))),
    card("Checking sources", {}, h("p", {}, !s ? "Status is not available." : s.automatic ? `Every ${Math.round(s.interval_s / 60)} minutes, while ADMS is running.` : "Automatic checks are turned off in the .env file."), h("p", { class: "muted small" }, "ADMS runs on this computer. When it is closed or the computer sleeps, nothing is checked.")));
}
export default { mount, update: (e) => { if (["system", "theme"].includes(e)) draw(); } };
