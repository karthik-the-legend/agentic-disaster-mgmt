// Opens the running app in Chrome, walks every view in light, dark and phone
// sizes, and fails on script errors, sideways scrolling or axe-core findings.
//   npm run check [-- http://localhost:8000 [folder for screenshots] [light|dark|phone|phone-dark]]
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
const about = await fetch(`${url}/api`).then((r) => r.json()).catch(() => ({}));
if (about.name !== "ADMS API") throw new Error(`${url} is not ADMS. Start the app first, or pass its address.`);

const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const SCREENS = [["light", 1440, 860, "light"], ["dark", 1440, 860, "dark"], ["phone", 390, 844, "light"], ["phone-dark", 390, 844, "dark"]];

async function run([name, width, height, scheme]) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const phone = width < 800;
  page.on("pageerror", (e) => problems.add(`${name}: ${String(e.stack ?? e).slice(0, 300)}`));
  page.on("console", (m) => { if (m.type() === "error" || (m.type() === "warn" && !/GL Driver/.test(m.text()))) problems.add(`${name}: console: ${m.text().slice(0, 200)}`); });
  page.on("response", (r) => { if (r.status() >= 400) problems.add(`${name}: ${r.status()} ${r.url()}`); });
  await page.setViewport({ width, height, isMobile: phone, hasTouch: phone });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".item", { timeout: 20000 });

  const look = async (view) => {
    await wait(700);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (over > 0) problems.add(`${name}/${view}: scrolls sideways by ${over}px`);
    await page.evaluate(axe);
    const found = await page.evaluate(() => axe.run({ exclude: [".maplibregl-map"] }, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"] })
      .then((r) => r.violations.map((v) => `${v.id} (${v.impact}): ${v.help} | ${v.nodes.slice(0, 3).map((n) => `${n.target} ${n.any[0]?.message ?? ""}`).join(" ; ")}`)));
    for (const f of found) problems.add(`${name}/${view}: ${f}`);
    if (shots) await page.screenshot({ path: `${shots}/${name}-${view}.png` });
  };
  const click = (s) => page.evaluate((q) => document.querySelector(q).click(), s);

  await look("first-visit");
  // The place whose alert is worst right now, so the coloured card is covered.
  const place = await page.evaluate(async () => {
    const i = (await (await fetch("/feed")).json()).incidents.find((x) => x.country_code === "IN" && x.lat !== null);
    if (i) localStorage.setItem("adms.watches", JSON.stringify([{ name: "Test place", lat: i.lat, lon: i.lon, km: 100, min: "medium" }]));
    return i?.title;
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(".item", { timeout: 30000 });
  if (place) await page.waitForSelector(".area.on", { timeout: 20000 }).catch(() => problems.add(`${name}: a place at the centre of "${place}" was not shown as covered`));
  await look("alerts");
  await click(".item");
  await page.waitForSelector(".facts", { timeout: 20000 });
  await wait(1500);
  await look("alert");
  await page.evaluate(() => document.querySelector(".do").scrollIntoView());
  await look("advice");
  await click("#view-response");
  await look("response");
  if (phone) {
    await click("#view-alert"); await click("#show-map"); await wait(1500); await look("on-map");
    await click("#back-to-alert");
  }
  for (const tab of ["watch", "review", "system"]) { await click(`[data-go=${tab}]`); await look(tab); }
  await click("#report");
  await look("report");
  await context.close();
}

try {
  for (const screen of SCREENS.filter(([n]) => !only || n === only)) {
    const before = problems.size, start = Date.now();
    await run(screen).catch((e) => problems.add(`${screen[0]}: stopped: ${e.message}`));
    console.log(`${screen[0]}: ${problems.size - before} problems, ${Math.round((Date.now() - start) / 1000)} s`);
  }
} finally {
  await browser.close();
}
console.log(problems.size ? [...problems].join("\n") : "No problems found.");
process.exitCode = problems.size ? 1 : 0;
