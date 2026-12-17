// Results by system: one measure reported for each management system over one
// or more periods. Shared by the app and the generated trial pages, so it takes
// plain series records and returns markup.
import { html, signed, safeUrl, showTip, hideTip } from "./util.js";
import { niceTicks } from "./charts.js";

// Validated together for colour-vision deficiency (all pairs): organic systems
// take green then blue, the conventional arm straw, anything else magenta.
const SLOTS = ["sys-1", "sys-2", "sys-3", "sys-4"];
const TONE_ORDER = { organic: [0, 1, 3, 2], conventional: [2, 3, 1, 0], other: [3, 2, 1, 0] };

const periodKey = (p) => `${p.year_start}-${p.year_end}-${p.time_basis}`;

export function periodText(p) {
  const span = p.year_start === p.year_end ? String(p.year_start) : `${p.year_start}–${String(p.year_end).slice(2)}`;
  return p.time_basis === "reported" ? `Reported ${span}` : span;
}

export function formatValue(value, unit = "") {
  const abs = Math.abs(value);
  const text = abs >= 1000 ? Math.round(value).toLocaleString("en-US") : String(Number(value.toFixed(abs < 10 ? 2 : 1)));
  if (/^US\$/.test(unit)) return "$" + text;
  if (/^%/.test(unit)) return text + "%";
  return text;
}

/** Add lookups to a raw series record: periods in order, a colour slot per system, values by system and period. */
export function shapeSeries(series) {
  const taken = new Set();
  const systems = series.systems.map((system) => {
    const slot = (TONE_ORDER[system.tone] || TONE_ORDER.other).find((i) => !taken.has(i)) ?? 0;
    taken.add(slot);
    return { ...system, slot: SLOTS[slot], isReference: system.key === series.reference };
  });
  const periods = [];
  const seen = new Map();
  const values = new Map();
  for (const point of series.points) {
    const key = periodKey(point);
    if (!seen.has(key)) {
      const period = { key, start: point.year_start, end: point.year_end, basis: point.time_basis, label: point.period_label || "", text: periodText(point) };
      seen.set(key, period);
      periods.push(period);
    }
    values.set(point.system + "|" + key, point.value);
  }
  periods.sort((a, b) => a.start - b.start || a.end - b.end);
  const value = (systemKey, key) => values.get(systemKey + "|" + key);
  /** Percent difference from the reference system in the same period (null when it cannot be computed). */
  const diff = (systemKey, key) => {
    if (series.kind === "relative") return systemKey === series.reference ? 0 : value(systemKey, key) ?? null;
    const v = value(systemKey, key);
    const ref = value(series.reference, key);
    if (v == null || ref == null || ref === 0) return null;
    return (100 * (v - ref)) / ref;
  };
  return { ...series, systems, periods, value, diff, referenceLabel: systems.find((s) => s.isReference)?.label || "" };
}

/** Axis labels are shortened so they fit a narrow plot: $30k rather than $30,000. */
function axisValue(value, unit = "") {
  const abs = Math.abs(value);
  if (abs < 1000) return formatValue(value, unit);
  const short = abs >= 1e6 ? Number((value / 1e6).toFixed(1)) + "M" : Number((value / 1e3).toFixed(1)) + "k";
  return /^US\$/.test(unit) ? "$" + short : short;
}

const round1 = (n) => Math.round(n * 10) / 10;
const diffText = (n) => signed(round1(n)) + "%";

/**
 * One figure for one series. `mode` is "value" (what was measured) or "diff"
 * (percent difference from the reference system). A series stored as a
 * difference is always drawn as one.
 */
