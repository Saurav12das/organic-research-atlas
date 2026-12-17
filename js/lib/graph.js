// Knowledge graph viewer: one study's graph (data/graph/<id>.json) drawn as a force-directed
// network, with filters by node type, search, a neighbourhood focus, a details panel and a
// table view of every visible link. No dependencies: a small force simulation and SVG.
import { $, $$, html, raw, setHTML, plural, fold, debounce, clamp, icon } from "./util.js";

// Shape carries the node's type; colour is used only where it already means something on
// the site (management-system tones, and the direction of a finding).
export const NODE_TYPES = {
  study: { label: "Study", plural: "Studies", shape: "square", base: 9, labelled: true },
  system: { label: "Management system", plural: "Management systems", shape: "square", base: 7, labelled: true },
  finding: { label: "Finding", plural: "Findings", shape: "circle", base: 5 },
  measure: { label: "Result by system", plural: "Results by system", shape: "ring", base: 5 },
  paper: { label: "Paper", plural: "Papers", shape: "dot", base: 2.6 },
  person: { label: "Person", plural: "People", shape: "diamond", base: 4.2 },
  domain: { label: "Outcome", plural: "Outcomes", shape: "box", base: 6, labelled: true },
  topic: { label: "Topic", plural: "Topics", shape: "hollow-diamond", base: 4.4 },
  crop: { label: "Crop", plural: "Crops", shape: "triangle", base: 4.8 },
  practice: { label: "Practice", plural: "Practices", shape: "triangle-down", base: 4.8 },
  item: { label: "Shared by the team", plural: "Shared by the team", shape: "star", base: 6, labelled: true },
};
const TYPE_ORDER = Object.keys(NODE_TYPES);
const DIRECTION_LABEL = { pos: "Higher than the comparator", neg: "Lower than the comparator", mixed: "Both higher and lower", zero: "No clear difference", none: "Reported in words" };
// Spring lengths: tight around a study's own systems, looser out to the literature.
const LINK_LENGTH = { compares: 78, "uses-practice": 70, grows: 70, studies: 80, reports: 95, "in-domain": 60, "evidence-for": 40, backs: 40, "measured-in": 55, "about-topic": 75, "about-crop": 85, authored: 55, "credited-at": 60, "also-at": 90, shared: 50 };

export function glyph(type, cls = "") {
  const t = NODE_TYPES[type] || NODE_TYPES.topic;
  return `<svg class="kg-glyph ${cls}" viewBox="-8 -8 16 16" aria-hidden="true">${shapePath(t.shape, 6, `kg-n kg-${type}`)}</svg>`;
}

function shapePath(shape, s, cls) {
  switch (shape) {
    case "square": return `<rect class="${cls}" x="${-s}" y="${-s}" width="${2 * s}" height="${2 * s}"/>`;
    case "box": return `<rect class="${cls} kg-hollow kg-thick" x="${-s}" y="${-s}" width="${2 * s}" height="${2 * s}"/>`;
    case "circle": case "dot": return `<circle class="${cls}" r="${s}"/>`;
    case "ring": return `<circle class="${cls} kg-hollow kg-thick" r="${s}"/>`;
    case "diamond": return `<path class="${cls}" d="M0 ${-s * 1.25}L${s * 1.25} 0L0 ${s * 1.25}L${-s * 1.25} 0Z"/>`;
    case "hollow-diamond": return `<path class="${cls} kg-hollow" d="M0 ${-s * 1.25}L${s * 1.25} 0L0 ${s * 1.25}L${-s * 1.25} 0Z"/>`;
    case "triangle": return `<path class="${cls} kg-hollow" d="M0 ${-s * 1.2}L${s * 1.1} ${s * 0.8}L${-s * 1.1} ${s * 0.8}Z"/>`;
    case "triangle-down": return `<path class="${cls} kg-hollow" d="M0 ${s * 1.2}L${s * 1.1} ${-s * 0.8}L${-s * 1.1} ${-s * 0.8}Z"/>`;
    case "star": {
      let d = "";
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? s * 0.5 : s * 1.3;
        const a = (Math.PI / 5) * i - Math.PI / 2;
        d += `${i ? "L" : "M"}${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`;
      }
      return `<path class="${cls}" d="${d}Z"/>`;
    }
    default: return `<circle class="${cls}" r="${s}"/>`;
  }
}

