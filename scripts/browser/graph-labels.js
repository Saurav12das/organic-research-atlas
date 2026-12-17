// Knowledge-graph labels on the FST page: select a node, switch to Neighbours (or 2 steps), wait for
// the layout, then require that no two visible labels overlap and none is cut off by the frame.
// With Neighbours every label of the neighbourhood must be shown.
// Run: node scripts/browser/graph-labels.js  (site served at $SITE, default http://localhost:3000/)
const { chromium } = require("playwright");
const SITE = process.env.SITE || "http://localhost:3000/";
async function measure(page, label) {
  return page.evaluate((label) => {
    const svg = document.querySelector("#kg-root .kg-svg");
    const texts = [...svg.querySelectorAll(".kg-node text")].filter((t) => getComputedStyle(t).opacity !== "0" && getComputedStyle(t.closest(".kg-node")).display !== "none");
    const boxes = texts.map((t) => ({ r: t.getBoundingClientRect(), s: t.textContent }));
    const sv = svg.getBoundingClientRect();
    let pairs = 0, area = 0;
    const involved = new Set();
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].r, b = boxes[j].r;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 1 && h > 1) { pairs++; area += w * h; involved.add(i); involved.add(j); }
    }
    const clipped = boxes.filter((b) => b.r.left < sv.left || b.r.right > sv.right || b.r.top < sv.top || b.r.bottom > sv.bottom).length;
    const k = getComputedStyle(svg).getPropertyValue("--kg-k");
    return { label, nodes: svg.querySelectorAll(".kg-node").length, labels: boxes.length, overlappingPairs: pairs, labelsInvolved: involved.size, overlapAreaPx: Math.round(area), clippedLabels: clipped, zoom: k.trim(), fontPx: Math.round(parseFloat(getComputedStyle(texts[0]).fontSize) * parseFloat(k) * 10) / 10 };
  }, label);
}
(async () => {
  const browser = await chromium.launch();
  const results = [];
  for (const vp of [{ width: 1280, height: 800 }, { width: 1024, height: 660 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport: vp });
    // The live program database is never contacted from a check.
    await page.route(/supabase\.co/, (r) => r.abort());
    await page.goto(SITE + "trials/rodale-fst/");
    await page.waitForSelector("#kg-root .kg-node");
    await page.locator("#kg-root").scrollIntoViewIfNeeded();
    for (const [term, focus] of [["Maize", "1"], ["Maize", "2"], ["Organic Manure", "1"]]) {
      await page.fill("#kg-root .kg-search input", term);
      await page.press("#kg-root .kg-search input", "Enter");
      await page.waitForTimeout(300);
      await page.click(`#kg-root [data-focus="${focus}"]`);
      await page.waitForTimeout(4500);
      const m = await measure(page, `${vp.width}x${vp.height} ${term} focus=${focus}`);
      results.push(m);
      await page.click(`#kg-root [data-focus="0"]`);
      await page.waitForTimeout(300);
    }
    await page.close();
  }
  console.table(results);
  await browser.close();
  let fails = 0;
  for (const r of results) {
    const allShown = !/focus=1/.test(r.label) || r.labels === r.nodes;
    const good = r.overlappingPairs === 0 && r.clippedLabels === 0 && allShown && r.labels > 0;
    if (!good) fails++;
    console.log(`${good ? "  ok - " : "  FAIL - "}${r.label}: ${r.labels}/${r.nodes} labels, ${r.overlappingPairs} overlapping, ${r.clippedLabels} cut off`);
  }
  console.log(fails ? `${fails} FAILED` : "All graph label checks passed.");
  process.exit(fails ? 1 : 0);
})();
