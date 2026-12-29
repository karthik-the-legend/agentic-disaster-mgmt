// Writes the parts of site/index.html that come from data: levels, advice, the table and the
// boundary drawing. So the page is complete before any script runs, and without scripts.
//   node scripts/site_build.mjs          run it after changing snapshot.json, or the app's advice
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "adms-site-"));
fs.writeFileSync(`${temp}/package.json`, '{"type":"module"}');
for (const n of ["ui", "icons", "guidance"]) fs.copyFileSync(`${ROOT}/web/js/${n}.js`, `${temp}/${n}.js`);
fs.copyFileSync(`${ROOT}/site/area.js`, `${temp}/area.js`);
const load = (n) => import(pathToFileURL(`${temp}/${n}.js`));
const { HAZARDS, SEVERITIES } = await load("ui"), { LEVELS, guideOf, WEATHER_KINDS } = await load("guidance"), { ICONS } = await load("icons"), { areaSvg } = await load("area");
fs.rmSync(temp, { recursive: true });

const data = JSON.parse(fs.readFileSync(`${ROOT}/site/snapshot.json`, "utf8")), { alerts, words, compare } = data;
const e = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const count = (f) => alerts.filter(f).length;
const NAMES = { sachet: "NDMA SACHET", gdacs: "GDACS", nws: "US National Weather Service", usgs: "USGS", eonet: "NASA EONET" };
const MARKS = { critical: "octagon-alert", high: "triangle-alert", medium: "circle-alert", low: "info" };
const icon = (n) => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n].map(([tag, at]) => `<${tag} ${Object.entries(at).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("")}</svg>`;

const parts = {
  levels: SEVERITIES.map((s) => {
    const own = words.filter(([level]) => level === s), one = alerts.find((a) => a.severity === s), n = count((a) => a.severity === s);
    return `<details class="${s}" name="level"${s === "critical" ? " open" : ""}><summary><i>${icon(MARKS[s])}</i><b>${LEVELS[s].name}</b><span>${LEVELS[s].colour}</span><em>${n}</em></summary>
      <div><p>What the sources themselves wrote for these ${n} alerts:</p><ul class="said">${own.map(([, source, text, k]) => `<li><b>${text ? `“${e(text)}”` : "No level given"}</b><span>${NAMES[source]}, ${k}</span></li>`).join("")}</ul><p class="muted small">For example: ${e(one.title)}.</p></div></details>`;
  }).join("\n    "),
  advice: Object.entries(HAZARDS).map(([k, name]) => {
    const list = (t, items) => `<div><h4>${t}</h4><ul>${items.map((x) => `<li>${e(x)}</li>`).join("")}</ul></div>`;
    const kinds = k === "storm" ? WEATHER_KINDS : [{ guide: guideOf(k) }];
    return `<details><summary>${e(name)}</summary>${kinds.map(({ label, guide }) => `${label ? `<h3>${e(label)}</h3>` : ""}<div class="two">${list("Do", guide.dos)}${list("Do not", guide.donts)}</div>`).join("")}</details>`;
  }).join("\n      "),
  table: (() => {
    const row = (name, f) => `<tr><th scope="row">${name}</th>${SEVERITIES.map((s) => `<td>${count((a) => f(a) && a.severity === s)}</td>`).join("")}<td><b>${count(f)}</b></td></tr>`;
    return `<table><caption>All ${alerts.length} alerts in the record, worldwide</caption><thead><tr><th scope="col">Hazard</th>${SEVERITIES.map((s) => `<th scope="col">${LEVELS[s].name}</th>`).join("")}<th scope="col">All</th></tr></thead><tbody>${Object.entries(HAZARDS).filter(([k]) => count((a) => a.type === k)).map(([k, name]) => row(name, (a) => a.type === k)).join("")}${row("All hazards", () => true)}</tbody></table>`;
  })(),
  area: areaSvg(compare),
};
for (const [k, n] of Object.entries({ all: alerts.length, flood: words.filter(([, source]) => source === "nws").reduce((n, w) => n + w[3], 0), sachet: words.filter(([, source]) => source === "sachet").reduce((n, w) => n + w[3], 0), india: count((a) => a.india), avalanche: count((a) => a.type === "avalanche"), quake: count((a) => a.type === "earthquake"), missed: compare.size.missed_km2.toLocaleString("en-IN"), extra: compare.size.extra_km2.toLocaleString("en-IN"), official: compare.size.official_km2.toLocaleString("en-IN") })) parts[`n-${k}`] = String(n);

let page = fs.readFileSync(`${ROOT}/site/index.html`, "utf8");
for (const [name, html] of Object.entries(parts)) {
  const spot = new RegExp(`(<!--${name}-->)[\\s\\S]*?(<!--/-->)`, "g");
  if (!spot.test(page)) throw new Error(`index.html has no place for ${name}`);
  page = page.replace(spot, (_, a, z) => a + html + z);
}
fs.writeFileSync(`${ROOT}/site/index.html`, page);
console.log("Written:", Object.keys(parts).join(", "));