export function seriesFigure(s, { mode = "value", showTrial = false, base = "", anchor = false } = {}) {
  const asDiff = mode === "diff" || s.kind === "relative";
  const multi = s.periods.length > 1;
  const unit = asDiff ? `% difference from ${s.referenceLabel.toLowerCase()}` : s.unit;
  const sourceUrl = safeUrl(s.ref?.url);
  const reportedOnly = s.periods.every((p) => p.basis === "reported");
  return html`<figure class="sr" data-series="${s.id}" ${anchor ? html`id="series-${s.id}"` : ""}>
    <figcaption>
      ${showTrial ? html`<a class="sr-trial" href="${base}?trial=${s.project.id}" data-trial="${s.project.id}">${s.project.short || s.project.name}</a>` : ""}
      <h3>${s.measure}</h3>
      <p><span>${unit}</span>${multi ? "" : html`<span class="sr-period ${reportedOnly ? "is-reported" : ""}">${s.periods[0].text}</span>`}${s.depth_cm ? html`<span>${s.depth_cm}</span>` : ""}</p>
    </figcaption>
    ${multi ? lines(s, asDiff) : bars(s, asDiff)}
    ${multi ? legend(s) : ""}
    <div class="sr-foot">
      ${s.note ? html`<p class="sr-note">${s.note}</p>` : ""}
      <p class="sr-source">${sourceUrl ? html`<a class="ext" href="${sourceUrl}" target="_blank" rel="noopener">${s.ref.label}</a>` : s.ref?.label || ""}
        <span>· read from the ${s.basis === "text" ? "text" : s.basis}</span></p>
      <details class="sr-table"><summary>Show as a table</summary>${table(s)}</details>
    </div>
  </figure>`;
}

function legend(s) {
  return html`<div class="legend-inline sr-legend">${s.systems.map((sys) => html`<span><i class="sr-key ${sys.slot}"></i>${sys.label}${sys.isReference ? " (reference)" : ""}</span>`)}</div>`;
}

// One period: a horizontal bar per system from a zero baseline.
function bars(s, asDiff) {
  const period = s.periods[0];
  const rows = s.systems.map((sys) => {
    const raw = asDiff ? s.diff(sys.key, period.key) : s.value(sys.key, period.key);
    return { sys, raw, missing: raw == null };
  });
  const numbers = rows.filter((r) => !r.missing).map((r) => r.raw);
  const { lo, hi, ticks } = niceTicks(Math.min(0, ...numbers), Math.max(0, ...numbers), 3);
  const pos = (v) => ((v - lo) / (hi - lo || 1)) * 100;
  const zero = pos(0);
  return html`<div class="sr-bars ${asDiff ? "is-diff" : ""}">
    ${rows.map(({ sys, raw, missing }) => {
      const x = missing ? zero : pos(raw);
      const text = missing ? "n/a" : asDiff ? (sys.isReference ? "reference" : diffText(raw)) : formatValue(raw, s.unit);
      return html`<button type="button" class="sr-row" data-system="${sys.key}" data-period="${period.key}">
        <span class="sr-label"><i class="sr-key ${sys.slot}"></i>${sys.label}</span>
        <span class="sr-track">
          ${ticks.map((t) => html`<i class="sr-grid ${t === 0 ? "is-base" : ""}" style="left:${pos(t).toFixed(2)}%"></i>`)}
          ${missing || (asDiff && sys.isReference) ? html`<i class="sr-ref" style="left:${zero.toFixed(2)}%"></i>`
            : html`<i class="sr-bar ${sys.slot} ${raw < 0 ? "is-neg" : "is-pos"}" style="left:${Math.min(x, zero).toFixed(2)}%;width:${Math.abs(x - zero).toFixed(2)}%"></i>`}
        </span>
        <span class="sr-value num ${asDiff && sys.isReference ? "is-ref" : ""}">${text}</span>
      </button>`;
    })}
    <div class="sr-row sr-axis" aria-hidden="true">
      <span class="sr-label"></span>
      <span class="sr-track">${ticks.map((t) => html`<em style="left:${pos(t).toFixed(2)}%">${asDiff ? (t === 0 ? "0" : signed(t) + "%") : axisValue(t, s.unit)}</em>`)}</span>
      <span class="sr-value"></span>
    </div>
  </div>`;
}

// The line plot is 220px tall (see .sr-lines). Dots are 10px wide with a 2px ring, so two
// dots closer than DOT_CLEAR vertically are set DOT_STEP apart horizontally.
const PLOT_HEIGHT = 220;
const DOT_CLEAR = 9;
const DOT_STEP = 9;

