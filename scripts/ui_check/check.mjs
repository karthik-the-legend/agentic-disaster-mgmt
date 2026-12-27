// Opens the running app in Chrome, walks every page in light, dark, tablet and
// phone sizes, uses the filters, search, places, map and offline mode, and fails
// on script errors, sideways scrolling, unsafe wording or axe-core findings.
//   npm run check [-- http://localhost:8000 [folder for screenshots] [light|dark|tablet|phone]]
// It only looks: it never analyses, reports or approves anything.
import fs from "node:fs";
import puppeteer from "puppeteer-core";

const [url = "http://localhost:8000", shots, only] = process.argv.slice(2);
const chrome = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => p && fs.existsSync(p));
if (!chrome) throw new Error("Chrome was not found. Set CHROME_PATH.");
const axe = fs.readFileSync(new URL("node_modules/axe-core/axe.min.js", import.meta.url), "utf8");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = new Set();
const site = `${url}/site/`;
const about = await fetch(`${url}/api`).then((r) => r.json()).catch(() => ({}));
if (about.name !== "ADMS API") throw new Error(`${url} is not ADMS. Start the app first, or pass its address.`);

const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const SCREENS = [["light", 1440, 860, "light"], ["dark", 1440, 860, "dark"], ["tablet", 820, 1100, "light"], ["phone", 390, 844, "dark"]];

const PAGES = ["overview", "alerts", "map", "places", "analytics", "safety", "response", "assistant", "activity", "sources", "settings", "about"];
const UNSAFE = /\b(you are safe|area is safe|no danger here|all clear)\b/i;

async function run([name, width, height, scheme]) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const phone = width < 800;
  let offline = false;
  const bad = (text) => problems.add(`${name}: ${text}`);
  page.on("pageerror", (e) => bad(String(e.stack ?? e).slice(0, 300)));
  page.on("console", (m) => { if (!offline && (m.type() === "error" || (m.type() === "warn" && !/GL Driver/.test(m.text())))) bad(`console: ${m.text().slice(0, 200)}`); });
  page.on("response", (r) => { if (r.status() >= 400) bad(`${r.status()} ${r.url()}`); });
  await page.setViewport({ width, height, isMobile: phone, hasTouch: phone });
  await page.evaluateOnNewDocument((t) => localStorage.setItem("adms.theme", t), scheme);

  const look = async (view) => {
    await wait(500);
    const over = await page.evaluate(() => { const p = document.querySelector("#page"); return Math.max(document.documentElement.scrollWidth - innerWidth, p ? p.scrollWidth - p.clientWidth : 0); });
    if (over > 0) bad(`${view} scrolls sideways by ${over}px`);
    const words = await page.evaluate(() => document.body.innerText);
    if (UNSAFE.test(words)) bad(`${view} says "${words.match(UNSAFE)[0]}"`);
    await page.evaluate(axe);
    const found = await page.evaluate(() => axe.run({ exclude: [".maplibregl-map"] }, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"] })
      .then((r) => r.violations.map((v) => `${v.id} (${v.impact}): ${v.help} | ${v.nodes.slice(0, 3).map((n) => `${n.target} ${n.any[0]?.message ?? ""}`).join(" ; ")}`)));
    for (const f of found) bad(`${view}: ${f}`);
    if (shots) await page.screenshot({ path: `${shots}/${name}-${view}.png` });
  };
  const go = async (route) => { await page.evaluate((r) => { location.hash = `#/${r}`; }, route); await wait(900); };
  const count = (s) => page.$$eval(s, (e) => e.length);

  await page.goto(`${url}/#/overview`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.querySelector(".figure")?.textContent.match(/\d/), { timeout: 20000 });
  await look("first-visit");

  // The panel that lists every page.
  await page.click(width <= 860 ? "#quick button" : "#menu");
  await wait(400);
  if ((await count("#side a[data-view]")) !== PAGES.length || !(await page.$eval("#side", (e) => e.contains(document.activeElement)))) bad("the panel of all pages did not open");
  await look("panel");
  await page.keyboard.press("Escape");
  if (!(await page.$eval("html", (e) => e.hasAttribute("data-folded")))) bad("Escape does not close the panel of all pages");

  // Add a place by searching, as a person would.
  await go("places");
  await page.type(".place-form input", "Jammu");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("adms.watches") ?? "[]").length === 1, { timeout: 15000 }).catch(() => bad("searching for a town did not add it"));

  for (const view of PAGES) {
    await go(view);
    if (!(await page.$("#page h1"))) bad(`${view} has no heading`);
    await look(view);
  }
  await go("safety?hazard=avalanche");
  await look("advice");

  // Filters and search must agree with the data.
  await go("alerts");
  const india = await page.evaluate(async () => (await (await fetch("/feed")).json()).incidents.filter((i) => i.country_code === "IN").length);
  if (india) {
    await page.type("#f-text", "zzzz-nothing");
    await wait(500);
    if (await count(".alert")) bad("a search that matches nothing still shows alerts");
    await page.$eval("#f-text", (e) => { e.value = ""; e.dispatchEvent(new Event("input", { bubbles: true })); });
    await wait(500);
    const first = await page.$(".alert button, .alert a, button.alert, a.alert");
    if (first) {
      await first.evaluate((e) => e.click());
      await page.waitForFunction(() => /Original message/.test(document.querySelector("#drawer, .drawer")?.innerText ?? ""), { timeout: 15000 }).catch(() => bad("an alert opened without its original message"));
      await look("alert");
    } else bad("no alert could be opened");
  }

  if (scheme === "dark" && !phone) { // the website has one theme
    await page.goto(site, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".flow-in", { timeout: 20000 });
    await look("site");
  }
  if (phone) {
    await page.goto(site, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".flow-in", { timeout: 20000 });
    await look("site");
    await page.goto(`${url}/#/overview`, { waitUntil: "domcontentloaded" });
    await wait(2500);
  }

  if (name === "light") { // the saved copy must open and must say that it is old
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload({ waitUntil: "domcontentloaded" });
    await wait(2500);
    offline = true;
    await page.setOfflineMode(true);
    for (const t of context.targets().filter((x) => x.type() === "service_worker")) { // the worker has its own network
      const c = await t.createCDPSession();
      await c.send("Network.enable");
      await c.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    }
    await page.reload({ waitUntil: "domcontentloaded" }).catch(() => bad("does not open offline"));
    await page.waitForFunction(() => /STALE DATA|OFFLINE/i.test(document.querySelector("#banners")?.innerText ?? ""), { timeout: 15000 }).catch(() => bad("offline, nothing says the data is old"));
    if (await page.$eval("#refresh", (e) => !e.disabled)) bad("the refresh button works offline");
    await look("offline");
  }
  await context.close();
}

try {
  for (const screen of SCREENS.filter(([n]) => !only || only.split(",").includes(n))) {
    const before = problems.size, start = Date.now();
    await run(screen).catch((e) => problems.add(`${screen[0]}: stopped: ${e.message}`));
    console.log(`${screen[0]}: ${problems.size - before} problems, ${Math.round((Date.now() - start) / 1000)} s`);
  }
} finally {
  await browser.close();
}
console.log(problems.size ? [...problems].join("\n") : "No problems found.");
process.exitCode = problems.size ? 1 : 0;
