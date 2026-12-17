// Finding deep links (?view=evidence&finding=<id>): every path ends with the finding in view, marked and focused.
// Run: node scripts/browser/finding-deeplink.js  (site served at $SITE, default http://localhost:3000/)
const { chromium } = require("playwright");
const SITE = process.env.SITE || "http://localhost:3000/";
let fails = 0;
const ok = (c, m) => { console.log((c ? "  ok - " : "  FAIL - ") + m); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  // The live program database is never contacted from a check.
  await ctx.route(/supabase\.co/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { fails++; console.log("pageerror", e.message); });
  const state = (id) => page.evaluate((id) => {
    const el = document.getElementById("finding-" + id);
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { top: Math.round(b.top), inView: b.top >= 0 && b.top < innerHeight * 0.6, selected: el.classList.contains("is-selected"), current: el.getAttribute("aria-current"),
      focused: document.activeElement === el, bg: getComputedStyle(el).backgroundColor, url: location.search, selectedCount: document.querySelectorAll(".finding.is-selected").length };
  }, id);
  const expect = async (label, id) => {
    await page.waitForTimeout(900);
    const s = await state(id);
    ok(s && s.inView && s.selected && s.current === "true" && s.focused && s.selectedCount === 1 && s.url.includes("finding=" + id),
      `${label}: ${JSON.stringify(s)}`);
  };
  await page.goto(SITE);
  await page.waitForSelector("#search-open");
  await page.waitForLoadState("networkidle");
  await page.click("#search-open");
  await page.fill("#search-input", "DOK");
  await page.locator(".search-item", { hasText: "Soil organic carbon" }).first().click();
  await expect("map -> search 'DOK' -> Soil organic carbon", "dok-e1");
  await page.click("#search-open");
  await page.fill("#search-input", "Mean arable crop yield");
  await page.locator(".search-item", { hasText: "Mean arable crop yield" }).first().click();
  await expect("Evidence -> search -> Mean arable crop yield", "dok-e2");
  ok((await page.locator(".finding.is-selected").count()) === 1, "only the newly opened finding is marked");
  await page.goto(SITE + "?view=evidence&finding=dok-e1");
  await expect("direct link", "dok-e1");
  await page.goto(SITE + "?view=evidence&outcome=Yield&finding=dok-e1");
  await expect("link whose filter hides the finding (filters cleared)", "dok-e1");
  ok(!page.url().includes("outcome="), "the hiding filter is cleared from the address");
  await page.goto(SITE + "?view=evidence");
  await page.waitForSelector("#ev-time [data-open-finding]");
  await page.locator('#ev-time [data-open-finding="dok-e2"]').first().click({ force: true });
  await page.click("dialog[open] a[data-nav=evidence]");
  await expect("chart dot -> popup -> Show in the evidence list", "dok-e2");
  await page.fill("#ev-q", "nitrate");
  await page.waitForTimeout(400);
  ok((await page.locator(".finding.is-selected").count()) === 0 && !page.url().includes("finding="), "filtering again clears the mark and the address");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(SITE + "?view=evidence&finding=dok-e2");
  await expect("phone, direct link", "dok-e2");
  await browser.close();
  console.log(fails ? `${fails} FAILED` : "All finding deep-link checks passed.");
  process.exit(fails ? 1 : 0);
})();
