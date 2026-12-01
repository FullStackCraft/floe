/**
 * Framework-free chart geometry shared by the React and vanilla TypeScript examples. `chart()` maps
 * engine output to SVG marks. Renderers set the viewBox to the returned `width` and `height`, draw
 * `marks`, then draw `hover(index)` on top.
 */
export interface Series {
  label: string;
  points: { spot: number; pnl: number }[];
  /** Break-even prices, drawn as yellow dots on the zero line. */
  roots?: number[];
}
export interface ChartOptions {
  /** Current underlying price. Drawn as a dashed line and used for the hover percentage. */
  reference: number;
  xLabel?: string;
  yLabel?: string;
  /**
   * P&L chart (the default): includes zero, shades the first series green above zero and red below,
   * and shows signed dollars on hover. Set false for other values, such as implied volatility.
   */
  pnl?: boolean;
  /** Hover value format when `pnl` is false. */
  format?: (value: number) => string;
  /**
   * Rendered width in CSS pixels. Between 320 and 600 the viewBox matches it one to one, so text
   * keeps its size on phones. Wider charts scale the 600-unit layout up. Defaults to 600.
   */
  width?: number;
}
export type Mark = {
  tag: 'line' | 'text' | 'polyline' | 'polygon' | 'circle' | 'rect';
  attrs: Record<string, string | number>;
  text?: string;
};
export interface TooltipRow {
  label: string;
  value: string;
  /** Swatch color, matching the dot on the curve. */
  color: string;
  /** Value color. */
  tone?: string;
}
export interface Bounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export const colors = {
  profit: '#15803d',
  loss: '#b91c1c',
  flat: '#64748b',
  breakEven: '#eab308',
  /** Lines for every series that is not shaded. */
  lines: ['#2563eb', '#9333ea', '#475569'],
};

export const money = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
/** Signed dollars with a true minus sign, such as +$453.97 or −$267.00. */
export const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + money(Math.abs(v));
/** Green for profit, red for loss. */
export const tone = (v: number) => (v > 0 ? colors.profit : v < 0 ? colors.loss : colors.flat);
/** A price and its change from the reference, such as $352.47 (+0.81%). */
export function priceLabel(price: number, reference: number) {
  const change = Math.round((price / reference - 1) * 10000) / 100;
  return `${money(price)} (${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change).toFixed(2)}%)`;
}
/** The viewBox width for a rendered width: one to one from 320 to 600 units, 600 when wider. */
export function viewBoxWidth(rendered = 600) {
  return Math.round(Math.min(600, Math.max(320, rendered || 600)));
}
const number = (x: number) => Number(x.toFixed(2)).toLocaleString('en-US');

/**
 * Round tick values (1, 2, 2.5 or 5 times a power of ten). Picks the step with three to seven ticks
 * whose rounded-out domain wastes the least space. `extend` widens the domain to whole ticks.
 */
function ticks(min: number, max: number, extend: boolean) {
  const span = max - min || Math.abs(max) || 1;
  const power = 10 ** Math.floor(Math.log10(span / 4));
  let best: { lo: number; hi: number; step: number } | undefined;
  for (const step of [0.5, 1, 2, 2.5, 5, 10].map((m) => m * power)) {
    const lo = (extend ? Math.floor : Math.ceil)(min / step - 1e-9) * step;
    const hi = (extend ? Math.ceil : Math.floor)(max / step + 1e-9) * step;
    const count = Math.round((hi - lo) / step) + 1;
    if (count < 3 || count > 7) continue;
    if (!best || (extend ? hi - lo < best.hi - best.lo : count < (best.hi - best.lo) / best.step + 1))
      best = { lo, hi, step };
  }
  best ??= { lo: min, hi: max, step: span };
  const values: number[] = [];
  for (let i = 0; best.lo + i * best.step <= best.hi + best.step * 1e-9; i++) {
    const v = best.lo + i * best.step;
    values.push(Math.abs(v) < best.step * 1e-9 ? 0 : v);
  }
  return { lo: extend ? best.lo : min, hi: extend ? best.hi : max, values };
}

/** Linearly interpolated value at `spot`, or NaN outside the curve. Exact at sampled points. */
function valueAt(points: Series['points'], spot: number) {
  const n = points.length;
  if (!n || spot < points[0].spot || spot > points[n - 1].spot) return NaN;
  let lo = 0,
    hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid].spot <= spot) lo = mid;
    else hi = mid;
  }
  const a = points[lo],
    b = points[hi];
  return b.spot === a.spot ? a.pnl : a.pnl + ((b.pnl - a.pnl) * (spot - a.spot)) / (b.spot - a.spot);
}