// A seeded random source, so the same graph always starts from the same layout.
function prng(seed) {
  let a = 0;
  for (const ch of seed) a = (a * 31 + ch.charCodeAt(0)) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Mount a graph into `root`.
 * options.data       the parsed data/graph/<id>.json
 * options.base       path from this page to the site root ("" or "../../")
 * options.actionsFor (node) => html for the buttons in the details panel
 * options.onSelect   (node | null) => void, for mirroring the selection in the URL
 */
export function createGraphView(root, options) {
  const { data, base = "" } = options;
  const relations = data.relations || {};
  const cites = data.cites || {};
  const rand = prng(data.study || "graph");

  // ---------- Model ----------
  const nodes = new Map();
  const links = [];
  const studyId = `study:${data.study}`;
  function addNode(raw) {
    if (nodes.has(raw.id)) return nodes.get(raw.id);
    const node = { ...raw, x: 0, y: 0, vx: 0, vy: 0, links: [] };
    nodes.set(raw.id, node);
    return node;
  }
  function addLink(raw) {
    const s = nodes.get(raw.source);
    const t = nodes.get(raw.target);
    if (!s || !t) return;
    const link = { ...raw, s, t };
    links.push(link);
    s.links.push(link);
    t.links.push(link);
  }
  for (const n of data.nodes) addNode(n);
  for (const e of data.edges) addLink(e);

  // The trial's own treatments take the results-chart colours, in design order: organic
  // systems green then blue, the conventional system straw. Other systems a series names
  // (a nitrogen source, an earlier rotation) stay neutral.
  let organic = 0;
  for (const n of [...nodes.values()].filter((n) => n.type === "system" && n.order).sort((a, b) => a.order - b.order)) {
    n.toneClass = n.tone === "organic" ? `kg-sys-${organic++ === 0 ? 1 : 2}` : n.tone === "conventional" ? "kg-sys-3" : "kg-sys-4";
  }

  function sizeOf(n) {
    const t = NODE_TYPES[n.type] || NODE_TYPES.topic;
    return t.base + Math.min(5, Math.sqrt(n.links.length) * (n.type === "paper" ? 0.35 : 0.7));
  }

  function place(n) {
    // Start each type on its own ring, so the first frames already read as a structure.
    const ring = { study: 0, system: 50, domain: 120, finding: 150, measure: 130, practice: 190, crop: 230, topic: 220, person: 260, paper: 300, item: 160 }[n.type] ?? 240;
    const a = rand() * Math.PI * 2;
    const r = n.id === studyId ? 0 : ring * (0.85 + rand() * 0.3);
    n.x = Math.cos(a) * r;
    n.y = Math.sin(a) * r;
    n.r = sizeOf(n);
  }
  for (const n of nodes.values()) place(n);
  const centre = nodes.get(studyId);
  if (centre) { centre.fx = 0; centre.fy = 0; }

  // ---------- State ----------
  const counts = () => {
    const c = {};
    for (const n of nodes.values()) c[n.type] = (c[n.type] || 0) + 1;
    return c;
  };
  const state = {
    hidden: new Set(["paper"].filter(() => nodes.size > 140)), // a big archive starts folded away
    selected: null,
    hover: null,
    focus: 0, // 0: whole graph, 1 or 2: hops around the selection
    labels: "key",
    mode: "graph",
  };
  let alpha = 1;
  let running = false;
  let transform = { x: 0, y: 0, k: 1 };

  // ---------- Markup ----------
  setHTML(root, html`<div class="kg">
    <div class="kg-bar">
      <label class="search-field kg-search">${icon("search")}<span class="sr-only">Find a node</span>
        <input class="field" type="search" placeholder="Find a finding, paper, person, crop…" autocomplete="off" list="kg-list-${data.study}">
        <datalist id="kg-list-${data.study}"></datalist></label>
      <div class="seg" role="group" aria-label="How much to show">
        <button type="button" data-focus="0" aria-pressed="true">Everything</button>
        <button type="button" data-focus="1" aria-pressed="false" disabled>Neighbours</button>
        <button type="button" data-focus="2" aria-pressed="false" disabled>2 steps</button>
      </div>
      <div class="seg" role="group" aria-label="View">
        <button type="button" data-mode="graph" aria-pressed="true">Graph</button>
        <button type="button" data-mode="table" aria-pressed="false">Table</button>
      </div>
    </div>
    <div class="chips kg-legend" role="group" aria-label="Show or hide node types"></div>
    <div class="kg-stage">
      <div class="kg-canvas">
        <svg class="kg-svg" role="img" aria-label="Knowledge graph. Use the search box or the table view to explore it with a keyboard.">
          <g class="kg-view"><g class="kg-links"></g><g class="kg-nodes"></g></g>
        </svg>
        <div class="kg-zoom">
          <button type="button" class="btn btn-sm" data-zoom="in" aria-label="Zoom in">+</button>
          <button type="button" class="btn btn-sm" data-zoom="out" aria-label="Zoom out">−</button>
          <button type="button" class="btn btn-sm" data-zoom="fit">Fit</button>
          <button type="button" class="btn btn-sm" data-labels aria-pressed="false">All labels</button>
        </div>
        <p class="kg-hint">Drag to move · Ctrl or ⌘ + scroll to zoom · select a node for its links</p>
      </div>
      <aside class="kg-panel" aria-live="polite"></aside>
    </div>
    <div class="kg-table" hidden></div>
  </div>`);

  const svg = $(".kg-svg", root);
  const view = $(".kg-view", root);
  const linkLayer = $(".kg-links", root);
  const nodeLayer = $(".kg-nodes", root);
  const panel = $(".kg-panel", root);
  const tableBox = $(".kg-table", root);
  const input = $(".kg-search input", root);

  // ---------- Visibility ----------
  function hops(start, depth) {
    const seen = new Set([start]);
    let frontier = [start];
    for (let d = 0; d < depth; d++) {
      const next = [];
      for (const n of frontier) for (const l of n.links) for (const m of [l.s, l.t]) if (!seen.has(m)) { seen.add(m); next.push(m); }
      frontier = next;
    }
    return seen;
  }
  function visibleNodes() {
    if (state.selected && state.focus) return [...hops(state.selected, state.focus)];
    // Everything still connected to the study through the types that are switched on,
    // so hiding papers does not leave their topics and authors floating loose.
    const open = (n) => !state.hidden.has(n.type);
    const start = centre && open(centre) ? centre : null;
    if (!start) return [...nodes.values()].filter((n) => open(n) && n.links.some((l) => open(l.s === n ? l.t : l.s)));
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length) {
      const n = queue.shift();
      for (const l of n.links) {
        const m = l.s === n ? l.t : l.s;
        if (!seen.has(m) && open(m)) { seen.add(m); queue.push(m); }
      }
    }
    if (state.selected) seen.add(state.selected);
    return [...seen];
  }

  let shown = new Set();
  let shownLinks = [];
  function rebuild() {
    shown = new Set(visibleNodes());
    shownLinks = links.filter((l) => shown.has(l.s) && shown.has(l.t));
    setHTML(linkLayer, html`${shownLinks.map((l, i) => html`<line data-l="${i}"></line>`)}`);
    const parts = [];
    for (const n of shown) {
      const t = NODE_TYPES[n.type] || NODE_TYPES.topic;
      const cls = ["kg-n", `kg-${n.type}`, n.toneClass, n.direction ? `kg-dir-${n.direction === "zero" ? "none" : n.direction}` : "", n.external ? "kg-external" : "", n.indexed ? "kg-indexed" : ""].filter(Boolean).join(" ");
      const labelled = t.labelled || n.links.length >= 9 || (n.type === "person" && n.indexed);
      parts.push(`<g class="kg-node${labelled ? " kg-labelled" : ""}" data-id="${escAttr(n.id)}">${shapePath(t.shape, n.r, cls)}<text dy="${-n.r - 4}">${escText(n.label)}</text></g>`);
    }
    nodeLayer.innerHTML = parts.join("");
    nodeEls = new Map($$(".kg-node", nodeLayer).map((el) => [el.dataset.id, el]));
    linkEls = $$("line", linkLayer);
    paintState();
    draw();
  }
  let nodeEls = new Map();
  let linkEls = [];

  // ---------- Simulation ----------
  function tick() {
    const list = [...shown];
    const n = list.length;
    // Springs
    for (const l of shownLinks) {
      const { s, t } = l;
      let dx = t.x + t.vx - s.x - s.vx;
      let dy = t.y + t.vy - s.y - s.vy;
      const dist = Math.hypot(dx, dy) || 1e-6;
      const want = LINK_LENGTH[l.type] || 70;
      const k = ((dist - want) / dist) * alpha * 0.35;
      dx *= k; dy *= k;
      const ds = s.links.length, dt = t.links.length;
      const bias = ds / (ds + dt);
      t.vx -= dx * bias; t.vy -= dy * bias;
      s.vx += dx * (1 - bias); s.vy += dy * (1 - bias);
    }
    // Repulsion and collision between every pair (a study graph has at most a few hundred nodes).
    for (let i = 0; i < n; i++) {
      const a = list[i];
      const qa = -28 - a.r * 9;
      for (let j = i + 1; j < n; j++) {
        const b = list[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1e-6) { dx = rand() - 0.5; dy = rand() - 0.5; d2 = dx * dx + dy * dy; }
        if (d2 < 90000) {
          const qb = -28 - b.r * 9;
          const l = d2 < 1 ? Math.sqrt(d2) : d2;
          a.vx += (dx * qb * alpha) / l; a.vy += (dy * qb * alpha) / l;
          b.vx -= (dx * qa * alpha) / l; b.vy -= (dy * qa * alpha) / l;
        }
        const min = a.r + b.r + 7;
        if (d2 < min * min) {
          const d = Math.sqrt(d2);
          const push = ((min - d) / d) * 0.5;
          a.x -= dx * push; a.y -= dy * push;
          b.x += dx * push; b.y += dy * push;
        }
      }
    }
    for (const node of list) {
      node.vx -= node.x * 0.012 * alpha;
      node.vy -= node.y * 0.012 * alpha;
      if (node.fx != null) { node.x = node.fx; node.y = node.fy; node.vx = node.vy = 0; continue; }
      node.vx *= 0.55; node.vy *= 0.55;
      node.x += node.vx; node.y += node.vy;
    }
    alpha += (0 - alpha) * 0.0228;
  }

  function run(heat = 0.6) {
    alpha = Math.max(alpha, heat);
    if (running) return;
    running = true;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const step = () => {
      if (!root.isConnected) { running = false; return; }
      // With reduced motion, settle in one go and draw once.
      const ticks = reduce ? 300 : 2;
      for (let i = 0; i < ticks && alpha > 0.004; i++) tick();
      draw();
      if (alpha > 0.004 && !reduce) requestAnimationFrame(step);
      else { running = false; if (!userMoved) fit(); }
    };
    requestAnimationFrame(step);
  }

  function draw() {
    shownLinks.forEach((l, i) => {
      const el = linkEls[i];
      if (!el) return;
      el.setAttribute("x1", l.s.x.toFixed(1)); el.setAttribute("y1", l.s.y.toFixed(1));
      el.setAttribute("x2", l.t.x.toFixed(1)); el.setAttribute("y2", l.t.y.toFixed(1));
    });
    for (const n of shown) nodeEls.get(n.id)?.setAttribute("transform", `translate(${n.x.toFixed(1)},${n.y.toFixed(1)})`);
  }

  // ---------- Highlighting ----------
  function paintState() {
    const focus = state.hover || state.selected;
    const near = focus ? hops(focus, 1) : null;
    svg.classList.toggle("is-focused", Boolean(focus));
    svg.classList.toggle("kg-all-labels", state.labels === "all");
    for (const [id, el] of nodeEls) {
      const n = nodes.get(id);
      el.classList.toggle("is-near", Boolean(near?.has(n)));
      el.classList.toggle("is-selected", n === state.selected);
    }
    shownLinks.forEach((l, i) => linkEls[i]?.classList.toggle("is-near", Boolean(focus && (l.s === focus || l.t === focus))));
  }

  // ---------- Zoom and pan ----------
  let fitted = false;
  let userMoved = false; // once someone zooms or pans, the view stays where they put it
  function applyTransform() {
    view.setAttribute("transform", `translate(${transform.x.toFixed(1)},${transform.y.toFixed(1)}) scale(${transform.k.toFixed(3)})`);
    svg.style.setProperty("--kg-k", transform.k.toFixed(3));
  }
  function size() {
    const r = svg.getBoundingClientRect();
    return { w: r.width || 800, h: r.height || 560 };
  }
  function fit() {
    const list = [...shown];
    if (!list.length) return;
    // The drawn box, labels included, in graph units.
    let box;
    try { box = $(".kg-nodes", root).getBBox(); } catch { box = null; }
    const xs = list.map((n) => n.x), ys = list.map((n) => n.y);
    const pad = 16;
    const minX = Math.min(box?.width ? box.x : Infinity, ...xs) - pad, maxX = Math.max(box?.width ? box.x + box.width : -Infinity, ...xs) + pad;
    const minY = Math.min(box?.height ? box.y : Infinity, ...ys) - pad, maxY = Math.max(box?.height ? box.y + box.height : -Infinity, ...ys) + pad;
    const { w, h } = size();
    const k = clamp(Math.min(w / (maxX - minX), h / (maxY - minY)), 0.2, 2.5);
    transform = { k, x: w / 2 - ((minX + maxX) / 2) * k, y: h / 2 - ((minY + maxY) / 2) * k };
    fitted = true;
    applyTransform();
  }
  function zoomAt(factor, cx, cy) {
    userMoved = true;
    const k = clamp(transform.k * factor, 0.15, 5);
    const f = k / transform.k;
    transform = { k, x: cx - (cx - transform.x) * f, y: cy - (cy - transform.y) * f };
    applyTransform();
  }
  function centreOn(n) {
    userMoved = true;
    const { w, h } = size();
    transform = { ...transform, x: w / 2 - n.x * transform.k, y: h / 2 - n.y * transform.k };
    applyTransform();
  }
  const toGraph = (clientX, clientY) => {
    const r = svg.getBoundingClientRect();
    return { x: (clientX - r.left - transform.x) / transform.k, y: (clientY - r.top - transform.y) / transform.k };
  };

  svg.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) return; // a plain scroll keeps scrolling the page
    e.preventDefault();
    const r = svg.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0022), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  const pointers = new Map();
  let drag = null;
  let pinch = null;
  svg.addEventListener("pointerdown", (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    svg.setPointerCapture(e.pointerId);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: transform.k };
      drag = null;
      return;
    }
    const el = e.target.closest(".kg-node");
    const node = el ? nodes.get(el.dataset.id) : null;
    drag = { node, x: e.clientX, y: e.clientY, tx: transform.x, ty: transform.y, moved: false };
    if (node && node.id !== studyId) { node.fx = node.x; node.fy = node.y; }
  });
  svg.addEventListener("pointermove", (e) => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const r = svg.getBoundingClientRect();
      zoomAt((pinch.k * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d) / transform.k, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      return;
    }
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (!drag.moved) return;
      if (drag.node && drag.node.id !== studyId) {
        const p = toGraph(e.clientX, e.clientY);
        drag.node.fx = p.x; drag.node.fy = p.y;
        run(0.25);
      } else if (!drag.node) {
        userMoved = true;
        transform = { ...transform, x: drag.tx + dx, y: drag.ty + dy };
        applyTransform();
      }
      return;
    }
    const el = e.target.closest?.(".kg-node");
    const node = el ? nodes.get(el.dataset.id) : null;
    if (node !== state.hover) { state.hover = node; paintState(); }
    if (node) showTip(node, e.clientX, e.clientY); else hideTip();
  });
  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!drag) return;
    const { node, moved } = drag;
    if (node && node.id !== studyId) { node.fx = null; node.fy = null; }
    if (!moved && e.type === "pointerup") select(node || null);
    drag = null;
  };
  svg.addEventListener("pointerup", endPointer);
  svg.addEventListener("pointercancel", endPointer);
  svg.addEventListener("pointerleave", () => { if (state.hover) { state.hover = null; paintState(); } hideTip(); });

  // ---------- Tooltip ----------
  const tipEl = document.getElementById("tooltip");
  function showTip(n, x, y) {
    if (!tipEl) return;
    setHTML(tipEl, html`<b>${n.title || n.label}</b><span class="v">${(NODE_TYPES[n.type] || {}).label || n.type}${n.year ? ` · ${n.year}` : ""} · ${plural(n.links.length, "link")}</span>`);
    tipEl.hidden = false;
    const r = tipEl.getBoundingClientRect();
    tipEl.style.left = Math.min(x + 14, innerWidth - r.width - 12) + "px";
    tipEl.style.top = Math.min(y + 14, innerHeight - r.height - 12) + "px";
  }
  function hideTip() { if (tipEl) tipEl.hidden = true; }

  // ---------- Details panel ----------
  function relationText(l, from) {
    const verb = relations[l.type] || l.type;
    return l.s === from ? verb : `← ${verb}`;
  }
  function citeLink(key) {
    const c = typeof key === "string" ? cites[key] : key;
    if (!c) return "";
    const url = c.url || (c.doi ? `https://doi.org/${c.doi}` : "");
    const label = c.label || (c.title ? c.title.split(" · ")[0] : "Source");
    return url ? html`<a class="ext" href="${url}" target="_blank" rel="noopener">${label}</a>` : label;
  }
  function renderPanel() {
    const n = state.selected;
    if (!n) {
      const c = counts();
      setHTML(panel, html`<p class="kicker">How to read it</p>
        <p class="kg-panel-lead">Every node is something the atlas records about this study, and every line is a
          documented relationship with its source. ${plural(nodes.size, "node")} and ${plural(links.length, "link")}.</p>
        <ul class="kg-counts">${TYPE_ORDER.filter((t) => c[t]).map((t) => html`<li>${raw(glyph(t))}<span>${NODE_TYPES[t].plural}</span><b class="num">${c[t]}</b></li>`)}</ul>
        <p class="note-line">Select any node to see what it connects to. ${state.hidden.has("paper") ? "Papers, and what links only through them, are hidden to start with: switch them on above." : ""}</p>`);
      return;
    }
    const t = NODE_TYPES[n.type] || { label: n.type };
    const groups = new Map();
    for (const l of n.links) {
      const other = l.s === n ? l.t : l.s;
      const key = relationText(l, n);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ l, other });
    }
    const actions = options.actionsFor ? options.actionsFor(n) : defaultActions(n);
    setHTML(panel, html`
      <p class="kicker kg-kicker">${raw(glyph(n.type, n.toneClass || (n.direction ? `kg-dir-${n.direction === "zero" ? "none" : n.direction}` : "")))}${t.label}${n.year ? html` · <span class="num">${n.year}</span>` : ""}</p>
      <h3 class="kg-title">${n.title || n.label}</h3>
      ${n.direction ? html`<p class="kg-dir">${DIRECTION_LABEL[n.direction] || ""}</p>` : ""}
      ${n.venue ? html`<p class="kg-meta">${n.venue}</p>` : ""}
      ${n.detail ? html`<p class="kg-detail">${n.detail}</p>` : ""}
      ${n.caveat ? html`<p class="kg-detail"><b>Caveat.</b> ${n.caveat}</p>` : ""}
      ${n.author ? html`<p class="kg-meta">Shared by ${n.author}</p>` : ""}
      <div class="btn-row kg-actions">${actions}
        <button type="button" class="btn btn-sm btn-ghost" data-kg-clear>Clear selection</button></div>
      <h4 class="kg-sub">Links <span class="num">${n.links.length}</span></h4>
      <dl class="kg-rel">${[...groups].map(([verb, items]) => html`<dt>${verb}</dt><dd><ul>${items
        .sort((a, b) => String(a.other.label).localeCompare(String(b.other.label)))
        .slice(0, 40)
        .map(({ l, other }) => html`<li><button type="button" class="link-btn" data-kg-go="${other.id}">${other.label}</button>${l.values ? html` <span class="muted">${l.values}</span>` : ""}${l.role ? html` <span class="muted">${l.role}</span>` : ""}</li>`)}${items.length > 40 ? html`<li class="muted">and ${items.length - 40} more</li>` : ""}</ul></dd>`)}</dl>
      ${n.links.some((l) => l.cite) ? html`<p class="note-line">Sources: ${uniqueCites(n).map((c, i) => html`${i ? " · " : ""}${citeLink(c)}`)}</p>` : ""}`);
  }
  function uniqueCites(n) {
    return [...new Set(n.links.map((l) => l.cite).filter(Boolean))].slice(0, 6);
  }
  function defaultActions(n) {
    if (!n.url) return "";
    const external = /^https?:/.test(n.url);
    return html`<a class="btn btn-sm btn-primary${external ? " ext" : ""}" href="${external ? n.url : base + n.url}" ${external ? raw('target="_blank" rel="noopener"') : ""}>Open</a>`;
  }

  function select(n, { centre = false } = {}) {
    state.selected = n;
    for (const b of $$("[data-focus]", root)) {
      b.disabled = !n && b.dataset.focus !== "0";
      b.setAttribute("aria-pressed", String(Number(b.dataset.focus) === (n ? state.focus : 0)));
    }
    if (!n && state.focus) { state.focus = 0; rebuild(); run(0.3); }
    if (n && state.hidden.has(n.type) && !state.focus) { state.hidden.delete(n.type); renderLegend(); rebuild(); run(0.3); }
    if (n && state.focus) { rebuild(); run(0.5); }
    paintState();
    renderPanel();
    if (n && centre) centreOn(n);
    options.onSelect?.(n);
    if (state.mode === "table") renderTable();
  }

  // ---------- Legend ----------
  function renderLegend() {
    const c = counts();
    setHTML($(".kg-legend", root), html`${TYPE_ORDER.filter((t) => c[t]).map((t) => html`<button type="button" class="chip kg-chip" data-type="${t}" aria-pressed="${String(!state.hidden.has(t))}">${raw(glyph(t))}${NODE_TYPES[t].plural}<span class="n">${c[t]}</span></button>`)}`);
  }

  // ---------- Table view ----------
  function renderTable() {
    const n = state.selected;
    const rows = (n ? links.filter((l) => l.s === n || l.t === n) : shownLinks)
      .slice().sort((a, b) => a.type.localeCompare(b.type) || String(a.s.label).localeCompare(String(b.s.label)));
    setHTML(tableBox, html`<p class="note-line">${n ? html`Links of <b>${n.label}</b>.` : "Every link among the node types shown above."} ${plural(rows.length, "link")}.</p>
      <div class="table-scroll"><table class="plain kg-tab">
        <thead><tr><th scope="col">From</th><th scope="col">Relationship</th><th scope="col">To</th><th scope="col">Source</th></tr></thead>
        <tbody>${rows.slice(0, 600).map((l) => html`<tr>
          <td><button type="button" class="link-btn" data-kg-go="${l.s.id}">${l.s.label}</button><small>${NODE_TYPES[l.s.type]?.label || ""}</small></td>
          <td>${relations[l.type] || l.type}${l.values ? html`<small>${l.values}</small>` : ""}</td>
          <td><button type="button" class="link-btn" data-kg-go="${l.t.id}">${l.t.label}</button><small>${NODE_TYPES[l.t.type]?.label || ""}</small></td>
          <td>${l.cite ? citeLink(l.cite) : ""}</td></tr>`)}</tbody>
      </table></div>${rows.length > 600 ? html`<p class="note-line">Showing the first 600. Narrow it by type or select a node.</p>` : ""}`);
  }

  // ---------- Controls ----------
  root.addEventListener("click", (e) => {
    const chip = e.target.closest(".kg-chip");
    if (chip) {
      const t = chip.dataset.type;
      if (state.hidden.has(t)) state.hidden.delete(t); else state.hidden.add(t);
      if (state.selected && state.hidden.has(state.selected.type) && !state.focus) state.selected = null;
      renderLegend(); rebuild(); run(0.4); renderPanel();
      if (state.mode === "table") renderTable();
      return;
    }
    const go = e.target.closest("[data-kg-go]");
    if (go) { const n = nodes.get(go.dataset.kgGo); if (n) { if (state.mode === "table") setMode("graph"); select(n, { centre: true }); } return; }
    if (e.target.closest("[data-kg-clear]")) { select(null); return; }
    const f = e.target.closest("[data-focus]");
    if (f && !f.disabled) { state.focus = Number(f.dataset.focus); select(state.selected); rebuild(); run(0.5); fitted = false; return; }
    const m = e.target.closest("[data-mode]");
    if (m) { setMode(m.dataset.mode); return; }
    const z = e.target.closest("[data-zoom]");
    if (z) {
      const { w, h } = size();
      if (z.dataset.zoom === "fit") { fit(); userMoved = false; } else zoomAt(z.dataset.zoom === "in" ? 1.3 : 1 / 1.3, w / 2, h / 2);
      return;
    }
    const lab = e.target.closest("[data-labels]");
    if (lab) { state.labels = state.labels === "all" ? "key" : "all"; lab.setAttribute("aria-pressed", String(state.labels === "all")); paintState(); }
  });
  function setMode(mode) {
    state.mode = mode;
    for (const b of $$("[data-mode]", root)) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
    $(".kg-stage", root).hidden = mode !== "graph";
    tableBox.hidden = mode !== "table";
    if (mode === "table") renderTable();
  }

  function fillSearch() {
    const options = [...nodes.values()].sort((a, b) => String(a.label).localeCompare(String(b.label)))
      .map((n) => `<option value="${escAttr(n.label)}">${escText(NODE_TYPES[n.type]?.label || n.type)}</option>`);
    $("datalist", root).innerHTML = options.join("");
  }
  input.addEventListener("change", () => findAndSelect(input.value));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); findAndSelect(input.value); } });
  function findAndSelect(text) {
    const q = fold(text).trim();
    if (!q) return;
    const list = [...nodes.values()];
    const n = list.find((x) => fold(x.label) === q) || list.find((x) => fold(x.label).includes(q)) || list.find((x) => fold(x.title || "").includes(q));
    if (n) {
      if (state.mode === "table") setMode("graph");
      input.blur(); // closes the suggestion list, which would otherwise swallow the next click
      select(n, { centre: true });
    }
  }

  const onResize = debounce(() => { if (!state.selected) fit(); }, 200);
  addEventListener("resize", onResize);

  // ---------- Start ----------
  renderLegend();
  fillSearch();
  rebuild();
  for (let i = 0; i < 120; i++) tick(); // settle most of the way before the first frame
  draw();
  fit();
  renderPanel();
  run(0.3);

  return {
    nodes,
    select(id, opts) { const n = nodes.get(id); if (n) select(n, { centre: true, ...opts }); },
    /** Add items shared by the program team; each links to the nodes it names. */
    addItems(items) {
      let added = 0;
      for (const item of items) {
        const id = `item:${item.id}`;
        if (nodes.has(id)) continue;
        const n = addNode({ id, type: "item", label: item.title.length > 60 ? item.title.slice(0, 59) + "…" : item.title, title: item.title,
          year: item.year, detail: item.summary, author: item.author_name, url: item.href, kind: item.kind });
        const targets = (item.links || []).map((l) => ({ ...l, n: nodes.get(l.node) })).filter((l) => l.n);
        if (!targets.length && centre) targets.push({ n: centre, relation: "about" });
        for (const t of targets) addLink({ source: id, target: t.n.id, type: "shared", relation: t.relation });
        place(n);
        const anchor = targets[0]?.n;
        if (anchor) { n.x = anchor.x + (rand() - 0.5) * 40; n.y = anchor.y + (rand() - 0.5) * 40; }
        added++;
      }
      if (added) {
        relations.shared = relations.shared || "was shared about";
        renderLegend(); fillSearch(); rebuild(); run(0.5); renderPanel();
      }
      return added;
    },
  };
}

function escText(s) {
  return String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
}
function escAttr(s) {
  return escText(s).replace(/"/g, "&quot;");
}
