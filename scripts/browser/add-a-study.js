// "Add a study" with placeholder data, signed out: the checklist, the JSON preview, the sign-in
// form that replaced the GitHub issue, and the worked example. Every request to GitHub, Supabase,
// Crossref and OpenAlex is blocked, so nothing is looked up, opened or sent.
// The signed-in flow (send, review, publish) is tested against a local database: see supabase/README.md.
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
    await ctx.route(/github\.com|supabase\.co|api\.crossref\.org|api\.openalex\.org/, (r) => { outbound.push(r.request().url()); r.abort(); });
    const page = await ctx.newPage();
    const errors = []; page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(SITE + "?view=contribute", { waitUntil: "networkidle" });
    ok(await page.isVisible("#c-auth"), `${w}: signed out, the send box asks the visitor to sign in`);
    ok((await page.inputValue("#c-domain")) === "", `${w}: the outcome area starts unchosen`);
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
    await page.waitForTimeout(300);
    const todo = await page.$$eval("#c-checks li:not(.is-ok)", (lis) => lis.map((li) => li.textContent.trim()));
    ok(todo.some((t) => /outcome area/.test(t)), `${w}: the checklist asks for an outcome area (${todo.join(" | ")})`);
    await page.selectOption("#c-domain", "Soil carbon & quality");
    await page.waitForTimeout(300);
    const checks = await page.$$eval("#c-checks li", (lis) => lis.map((li) => `${li.classList.contains("is-ok") ? "ok" : "todo"}:${li.textContent.trim()}`));
    const json = JSON.parse(await page.$eval("#c-json", (el) => el.textContent));
    ok(checks.filter((c) => c.startsWith("ok")).length >= 6, `${w}: required checks met: ${checks.join(" | ")}`);
    ok(json.project?.name === "Test plot study (placeholder)" && json.project?.lat === 40.55 && json.project?.lng === -75.73, `${w}: JSON preview carries the study and its coordinates (${json.project?.lat}, ${json.project?.lng})`);
    // GitHub stays only for corrections, stewardship and the footer's "Report a problem": never in
    // the form or the send box, and never pre-filled (GitHub dropped a pre-filled "Request" choice).
    const links = await page.$$eval('#view-contribute a[href*="/issues/new"]', (as) => as.map((a) => ({ href: a.href, inForm: Boolean(a.closest("#c-form, #c-send")) })));
    ok(links.every((l) => !l.inForm && !/[?&](kind|title|location|source|finding)=/.test(l.href)), `${w}: no GitHub issue in the study flow, none pre-filled (${links.length} other links)`);
    ok(outbound.length === 0, `${w}: nothing requested from GitHub, Supabase or the paper indexes (${outbound.length})`);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(over <= 0 && errors.length === 0, `${w}: no page overflow (${over}px) or script errors (${errors.length})`);
    // Keyboard: "Try an example" fills the form from the stored copy and flags the DOI as known.
    await page.click("#c-reset"); await page.click("#c-reset");
    await page.focus("#c-sample"); await page.keyboard.press("Enter");
    await page.waitForFunction(() => /stored copy|Filled in/.test(document.querySelector("#c-status").textContent), null, { timeout: 8000 });
    const sample = await page.$eval("#c-study", (el) => el.value);
    ok(sample === "DOK trial" && (await page.inputValue("#c-domain")) === "Crop yield", `${w}: "Try an example" by keyboard fills the form (study "${sample}")`);
    ok(await page.isVisible("#c-dup"), `${w}: the example's DOI is flagged as already in the atlas`);
    await ctx.close();
  }
  await browser.close();
  console.log(bad ? `${bad} FAILED` : "All Add a study checks passed.");
  process.exit(bad ? 1 : 0);
})();
