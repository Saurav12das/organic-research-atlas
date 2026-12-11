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
 * rows: [{ id, label, sub, tag, value, lo, hi, range, text, tone }]   tone: "pos" | "neg" | ""
 * range: true draws lo..hi as one span (a reported range, not an interval round a point).
 * scale: { min, max, ticks, log, baseline, format(tick) }
 * zone: { from, to } shades part of the plot (for example "below 1").
 * ends: [left, right] names the two directions under the axis.
 */
export function rowChart({ rows, scale, kind = "bar", axisLabel = "", attr = "data-row", zone = null, ends = null }) {
  const pos = (v) => {
    const t = scale.log
      ? (Math.log(v) - Math.log(scale.min)) / (Math.log(scale.max) - Math.log(scale.min))
      : (v - scale.min) / (scale.max - scale.min);
    return Math.min(100, Math.max(0, t * 100));
  };
  const base = pos(scale.baseline);
  const band = zone ? html`<i class="rc-zone" style="left:${pos(zone.from).toFixed(2)}%;width:${(pos(zone.to) - pos(zone.from)).toFixed(2)}%"></i>` : "";
  const grid = html`<div class="rc-grid" aria-hidden="true">${band}
    ${scale.ticks.map((t) => html`<i class="${t === scale.baseline ? "is-base" : ""}" style="left:${pos(t).toFixed(2)}%"></i>`)}
  </div>`;

  return html`<div class="rc rc--${kind} ${rows.some((r) => r.range) ? "rc--ranges" : ""}">
    ${rows.map((row) => {
      const x = pos(row.value);
      const tone = row.tone ? `tone-${row.tone}` : "";
      let marks;
      if (row.range && row.lo != null && row.hi != null) {
        // A reported range has no single value: draw the whole span, no point inside it.
        const lo = pos(row.lo);
        marks = html`<i class="rc-span ${tone}" style="left:${lo.toFixed(2)}%;width:${Math.max(0.6, pos(row.hi) - lo).toFixed(2)}%"></i>`;
      } else if (kind === "bar") {
        const left = Math.min(x, base);
        const width = Math.abs(x - base);
        marks = html`<i class="rc-bar ${tone} ${row.value < scale.baseline ? "is-neg" : "is-pos"}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%"></i>`;
      } else {
        const lo = row.lo != null ? pos(row.lo) : x;
        const hi = row.hi != null ? pos(row.hi) : x;
        marks = html`<i class="rc-whisker ${tone}" style="left:${lo.toFixed(2)}%;width:${(hi - lo).toFixed(2)}%"></i>
          <i class="rc-dot ${tone}" style="left:${x.toFixed(2)}%"></i>`;
      }
      return html`<button type="button" class="rc-row" ${attr}="${row.id}">
        <span class="rc-label"><b>${row.label}</b><small>${row.sub}</small>${row.tag ? html`<small class="rc-tag">${row.tag}</small>` : ""}</span>
        <span class="rc-plot">${grid}${marks}</span>
        <span class="rc-value num">${row.text}</span>
      </button>`;
    })}
    <div class="rc-row rc-axis" aria-hidden="true">
      <span class="rc-label">${axisLabel}</span>
      <span class="rc-plot">
        ${scale.ticks.map((t, i) => {
          // Every other label counted from the baseline is minor, so a narrow screen can drop it and keep 0.
          const from = scale.ticks.indexOf(scale.baseline);
          const minor = from >= 0 && (i - from) % 2 !== 0;
          return html`<em class="${t === scale.baseline ? "is-base" : ""} ${minor ? "is-minor" : ""}" style="left:${pos(t).toFixed(2)}%">${scale.format(t)}</em>`;
        })}
      </span>
      <span class="rc-value"></span>
    </div>
    ${ends ? html`<div class="rc-row rc-ends" aria-hidden="true">
      <span class="rc-label"></span>
      <span class="rc-plot"><span class="rc-end tone-neg" style="right:${(100 - base).toFixed(2)}%">${ends[0]}</span><span class="rc-end tone-pos" style="left:${base.toFixed(2)}%">${ends[1]}</span></span>
      <span class="rc-value"></span>
    </div>` : ""}
  </div>`;
}