// Several periods: a line per system through the middle of each period.
function lines(s, asDiff) {
  const get = (sys, period) => (asDiff ? s.diff(sys.key, period.key) : s.value(sys.key, period.key));
  const all = s.systems.flatMap((sys) => s.periods.map((p) => get(sys, p))).filter((v) => v != null);
  const { lo, hi, ticks } = niceTicks(asDiff ? Math.min(0, ...all) : Math.min(...all), asDiff ? Math.max(0, ...all) : Math.max(...all), 4);
  const first = Math.min(...s.periods.map((p) => p.start));
  const last = Math.max(...s.periods.map((p) => p.end));
  const pad = Math.max(1, (last - first) * 0.04);
  const x = (year) => ((year - (first - pad)) / (last - first + 2 * pad)) * 100;
  const y = (v) => 100 - ((v - lo) / (hi - lo || 1)) * 100;
  const mid = (p) => (p.start + p.end) / 2;
  const edges = s.periods.map((p, i) => ({
    left: i === 0 ? 0 : x((mid(s.periods[i - 1]) + mid(p)) / 2),
    right: i === s.periods.length - 1 ? 100 : x((mid(p) + mid(s.periods[i + 1])) / 2),
  }));
  const yearTicks = niceTicks(first, last, 5).ticks.filter((t) => t >= first - pad && t <= last + pad && Number.isInteger(t));
  // Systems whose values nearly coincide in a period would hide one another's dot, so those
  // dots sit side by side. The line still runs through the true position.
  const nudge = new Map();
  for (const p of s.periods) {
    const here = s.systems.map((sys) => ({ sys, v: get(sys, p) })).filter((d) => d.v != null)
      .sort((m, n) => y(m.v) - y(n.v));
    let group = [];
    const flush = () => {
      if (group.length > 1) {
        group.sort((m, n) => s.systems.indexOf(m.sys) - s.systems.indexOf(n.sys))
          .forEach((d, i) => nudge.set(`${d.sys.key}|${p.key}`, (i - (group.length - 1) / 2) * DOT_STEP));
      }
      group = [];
    };
    for (const d of here) {
      if (group.length && (y(d.v) - y(group[group.length - 1].v)) * (PLOT_HEIGHT / 100) >= DOT_CLEAR) flush();
      group.push(d);
    }
    flush();
  }
  return html`<div class="sr-lines">
    <div class="sr-yaxis" aria-hidden="true">${ticks.map((t) => html`<em style="top:${y(t).toFixed(2)}%">${asDiff ? signed(t) + "%" : axisValue(t, s.unit)}</em>`)}</div>
    <div class="sr-plot">
      ${ticks.map((t) => html`<i class="sr-hgrid ${asDiff && t === 0 ? "is-base" : ""}" style="top:${y(t).toFixed(2)}%"></i>`)}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        ${s.systems.map((sys) => {
          const pts = s.periods.map((p) => ({ p, v: get(sys, p) })).filter((d) => d.v != null);
          return html`<polyline class="sr-line ${sys.slot}" points="${pts.map((d) => `${x(mid(d.p)).toFixed(2)},${y(d.v).toFixed(2)}`).join(" ")}"/>
            ${pts.filter((d) => d.p.end > d.p.start).map((d) => html`<line class="sr-extent ${sys.slot}" x1="${x(d.p.start).toFixed(2)}" x2="${x(d.p.end).toFixed(2)}" y1="${y(d.v).toFixed(2)}" y2="${y(d.v).toFixed(2)}"/>`)}`;
        })}
      </svg>
      ${s.systems.map((sys) => s.periods.map((p) => {
        const v = get(sys, p);
        return v == null ? "" : html`<i class="sr-dot ${sys.slot} ${p.basis === "reported" ? "is-reported" : ""}" style="left:${x(mid(p)).toFixed(2)}%;top:${y(v).toFixed(2)}%;--dx:${nudge.get(`${sys.key}|${p.key}`) || 0}px"></i>`;
      }))}
      ${s.periods.map((p, i) => html`<button type="button" class="sr-hit" data-period="${p.key}" aria-label="${p.text}"
        style="left:${edges[i].left.toFixed(2)}%;width:${(edges[i].right - edges[i].left).toFixed(2)}%"><i style="left:${(((x(mid(p)) - edges[i].left) / (edges[i].right - edges[i].left || 1)) * 100).toFixed(2)}%"></i></button>`)}
    </div>
    <div class="sr-xaxis" aria-hidden="true">${yearTicks.map((t) => html`<em style="left:${x(t).toFixed(2)}%">${t}</em>`)}</div>
  </div>`;
}