/** Split a curve where it crosses zero, so each run can be shaded toward the zero line in one color. */
function runs(points: Series['points']) {
  const out: { sign: number; points: [number, number][] }[] = [];
  let run: [number, number][] = [],
    sign = 0;
  const end = (at: [number, number]) => {
    run.push(at);
    if (run.length > 1) out.push({ sign, points: run });
    run = [at];
  };
  points.forEach(({ spot, pnl }, i) => {
    const s = Math.sign(pnl);
    if (s && sign && s !== sign) {
      const prev = points[i - 1];
      end([prev.spot + ((spot - prev.spot) * prev.pnl) / (prev.pnl - pnl), 0]);
    }
    if (s === 0) {
      end([spot, 0]);
      sign = 0;
    } else {
      run.push([spot, pnl]);
      sign = s;
    }
  });
  if (run.length > 1) out.push({ sign, points: run });
  return out;
}

/**
 * A label window beside the line at `x`, or centered over it when neither side has room, as on a
 * phone. It sits at the top of `bounds` unless that would cover a y coordinate in `avoid`.
 */
export function tooltip(x: number, header: string, rows: TooltipRow[], avoid: number[], bounds: Bounds): Mark[] {
  const width =
    16 + Math.max(header.length * 6.6, ...rows.map((r) => 40 + (r.label.length + r.value.length) * 6));
  const height = 14 + 15 * (rows.length + 1);
  const left =
    x + 10 + width <= bounds.right
      ? x + 10
      : x - 10 - width >= bounds.left
        ? x - 10 - width
        : Math.max(4, Math.min(Math.max(x - width / 2, bounds.left), bounds.right - width));
  const clear = (y: number) => avoid.every((v) => v < y - 6 || v > y + height + 6);
  const high = bounds.top + 4,
    low = bounds.bottom - height - 4;
  const top = clear(high) || !clear(low) ? high : low;
  const text = (tx: number, ty: number, value: string, attrs: Mark['attrs'] = {}): Mark => ({
    tag: 'text',
    attrs: { x: tx, y: ty, fontSize: 11, fill: '#475569', ...attrs },
    text: value,
  });
  return [
    {
      tag: 'rect',
      attrs: { x: left, y: top, width, height, rx: 4, fill: '#ffffff', fillOpacity: 0.95, stroke: '#cbd5e1' },
    },
    text(left + 8, top + 18, header, { fontWeight: 600, fill: '#0f172a' }),
    ...rows.flatMap((r, i): Mark[] => {
      const ty = top + 34 + 15 * i;
      return [
        { tag: 'circle', attrs: { cx: left + 12, cy: ty - 4, r: 3.5, fill: r.color } },
        text(left + 21, ty, r.label),
        text(left + width - 8, ty, r.value, { textAnchor: 'end', fontWeight: 600, fill: r.tone ?? '#0f172a' }),
      ];
    }),
  ];
}

/** Map a pointer's clientX to the chart's viewBox units, for `nearest`. */
export function viewBoxX(svg: SVGSVGElement, clientX: number) {
  const box = svg.getBoundingClientRect();
  return ((clientX - box.left) / box.width) * svg.viewBox.baseVal.width;
}

