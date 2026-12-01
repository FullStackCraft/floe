import { MILLISECONDS_PER_YEAR } from '../types';
import { numericalRoots } from './breakeven';
import { coordinates, grid, sortedUnique } from './grid';
import { expirationPayoff } from './payoff';
import type { Valuation } from './valuation';
import type { PnLCurveMetadata, PnLCurveOptions, PnLFloat64Array, PnLPoint, PnLSampledStatistics } from './types';

/**
 * Spans the reference spot and every strike, then widens each side by two standard deviations of
 * the log price to the earliest expiration (5% to 75%) when a baseline IV is known, otherwise by 20%.
 */
export function defaultRange(v: Valuation) {
  const lower = Math.min(v.market.spot, v.strikes[0] ?? v.market.spot);
  const upper = Math.max(v.market.spot, v.strikes[v.strikes.length - 1] ?? 0, 1);
  const sigma = v.referenceVolatility();
  if (sigma === undefined) return { min: lower * 0.8, max: upper * 1.2, points: 500 };
  const years = v.earliest === null ? 0 : (v.earliest - v.market.asOfTimestamp) / MILLISECONDS_PER_YEAR;
  const width = Math.min(0.75, Math.max(0.05, 2 * sigma * Math.sqrt(years)));
  return { min: lower * Math.exp(-width), max: upper * Math.exp(width), points: 500 };
}
export function curveGrid(v: Valuation, options: PnLCurveOptions) {
  if (options.spots && options.priceRange) throw new RangeError('Choose spots or a price range');
  return options.spots ? coordinates(options.spots, 'spots', 0) : grid(options.priceRange ?? defaultRange(v));
}

/** Shared ordinary/compact evaluator. Compact batches write straight into the caller's row. */
export function curveWriter(v: Valuation) {
  let exact: ReturnType<typeof expirationPayoff> | undefined;
  return (
    options: PnLCurveOptions,
    base: PnLFloat64Array,
    compact?: { values: PnLFloat64Array; offset: number }
  ) => {
    const slice = v.compile(options);
    const linear =
      v.horizon === 'stock' ||
      (v.horizon === 'expiration' && slice.metadata.evaluationTimestamp === v.earliest);
    const min = base[0],
      max = base[base.length - 1];
    const anchors = [v.market.spot, ...v.strikes];
    const meta: PnLCurveMetadata = {
      scenario: slice.metadata,
      currentSpot: v.market.spot,
      totalEntryCost: v.totalEntryCost,
      pnlAtCurrentSpot: slice.pnl(v.market.spot),
      priceRange: { min, max, points: base.length },
    };
    if (
      v.horizon !== 'frontExpiration' &&
      (options.includeStatistics !== false || (linear && options.includeBreakEvens !== false))
    ) {
      exact ??= expirationPayoff(v.legs, v.fees);
    }
    // Return independent copies of cached data so callers can freely annotate their charts.
    if (options.includeStatistics !== false) {
      meta.expirationStatistics = exact
        ? {
            maxProfit: { ...exact.statistics.maxProfit },
            maxLoss: { ...exact.statistics.maxLoss },
            maxProfitRegions: exact.statistics.maxProfitRegions.map((r) => ({ ...r })),
            maxLossRegions: exact.statistics.maxLossRegions.map((r) => ({ ...r })),
          }
        : {
            maxProfit: { kind: 'unavailable' },
            maxLoss: { kind: 'unavailable' },
            maxProfitRegions: [],
            maxLossRegions: [],
          };
    }
    if (options.includeBreakEvens !== false) {
      const roots = linear
        ? exact!.roots
        : numericalRoots(
            slice.pnl,
            min,
            max === min ? max + Math.max(1, max * 0.2) : max,
            anchors,
            options.rootSearch
          );
      meta.breakEvens = {
        ...roots,
        prices: [...roots.prices],
        ranges: roots.ranges.map((r) => ({ ...r })),
        domain: { ...roots.domain },
      };
      anchors.push(...roots.prices);
      for (const range of roots.ranges) {
        anchors.push(range.min);
        if (range.max !== null) anchors.push(range.max);
      }
    }
    const significantSpots = sortedUnique(anchors.filter((x) => x >= min && x <= max));
    const spots = compact ? base : sortedUnique([...base, ...significantSpots]);
    meta.priceRange.points = spots.length;
    const points: PnLPoint[] = [];
    let stats: PnLSampledStatistics | undefined;
    const expiry =
      options.includeExpirationCurve &&
      v.earliest !== null &&
      v.earliest !== slice.metadata.evaluationTimestamp
        ? v.compile({ ...options, evaluationTimestamp: v.earliest })
        : slice;
    const details =
      !compact || options.includeGreeks || options.includeLegBreakdown || options.includeExpirationCurve;
    for (let i = 0; i < spots.length; i++) {
      const spot = spots[i];
      const point = details ? slice.point(spot, options) : undefined;
      const pnl = point ? point.pnl : slice.pnl(spot);
      if (point) {
        if (options.includeExpirationCurve) point.expirationPnL = expiry === slice ? pnl : expiry.pnl(spot);
        points.push(point);
      }
      if (compact) compact.values[compact.offset + i] = pnl;
      if (options.includeStatistics !== false) {
        if (!stats) stats = { minPnL: pnl, maxPnL: pnl, minPnLSpot: spot, maxPnLSpot: spot };
        if (pnl < stats.minPnL) {
          stats.minPnL = pnl;
          stats.minPnLSpot = spot;
        }
        if (pnl > stats.maxPnL) {
          stats.maxPnL = pnl;
          stats.maxPnLSpot = spot;
        }
      }
    }
    if (stats) meta.sampledStatistics = stats;
    return { meta, points, significantSpots };
  };
}
