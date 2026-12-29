// Opens every page again and again and measures what stays in memory, against practice.py:
//   node scripts/ui_check/leak.mjs [http://localhost:8347] [rounds]
// The first rounds fill caches. After that, memory, page elements and listeners should stay level.
import puppeteer from "puppeteer-core";
const [url = "http://localhost:8347", rounds = "7"] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, protocolTimeout: 60000, args: ["--js-flags=--expose-gc"] });
const page = await browser.newPage(), errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
page.on("console", (m) => /context|webgl/i.test(m.text()) && errors.push(m.text().slice(0, 200)));
await page.setViewport({ width: 1280, height: 800 });
await page.evaluateOnNewDocument(() => localStorage.setItem("adms.welcomed", "true"));
await page.goto(`${url}/#/overview`, { waitUntil: "domcontentloaded" });
await page.waitForSelector(".metrics b");
const cdp = await page.createCDPSession(), found = [];
await cdp.send("Performance.enable");
for (let n = 1; n <= +rounds; n++) {
  for (const view of ["map", "alerts", "places", "analytics", "safety", "response", "assistant", "activity", "sources", "settings", "about", "overview"]) {
    await page.evaluate((v) => { location.hash = `#/${v}`; }, view);
    await wait(view === "map" || view === "overview" ? 900 : 300);
    if (view === "alerts") { await page.evaluate(() => document.querySelector("button.alert")?.click()); await wait(250); await page.keyboard.press("Escape"); }
  }
  await page.evaluate(() => globalThis.gc?.());
  const { metrics } = await cdp.send("Performance.getMetrics"), get = (k) => metrics.find((m) => m.name === k).value;
  found.push({ round: n, "heap MB": +(get("JSHeapUsedSize") / 1048576).toFixed(1), elements: get("Nodes"), listeners: get("JSEventListeners"), canvases: await page.evaluate(() => document.querySelectorAll("canvas").length) });
}
console.table(found);
const a = found[2], b = found.at(-1), grew = (k, by) => (b[k] - a[k]) / (b.round - a.round) > by;
const bad = [grew("heap MB", 1.5) && "memory", grew("elements", 400) && "page elements", grew("listeners", 40) && "listeners", b.canvases > a.canvases && "canvases"].filter(Boolean);
console.log(errors.length ? `Page errors: ${errors.join(" | ")}` : "No page errors.");
console.log(bad.length ? `Keeps growing: ${bad.join(", ")}.` : "Nothing keeps growing.");
browser.process().kill();
process.exit(bad.length || errors.length ? 1 : 0);
