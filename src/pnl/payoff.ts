import type { PnLLeg, PnLBreakEvens, PnLExpirationStatistics, PnLRegion } from './types';

function append(regions: PnLRegion[], min: number, max: number | null) {
  const last = regions[regions.length - 1];
  if (last && last.max === min) last.max = max;
  else regions.push({ min, max });
}

// Values within this multiple of machine epsilon times the magnitude of the summed terms are
// treated as exact zeros or ties. Decimal premiums such as 0.1 + 0.2 otherwise turn a flat
// zero-P&L ray into a 3e-13 "profit" and hide the break-even.
const RELATIVE_TOLERANCE = 1024 * Number.EPSILON;

/**
 * Exact expiration payoff of a same-expiration position. The P&L is piecewise linear in spot, so it
 * is fully described by its values at zero and at each strike plus the slope of the final ray.
 */
export function expirationPayoff(legs: readonly PnLLeg[], fees: number) {
  let constant = Math.abs(fees),
    linear = 0,
    finalSlope = 0;
  const strikes = new Set<number>();
  for (const leg of legs) {
    if (leg.type === 'stock') {
      finalSlope += leg.quantity;
      linear += Math.abs(leg.quantity);
      constant += Math.abs(leg.quantity * leg.entryPrice);
    } else {
      const units = leg.quantity * (leg.multiplier ?? 100);
      if (leg.optionType === 'call') finalSlope += units;
      linear += Math.abs(units);
      constant += Math.abs(units) * (leg.strike + leg.entryPrice);
      strikes.add(leg.strike);
    }
  }
  const xs = [0, ...Array.from(strikes).sort((a, b) => a - b)];
  const tolerance = (x: number) => RELATIVE_TOLERANCE * (constant + linear * x);
  // Evaluate every knot directly so rounding cannot accumulate along the sweep.
  const ys = xs.map((x) => {
    let y = -fees;
    for (const leg of legs) {
      if (leg.type === 'stock') y += leg.quantity * (x - leg.entryPrice);
      else {
        const payoff = Math.max(0, leg.optionType === 'call' ? x - leg.strike : leg.strike - x);
        y += leg.quantity * (leg.multiplier ?? 100) * (payoff - leg.entryPrice);
      }
    }
    return Math.abs(y) <= tolerance(x) ? 0 : y;
  });
  if (Math.abs(finalSlope) <= RELATIVE_TOLERANCE * linear) finalSlope = 0;
  const last = xs.length - 1;

  function breakEvens(): PnLBreakEvens {
    const prices: number[] = [];
    const ranges: PnLRegion[] = [];
    for (let i = 0; i <= last; i++) {
      const x = xs[i],
        y = ys[i];
      if (i < last) {
        const next = ys[i + 1];
        if (y === 0 && next === 0) append(ranges, x, xs[i + 1]);
        else if (y === 0) prices.push(x);
        // Signs at the two knots decide whether a crossing exists, so it is never lost to rounding.
        else if (next !== 0 && y < 0 !== next < 0) prices.push(x + ((xs[i + 1] - x) * y) / (y - next));
      } else if (y === 0 && finalSlope === 0) append(ranges, x, null);
      else if (y === 0) prices.push(x);
      else if (finalSlope !== 0 && y < 0 !== finalSlope < 0) prices.push(x - y / finalSlope);
    }
    return {
      prices: prices.filter((x) => !ranges.some((r) => x >= r.min && (r.max === null || x <= r.max))),
      ranges,
      method: 'analytic',
      complete: true,
      converged: true,
      domain: { min: 0, max: null },
    };
  }

  // sign = 1 finds the maximum profit, sign = -1 the maximum loss.
  function extremum(sign: number) {
    if (sign * finalSlope > 0) return { bound: { kind: 'unlimited' } as const, regions: [] };
    // The final ray does not improve on its first knot, so the extreme lies on a knot.
    const extreme = ys.reduce((best, y) => Math.max(best, sign * y), -Infinity);
    const regions: PnLRegion[] = [];
    if (extreme >= 0) {
      const at = (i: number) => Math.abs(sign * ys[i] - extreme) <= tolerance(xs[i]);
      for (let i = 0; i <= last; i++) {
        if (!at(i)) continue;
        const flat = i < last ? at(i + 1) : finalSlope === 0;
        append(regions, xs[i], flat ? (i < last ? xs[i + 1] : null) : xs[i]);
      }
    }
    return { bound: { kind: 'finite', amount: Math.max(0, extreme) } as const, regions };
  }
  function bounds(): PnLExpirationStatistics {
    const profit = extremum(1),
      loss = extremum(-1);
    return {
      maxProfit: profit.bound,
      maxLoss: loss.bound,
      maxProfitRegions: profit.regions,
      maxLossRegions: loss.regions,
    };
  }
  // Linear pieces split at the break-evens, so the P&L keeps one sign inside each piece.
  function linearPieces(): PayoffPiece[] {
    const pieces: PayoffPiece[] = [];
    const push = (min: number, max: number | null, x: number, y: number, slope: number, sign: number) =>
      pieces.push({ min, max, intercept: y - slope * x, slope, sign: Math.sign(sign) as PayoffPiece['sign'] });
    for (let i = 0; i < last; i++) {
      const x = xs[i],
        y = ys[i],
        next = ys[i + 1];
      const slope = (next - y) / (xs[i + 1] - x);
      if (y !== 0 && next !== 0 && y < 0 !== next < 0) {
        const root = x + ((xs[i + 1] - x) * y) / (y - next);
        push(x, root, x, y, slope, y);
        push(root, xs[i + 1], x, y, slope, next);
      } else push(x, xs[i + 1], x, y, slope, y !== 0 ? y : next);
    }
    const x = xs[last],
      y = ys[last];
    if (y !== 0 && finalSlope !== 0 && y < 0 !== finalSlope < 0) {
      const root = x - y / finalSlope;
      push(x, root, x, y, finalSlope, y);
      push(root, null, x, y, finalSlope, finalSlope);
    } else push(x, null, x, y, finalSlope, y !== 0 ? y : finalSlope);
    return pieces;
  }

  let roots: PnLBreakEvens | undefined;
  let statistics: PnLExpirationStatistics | undefined;
  let pieces: PayoffPiece[] | undefined;
  return {
    get roots() {
      return (roots ??= breakEvens());
    },
    get statistics() {
      return (statistics ??= bounds());
    },
    get pieces() {
      return (pieces ??= linearPieces());
    },
  };
}

/** P&L = intercept + slope · spot on [min, max]. `sign` is 1 for a profit, −1 for a loss and 0 when flat at zero. */
export interface PayoffPiece {
  min: number;
  max: number | null;
  intercept: number;
  slope: number;
  sign: -1 | 0 | 1;
}