function table(s) {
  // A focusable, named scroller: a table wider than a phone card can be scrolled from the keyboard.
  return html`<div class="table-scroll" tabindex="0" role="region" aria-label="${s.measure}, as a table"><table class="plain sr-data">
    <thead><tr><th scope="col">System</th>${s.periods.map((p) => html`<th scope="col" class="r"><span class="nowrap">${p.text}</span>${p.label ? html`<small>${p.label}</small>` : ""}</th>`)}
      ${s.kind === "value" ? html`<th scope="col" class="r">Difference from ${s.referenceLabel.toLowerCase()}</th>` : ""}</tr></thead>
    <tbody>${s.systems.map((sys) => html`<tr>
      <th scope="row">${sys.label}</th>
      ${s.periods.map((p) => {
        const v = s.value(sys.key, p.key);
        return html`<td class="r num">${v == null ? (sys.isReference ? "reference" : "") : s.kind === "relative" ? diffText(v) : formatValue(v, s.unit)}</td>`;
      })}
      ${s.kind === "value" ? html`<td class="r num">${sys.isReference ? "reference" : s.periods.map((p, i) => { const d = s.diff(sys.key, p.key); return html`${i ? " · " : ""}<span class="nowrap">${d == null ? "n/a" : diffText(d)}</span>`; })}</td>` : ""}
    </tr>`)}</tbody>
  </table></div>`;
}

/** Hover and keyboard-focus readouts for every series figure inside `root`. `find(id)` returns a shaped series. */
export function bindSeries(root, find) {
  const content = (target) => {
    const figure = target.closest(".sr");
    const s = figure && find(figure.dataset.series);
    if (!s) return null;
    const period = s.periods.find((p) => p.key === target.dataset.period);
    if (!period) return null;
    const focus = target.dataset.system;
    return html`<b>${s.measure}</b><span>${period.text}${period.label ? ` · ${period.label}` : ""}</span>
      <span class="tip-rows">${s.systems.map((sys) => {
        const v = s.value(sys.key, period.key);
        const d = s.diff(sys.key, period.key);
        const main = s.kind === "relative" ? (sys.isReference ? "reference" : d == null ? "n/a" : diffText(d)) : v == null ? "n/a" : formatValue(v, s.unit);
        const extra = s.kind === "value" && !sys.isReference && d != null ? diffText(d) : s.kind === "value" && sys.isReference ? "reference" : "";
        return html`<span class="tip-row ${focus && focus !== sys.key ? "is-dim" : ""}"><i class="sr-key ${sys.slot}"></i><span class="v">${main}</span><span>${sys.label}</span><span>${extra}</span></span>`;
      })}</span>`;
  };
  const show = (target, x, y) => {
    const tip = content(target);
    if (tip) showTip(tip, x, y); else hideTip();
  };
  root.addEventListener("pointermove", (e) => {
    const target = e.target.closest?.(".sr-row[data-period], .sr-hit");
    if (target && root.contains(target)) show(target, e.clientX, e.clientY);
    else if (e.target.closest?.(".sr")) hideTip();
  });
  root.addEventListener("pointerleave", hideTip);
  root.addEventListener("focusin", (e) => {
    const target = e.target.closest?.(".sr-row[data-period], .sr-hit");
    if (!target) return;
    const r = target.getBoundingClientRect();
    show(target, r.left + r.width / 2, r.bottom);
  });
  root.addEventListener("focusout", (e) => { if (e.target.closest?.(".sr")) hideTip(); });
}

/**
 * Where each series sits on a trial's own timeline. Solid marks are measurement
 * periods; hollow marks are values placed at the year they were published.
 */
export function seriesCoverage(list, { start, end }) {
  const span = Math.max(1, end - start);
  const x = (year) => ((Math.min(end, Math.max(start, year)) - start) / span) * 100;
  const ticks = niceTicks(start, end, 6).ticks.filter((t) => t >= start && t <= end);
  return html`<div class="cov">
    ${list.map((s) => html`<div class="cov-row">
      <span class="cov-label">${s.measure}</span>
      <span class="cov-track">
        ${ticks.map((t) => html`<i class="cov-grid" style="left:${x(t).toFixed(2)}%"></i>`)}
        ${s.periods.map((p) => p.end > p.start
          ? html`<i class="cov-span" style="left:${x(p.start).toFixed(2)}%;width:${(x(p.end) - x(p.start)).toFixed(2)}%" title="${p.text}"></i>`
          : html`<i class="cov-dot ${p.basis === "reported" ? "is-reported" : ""}" style="left:${x(p.start).toFixed(2)}%" title="${p.text}"></i>`)}
      </span>
    </div>`)}
    <div class="cov-row cov-axis" aria-hidden="true"><span class="cov-label"></span><span class="cov-track">${ticks.map((t) => html`<em style="left:${x(t).toFixed(2)}%">${t}</em>`)}</span></div>
  </div>`;
}
