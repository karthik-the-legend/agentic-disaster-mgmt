import { h, icon, patch, toast, confirmBox } from "../ui.js";
import { state, saved, emit } from "../store.js";
import { pageHead, card, seg } from "../alerts.js";
import { href } from "../nav.js";
import { LOOKS } from "../basemap.js";
import * as map from "../map.js";

let installPrompt = null, root, room = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; if (root?.isConnected) draw(); });
function mount(page) {
  root = page.appendChild(h("div", { class: "stack" }));
  draw();
  navigator.storage?.estimate?.().then((x) => { room = x.usage; draw(); }).catch(() => {});
}
const html = document.documentElement;
const flag = (key, attr, value) => (on) => { saved.set(key, on); on ? html.setAttribute(attr, value ?? "") : html.removeAttribute(attr); };
const osStill = () => matchMedia("(prefers-reduced-motion:reduce)").matches;
const toggle = (id, title, sub, on, change, more) => h("label", { class: "toggle", for: id }, h("span", {}, title, h("small", {}, sub)), h("input", { type: "checkbox", id, role: "switch", checked: on, onchange: (e) => change(e.target.checked), ...more }));
const setting = (title, sub, ...control) => h("div", { class: "setting" }, h("div", {}, h("p", {}, title), sub && h("small", {}, sub)), ...control);
function draw() {
  const s = state.system, m = map.settings(), permission = "Notification" in window ? Notification.permission : "unsupported";
  const key = h("input", { type: "password", id: "api-key", autocomplete: "off" });
  patch(root, pageHead("Settings", "Kept in this browser only."),
    h("div", { class: "settings" },
      card("Appearance", {},
        setting("Theme", null, seg("Theme", [["light", "Light"], ["dark", "Dark"], ["system", "System"]], localStorage.getItem("adms.theme") ?? "system", (t) => emit("set-theme", t))),
        setting("Text size", "Also follows your browser's own text size", seg("Text size", [["", "Normal"], ["large", "Large"], ["larger", "Largest"]], saved.get("text", ""), (t) => flag("text", "data-text", t)(t))),
        toggle("st-contrast", "Stronger contrast", "Darker text and clearer borders", saved.get("contrast", false), flag("contrast", "data-contrast")),
        toggle("st-motion", "Reduce motion", osStill() ? "On, because your device asks for it" : "The map jumps instead of flying, and nothing slides", osStill() || saved.get("reduceMotion", false), flag("reduceMotion", "data-motion", "reduce"), { disabled: osStill() })),
      card("Map", {},
        map.supported() ? [setting("Shape", null, seg("Shape", [["3d", "3D globe"], ["2d", "Flat map"]], m.mode, (x) => map.setMode(x))),
          setting("Background", LOOKS[m.look][1], h("select", { id: "st-look", "aria-label": "Background", onchange: (e) => { map.setLook({ look: e.target.value }); e.target.blur(); draw(); } }, Object.entries(LOOKS).map(([k, [n]]) => h("option", { value: k, selected: k === m.look }, n)))),
          setting("Drawing quality", "Automatic draws less finely when the map is slow", seg("Drawing quality", [["auto", "Auto"], ["high", "High"], ["low", "Low"]], m.quality, (q) => map.setLook({ quality: q }))),
          toggle("st-low", "Low-data map", "Uses a simple picture kept in ADMS. No borders or names", m.light, (on) => map.setLook({ light: on }))] : h("p", {}, "This browser cannot draw the detailed map, so ADMS uses a simple one. These choices do not apply to it.")),
      card("Default region", {}, setting("Used by Overview, Live Alerts, the map and Analytics", null, seg("Default region", [["IN", "India"], ["ALL", "World"]], saved.get("region", "IN"), (r) => saved.set("region", r)))),
      card("Notifications", {}, permission === "granted" ? h("p", {}, "On. They arrive while ADMS is open, including in the background.")
        : permission === "default" ? setting("Be told about new alerts near your places while ADMS is open", null, h("button", { class: "btn", onclick: () => Notification.requestPermission().then(draw) }, icon("bell"), "Turn on"))
          : h("p", {}, "Blocked for this site. Allow notifications in your browser's site settings to use them."),
        h("p", { class: "muted small" }, "Set the distance and level for each place in ", h("a", { href: href("places") }, "My Places"), ". For official warnings on your phone, use NDMA's SACHET app.")),
      card("AI key", {}, h("p", {}, !s ? "Not known while the status is loading." : s.ai_configured ? "Set. The AI steps run only when you ask." : "Not set. Add GROQ_API_KEY to the .env file in the ADMS folder, then restart ADMS. Everything except AI writing and translation works without it."), h("p", { class: "muted small" }, "The key stays in the .env file in the ADMS folder. It cannot be seen or changed here.")),
      s?.auth_required && card("Access key", {}, h("form", { class: "setting", onsubmit: (e) => { e.preventDefault(); sessionStorage.setItem("adms.key", key.value); key.value = ""; toast("Access key saved for this session"); } }, h("label", { class: "grow" }, "Needed to analyse, report and review", key), h("button", { class: "btn" }, "Save key"))),
      card("Install", {}, installPrompt ? setting("Open ADMS in its own window, from your taskbar or home screen", null, h("button", { class: "btn primary", onclick: async () => { await installPrompt.prompt(); installPrompt = null; draw(); } }, "Install"))
        : h("p", {}, matchMedia("(display-mode:standalone)").matches ? "ADMS is installed and open in its own window." : "Your browser is not offering to install ADMS now. It may be installed already, or have an Install choice in its own menu.")),
      card("Saved copy for offline use", {}, h("p", {}, "ADMS keeps its pages and the last alerts it read in this browser, so it opens without a connection. Anything old is marked as stale."),
        setting(room === null ? "Space used is not known" : `About ${room < 1e6 ? "1" : Math.round(room / 1e6)} MB used`, null, h("button", { class: "btn", id: "st-clear", disabled: state.offline, onclick: clearCopy }, icon("trash-2"), "Delete the saved alerts"))),
      card("Checking sources", {}, h("p", {}, !s ? "Status is not available." : s.automatic ? `Every ${Math.round(s.interval_s / 60)} minutes, while ADMS is running.` : "Automatic checks are turned off in the .env file."), h("p", { class: "muted small" }, "ADMS runs on this computer. When it is closed or the computer sleeps, nothing is checked."))));
}
async function clearCopy() {
  if (!(await confirmBox({ title: "Delete the saved alerts?", text: "ADMS will read them again while it is connected. Your places and settings stay.", yes: "Delete" }))) return;
  await caches.delete("adms-data-v1");
  toast("The saved alerts were deleted");
}
export default { mount, update: (e) => { if (["system", "theme", "looks"].includes(e)) draw(); } };
