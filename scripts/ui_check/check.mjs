// Tests the screens in Chrome. Start a server first, then run one job or several:
//   python practice.py                                  (sample data, safe for every job)
//   npm run check -- http://localhost:8347 light        [folder for pictures]
// Jobs: light dark tablet phone   every page: errors, sideways scrolling, wording, axe-core
//       sizes                     every page at 14 screen sizes, at 200% text and with large text
//       offline                   the saved copy opens and says that it is old
//       map                       the globe, its fallbacks and looking back in time
//       response                  report, analyse, edit, approve, reject (practice copy only)
//       fails     nokey   down    run on practice.py with --fail plan, --no-key, --down gdacs
//       truth                     counts, levels and verdicts against the server's own data
//       blank                     run on practice.py with --blank: no source has ever answered
//       choices                   location refused, no animation, places compared, area search
//       speed                     how soon the pages show and answer (Chrome's own measurements)
//       site                      the website, light and small
// One browser runs at a time. The simple map is used except in "map", to save memory.
import fs from "node:fs";
import { execSync } from "node:child_process";
import puppeteer from "puppeteer-core";

const [url = "http://localhost:8347", jobs = "light", shots] = process.argv.slice(2);
const chrome = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => p && fs.existsSync(p));
if (!chrome) throw new Error("Chrome was not found. Set CHROME_PATH.");
if (shots) fs.mkdirSync(shots, { recursive: true });
const axe = fs.readFileSync(new URL("node_modules/axe-core/axe.min.js", import.meta.url), "utf8");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const about = await fetch(`${url}/api`).then((r) => r.json()).catch(() => ({}));
if (about.name !== "ADMS API") throw new Error(`${url} is not ADMS. Start the app first, or pass its address.`);
const practice = await fetch(`${url}/practice`).then((r) => r.ok).catch(() => false);

const PAGES = ["overview", "alerts", "map", "places", "analytics", "safety", "response", "assistant", "activity", "sources", "settings", "about"];
const UNSAFE = /\b(you are safe|area is safe|no danger here|all clear)\b/i;
const HOME = [{ km: 100, min: "medium", name: "Dehradun", lat: 30.32443, lon: 78.03392, state: "Uttarakhand", country: "India", kind: "home" },
  { km: 100, min: "medium", name: "Bengaluru", lat: 12.97194, lon: 77.59369, state: "Karnataka", country: "India" }];
const problems = [], passed = [];
let browser, page, job, quiet = false;
const bad = (text) => { const t = `${job}: ${text}`; if (!problems.includes(t)) problems.push(t); };
const ok = (name, good, why = "") => (good ? passed.push(`${job}: ${name}`) : bad(`FAILED ${name} ${why}`));