/** Axes, shaded curve, lines and break-evens, plus the hover logic both renderers share. */
export function chart(series: Series[], options: ChartOptions) {
  const { reference, xLabel = 'Underlying price ($)', yLabel = 'P&L ($)', pnl = true } = options;
  const format = pnl ? signed : options.format ?? number;
  // Narrow charts are drawn one to one and a little taller, which leaves room for the label window.
  const width = viewBoxWidth(options.width),
    height = width < 480 ? 280 : 240;
  const all = series.flatMap((s) => s.points);
  const xMin = Math.min(...all.map((p) => p.spot)),
    xMax = Math.max(...all.map((p) => p.spot));
  const ys = all.map((p) => p.pnl).concat(pnl ? [0] : []);
  const yTicks = ticks(Math.min(...ys), Math.max(...ys), true);
  const yText = yTicks.values.map(number);
  // The plot starts just right of the longest y tick label, at about 7 units a character.
  const bounds: Bounds = {
    left: Math.max(40, 18 + 7 * Math.max(...yText.map((t) => t.length))),
    right: width - 20,
    top: 32,
    bottom: height - 50,
  };
  const { left, right, top, bottom } = bounds;
  const x = (s: number) => left + ((right - left) * (s - xMin)) / (xMax - xMin || 1);
  const y = (v: number) => bottom - ((bottom - top) * (v - yTicks.lo)) / (yTicks.hi - yTicks.lo || 1);
  const at = (pairs: [number, number][]) => pairs.map(([s, v]) => x(s).toFixed(1) + ',' + y(v).toFixed(1)).join(' ');
  const lineColor = (i: number) => colors.lines[(pnl ? i - 1 : i) % colors.lines.length];
  const dotColor = (i: number, v: number) => (pnl && i === 0 ? tone(v) : lineColor(i));

  const marks: Mark[] = [];
  const line = (x1: number, y1: number, x2: number, y2: number, stroke: string, dash?: string) =>
    marks.push({ tag: 'line', attrs: { x1, y1, x2, y2, stroke, ...(dash ? { strokeDasharray: dash } : {}) } });
  const label = (tx: number, ty: number, text: string, textAnchor = 'middle') =>
    marks.push({ tag: 'text', attrs: { x: tx, y: ty, textAnchor, fontSize: 12, fill: '#334155' }, text });
  label(8, 18, yLabel, 'start');
  label((left + right) / 2, height - 8, xLabel);
  yTicks.values.forEach((v, i) => {
    line(left, y(v), right, y(v), '#e2e8f0');
    label(left - 8, y(v) + 4, yText[i], 'end');
  });
  for (const s of ticks(xMin, xMax, false).values) label(x(s), bottom + 18, number(s));
  if (pnl) line(left, y(0), right, y(0), '#94a3b8');
  if (reference >= xMin && reference <= xMax) line(x(reference), top, x(reference), bottom, '#64748b', '4 3');

  // The first series of a P&L chart is an area: green above zero, red below. Others are lines.
  const shaded = pnl && series.length ? runs(series[0].points) : [];
  for (const r of shaded) {
    const ends: [number, number][] = [
      [r.points[0][0], 0],
      [r.points[r.points.length - 1][0], 0],
    ];
    if (r.sign)
      marks.push({
        tag: 'polygon',
        attrs: { points: at([ends[0], ...r.points, ends[1]]), fill: tone(r.sign), fillOpacity: 0.12 },
      });
  }
  series.forEach((s, i) => {
    if (pnl && i === 0) return;
    const points = at(s.points.map((p) => [p.spot, p.pnl]));
    marks.push({ tag: 'polyline', attrs: { points, fill: 'none', stroke: lineColor(i), strokeWidth: 1.75 } });
  });
  for (const r of shaded)
    marks.push({
      tag: 'polyline',
      attrs: { points: at(r.points), fill: 'none', stroke: tone(r.sign), strokeWidth: 2, strokeLinejoin: 'round' },
    });
  for (const s of series)
    for (const root of s.roots ?? [])
      if (root >= xMin && root <= xMax)
        marks.push({
          tag: 'circle',
          attrs: { cx: x(root), cy: y(0), r: 4, fill: colors.breakEven, stroke: '#a16207', strokeWidth: 1.25 },
        });

  // Hover snaps to the first series' sampled points, so every value shown is an engine output.
  const lead = series[0]?.points ?? [];
  function nearest(px: number) {
    if (!lead.length) return 0;
    const target = xMin + ((px - left) * (xMax - xMin)) / (right - left);
    let lo = 0,
      hi = Math.max(0, lead.length - 1);
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (lead[mid].spot <= target) lo = mid;
      else hi = mid;
    }
    return target - lead[lo].spot <= lead[hi].spot - target ? lo : hi;
  }
  /** Vertical line, a dot on each curve and the label window for one sampled point. */
  function hover(index: number): Mark[] {
    const point = lead[Math.min(Math.max(index, 0), lead.length - 1)];
    if (!point) return [];
    const px = x(point.spot);
    const values = series.map((s) => valueAt(s.points, point.spot));
    const rows = series.map((s, i) => ({
      // A single curve is already named by the chart, so its row just says P&L.
      label: pnl && series.length === 1 ? 'P&L' : s.label,
      value: Number.isFinite(values[i]) ? format(values[i]) : '—',
      color: dotColor(i, values[i]),
      tone: pnl ? tone(values[i]) : undefined,
    }));
    const shown = values.map((v, i) => ({ v, i })).filter(({ v }) => Number.isFinite(v));
    return [
      { tag: 'line', attrs: { x1: px, y1: top, x2: px, y2: bottom, stroke: '#0f172a', strokeOpacity: 0.6 } },
      ...shown.map(({ v, i }): Mark => ({
        tag: 'circle',
        attrs: { cx: px, cy: y(v), r: 4, fill: dotColor(i, v), stroke: '#ffffff', strokeWidth: 1.5 },
      })),
      ...tooltip(px, priceLabel(point.spot, reference), rows, shown.map(({ v }) => y(v)), bounds),
    ];
  }
  /** Arrow keys move one point (the first press starts at the reference price), Home and End jump, Escape hides. */
  function key(index: number | null, key: string): number | null | undefined {
    if (key === 'Escape') return null;
    if (key === 'Home') return 0;
    if (key === 'End') return lead.length - 1;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return undefined;
    if (index === null) return nearest(x(reference));
    return Math.min(lead.length - 1, Math.max(0, index + (key === 'ArrowRight' ? 1 : -1)));
  }
  const legend = series.map((s, i) => ({
    label: s.label,
    colors: pnl && i === 0 ? [colors.profit, colors.loss] : [lineColor(i)],
  }));
  return { width, height, marks, legend, nearest, hover, key };
}
