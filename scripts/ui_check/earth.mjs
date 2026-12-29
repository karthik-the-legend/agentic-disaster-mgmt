// Checks the globe itself in a real browser, against practice.py (never the live app):
//   node scripts/ui_check/earth.mjs [http://localhost:8347] [place|line|show|fail]
// place: shapes lie at their true coordinates. line: the 180° line, and groups. show: what is shown for each
// kind of alert. fail: lost tiles, lost map service, no graphics, no alerts.
import puppeteer from "puppeteer-core";
const [URL_ = "http://localhost:8347", part = "place"] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, protocolTimeout: 60000, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
let bad = 0;
const ok = (what, yes, more = "") => { if (!yes) bad++; console.log(yes ? "ok  " : "FAIL", what, more); };

async function open({ stored = {}, on, size = [1280, 760] } = {}) {
  const context = await browser.createBrowserContext(), page = await context.newPage(), errors = [];
  await page.setViewport({ width: size[0], height: size[1], isMobile: size[0] < 700, hasTouch: size[0] < 700 });
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 160)));
  if (on) { await page.setRequestInterception(true); page.on("request", async (r) => { if (!(await on(r))) r.continue(); }); }
  await page.evaluateOnNewDocument((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(`adms.${k}`, JSON.stringify(v)); }, { theme: "light", welcomed: true, region: "ALL", reduceMotion: true, ...stored });
  await page.goto(`${URL_}/#/map`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(stored.noWebgl ? ".flat" : ".maplibregl-canvas", { timeout: 30000 });
  await page.waitForFunction(() => /alerts shown|\d alerts?/.test(document.querySelector(".map-body")?.textContent ?? ""), { timeout: 20000 });
  page.quiet = () => page.evaluate(async () => { const m = (await import("/web/js/map.js")).inspect(); if (!m) return; for (let i = 0; i < 60 && !m.loaded(); i++) await new Promise((r) => setTimeout(r, 200)); m.triggerRepaint(); await new Promise((r) => setTimeout(r, 250)); });
  page.press = (text) => page.evaluate((t) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === t); b?.click(); return !!b; }, text);
  page.text = (css) => page.$eval(css, (e) => (e.hidden ? "" : e.textContent)).catch(() => "");
  page.done = async (name) => { ok(`${name}: no page errors`, !errors.length, errors.join(" | ")); await context.close(); };
  await page.quiet();
  return page;
}

if (part === "place") {
  const p = await open();
  const order = await p.evaluate(async () => {
    const { boxOf, unwrap } = await import("/web/js/geo.js"), [feed, zones] = await Promise.all(["/feed", "/zones"].map((u) => fetch(u).then((r) => r.json())));
    const by = new Map(feed.incidents.map((i) => [i.id, i])), off = [];
    for (const z of zones.features) { const [w, s, e, n] = boxOf([unwrap(z.geometry)]), i = by.get(z.properties.id); if (i.lon < w - 0.05 || i.lon > e + 0.05 || i.lat < s - 0.05 || i.lat > n + 0.05) off.push(i.title); }
    const india = feed.incidents.filter((i) => i.country_code === "IN" && i.lat != null && !(i.lat > 6 && i.lat < 38 && i.lon > 68 && i.lon < 98));
    return { all: zones.features.length, off, india: india.length };
  });
  ok("longitude and latitude in the right order", !order.off.length && !order.india, `${order.all} areas around their own alert ${order.off.slice(0, 3)}`);

  for (const mode of ["3d", "2d"]) {
    const at = await p.evaluate(async (kind) => {
      const M = await import("/web/js/map.js"), m = M.inspect(), d = await fetch("/web/demo.json").then((r) => r.json()), out = [];
      M.setMode(kind);
      const zone = d.zones.find((z) => z.properties.id === d.example.id), [lon, lat] = [74.8248, 33.2343];
      M.setAreas([{ geometry: zone.geometry, official: true }], "high");
      for (const [zoom, pitch] of [[2.5, 0], [4, 30], [6, 0], [8, 45], [10, 60], [12, 0]]) {
        m.jumpTo({ center: [lon, lat], zoom, pitch: kind === "3d" ? pitch : 0, bearing: kind === "3d" ? 25 : 0 });
        for (let i = 0; i < 50 && !m.loaded(); i++) await new Promise((r) => setTimeout(r, 150));
        await new Promise((r) => m.once("idle", r).triggerRepaint());
        const hit = (x, y) => m.queryRenderedFeatures(m.project([x, y]), { layers: ["zone-fill"] }).length > 0;
        out.push([zoom, hit(lon, lat), zoom > 10 ? false : hit(lon + 1.2, lat), Math.max(...[[lon, lat], [lon + 0.02, lat - 0.02]].map(([x, y]) => { const q = m.unproject(m.project([x, y])); return Math.hypot(q.lng - x, q.lat - y); }))]);
      }
      return out;
    }, mode);
    ok(`${mode}: an area stays on its district at every zoom`, at.every(([, inside, outside, slip]) => inside && !outside && slip < 0.01), JSON.stringify(at.map((a) => [a[0], a[1], a[2], +a[3].toFixed(5)])));
  }
  await p.done("place");
}