async function open(width, height, { theme = "light", watches = HOME, simple = true, extra = {} } = {}) {
  const context = await browser.createBrowserContext(), phone = width < 700 || height < 500;
  page = await context.newPage();
  page.on("pageerror", (e) => bad(String(e.stack ?? e).slice(0, 300)));
  page.on("console", (m) => { if (!quiet && ["error", "warn"].includes(m.type()) && !/GL Driver/.test(m.text())) bad(`console: ${m.text().slice(0, 200)}`); });
  page.on("response", (r) => { if (!quiet && r.status() >= 400) bad(`${r.status()} ${r.url()}`); });
  await page.setViewport({ width, height, isMobile: phone, hasTouch: phone });
  await page.evaluateOnNewDocument((set) => { if (!sessionStorage.seeded) { for (const [k, v] of Object.entries(set)) localStorage.setItem(`adms.${k}`, v); sessionStorage.seeded = "1"; } },
    { theme, ...(watches ? { watches: JSON.stringify(watches), welcomed: "true" } : {}), ...(simple ? { noWebgl: "true" } : {}), ...extra });
  return context;
}
const count = (s) => page.$$eval(s, (e) => e.length);
const text = (s) => page.$eval(s, (e) => e.innerText).catch(() => "");
const tap = (s) => page.$eval(s, (e) => e.click());
const until = (fn, ...a) => page.waitForFunction(fn, { timeout: 9000 }, ...a).then(() => true, () => false);
const settled = () => until(() => !document.querySelector("#in .loading, #drawer:not([hidden]) .loading") && document.querySelector("#in h1"));
async function go(route) { await page.evaluate((r) => { location.hash = `#/${r}`; }, route); await wait(150); await settled(); }
/** What sticks out, leaving aside anything inside its own scroll box. */
const culprit = () => page.evaluate(() => { const g = document.querySelector("#page"), right = g.getBoundingClientRect().right + 1; return [...g.querySelectorAll("*")].filter((e) => { if (e.getBoundingClientRect().right <= right) return false; for (let p = e.parentElement; p && p !== g; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") return false; return true; }).slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${e.className?.baseVal ?? e.className}`).join(" "); });
const sideways = () => page.evaluate(() => { const p = document.querySelector("#page"); return Math.max(document.documentElement.scrollWidth - innerWidth, p ? p.scrollWidth - p.clientWidth : 0); });
async function look(name) {
  await wait(250); // movement ends
  const over = await sideways();
  if (over > 0) bad(`${name} scrolls sideways by ${over}px`);
  const words = await page.evaluate(() => document.body.innerText);
  if (UNSAFE.test(words)) bad(`${name} says "${words.match(UNSAFE)[0]}"`);
  await page.evaluate(axe);
  const found = await page.evaluate(() => axe.run({ exclude: [".maplibregl-map"] }, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"] })
    .then((r) => r.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => `${n.target} ${n.any[0]?.message ?? n.all[0]?.message ?? ""}`).join(" ; ")}`)));
  for (const f of found) bad(`${name}: ${f}`);
  if (shots) await page.screenshot({ path: `${shots}/${job}-${name}.png` });
}

const everyPage = (width, height, theme) => async () => {
  await open(width, height, { theme, watches: null });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  ok("the first visit asks for a place", await until(() => location.hash === "#/welcome" && document.querySelector(".place-form input")));
  await look("welcome");
  await page.type(".place-form input", "Dehradun");
  await page.keyboard.press("Enter");
  ok("a typed town is saved and opens Overview", await until(() => JSON.parse(localStorage.getItem("adms.watches") ?? "[]").length === 1 && location.hash.startsWith("#/overview")));
  ok("Overview names the place and its warning", await until(() => /Dehradun/.test(document.querySelector(".focus")?.innerText ?? "")));
  if (width <= 860) {
    await tap("#quick button");
    await wait(300);
    ok("More lists every page", (await count("#side a[data-view]")) === PAGES.length);
    await look("more");
    await page.keyboard.press("Escape");
    ok("Escape closes More", await until(() => !document.documentElement.hasAttribute("data-menu")));
  }
  for (const view of PAGES) { await go(view); await look(view); }
  await go("safety?hazard=avalanche");
  await look("guide");
  await go("alerts");
  await page.type("#f-text", "zzzz-nothing");
  ok("a search with no match shows none", await until(() => !document.querySelector("button.alert")));
  await page.$eval("#f-text", (e) => { e.value = ""; e.dispatchEvent(new Event("input", { bubbles: true })); });
  await until(() => document.querySelector("button.alert"));
  await settled();
  await wait(400); // the list has stopped moving
  // The agency's words must not wait for the slower facts about towns and hospitals.
  const late = (r) => (/\/context$/.test(r.url()) ? setTimeout(() => r.continue(), 3000) : r.continue());
  await page.setRequestInterception(true); page.on("request", late);
  await tap("button.alert");
  ok("the agency's instruction comes before the slower facts", await until(() => document.querySelector("#drawer .told") && document.querySelector("#drawer .loading")));
  page.off("request", late); await page.setRequestInterception(false);
  ok("an alert opens with the agency's own message", await until(() => /Original message/.test(document.querySelector("#drawer").innerText) && document.querySelector("#drawer blockquote")), (await text("#drawer")).slice(0, 300));
  ok("the slower facts follow", await until(() => !document.querySelector("#drawer .loading")) || await until(() => !document.querySelector("#drawer .loading")));
  await look("alert");
  await page.keyboard.press("Escape");
  await page.keyboard.down("Control"); await page.keyboard.press("k"); await page.keyboard.up("Control");
  await page.keyboard.type("avalanche");
  await wait(200);
  ok("Ctrl+K finds alerts and guides", /Safety guides/i.test(await text(".find")) && (await count(".find [role=option]")) > 2);
  await look("search");
};

const SIZES = [[320, 568], [360, 800], [375, 812], [390, 844], [412, 915], [430, 932], [844, 390], [768, 1024], [1024, 768], [1280, 720], [1366, 768], [1440, 900], [1536, 864], [1920, 1080], [2560, 1440]];
const JOBS = {
  light: everyPage(1440, 860, "light"), dark: everyPage(1440, 860, "dark"), tablet: everyPage(820, 1100, "light"), phone: everyPage(390, 844, "dark"),
  async sizes() {
    await open(1440, 900);
    await page.goto(`${url}/#/overview`, { waitUntil: "domcontentloaded" });
    const views = [...PAGES, "safety?hazard=storm"];
    const measure = async (name) => {
      if (await sideways()) await wait(700); // a list may still be changing from a table to cards
      const over = await sideways();
      if (over > 0) bad(`${name} scrolls sideways by ${over}px: ${await culprit()}`);
      const small = await page.evaluate(() => [...document.querySelectorAll("button, select, input:not([type=range],[type=checkbox]), a.btn, #quick a")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && !e.closest(".maplibregl-map,.flat,.heat,p,li p,small") && !e.matches(".link") && (r.height < 24 || r.width < 24); }).slice(0, 3).map((e) => `${e.className || e.id || e.tagName}`));
      if (small.length) bad(`${name} has controls under 24px: ${small}`);
    };
    for (const view of views) {
      await page.setViewport({ width: 1440, height: 900 });
      await go(view);
      for (const [w, h] of SIZES) { await page.setViewport({ width: w, height: h }); await wait(60); await measure(`${view} at ${w}x${h}`); }
      await page.setViewport({ width: 640, height: 512 }); // 1280x1024 at 200% zoom
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      await wait(60);
      if (await sideways()) await wait(700); // a list may still be changing from a table to cards
      const over = await sideways();
      if (over > 0) bad(`${view} with 200% text scrolls sideways by ${over}px: ${await culprit()}`);
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    }
    ok(`${views.length} pages at ${SIZES.length} sizes and with 200% text`, !problems.length);
  },
  async offline() {
    const context = await open(1366, 768);
    await page.goto(`${url}/#/overview`, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload({ waitUntil: "domcontentloaded" });
    await settled();
    await wait(1500);
    quiet = true;
    await page.setOfflineMode(true);
    for (const t of context.targets().filter((x) => x.type() === "service_worker")) { // the worker has its own network
      const c = await t.createCDPSession();
      await c.send("Network.enable");
      await c.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    }
    await page.reload({ waitUntil: "domcontentloaded" }).catch(() => bad("does not open offline"));
    ok("offline, a banner says the data is old", await until(() => /STALE DATA|OFFLINE/i.test(document.querySelector("#banners")?.innerText ?? "")));
    ok("checking sources is turned off", await page.$eval("#refresh", (e) => e.disabled).catch(() => false));
    await look("overview");
    await go("alerts");
    ok("saved alerts are still listed", (await count("button.alert")) > 0);
    await go("safety?hazard=flood");
    ok("the guide opens offline", (await count(".do li")) > 4);
    await go("response");
    await tap("[data-tab=new], .queue .seg button:last-child").catch(() => {});
    quiet = false;
  },
  async map() {
    await open(1280, 800, { simple: false, theme: "dark" });
    await page.goto(`${url}/#/map`, { waitUntil: "domcontentloaded" });
    const drawn = () => until(() => document.querySelector(".maplibregl-canvas"));
    ok("the globe draws", await drawn() || await drawn(), await text("#map-note"));
    await wait(5000);
    const on = (fn, ...a) => page.evaluate(fn, ...a);
    ok("it opens as a globe", (await on(async () => (await import("/web/js/map.js")).stats())).mode === "3d");
    await tap("[data-key=tab-list]");
    await wait(300);
    ok("every alert is also in a list", (await count("#map-body [data-id], #map-body .line")) > 5);
    await on(async () => { const m = await import("/web/js/map.js"); m.setMode("2d"); });
    await wait(700);
    ok("the flat map keeps the place", (await on(async () => { const m = await import("/web/js/map.js"); const v = m.getView(); return v && Math.abs(v.center?.[0] ?? v.lon ?? 80) < 180; })));
    await tap("[data-key=back], #t-back, .time button").catch(() => {});
    ok("looking back is clearly marked", await until(() => !document.querySelector(".stamp-past").hidden && document.querySelector(".time.past")));
    if (shots) await page.screenshot({ path: `${shots}/map-past.png` });
    await page.evaluate(() => [...document.querySelectorAll(".time button")].find((b) => /live/i.test(b.innerText))?.click());
    ok("back to live", await until(() => document.querySelector(".stamp-past").hidden));
    quiet = true; // the browser logs the lost context itself
    await on(() => { const c = document.querySelector(".maplibregl-canvas"), e = (c.getContext("webgl2") ?? c.getContext("webgl")).getExtension("WEBGL_lose_context"); e.loseContext(); setTimeout(() => e.restoreContext(), 600); });
    await wait(4500);
    ok("the map comes back after the graphics card fails", await until(() => document.querySelector("#map-note").hidden) && await on(async () => !(await import("/web/js/map.js")).stats().flat));
    quiet = false;
    await page.browserContext().close();
    await open(390, 844, { theme: "dark" });
    await page.goto(`${url}/#/map`, { waitUntil: "domcontentloaded" });
    ok("without 3D, a simple map shows the alerts as buttons", await until(() => document.querySelectorAll(".flat button").length > 3));
    if (shots) { await wait(300); await page.screenshot({ path: `${shots}/map-simple-phone.png` }); }
  },
  async response() {
    if (!practice) return bad("this job approves and reports things, so it runs only on practice.py");
    await open(1440, 900);
    await page.goto(`${url}/#/overview`, { waitUntil: "domcontentloaded" });
    await settled();
    const posts = [];
    page.on("request", (r) => { if (r.method() === "POST") posts.push(r.url().replace(url, "")); if (!r.url().startsWith(url) && !r.url().startsWith("data:")) posts.push(`OUTSIDE ${r.url()}`); });
    await go("response");
    await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => /New incident report/.test(b.innerText)).click());
    await tap("#r-next");
    ok("a report needs a description", await page.$eval("#r-text", (e) => e.getAttribute("aria-invalid") === "true"));
    await page.type("#r-text", "Practice report. Water is on the road near the bus stand.");
    await tap("#r-next"); await wait(100);
    await page.type("#r-place", "Chennai, Tamil Nadu");
    await look("report-where");
    await tap("#r-next"); await wait(100);
    await page.type("#r-who", "Test Officer");
    await tap("#r-next"); await wait(100);
    ok("the last step says it calls nobody and names Groq", /tells no responder/.test(await text("dialog.report")) && /Groq/.test(await text("dialog.report")));
    await look("report-check");
    await tap("#r-next");
    ok("the steps show while they run", await until(() => document.querySelector(".steps .running, .steps .done")));
    ok("a draft arrives for review", await until(() => document.querySelector("#approve")) || await until(() => document.querySelector("#approve")) || await until(() => document.querySelector("#approve")));
    const states = await page.evaluate(async () => [...(await import("/web/js/store.js")).state.runs.values()].at(-1).steps);
    ok("each step has real times", Object.values(states).every((s) => s.started_at && s.ended_at), JSON.stringify(states).slice(0, 200));
    await look("review");
    await tap("#approve");
    ok("approval needs a name", !(await count("dialog[open]")));
    await page.type("#reviewer", "Test Officer");
    await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => /Edit draft/.test(b.innerText)).click());
    await wait(200);
    const area = await page.$("textarea[id*=sms], .stage textarea, #stage-4 textarea");
    if (area) { await area.click({ clickCount: 3 }); await page.keyboard.type("Edited by a person. Follow official instructions. 1078"); } else bad("no box to edit the SMS");
    await tap("#approve"); await wait(300);
    ok("approval says that it sends nothing", /does not send/.test(await text("dialog[open]")));
    await page.evaluate(() => [...document.querySelectorAll("dialog[open] button")].find((b) => /Approve/.test(b.innerText)).click());
    ok("the decision, reviewer and edit are kept", await until(() => /Test Officer/.test(document.querySelector(".verdict")?.innerText ?? "") && /Not sent/.test(document.querySelector(".verdict").innerText)));
    await look("approved");
    const waiting = await page.evaluate(async () => (await (await fetch("/incidents?limit=300")).json()).incidents.find((i) => i.requires_human_review && !i.review_status)?.id);
    await go(`response?id=${encodeURIComponent(waiting)}`);
    await until(() => document.querySelector("#reject"));
    await page.$eval("#reviewer", (e) => { if (!e.value) { e.value = "Test Officer"; e.dispatchEvent(new Event("input")); } });
    await tap("#reject"); await wait(150);
    ok("a rejection needs a reason", !(await count("dialog[open]")));
    await page.type("#review-notes", "Practice reason");
    await tap("#reject"); await wait(300);
    await page.evaluate(() => [...document.querySelectorAll("dialog[open] button")].find((b) => /Reject/.test(b.innerText)).click());
    ok("a rejection is kept with its reason", await until(() => /Practice reason/.test(document.querySelector(".verdict.no")?.innerText ?? "")));
    await go("activity");
    ok("both decisions are in the history", /approved/.test(await text("#in")) && /rejected/.test(await text("#in")));
    await go("assistant");
    await look("assistant-after-run");
    ok("nothing was posted except report, analysis and review", posts.every((p) => /^\/(reports|incidents\/[^/]+\/(analyse|review))$/.test(p)), posts.filter((p) => !/^\/(reports|incidents)/.test(p)).join(" "));
  },
  async fails() {
    await open(1366, 768);
    await page.goto(`${url}/#/overview`, { waitUntil: "domcontentloaded" });
    await settled();
    const id = await page.evaluate(async () => (await (await fetch("/incidents?limit=300")).json()).incidents.find((i) => /avalanche/i.test(i.title) && !i.review_status && !i.summary)?.id);
    await go(`response?id=${encodeURIComponent(id)}`);
    await until(() => document.querySelector("#analyse"));
    await tap("#analyse");
    if (await until(() => document.querySelector("dialog[open]"))) await page.evaluate(() => [...document.querySelectorAll("dialog[open] button")].at(-1).click());
    const over = () => until(async () => [...(await import("/web/js/store.js")).state.runs.values()].at(-1)?.state === "done");
    await over() || await over();
    ok("the failed step is marked, and only that one", await page.evaluate(async () => Object.values([...(await import("/web/js/store.js")).state.runs.values()].at(-1).steps).filter((x) => x.state === "degraded").length === 1));
    ok("its result is labelled as a baseline, not as AI", await until(() => /Standard baseline/.test(document.querySelector("#in").innerText) && /AI was unavailable/.test(document.querySelector("#in").innerText)));
    ok("a person must still decide", (await count("#approve")) === 1);
    await look("failed");
  },
  async nokey() {
    await open(1366, 768);
    await page.goto(`${url}/#/assistant`, { waitUntil: "domcontentloaded" });
    await settled();
    await wait(800);
    ok("AI Assistant says that a key is missing", /key/i.test(await text("#in")));
    await look("assistant");
    await go("alerts");
    ok("alerts work without a key", (await count("button.alert")) > 5);
    await go("settings");
    await look("settings");
  },
  async down() {
    await open(1366, 768);
    await page.goto(`${url}/#/sources`, { waitUntil: "domcontentloaded" });
    await settled();
    await wait(800);
    ok("the source that stopped is named with its last good time", /Not reachable|Failed|not answer/i.test(await text("#in")));
    await look("sources");
    await go("overview");
    ok("other alerts are still shown", /GDACS|source/i.test(await text("#page")) && (await count("#in button")) > 3);
    await look("overview");
  },
  /** The numbers and verdicts on the screens, compared with the server's own data. */
  async truth() {
    await open(1366, 768);
    await page.setBypassServiceWorker(true);
    await page.goto(`${url}/#/overview`, { waitUntil: "domcontentloaded" });
    await settled();
    await until(() => !/Checking the available/.test(document.querySelector(".focus").innerText));
    const now = Date.now(), feed = (await (await fetch(`${url}/feed`)).json()).incidents, at = (t) => +new Date(t);
    const live = feed.filter((i) => !i.expires || at(i.expires) > now), india = live.filter((i) => (i.country_code === "IN" && i.source !== "manual") || (i.source === "manual" && i.review_status !== "REJECTED"));
    const active = india.filter((i) => at(i.timestamp) <= now + 60000), later = india.length - active.length;
    const tiles = () => page.$$eval(".metrics b", (e) => e.map((x) => x.textContent)), n = (x) => new Intl.NumberFormat("en-IN").format(x);
    ok("Overview counts match the server", (await tiles()).slice(0, 2).join() === `${n(active.length)},${n(later)}`, `${await tiles()} for ${active.length},${later}`);
    await go("alerts");
    const tabs = () => page.$$eval(".tabs b", (e) => e.map((x) => x.textContent));
    ok("Live Alerts counts match Overview", (await tabs()).slice(0, 2).join() === `${n(active.length)},${n(later)}`, `${await tabs()}`);
    const levels = await page.$$eval(".levels button", (e) => e.map((b) => [b.dataset.value, b.querySelector("b").textContent]));
    ok("each level's count is right", levels.every(([k, v]) => v === n(active.filter((i) => i.severity === k).length)), JSON.stringify(levels));
    const rows = await page.$$eval("button.alert", (e) => e.map((b) => [b.dataset.id, b.closest("tr").querySelector("td:nth-child(3)").innerText.split("\n")[0]]));
    const named = Object.fromEntries(feed.map((i) => [i.id, i]));
    ok("each row names its own agency", rows.length > 5 && rows.every(([id, who]) => { const i = named[id]; return !i.sender || who === i.sender.replaceAll("-", " "); }));
    await go("alerts?place=Dehradun&country=");
    const near = (await (await fetch(`${url}/near?lat=30.32&lon=78.03`)).json()).incidents.filter((r) => r.inside).map((r) => r.id).filter((id) => active.some((i) => i.id === id));
    ok("a place's link lists only what may cover it", near.length > 0 && (await page.$$eval("button.alert", (e) => e.map((b) => b.dataset.id))).sort().join() === near.sort().join());
    await go("analytics");
    await page.evaluate(() => [...document.querySelectorAll("[data-value=now]")][0].click());
    await settled();
    ok("Analytics counts only alerts in force as in force", await until((t) => document.querySelector(".donut-art b")?.textContent === t, n(active.filter((i) => i.source !== "manual").length)), await text(".donut-art"));
    await page.evaluate(() => [...document.querySelectorAll(".seg button")].find((b) => b.textContent.trim() === "%").click());
    ok("levels can be shown as shares", (await page.$$eval(".donut-key b", (e) => e.map((x) => parseInt(x.textContent)))).reduce((a, b) => a + b, 0) >= 97 && /%/.test(await text(".donut-key")), await text(".donut-key"));
    // On a phone the newest hour must be on the screen, not hidden at the right.
    await page.setViewport({ width: 390, height: 844 });
    await go("sources");
    ok("the newest hour of each source shows on a phone", await until(() => { const e = [...document.querySelectorAll(".cells i:last-child")]; return e.length > 4 && e.every((x) => { const b = x.getBoundingClientRect(); return b.width >= 3 && b.right <= innerWidth && !x.classList.contains("none"); }); }));
    await page.setViewport({ width: 1366, height: 768 });
    // Time passes without new data.
    await go("overview");
    const left = await page.evaluate(async (ids) => { const { state, emit } = await import("/web/js/store.js"); for (const i of state.incidents) if (i.id === ids) i.expires = new Date(Date.now() - 1000).toISOString(); emit("offline", false); return document.querySelector(".metrics b").textContent; }, active[0].id);
    ok("an alert that runs out stops counting as active", left === n(active.length - 1), left);
    // A match for an alert that is not in the list yet, and old data, are both "not known".
    const verdict = await page.evaluate(async () => {
      const { state } = await import("/web/js/store.js"), { assess, places, checkPlaces } = await import("/web/js/places.js"), out = [];
      const p = places()[0], all = state.byId, sys = state.system;
      await checkPlaces();
      state.byId = new Map(); out.push(assess(p).kind); state.byId = all;
      state.system = null; out.push(assess(p).inside.length ? "covered" : assess(p).kind); state.system = sys;
      const far = { ...p, lat: 11.0, lon: 77.0 }; localStorage.setItem("adms.watches", JSON.stringify([p, far]));
      await checkPlaces(); out.push(assess(far).kind);
      state.system = { ...sys, sources: sys.sources.map((s) => ({ ...s, last_success: new Date(Date.now() - 36e5).toISOString() })) }; out.push(assess(far).kind); state.system = sys;
      return out;
    });
    ok("a guess is never shown as \"none found\"", verdict[0] === "unknown" && verdict[3] === "unknown" && verdict[2] === "none", verdict.join());
    // The drafts cannot be loaded: that is not the same as never analysed.
    const done = (await (await fetch(`${url}/incidents?limit=1`)).json()).incidents[0];
    if (done) {
      quiet = true;
      const fail = (r) => (new RegExp(`/incidents/${done.id}$`).test(r.url()) ? r.respond({ status: 500, body: "{}" }) : r.continue());
      await page.setRequestInterception(true); page.on("request", fail);
      await go(`response?id=${done.id}`);
      ok("unreadable drafts are not called \"not analysed\"", await until(() => /could not be loaded/.test(document.querySelector(".work").innerText)) && !(await count("#analyse")));
      page.off("request", fail); await page.setRequestInterception(false);
      quiet = false;
    }
  },
  /** No source has ever answered (practice.py --blank): nothing may read as "no alerts". */
  async blank() {
    await open(1366, 768);
    await page.goto(`${url}/#/overview`, { waitUntil: "domcontentloaded" });
    await settled();
    await until(() => /Not known/.test(document.querySelector("#in").innerText));
    ok("the tiles show a dash, not zero", (await page.$$eval(".metrics b", (e) => e.map((x) => x.textContent))).slice(0, 2).join() === "–,–");
    for (const [view, sel] of [["overview", ".o-worst"], ["alerts", ".alert-list"], ["map", "#map-body"], ["analytics", ".charts"]]) { await go(view); await wait(300); ok(`${view} says it is not known`, /not known/i.test(await text(sel)), (await text(sel)).slice(0, 120)); await look(view); }
    await go("places");
    ok("a place is not called unmatched", !/No matching warning/.test(await text(".place-grid")) && /cannot be determined/.test(await text(".place-grid")), (await text(".place-grid")).slice(0, 200));
    ok("a banner names the sources", /did not answer|No source/.test(await text("#banners")));
  },
  async choices() {
    const context = await open(1366, 768, { watches: null });
    await context.overridePermissions(url, []);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await until(() => document.querySelector(".place-form input"));
    await page.evaluate(() => { navigator.geolocation.getCurrentPosition = (_, no) => no({ code: 1, PERMISSION_DENIED: 1 }); [...document.querySelectorAll("button")].find((b) => /location/i.test(b.innerText))?.click(); });
    ok("with location refused, it says to type a town", await until(() => /location is not available. Type a place name/i.test(document.body.innerText)));
    await context.close();
    await open(1366, 768);
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await page.goto(`${url}/#/places`, { waitUntil: "domcontentloaded" });
    await settled();
    await wait(600);
    ok("two places are compared", /Dehradun/.test(await text(".wide-table")) && /Bengaluru/.test(await text(".wide-table")));
    ok("a place with no match is not called safe", !UNSAFE.test(await text("#in")));
    await go("overview");
    const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.effect.getComputedTiming().duration > 20 && a.playState === "running").length);
    ok("nothing moves when animation is turned off", moving === 0, String(moving));
  },
  async speed() {
    // One visit first, so that starting Chrome itself is not counted.
    const first = await open(1366, 768);
    await page.goto(`${url}/#/about`, { waitUntil: "load" });
    await settled();
    await first.close();
    for (const [path, name] of [["/#/overview", "Overview"], ["/#/alerts", "Live Alerts"], ["/#/map", "Disaster Map, simple"], ["/site/", "Website"]]) {
      const context = await open(1366, 768);
      await page.evaluateOnNewDocument(() => {
        window.seen = { lcp: 0, cls: 0, inp: 0 };
        new PerformanceObserver((l) => { for (const e of l.getEntries()) { seen.lcp = e.startTime; seen.what = `${e.element?.tagName ?? "?"}.${e.element?.className?.baseVal ?? e.element?.className ?? ""} ${(e.element?.innerText ?? e.url ?? "").slice(0, 50)}`; } }).observe({ type: "largest-contentful-paint", buffered: true });
        new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) seen.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
        new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.interactionId) seen.inp = Math.max(seen.inp, e.duration); }).observe({ type: "event", buffered: true, durationThreshold: 16 });
      });
      await page.goto(`${url}${path}`, { waitUntil: "load" });
      await until(() => window.seen.lcp > 0);
      await wait(3500);
      const m = await page.evaluate(() => ({ ...seen }));
      const box = await page.evaluate(() => { const b = [...document.querySelectorAll("#in .seg button, #in .tabs button, #in .levels button, .kinds button")].find((e) => e.getBoundingClientRect().width); if (!b) return null; b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
      if (box) { await wait(700); await page.mouse.click(...box); await wait(700); m.inp = await page.evaluate(() => seen.inp); }
      console.log(`  ${name}: largest content ${Math.round(m.lcp)} ms (${m.what}), layout shift ${m.cls.toFixed(3)}, answer to a click ${m.inp ? `${Math.round(m.inp)} ms` : "too short to record, or not measured"}`);
      ok(`${name} is within the limits`, m.lcp > 0 && m.lcp < 2500 && m.cls < 0.1 && m.inp < 200, JSON.stringify(m));
      await context.close();
    }
  },
  async site() {
    for (const [w, h, name] of [[1440, 900, "desktop"], [390, 844, "phone"], [320, 568, "small"], [820, 1180, "tablet"], [1024, 700, "small laptop"], [1920, 1080, "large"], [844, 390, "phone on its side"]].filter((_, n) => (job === "site" ? n < 3 : n > 2))) {
      const context = await open(w, h, { simple: false });
      await page.goto(`${url}/site/`, { waitUntil: "domcontentloaded" });
      ok(`${name}: the main heading is there before the globe`, await until(() => document.querySelector("h1")?.innerText.length > 10));
      await wait(2500);
      await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 700) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } scrollTo(0, 0); });
      await look(name);
      await context.close();
    }
  },
  /** What the website does when it is used, and what is left of it without scripts, WebGL or movement. */
  sitesizes() { return JOBS.site(); },
  async siteuse() {
    const at = async (q) => { await page.evaluate((q) => { const e = document.querySelector(q), r = e.getBoundingClientRect(); scrollTo({ top: scrollY + (e.matches(".chapter") ? r.bottom - innerHeight : r.top - 90), behavior: "instant" }); }, q); await wait(300); };
    const visit = async (w, h) => { const c = await open(w, h, { simple: false }); await page.goto(`${url}/site/`, { waitUntil: "load" }); await until(() => document.querySelector("#kinds button")); return c; };
    let context = await visit(1366, 800);
    ok("the Earth is drawn", await until(() => document.querySelector("#sky.drawn")));
    for (const [name, kind] of [["india", null], ["himalaya", "Avalanche"], ["quakes", "arthquake"]]) {
      await at(`[data-at=${name}]`);
      ok(`${name}: the chapter shows its own alerts`, await until((n, k) => { const on = [...document.querySelectorAll(".pins button.on")]; return document.querySelector("#sky").dataset.at === n && on.length > 2 && (!k || on.every((b) => b.ariaLabel.includes(k))); }, name, kind));
    }
    await at("[data-at=himalaya]");
    ok("the agencies' areas are drawn", await until(() => document.querySelector("#outlines.on path")?.getAttribute("d").length > 20));
    await until(() => document.querySelector(".pins button.on"));
    await page.$eval(".pins button.on", (b) => b.click());
    ok("a marker opens a dated card", await until(() => /28 December 2026/.test(document.querySelector("#earth-card").innerText) && !document.querySelector("#earth-card").hidden));
    ok("one marker at most is in the Tab order", await page.evaluate(() => document.querySelectorAll('.pins button[tabindex="0"]').length === 1));
    await at("#flow-part");
    await page.$eval("[data-level=critical]", (b) => b.click());
    ok("a level can be followed in the diagram", await until(() => /^\d+ of \d+$/.test(document.querySelector(".port b").innerText)));
    await page.$eval("[data-region=ALL]", (b) => b.click());
    ok("the diagram counts all 165 alerts", await until(() => document.querySelector(".flow-in>b").innerText === "165"));
    await page.$eval("[data-kind=storm]", (b) => b.click());
    ok("severe weather offers its five kinds", await until(() => document.querySelectorAll("#answer .seg button").length === 5 && document.querySelectorAll("#answer .do li").length > 3));
    await page.focus("#wipe"); await page.keyboard.press("Home");
    ok("the boundary comparison works from the keyboard", await until(() => document.querySelector("#wipe-left").getAttribute("width") === "0"));
    await at("#steps li:nth-child(5)");
    ok("the frame follows the steps", await until(() => document.querySelectorAll("#frame img.on").length === 1));
    await context.close();

    context = await visit(390, 844);
    await page.click("#menu summary"); await page.click('#menu a[href="#limits"]');
    ok("phone: the menu goes to a part and closes", await until(() => !document.querySelector("#menu").open && Math.abs(document.querySelector("#limits").getBoundingClientRect().top - 88) < 60));
    await context.close();

    for (const [name, before] of [["no scripts", (p) => p.setJavaScriptEnabled(false)], ["no WebGL", (p) => p.evaluateOnNewDocument(() => { const o = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(t) ? null : o.call(this, t, ...a); }; })],
      ["no record", async (p) => { await p.setRequestInterception(true); p.on("request", (r) => (/snapshot/.test(r.url()) ? r.abort() : r.continue())); }], ["less movement", (p) => p.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }])]]) {
      quiet = name === "no record";
      context = await open(1366, 800, { simple: false });
      await before(page);
      await page.goto(`${url}/site/`, { waitUntil: "load" });
      await wait(1500);
      const r = await page.evaluate(() => { const seen = (q) => [...document.querySelectorAll(q)].some((e) => e.getBoundingClientRect().height > 10 && getComputedStyle(e).visibility !== "hidden"); return { still: seen("#still"), canvas: seen("#globe"), table: seen("#flow-table table"), flow: seen("#flow .port"), advice: seen("#answer li, #advice-list summary"), steps: seen(".steps img, #frame img.on"), area: seen("#area-map .solid") && seen("#area-map .guess"), get: seen("#get .how"), pins: document.querySelectorAll(".pins button.on").length }; });
      ok(`${name}: everything can still be read`, (r.still || r.canvas) && (r.table || r.flow) && r.advice && r.steps && r.area && r.get, JSON.stringify(r));
      if (name === "no WebGL") ok("no WebGL: the still Earth keeps its markers", r.still && !r.canvas && r.pins > 2, JSON.stringify(r));
      await context.close();
      quiet = false;
    }
  },
};

for (job of jobs.split(",")) {
  if (!JOBS[job]) throw new Error(`No job named ${job}. Choose from: ${Object.keys(JOBS).join(" ")}`);
  const before = problems.length, start = Date.now();
  browser = await puppeteer.launch({ executablePath: chrome, headless: true, protocolTimeout: 30000, args: job === "speed" ? [] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const stop = () => { try { if (process.platform === "win32") execSync(`taskkill /PID ${browser.process().pid} /T /F`, { stdio: "ignore" }); else browser.process().kill(); } catch { /* already closed */ } };
  const limit = setTimeout(() => { bad("stopped after 100 s"); report(); stop(); process.exit(1); }, 100000);
  await JOBS[job]().catch((e) => bad(`stopped: ${e.message.slice(0, 200)}`));
  clearTimeout(limit);
  await Promise.race([browser.close().catch(() => {}), wait(4000)]);
  stop();
  console.log(`${job}: ${problems.length - before} problems, ${passed.filter((p) => p.startsWith(job)).length} steps passed, ${Math.round((Date.now() - start) / 1000)} s`);
}
function report() { console.log(problems.length ? problems.join("\n") : "No problems found."); }
report();
process.exit(problems.length ? 1 : 0);
