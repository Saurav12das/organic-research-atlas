// Result cards ("Results by system") on the trial page, the Evidence view and the map panel, with
// every "Show as a table" open, in both value and difference modes, at seven widths:
//   - nothing inside a card reaches past its edges, and the page never scrolls sideways;
//   - no word in a table is split across lines or runs outside its cell;
//   - a table still wider than its card scrolls, by keyboard too, far enough to show its last column.
// Run: node scripts/browser/series-layout.js  (site served at $SITE, default http://localhost:3000/)
const { chromium } = require("playwright");
const SITE = process.env.SITE || "http://localhost:3000/";
const WIDTHS = [[1440, 900], [1138, 660], [1024, 660], [960, 660], [768, 1024], [390, 844], [360, 740]];
let fails = 0;
const ok = (c, m) => { console.log((c ? "  ok - " : "  FAIL - ") + m); if (!c) fails++; };

const measure = (page) => page.evaluate(() => {
  const cards = [];
  for (const fig of document.querySelectorAll(".sr")) {
    if (!fig.offsetParent) continue;
    const fr = fig.getBoundingClientRect();
    let over = 0;
    for (const el of fig.querySelectorAll("*")) {
      if (el.closest(".table-scroll") && !el.classList.contains("table-scroll")) continue; // judged by its scroller
      const b = el.getBoundingClientRect();
      if (!b.width) continue;
      over = Math.max(over, b.right - fr.right, fr.left - b.left);
    }
    let broken = 0;
    for (const cell of fig.querySelectorAll(".sr-data th, .sr-data td")) {
      const cr = cell.getBoundingClientRect();
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const re = /\S+/g; let m;
        while ((m = re.exec(node.data))) {
          const range = document.createRange(); range.setStart(node, m.index); range.setEnd(node, m.index + m[0].length);
          const rects = [...range.getClientRects()].filter((r) => r.width);
          if (rects.length > 1 || rects.some((r) => r.right > cr.right + 0.5 || r.left < cr.left - 0.5)) broken++;
        }
      }
    }
    cards.push({ w: Math.round(fr.width), over: Math.round(over), broken });
  }
  return { cards, pageOver: document.documentElement.scrollWidth - document.documentElement.clientWidth };
});

(async () => {
  const browser = await chromium.launch();
  for (const [w, h] of WIDTHS) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    // The live program database is never contacted from a check.
    await page.route(/supabase\.co/, (r) => r.abort());
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    for (const [label, path] of [["trial page", "trials/rodale-fst/"], ["evidence", "?view=evidence"], ["map panel", "?view=map&trial=syscom-india"]]) {
      await page.goto(SITE + path, { waitUntil: "networkidle" });
      for (const mode of ["value", "diff"]) {
        const toggle = page.locator(`[data-series-mode='${mode}']`).first();
        if (await toggle.count()) await toggle.click(); else if (mode === "diff") continue;
        await page.$$eval("details.sr-table", (ds) => ds.forEach((d) => (d.open = true)));
        const r = await measure(page);
        const over = Math.max(0, ...r.cards.map((c) => c.over));
        const broken = r.cards.reduce((n, c) => n + c.broken, 0);
        ok(r.cards.length > 0 && over <= 1 && r.pageOver <= 0 && broken === 0,
          `${w}px ${label} ${mode}: ${r.cards.length} cards ${Math.min(...r.cards.map((c) => c.w))}px wide, overflow ${over}px, page ${r.pageOver}px, split words ${broken}`);
      }
      // Tables still wider than their card: scroll by keyboard to the last column.
      for (const sc of await page.locator(".sr .table-scroll").all()) {
        if (!(await sc.isVisible()) || (await sc.evaluate((el) => el.scrollWidth - el.clientWidth)) <= 0) continue;
        await sc.scrollIntoViewIfNeeded();
        await sc.focus();
        for (let i = 0; i < 12; i++) { await page.keyboard.press("ArrowRight"); await page.waitForTimeout(120); }
        const s = await sc.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const right = Math.max(...[...el.querySelectorAll("tr")].map((tr) => tr.lastElementChild.getBoundingClientRect().right));
          return { done: el.scrollLeft >= el.scrollWidth - el.clientWidth - 1, shown: right <= box.right - el.clientLeft + 1, focused: document.activeElement === el, name: el.getAttribute("aria-label") };
        });
        ok(s.done && s.shown && s.focused, `${w}px ${label}: "${s.name}" scrolls by keyboard to its last column`);
      }
    }
    ok(errors.length === 0, `${w}px: no page errors ${errors.join(" | ")}`);
    await page.close();
  }
  await browser.close();
  console.log(fails ? `${fails} FAILED` : "All series layout checks passed.");
  process.exit(fails ? 1 : 0);
})();
