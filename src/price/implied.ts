import type { NormalizedOption } from '../types';
import { finite } from '../utils/priceGrid';

/** Continuous, piecewise-linear Breeden–Litzenberger estimate on observed strikes. */
export function implied(calls: readonly NormalizedOption[], expiry: number, discountInverse: number) {
  if (!Array.isArray(calls) || calls.length < 3) throw new RangeError('Expected at least three call options');
  const chain = [...calls].sort((a, b) => a.strike - b.strike);
  const strikes = chain.map((c) => finite(c.strike, 'strike', Number.MIN_VALUE));
  const mids = chain.map((c, i) => {
    if (c.optionType !== 'call' || c.underlying !== chain[0].underlying || c.expirationTimestamp !== expiry)
      throw new RangeError('Expected calls on one underlying matching evaluationTimestamp');
    if (i && strikes[i] === strikes[i - 1]) throw new RangeError('Expected distinct strikes');
    finite(c.bid, 'bid', 0);
    finite(c.ask, 'ask', Math.max(c.bid, Number.MIN_VALUE));
    return c.bid + (c.ask - c.bid) / 2;
  });
  const last = strikes.length - 1;
  let clippedStrikes = 0;
  const density = strikes.map((x, i) => {
    if (!i || i === last) return 0;
    const right = (mids[i + 1] - mids[i]) / (strikes[i + 1] - x);
    const left = (mids[i] - mids[i - 1]) / (x - strikes[i - 1]);
    const curvature = (2 * (right - left)) / (strikes[i + 1] - strikes[i - 1]);
    if (curvature < 0) clippedStrikes++;
    return Math.max(0, curvature) * discountInverse;
  });
  const cumulative = [0];
  for (let i = 0; i < last; i++)
    cumulative.push(cumulative[i] + ((strikes[i + 1] - strikes[i]) * (density[i] + density[i + 1])) / 2);
  const rawMass = finite(cumulative[last], 'implied probability mass', Number.MIN_VALUE);
  for (let i = 0; i <= last; i++) {
    density[i] /= rawMass;
    cumulative[i] /= rawMass;
  }
  // Exact integrals of (x-center)^k times each linear density segment.
  function moment(center: number, k: 1 | 2) {
    let sum = 0;
    for (let i = 0; i < last; i++) {
      const a = strikes[i] - center,
        b = strikes[i + 1] - center,
        h = strikes[i + 1] - strikes[i],
        l = density[i],
        r = density[i + 1];
      sum +=
        k === 1
          ? (h * (l * (2 * a + b) + r * (a + 2 * b))) / 6
          : (h * (l * (3 * a * a + 2 * a * b + b * b) + r * (a * a + 2 * a * b + 3 * b * b))) / 12;
    }
    return sum;
  }
  function sample(spot: number) {
    if (spot <= strikes[0] || spot >= strikes[last]) return { spot, density: 0, cdf: spot <= strikes[0] ? 0 : 1 };
    let i = 0,
      j = last;
    while (j - i > 1) {
      const m = Math.floor((i + j) / 2);
      if (strikes[m] <= spot) i = m;
      else j = m;
    }
    const dx = spot - strikes[i],
      t = dx / (strikes[j] - strikes[i]);
    const value = (1 - t) * density[i] + t * density[j];
    return { spot, density: value, cdf: Math.min(cumulative[j], cumulative[i] + (dx * (density[i] + value)) / 2) };
  }
  function quantile(p: number) {
    let lo = strikes[0],
      hi = strikes[last];
    for (let i = 0; i < 64; i++) {
      const mid = lo + (hi - lo) / 2;
      if (sample(mid).cdf < p) lo = mid;
      else hi = mid;
    }
    return hi;
  }
  const mean = moment(0, 1);
  return {
    sample,
    quantile,
    mean,
    standardDeviation: Math.sqrt(moment(mean, 2)),
    diagnostics: { rawMass, clippedStrikes, minStrike: strikes[0], maxStrike: strikes[last] },
  };
}