if (part === "line") {
  const p = await open();
  const line = await p.evaluate(async () => {
    const M = await import("/web/js/map.js"), m = M.inspect(); M.setMode("3d");
    M.setAreas([{ geometry: { type: "Polygon", coordinates: [[[178, -19], [-178, -19], [-178, -15], [178, -15], [178, -19]]] }, official: true }], "high", true);
    await new Promise((r) => setTimeout(r, 600));
    const center = m.getCenter().wrap(), zoom = m.getZoom(), hit = (x, y) => m.queryRenderedFeatures(m.project([x, y]), { layers: ["zone-fill"] }).length > 0;
    await new Promise((r) => m.once("idle", r).triggerRepaint());
    const both = hit(179, -17) && hit(-179, -17) && !hit(176.5, -17) && !hit(-176.5, -17);
    m.jumpTo({ center: [0, 0], zoom: 2 }); await new Promise((r) => m.once("idle", r).triggerRepaint());
    return { lon: Math.abs(center.lng), zoom, both, band: hit(0, -17) };
  });
  ok("an area across the 180° line stays in one piece", line.both && !line.band && line.lon > 179 && line.zoom > 4, JSON.stringify(line));
  const n = await p.evaluate(async () => {
    const M = await import("/web/js/map.js"), m = M.inspect(); M.setAreas([]);
    m.jumpTo({ center: [0, 20], zoom: 0, pitch: 0 }); await new Promise((r) => m.once("idle", r).triggerRepaint());
    const seen = new Map(m.querySourceFeatures("incidents").map((f) => [f.properties.cluster_id ?? f.properties.id, f.properties.point_count ?? 1]));
    const { phase } = await import("/web/js/alerts.js"), all = (await fetch("/feed").then((r) => r.json())).incidents.filter((i) => i.lat != null), left = all.filter((i) => phase(i) === "ended");
    return [[...seen.values()].reduce((a, b) => a + b, 0), all.length - left.length, left.map((i) => `not drawn, ended: ${i.id} ${i.source === "manual" ? i.review_status : i.expires}`).join()];
  });
  ok("groups add up to every alert that has a place", n[0] === n[1], n.join(" of "));
  await p.done("line");
}

if (part === "show") {
  const p = await open();
  await p.click("#demo-on"); await p.quiet();
  ok("demonstration is stamped", /Demonstration\. Recorded .*2026.*Not live/.test(await p.text(".stamp-past")));
  for (const [button, want, layer] of [["Flood warning area", /Area drawn by the agency/, "zone-official"], ["Avalanche warning area", /Avalanche[\s\S]*Area drawn by the agency/, "zone-official"], ["The same, if only estimated", /Example of an estimate/, "zone-estimate"], ["A point with no area", /point only, so no area is drawn/, null]]) {
    await p.press(button); await p.quiet();
    const card = await p.text(".demo-card"), drawn = await p.evaluate(async () => { const m = (await import("/web/js/map.js")).inspect(); return ["zone-official", "zone-estimate"].filter((l) => m.queryRenderedFeatures({ layers: [l] }).length); });
    ok(button, want.test(card) && card.includes("Recorded, not live") && String(drawn) === String(layer ?? ""), String(drawn));
  }
  await p.press("Earthquakes worldwide"); await p.quiet();
  ok("earthquakes only, around the world", /51 of 165/.test(await p.text(".map-body")));
  await p.press("Many warnings, northern India"); await p.quiet();
  const groups = await p.evaluate(async () => (await import("/web/js/map.js")).inspect().queryRenderedFeatures({ layers: ["clusters"] }).length);
  ok("crowded warnings are grouped", groups > 2, `${groups} groups`);
  await p.press("Avalanche warning area"); await p.quiet(); await p.press("Many warnings, northern India");
  const spot = await p.evaluate(async () => { const m = (await import("/web/js/map.js")).inspect(); m.jumpTo({ center: [74.8248, 33.2343], zoom: 9 }); await new Promise((r) => m.once("idle", r).triggerRepaint()); const b = m.getCanvas().getBoundingClientRect(), q = m.project([74.8248, 33.2343]); return [b.x + q.x, b.y + q.y]; });
  await p.mouse.click(...spot); await wait(900);
  ok("two alerts at one spot can be told apart", (await p.$$(".crowd button")).length >= 2);
  await p.click("#demo-off"); await p.quiet();
  ok("back to live alerts", (await p.text(".stamp-past")) === "" && /Alerts as of/.test(await p.text(".time")));
  await p.evaluate(() => document.querySelector("#t-back").click());
  ok("looking back is stamped historical", await p.waitForFunction(() => !document.querySelector(".stamp-past").hidden && /^Historical: /.test(document.querySelector(".stamp-past").textContent), { timeout: 15000 }).then(() => true, () => false));
  await p.done("show");
  const lost = await open({ on: async (r) => {
    if (!r.url().endsWith("/feed")) return false;
    const d = await fetch(r.url()).then((x) => x.json()); Object.assign(d.incidents[0], { lat: null, lon: null, geometry: "none" });
    r.respond({ contentType: "application/json", body: JSON.stringify(d) }); return true;
  } });
  ok("an alert without a place is counted, not drawn", /1 has no location and cannot be drawn/.test(await lost.text(".map-body")));
  await lost.click("#map-lost"); await wait(300);
  ok("and it is in the list", (await lost.$$(".map-list li")).length > 0);
  await lost.done("no place");
}

