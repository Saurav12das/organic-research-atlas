// Every view at a desktop and a phone width:
//   - the page never scrolls sideways and nothing visible sits off screen;
//   - every control and image has a name in the browser's accessibility tree; one visible h1; no duplicate ids;
//   - text meets WCAG AA contrast against its background (4.5:1, or 3:1 for large text);
//   - Tab reaches the page with a visible focus ring each time, never hidden under the top bar;
//   - search works from the keyboard alone and Escape hands focus back.
// Exempt from the contrast rule, by design: place names painted on the map (incidental text in a
// picture) and flow-chart labels, which sit beside their dark bars rather than on them.
// Run: node scripts/browser/accessibility.js  (site served at $SITE, default http://localhost:3000/)
const { chromium } = require("playwright");
const SITE = process.env.SITE || "http://localhost:3000/";
const PAGES = ["", "?view=evidence", "?view=evidence&finding=dok-e1", "?view=connections", "?view=trials", "?view=network",
  "?view=programs", "?view=admin", "?view=graph&study=rodale-fst", "?view=data", "?view=contribute", "?view=about",
  "?trial=rodale-fst", "trials/rodale-fst/"];
const NAMED = new Set(["button", "link", "textbox", "combobox", "checkbox", "radio", "searchbox", "slider", "switch", "tab", "menuitem", "listbox", "spinbutton", "image"]);
let fails = 0;
const ok = (c, m) => { console.log((c ? "  ok - " : "  FAIL - ") + m); if (!c) fails++; };
const offline = (t) => /supabase\.co|Failed to load resource|ERR_|Failed to fetch|NetworkError/i.test(t);

const inspect = (page) => page.evaluate(() => {
  const vw = document.documentElement.clientWidth;
  const shown = (el) => { const s = getComputedStyle(el); const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && s.visibility !== "hidden" && !el.closest("[hidden],[aria-hidden='true']"); };
  const scrolls = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX)) return true; return false; };
  const off = [...document.querySelectorAll("main *, header *, footer *")].filter((el) => shown(el) && !scrolls(el)).filter((el) => { const b = el.getBoundingClientRect(); return b.right > vw + 1 || b.left < -1; }).length;
  const ids = {}; for (const el of document.querySelectorAll("[id]")) ids[el.id] = (ids[el.id] || 0) + 1;
  const rgb = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1 }; };
  const lum = ({ r, g, b }) => [r, g, b].map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
  const bgOf = (el) => { for (let p = el; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.backgroundImage !== "none" && p !== document.body) return null; const c = rgb(s.backgroundColor); if (c && c.a > 0.95) return c; } return { r: 255, g: 255, b: 255 }; };
  const low = new Set();
  for (const el of document.querySelectorAll("main *, header *, footer *")) {
    if (!shown(el) || el.closest(".leaflet-marker-icon, .fl-label, .fl-node")) continue;
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
    const s = getComputedStyle(el); if (parseFloat(s.opacity) < 1) continue;
    const fg = rgb(s.color), bg = bgOf(el); if (!fg || !bg) continue;
    const mix = { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) };
    const ratio = (Math.max(lum(mix), lum(bg)) + 0.05) / (Math.min(lum(mix), lum(bg)) + 0.05);
    const size = parseFloat(s.fontSize), large = size >= 24 || (+s.fontWeight >= 700 && size >= 18.66);
    if (ratio < (large ? 3 : 4.5)) low.add(`${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} ${ratio.toFixed(2)}:1 "${el.textContent.trim().slice(0, 24)}"`);
  }
  return { over: document.documentElement.scrollWidth - vw, off, dup: Object.keys(ids).filter((k) => ids[k] > 1), h1: [...document.querySelectorAll("h1")].filter(shown).length, low: [...low] };
});

(async () => {
  const browser = await chromium.launch();
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: "reduce" });
    // The live program database is never contacted from a check.
    await ctx.route(/supabase\.co/, (r) => r.abort());
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    for (const path of PAGES) {
      const errors = [];
      page.removeAllListeners("console"); page.removeAllListeners("pageerror");
      page.on("console", (m) => { if (m.type() === "error" && !offline(m.text())) errors.push(m.text().slice(0, 120)); });
      page.on("pageerror", (e) => errors.push(e.message.slice(0, 120)));
      await page.goto(SITE + path, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      const r = await inspect(page);
      const { nodes } = await cdp.send("Accessibility.getFullAXTree");
      const unnamed = nodes.filter((n) => !n.ignored && NAMED.has(n.role?.value) && !(n.name?.value || "").trim()).map((n) => n.role.value);
      const tag = `${w}px ${path || "/"}`;
      ok(!errors.length, `${tag}: no script errors ${errors.join(" | ")}`);
      ok(r.over <= 0 && !r.off, `${tag}: fits the width (sideways ${r.over}px, ${r.off} elements off screen)`);
      ok(!unnamed.length && !r.dup.length && r.h1 === 1, `${tag}: names, ids, headings (unnamed ${unnamed.join(",") || 0}, duplicate ids ${r.dup.join(",") || 0}, h1 ${r.h1})`);
      ok(!r.low.length, `${tag}: contrast ${r.low.length ? r.low.slice(0, 4).join("; ") : "AA"}`);
      // Tab through the first 30 stops
      const bad = new Set();
      for (let i = 0; i < 30; i++) {
        await page.keyboard.press("Tab");
        await page.waitForTimeout(30);
        const f = await page.evaluate(() => {
          const el = document.activeElement; if (!el || el === document.body) return null;
          const s = getComputedStyle(el), b = el.getBoundingClientRect(), bar = document.querySelector(".topbar")?.getBoundingClientRect();
          return { name: `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]}`, ring: (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none" || el.matches("input, select, textarea, .leaflet-container"),
            seen: b.width > 0 && b.bottom > 0 && b.top < innerHeight, under: bar && !el.closest(".topbar") && !el.matches(".skip-link") && b.bottom <= bar.bottom + 1 && b.top < bar.bottom };
        });
        if (f && (!f.ring || !f.seen || f.under)) bad.add(`${f.name}${f.ring ? "" : " no ring"}${f.seen ? "" : " not in view"}${f.under ? " under top bar" : ""}`);
      }
      ok(!bad.size, `${tag}: keyboard focus visible on 30 tab stops ${[...bad].slice(0, 3).join("; ")}`);
    }
    // Search by keyboard alone
    await page.goto(SITE + "?view=about", { waitUntil: "networkidle" });
    await page.keyboard.press("/");
    await page.waitForTimeout(200);
    const inBox = await page.evaluate(() => document.activeElement?.id === "search-input");
    await page.keyboard.type("DOK");
    await page.waitForTimeout(300);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
    ok(inBox && !/view=about/.test(page.url()), `${w}px: "/" opens search, Enter opens the first result (${new URL(page.url()).search})`);
    await page.focus("#search-open");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    ok(await page.evaluate(() => document.activeElement?.id === "search-open"), `${w}px: Escape closes search and focus returns to the search button`);
    await ctx.close();
  }
  await browser.close();
  console.log(fails ? `${fails} FAILED` : "All accessibility checks passed.");
  process.exit(fails ? 1 : 0);
})();
