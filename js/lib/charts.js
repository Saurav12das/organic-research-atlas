// Small HTML/CSS chart builders. Text stays real HTML so it wraps, scales with
// the reader's font size and stays selectable; positions are percentages.
import { html } from "./util.js";

/** Round a span outward to "nice" tick values. */
export function niceTicks(min, max, target = 5) {
  const span = max - min || 1;
  const raw = span / target;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => span / s <= target) || 10 * pow;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Number(v.toFixed(6)));
  return { lo, hi, ticks };
}

/**
 * Horizontal row chart: one row per item, with either a bar from a baseline
 * (`kind: "bar"`) or a point with an interval (`kind: "interval"`).
 *
 * rows: [{ id, label, sub, value, lo, hi, text }]
 * scale: { min, max, ticks, log, baseline, format(tick), baselineLabel }
 */
export function rowChart({ rows, scale, kind = "bar", axisLabel = "" }) {
  const pos = (v) => {
    const t = scale.log
      ? (Math.log(v) - Math.log(scale.min)) / (Math.log(scale.max) - Math.log(scale.min))
      : (v - scale.min) / (scale.max - scale.min);
    return Math.min(100, Math.max(0, t * 100));
  };
  const base = pos(scale.baseline);
  const grid = html`<div class="rc-grid" aria-hidden="true">
    ${scale.ticks.map((t) => html`<i class="${t === scale.baseline ? "is-base" : ""}" style="left:${pos(t).toFixed(2)}%"></i>`)}
  </div>`;

  return html`<div class="rc rc--${kind}">
    ${rows.map((row) => {
      const x = pos(row.value);
      let marks;
      if (kind === "bar") {
        const left = Math.min(x, base);
        const width = Math.abs(x - base);
        marks = html`<i class="rc-bar ${row.value < scale.baseline ? "is-neg" : "is-pos"}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%"></i>`;
      } else {
        const lo = row.lo != null ? pos(row.lo) : x;
        const hi = row.hi != null ? pos(row.hi) : x;
        marks = html`<i class="rc-whisker" style="left:${lo.toFixed(2)}%;width:${(hi - lo).toFixed(2)}%"></i>
          <i class="rc-dot" style="left:${x.toFixed(2)}%"></i>`;
      }
      return html`<button type="button" class="rc-row" data-row="${row.id}">
        <span class="rc-label"><b>${row.label}</b><small>${row.sub}</small></span>
        <span class="rc-plot">${grid}${marks}</span>
        <span class="rc-value num">${row.text}</span>
      </button>`;
    })}
    <div class="rc-row rc-axis" aria-hidden="true">
      <span class="rc-label">${axisLabel}</span>
      <span class="rc-plot">
        ${scale.ticks.map((t) => html`<em class="${t === scale.baseline ? "is-base" : ""}" style="left:${pos(t).toFixed(2)}%">${scale.format(t)}</em>`)}
      </span>
      <span class="rc-value"></span>
    </div>
  </div>`;
}

/** Ranked, clickable bars: one hue, value at the tip. items: [{ key, label, n }] */
export function rankBars(items, { active = "", attr = "data-key" } = {}) {
  const max = Math.max(1, ...items.map((i) => i.n));
  return html`<div class="rank">
    ${items.map((item) => html`<button type="button" class="rank-row" ${attr}="${item.key}" aria-pressed="${item.key === active}">
      <span class="rank-label">${item.label}</span>
      <span class="rank-track"><i style="width:${((item.n / max) * 100).toFixed(1)}%"></i><b class="num">${item.n}</b></span>
    </button>`)}
  </div>`;
}

/** Map a count onto the five-step sequential ramp (0 = empty). */
export function seqStep(n, max) {
  if (!n) return 0;
  if (max <= 5) return Math.min(5, n);
  return Math.max(1, Math.ceil((n / max) * 5));
}
