import { preparePnLPosition } from './floe';
import type { PnLBound, PnLCurveResult, PnLVolatilityModel } from './floe';
import { DAY } from './strategies';
import type { Dataset } from './strategies';
import type { Quote } from './quote';
import { colors, money } from './chart';
import type { Series } from './chart';

export { money };
export const models = ['constant', 'stickyStrike', 'stickyMoneyness', 'coupled', 'dynamic'] as const;
export const baseline = {
  strategy: 'LC',
  days: 0,
  shift: 0,
  model: 'constant' as (typeof models)[number],
  beta: 0,
  skew: 0,
  curvature: 0,
};
export type Controls = typeof baseline;
export function selectStrategy(data: Dataset, id: string) {
  const strategy = data.strategies.find((s) => s.position.id === id)!;
  const prepared = preparePnLPosition(strategy.position, data.market);
  const horizon = prepared.earliestExpiration!;
  const days = (horizon - data.market.asOfTimestamp) / DAY;
  const priceRange = {
    min: Math.round(data.market.spot * (days > 365 ? 0.65 : 0.87)),
    max: Math.round(data.market.spot * (days > 365 ? 1.35 : 1.13)),
    points: 151,
  };
  const reference = prepared.calculateCurve({ priceRange, evaluationTimestamp: horizon });
  return { strategy, prepared, market: data.market, days, priceRange, reference };
}
export type Selection = ReturnType<typeof selectStrategy>;
export function toSeries(label: string, c: PnLCurveResult): Series {
  return { label, points: c.points, roots: c.breakEvens?.prices };
}
export function referenceLabel(s: Selection) {
  return s.reference.scenario.horizon === 'frontExpiration' ? 'Front-leg expiration' : 'Expiration';
}
export function selectedCurve(s: Selection, c: Controls) {
  const model: PnLVolatilityModel =
    c.model === 'dynamic' || c.model === 'coupled'
      ? { kind: c.model, betaReturn: c.beta, skew: c.skew, curvature: c.curvature }
      : { kind: c.model };
  return s.prepared.calculateCurve({
    priceRange: s.priceRange,
    evaluationTimestamp: s.market.asOfTimestamp + c.days * DAY,
    volatilityShift: c.shift,
    volatilityModel: model,
  });
}
export function sliders(maxDays: number, c: Controls) {
  const dynamics = c.model === 'dynamic' || c.model === 'coupled';
  return [
    { key: 'days', name: 'Elapsed days', min: 0, max: maxDays, step: 0.25, disabled: false },
    { key: 'shift', name: 'IV shift (decimal)', min: -0.2, max: 0.2, step: 0.01, disabled: false },
    { key: 'beta', name: 'Spot-volatility coupling', min: -1, max: 1, step: 0.05, disabled: !dynamics },
    { key: 'skew', name: 'Skew', min: -1, max: 1, step: 0.05, disabled: !dynamics },
    { key: 'curvature', name: 'Curvature', min: -1, max: 2, step: 0.05, disabled: !dynamics },
  ] as const;
}
/** "AAPL $349.63 · last trade 2026-12-01 18:12 UTC", or the fallback close. */
export function describeQuote(q: Quote) {
  const time = new Date(q.timestamp).toISOString().slice(0, 16).replace('T', ' ');
  return q.live
    ? `${q.symbol} ${money(q.price)} · last trade ${time} UTC`
    : `${q.symbol} ${money(q.price)} · ${time.slice(0, 10)} close (live quote unavailable)`;
}
export function roots(c: PnLCurveResult) {
  const r = c.breakEvens!;
  const found = [
    ...r.prices.map(money),
    ...r.ranges.map((v) => money(v.min) + ' to ' + (v.max === null ? '∞' : money(v.max))),
  ];
  const result = found.join(', ') || 'None found';
  return r.complete
    ? result
    : result + ' (searched ' + money(r.domain.min) + ' to ' + money(r.domain.max!) + ')';
}
/** Rows for the statistics under a chart. `color` matches the chart: yellow break-evens, green profit, red loss. */
export function summary(c: PnLCurveResult): { label: string; value: string; color?: string }[] {
  const stats = c.expirationStatistics!,
    sample = c.sampledStatistics!;
  const bound = (b: PnLBound) => (b.kind === 'finite' ? money(b.amount) : b.kind);
  return [
    { label: 'P&L at ' + money(c.currentSpot), value: money(c.pnlAtCurrentSpot) },
    { label: 'Break-even', value: roots(c), color: colors.breakEven },
    { label: 'Maximum profit at expiration', value: bound(stats.maxProfit), color: colors.profit },
    { label: 'Maximum loss at expiration', value: bound(stats.maxLoss), color: colors.loss },
    {
      label: 'Sampled P&L',
      value: `${money(sample.minPnL)} at ${money(sample.minPnLSpot)} to ${money(sample.maxPnL)} at ${money(sample.maxPnLSpot)}`,
    },
  ];
}
