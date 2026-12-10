// A layered flow diagram (Sankey-style): columns of boxes joined by one strand per item.
//
// Every strand is one item (here, one finding), so nothing is aggregated away: a strand can
// be hovered, counted and opened. Only the first column may give an item several values
// (a study that uses three practices); such an item then leaves that column as three strands.
import { html, clamp } from "./util.js";

const UNIT_MAX = 20;   // px of height for one strand
const UNIT_MIN = 12;
const NODE_GAP = 5;    // px between boxes in a column
const TARGET = 500;    // px of strands to aim for in the tallest column
const TONE_RANK = { pos: 0, neg: 1, none: 2 };

/**
 * columns: [{ id, label, values(item) -> [{ key, label }], order?: [keys], sort?: "key", count?: false, empty?: string }]
 * items:   [{ id, tone: "pos" | "neg" | "none", ... }]
 */
export function layoutFlow(columns, items) {
  const cols = columns.map((column, index) => ({ ...column, index, byKey: new Map(), nodes: [] }));
  const nodeOf = (col, value) => {
    let node = col.byKey.get(value.key);
    if (!node) {
      node = { id: `${col.id}:${value.key}`, col, key: value.key, label: value.label, items: new Set(), in: [], out: [] };
      col.byKey.set(value.key, node);
      col.nodes.push(node);
    }
    return node;
  };

  const strands = [];
  items.forEach((item, order) => {
    const mine = cols.map((col) => {
      const values = col.values(item);
      return (values.length ? values : [{ key: "", label: col.empty || "Not recorded" }]).map((v) => nodeOf(col, v));
    });
    mine.forEach((nodes) => nodes.forEach((node) => node.items.add(item)));
    for (let gap = 0; gap < cols.length - 1; gap++) {
      for (const from of mine[gap]) for (const to of mine[gap + 1]) {
        const strand = { index: strands.length, item, order, gap, from, to };
        strands.push(strand);
        from.out.push(strand);
        to.in.push(strand);
      }
    }
  });

  for (const col of cols) for (const node of col.nodes) node.size = Math.max(node.in.length, node.out.length, 1);
  const units = (col) => col.nodes.reduce((n, node) => n + node.size, 0);
  const unit = clamp(Math.round(TARGET / Math.max(1, ...cols.map(units))), UNIT_MIN, UNIT_MAX);
  const span = (col) => units(col) * unit + (col.nodes.length - 1) * NODE_GAP;
  const height = Math.max(...cols.map(span));

  const place = (col) => {
    let y = (height - span(col)) / 2;
    for (const node of col.nodes) {
      node.y = y;
      node.h = node.size * unit;
      y += node.h + NODE_GAP;
    }
  };
  const centre = (node) => node.y + node.h / 2;
  const mean = (list, pick) => (list.length ? list.reduce((n, s) => n + centre(pick(s)), 0) / list.length : 0);
  const bySize = (a, b) => (a.key === "") - (b.key === "") || b.size - a.size || a.label.localeCompare(b.label);
  const fixed = (col) => {
    if (col.order) return (a, b) => col.order.indexOf(a.key) - col.order.indexOf(b.key);
    if (col.sort === "key") return (a, b) => (a.key === "") - (b.key === "") || a.key.localeCompare(b.key);
    return null;
  };

  // Order each column to keep strands from crossing: the first by size, the rest by where
  // their strands come from, with ties broken by where they go next.
  cols.forEach((col, c) => {
    col.nodes.sort(fixed(col) || (c === 0 ? bySize : (a, b) => mean(a.in, (s) => s.from) - mean(b.in, (s) => s.from) || bySize(a, b)));
    place(col);
  });
  for (let c = cols.length - 2; c >= 1; c--) {
    const col = cols[c];
    if (fixed(col)) continue;
    const left = new Map(col.nodes.map((node) => [node, Math.round(mean(node.in, (s) => s.from))]));
    col.nodes.sort((a, b) => left.get(a) - left.get(b) || mean(a.out, (s) => s.to) - mean(b.out, (s) => s.to) || bySize(a, b));
    place(col);
  }
  for (let c = 2; c < cols.length; c++) {
    const col = cols[c];
    if (fixed(col)) continue;
    col.nodes.sort((a, b) => mean(a.in, (s) => s.from) - mean(b.in, (s) => s.from) || bySize(a, b));
    place(col);
  }

  // Where each strand leaves and arrives, so strands between the same two boxes sit together.
  const rank = (s) => TONE_RANK[s.item.tone] ?? 3;
  for (const col of cols) {
    for (const node of col.nodes) {
      node.out.sort((a, b) => a.to.y - b.to.y || rank(a) - rank(b) || a.order - b.order);
      node.in.sort((a, b) => a.from.y - b.from.y || rank(a) - rank(b) || a.order - b.order);
      node.out.forEach((s, i) => { s.y0 = node.y + ((node.size - node.out.length) / 2 + i) * unit; });
      node.in.forEach((s, i) => { s.y1 = node.y + ((node.size - node.in.length) / 2 + i) * unit; });
    }
  }

  const nodes = new Map(cols.flatMap((col) => col.nodes.map((node) => [node.id, node])));
  return { cols, strands, nodes, items, unit, height };
}