/** Ranked, clickable bars: one hue, value at the tip. items: [{ key, label, n }] */
export function rankBars(items, { active = "", attr = "data-key", inline = false } = {}) {
  const max = Math.max(1, ...items.map((i) => i.n));
  return html`<div class="rank ${inline ? "rank--inline" : ""}">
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

/**
 * Ranked, clickable bars split into parts that share one hue (dark then light).
 * items: [{ key, label, parts: [{ n, cls }], n }]
 */
export function stackBars(items, { active = "", attr = "data-key" } = {}) {
  const max = Math.max(1, ...items.map((i) => i.n));
  return html`<div class="rank rank--stack">
    ${items.map((item) => html`<button type="button" class="rank-row" ${attr}="${item.key}" aria-pressed="${item.key === active}">
      <span class="rank-label">${item.icon || ""}${item.label}</span>
      <span class="rank-track"><span class="rank-stack" style="width:${((item.n / max) * 100).toFixed(1)}%">
        ${item.parts.filter((part) => part.n > 0).map((part) => html`<i class="${part.cls}" style="flex-grow:${part.n}"></i>`)}
      </span><b class="num">${item.n}</b></span>
    </button>`)}
  </div>`;
}

/**
 * Dots on a shared time axis, one row per category. Dots that share a year stack.
 * rows: [{ key, label, icon, dots: [{ id, x, cls, hollow, title }] }]
 */
export function stripPlot({ rows, min, max, attr = "data-dot" }) {
  const span = Math.max(1, max - min);
  const pad = span * 0.03;
  const pos = (v) => ((v - (min - pad)) / (span + 2 * pad)) * 100;
  const ticks = niceTicks(min, max, 6).ticks.filter((t) => t >= min && t <= max && Number.isInteger(t));
  const near = span * 0.035;
  return html`<div class="strip">
    ${rows.map((row) => {
      const lanes = [];
      const placed = [...row.dots].sort((a, b) => a.x - b.x).map((dot) => {
        let lane = lanes.findIndex((last) => dot.x - last >= near);
        if (lane < 0) lane = lanes.length;
        lanes[lane] = dot.x;
        return { ...dot, lane };
      });
      const depth = Math.max(1, lanes.length);
      return html`<div class="strip-row" style="--lanes:${depth}">
        <span class="strip-label">${row.icon || ""}<span>${row.label}</span><b class="num">${row.dots.length}</b></span>
        <span class="strip-track">
          ${ticks.map((t) => html`<i class="strip-grid" style="left:${pos(t).toFixed(2)}%"></i>`)}
          ${placed.map((dot) => html`<button type="button" class="strip-dot ${dot.cls || ""} ${dot.hollow ? "is-hollow" : ""}" ${attr}="${dot.id}"
            style="left:${pos(dot.x).toFixed(2)}%;--lane:${dot.lane}" aria-label="${dot.title}"></button>`)}
        </span>
      </div>`;
    })}
    <div class="strip-row strip-axis" aria-hidden="true">
      <span class="strip-label"></span>
      <span class="strip-track">${ticks.map((t) => html`<em style="left:${pos(t).toFixed(2)}%">${t}</em>`)}</span>
    </div>
  </div>`;
}

/** Meters: how much of a whole is filled. items: [{ label, n, total, note }] */
export function meterBars(items) {
  return html`<div class="meters">
    ${items.map((item) => {
      const share = item.total ? item.n / item.total : 0;
      return html`<div class="meter" data-meter="${item.label}" tabindex="0">
        <span class="meter-label">${item.label}${item.note ? html`<small>${item.note}</small>` : ""}</span>
        <span class="meter-track"><i style="width:${(share * 100).toFixed(1)}%"></i></span>
        <span class="meter-value num"><b>${Math.round(share * 100)}%</b> <span>${item.n} of ${item.total}</span></span>
      </div>`;
    })}
  </div>`;
}

/**
 * Stacked step areas over consecutive years: how many of something existed in each year.
 * layers: [{ key, label, cls, values }] with one value per year, drawn bottom to top.
 */
export function stepArea({ years, layers, attr = "data-year" }) {
  const n = years.length;
  const totals = years.map((_, i) => layers.reduce((sum, layer) => sum + layer.values[i], 0));
  const { hi, ticks } = niceTicks(0, Math.max(1, ...totals), 4);
  const x = (i) => (i / n) * 100;
  const y = (v) => 100 - (v / hi) * 100;
  let lower = years.map(() => 0);
  const paths = layers.map((layer) => {
    const base = lower;
    const upper = base.map((v, i) => v + layer.values[i]);
    let d = "";
    upper.forEach((v, i) => { d += `${i ? "L" : "M"}${x(i).toFixed(2)},${y(v).toFixed(2)} L${x(i + 1).toFixed(2)},${y(v).toFixed(2)} `; });
    for (let i = n - 1; i >= 0; i--) d += `L${x(i + 1).toFixed(2)},${y(base[i]).toFixed(2)} L${x(i).toFixed(2)},${y(base[i]).toFixed(2)} `;
    lower = upper;
    return html`<path class="sa-area ${layer.cls}" d="${d}Z"/>`;
  });
  const labelled = years.map((year, i) => ({ year, i })).filter(({ year }) => year % 10 === 0);
  return html`<div class="sa">
    <div class="sa-yaxis" aria-hidden="true">${ticks.map((t) => html`<em style="top:${y(t).toFixed(2)}%">${t}</em>`)}</div>
    <div class="sa-plot">
      ${ticks.map((t) => html`<i class="sa-hgrid" style="top:${y(t).toFixed(2)}%"></i>`)}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${paths}</svg>
      ${years.map((year, i) => html`<i class="sa-hit" ${attr}="${year}" style="left:${x(i).toFixed(2)}%;width:${(100 / n).toFixed(3)}%"></i>`)}
    </div>
    <div class="sa-xaxis" aria-hidden="true">${labelled.map(({ year, i }) => html`<em style="left:${x(i + 0.5).toFixed(2)}%">${year}</em>`)}</div>
  </div>`;
}