if (part === "fail") {
  const tiles = await open({ on: (r) => { if (/gibs\.earthdata|tiles\.openfreemap\.org\/planet/.test(r.url())) { r.abort(); return true; } return false; } });
  ok("lost tiles: the kept Earth picture and every mark stay", await tiles.evaluate(async () => { const m = (await import("/web/js/map.js")).inspect(); return !!m.getLayer("local") && m.queryRenderedFeatures({ layers: ["clusters", "incidents"] }).length > 0; }));
  await tiles.done("lost tiles");
  const fonts = await open({ stored: { region: "IN" }, on: (r) => /openfreemap\.org\/fonts/.test(r.url()) }); // never answered
  await fonts.evaluate(async () => { const i = (await fetch("/feed").then((r) => r.json())).incidents.find((x) => /Reasi/.test(x.title)); location.hash = `#/map?a=${encodeURIComponent(i.id)}`; });
  const seen = await fonts.evaluate(async () => { const m = (await import("/web/js/map.js")).inspect(), n = (l) => m.queryRenderedFeatures({ layers: [l] }).length; for (let i = 0; i < 100; i++) { if (n("chosen") && n("zone-official") && n("clusters") + n("incidents")) return i; await new Promise((r) => setTimeout(r, 200)); } return -1; });
  ok("font service hangs: the open alert, its area and the other marks are still drawn", seen >= 0);
  await fonts.done("fonts");
  const service = await open({ on: (r) => { if (/openfreemap/.test(r.url())) { r.abort(); return true; } return false; } });
  ok("lost map service: said in words, alerts still drawn", /not reachable/.test(await service.text("#map-note")) && await service.evaluate(async () => (await import("/web/js/map.js")).inspect().queryRenderedFeatures({ layers: ["clusters"] }).length > 0));
  await service.done("lost service");
  const flat = await open({ stored: { noWebgl: true } });
  ok("no graphics: a simple map with buttons", (await flat.$$(".flat button")).length > 5);
  await flat.evaluate(() => document.querySelector(".flat button").click()); await flat.waitForSelector(".drawer h1"); await wait(1200);
  ok("no graphics: the whole warning can be read", /Source|Issued|severity|level/i.test(await flat.text(".drawer")) && (await flat.text(".drawer")).length > 300);
  await flat.done("no graphics");
  const old = await open({ size: [390, 844], on: async (r) => {
    if (!/\/(feed|sources)$/.test(r.url())) return false;
    const d = await fetch(r.url()).then((x) => x.json()), then = new Date(Date.now() - 3 * 36e5).toISOString();
    if (d.sources) for (const s of d.sources) s.last_success = then; else d.updated_at = then;
    r.respond({ contentType: "application/json", body: JSON.stringify(d) }); return true;
  } });
  await old.waitForFunction(() => /STALE DATA/.test(document.body.innerText), { timeout: 15000 }).catch(() => {});
  await wait(500);
  ok("phone: the old-data warning is shown and nothing covers it", await old.evaluate(() => { const e = [...document.querySelectorAll("b,strong,span")].find((x) => x.textContent.trim() === "STALE DATA"); if (!e) return false; const b = e.getBoundingClientRect(); return b.width > 0 && e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)); }));
  await old.done("old data");
  const none = await open({ on: (r) => { if (!/\/feed$|\/zones$/.test(r.url())) return false; const zones = r.url().endsWith("/zones"); r.respond({ contentType: "application/json", body: JSON.stringify(zones ? { type: "FeatureCollection", features: [] } : { incidents: [], updated_at: new Date().toISOString() }) }); return true; } });
  const words = await none.text(".map-page");
  ok("no alerts: says so and never says safe", /0 of 0 alerts/.test(words) && !/you are safe|area is safe|no danger|all clear/i.test(words));
  await none.done("no alerts");
}
console.log(bad ? `${bad} FAILED` : "all passed");
await Promise.race([browser.close(), wait(3000)]);
process.exit(bad ? 1 : 0);
