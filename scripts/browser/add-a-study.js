// "Add a study" with placeholder data: the checklist, the JSON preview and the pre-filled GitHub issue link.
// GitHub is blocked in the browser, so nothing can be opened or sent.
// Run: node scripts/browser/add-a-study.js  (site served at $SITE, default http://localhost:3000/)
const SITE = process.env.SITE || "http://localhost:3000/";
const { chromium } = require("playwright");
let bad = 0;
const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) bad++; };
(async () => {
  const browser = await chromium.launch();
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const outbound = [];
    await ctx.route(/github\.com/, (r) => { outbound.push(r.request().url()); r.abort(); });
    const page = await ctx.newPage();
    const errors = []; page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(SITE + "?view=contribute", { waitUntil: "networkidle" });
    const fill = async (id, v) => page.fill("#" + id, v);
    await fill("c-source", "TEST RECORD - do not submit · Example citation (Test Journal)");
    await fill("c-year", "2024");
    await fill("c-study", "Test plot study (placeholder)");
    await fill("c-city", "Testville"); await fill("c-country", "Nowhere");
    await fill("c-lat", "40.55"); await fill("c-lng", "-75.73");
    await fill("c-authors", "Test Person");
    await fill("c-institution", "Test Institute");
    await fill("c-outcome", "Soil organic carbon stock, 0 to 30 cm");
    await fill("c-exposure", "Composted manure organic rotation");
    await fill("c-comparator", "Conventional rotation");
    await fill("c-finding", "Placeholder finding for a layout test.");
    await page.waitForTimeout(400);
    const checks = await page.$$eval("#c-checks li", (lis) => lis.map((li) => `${li.classList.contains("is-ok") ? "ok" : "todo"}:${li.textContent.trim()}`));
    const json = JSON.parse(await page.$eval("#c-json", (el) => el.textContent));
    const link = await page.$$eval("a[href*='issues/new']", (as) => as.map((a) => a.href).find((h) => /template=add-researcher.yml/.test(h) && /Atlas\+record|Atlas%20record/.test(h)) || "");
    const params = link ? new URL(link).searchParams : new URLSearchParams();
    ok(checks.filter((c) => c.startsWith("ok")).length >= 5, `${w}: required checks met: ${checks.join(" | ")}`);
    ok(json.project?.name === "Test plot study (placeholder)" && json.project?.lat === 40.55 && json.project?.lng === -75.73, `${w}: JSON preview carries the study and its coordinates (${json.project?.lat}, ${json.project?.lng})`);
    ok(params.get("title") === "Atlas record — Test plot study (placeholder)" && /Testville, Nowhere, \(40\.55, -75\.73\)/.test(params.get("location") || ""), `${w}: issue link pre-filled (title "${params.get("title")}", location "${params.get("location")}")`);
    ok(outbound.length === 0, `${w}: nothing sent to GitHub (${outbound.length} requests)`);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(over <= 0 && errors.length === 0, `${w}: no page overflow (${over}px) or script errors (${errors.length})`);
    // Keyboard: the "Try an example" button fills the form
    await page.goto(SITE + "?view=contribute", { waitUntil: "networkidle" });
    await page.focus("#c-sample"); await page.keyboard.press("Enter"); await page.waitForTimeout(1200);
    const sample = await page.$eval("#c-study", (el) => el.value);
    ok(sample.length > 0, `${w}: "Try an example" by keyboard fills the form (study "${sample}")`);
    await ctx.close();
  }
  await browser.close();
  console.log(bad ? `${bad} FAILED` : "All study-submission checks passed.");
  process.exit(bad ? 1 : 0);
})();