const WIDTH = 1000; // viewBox units across; the SVG stretches sideways only
const pct = (model, col) => (model.cols.length > 1 ? (col.index / (model.cols.length - 1)) * 100 : 0);

function strandPath(model, s) {
  const step = WIDTH / (model.cols.length - 1);
  const x0 = s.gap * step;
  const x1 = x0 + step;
  const mid = (x0 + x1) / 2;
  const thick = model.unit - 1;
  const f = (n) => n.toFixed(1);
  return `M${f(x0)} ${f(s.y0)}C${f(mid)} ${f(s.y0)} ${f(mid)} ${f(s.y1)} ${f(x1)} ${f(s.y1)}`
    + `L${f(x1)} ${f(s.y1 + thick)}C${f(mid)} ${f(s.y1 + thick)} ${f(mid)} ${f(s.y0 + thick)} ${f(x0)} ${f(s.y0 + thick)}Z`;
}

/** The diagram: strands in one stretched SVG, boxes and their labels as buttons on top. */
export function flowFigure(model, { label, pinned = "" } = {}) {
  const last = model.cols.length - 1;
  return html`<div class="flow-scroll" role="group" aria-label="${label}" tabindex="0">
    <div class="flow flow--${model.cols.length}" style="--flow-h:${Math.ceil(model.height)}px">
      <div class="flow-plot">
        <svg viewBox="0 0 ${WIDTH} ${Math.ceil(model.height)}" preserveAspectRatio="none" aria-hidden="true">
          ${model.strands.map((s) => html`<path class="fl-strand fl-${s.item.tone}" data-strand="${s.index}" data-open-finding="${s.item.id}" d="${strandPath(model, s)}"/>`)}
        </svg>
        ${model.cols.map((col) => html`<span class="fl-head ${col.index === 0 ? "is-first" : ""} ${col.index === last ? "is-last" : ""}" style="left:${pct(model, col).toFixed(3)}%">${col.label}</span>`)}
        ${model.cols.map((col) => col.nodes.map((node) => html`<button type="button" class="fl-node ${col.index === 0 ? "is-first" : ""} ${col.index === last ? "is-last" : ""}"
          data-node="${node.id}" aria-pressed="${String(pinned === node.id)}" style="left:${pct(model, col).toFixed(3)}%;top:${node.y.toFixed(1)}px;height:${node.h.toFixed(1)}px">
          <span class="fl-label">${node.label}${col.count === false ? "" : html` <i>${node.items.size}</i>`}</span></button>`))}
      </div>
    </div>
  </div>`;
}

/**
 * Light up what is connected to a box or to one item; everything else steps back.
 * focus: { node } | { item } | null
 */
export function focusFlow(root, model, focus) {
  const strandsOn = new Set();
  const nodesOn = new Set();
  const take = (s) => { strandsOn.add(s.index); nodesOn.add(s.from.id); nodesOn.add(s.to.id); };
  if (focus?.node) {
    const node = focus.node;
    nodesOn.add(node.id);
    for (const s of model.strands) {
      if (!node.items.has(s.item)) continue;
      // In the box's own column, only its own strands count: a study's other practices stay quiet.
      if ((s.from.col === node.col && s.from !== node) || (s.to.col === node.col && s.to !== node)) continue;
      take(s);
    }
  } else if (focus?.item) {
    for (const s of model.strands) if (s.item === focus.item) take(s);
  }
  const flow = root.querySelector(".flow");
  if (!flow) return;
  flow.classList.toggle("has-focus", Boolean(focus));
  for (const el of flow.querySelectorAll(".fl-strand")) el.classList.toggle("is-on", strandsOn.has(Number(el.dataset.strand)));
  for (const el of flow.querySelectorAll(".fl-node")) el.classList.toggle("is-on", nodesOn.has(el.dataset.node));
}
