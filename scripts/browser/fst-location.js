// The FST point: coordinates on the trial page and in its JSON-LD, the provenance note, the
// satellite inset centred on the plot block, and the atlas map panel.
// Run: node scripts/browser/fst-location.js  (site served at $SITE, default http://localhost:3000/)
const { chromium } = require("playwright");
const SITE = process.env.SITE || "http://localhost:3000/";
let fails = 0;
const ok = (c, m) => { console.log((c ? "  ok - " : "  FAIL - ") + m); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport: vp });
    // The live program database is never contacted from a check.
    await page.route(/supabase\.co/, (r) => r.abort());
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(SITE + "trials/rodale-fst/", { waitUntil: "networkidle" });
    const loc = await page.locator(".facts dt:text-is('Location') + dd").innerText();
    ok(/40\.551° N, 75\.730° W, approximate/.test(loc), `${vp.width}: trial page shows 40.551° N, 75.730° W, approximate`);
    ok(/Siegfriedale Road/.test(loc) && /not a surveyed/.test(loc), `${vp.width}: trial page carries the provenance note`);
    const ld = await page.evaluate(() => [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent)).find((j) => j.spatialCoverage));
    ok(ld.spatialCoverage.geo.latitude === 40.5514 && ld.spatialCoverage.geo.longitude === -75.7298, `${vp.width}: JSON-LD geo is 40.5514, -75.7298`);
    await page.click("button[data-base='satellite']");
    await page.waitForTimeout(1500);
    const geom = await page.evaluate(() => {
      const map = document.querySelector("#trial-map").getBoundingClientRect();
      const mk = document.querySelector("#trial-map .mk-wrap").getBoundingClientRect();
      const tiles = [...document.querySelectorAll("#trial-map img.leaflet-tile")].map((i) => i.src).filter((s) => /World_Imagery/.test(s));
      return { dx: mk.x + mk.width / 2 - (map.x + map.width / 2), dy: mk.y + mk.height / 2 - (map.y + map.height / 2), tiles };
    });
    const z = 16, n = 2 ** z, lat = 40.5514, lng = -75.7298;
    const tx = Math.floor((lng + 180) / 360 * n);
    const ty = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
    ok(Math.abs(geom.dx) <= 2 && Math.abs(geom.dy) <= 2, `${vp.width}: marker at the inset centre (offset ${geom.dx.toFixed(1)}, ${geom.dy.toFixed(1)} px)`);
    ok(geom.tiles.some((s) => s.endsWith(`/tile/${z}/${ty}/${tx}`)), `${vp.width}: satellite inset opens at zoom ${z} on the tile holding the plot block`);
    await page.goto(SITE + "?view=map&trial=rodale-fst", { waitUntil: "networkidle" });
    const panel = await page.locator(".facts dt:text-is('Location') + dd").first().innerText();
    ok(/\(trial field\)/.test(panel) && /Siegfriedale Road/.test(panel), `${vp.width}: atlas map panel: ${panel.split("\n")[0]}`);
    ok(errors.length === 0, `${vp.width}: no page errors ${errors.join(" | ")}`);
    await page.close();
  }
  await browser.close();
  console.log(fails ? `${fails} FAILED` : "All location checks passed.");
  process.exit(fails ? 1 : 0);
})();
