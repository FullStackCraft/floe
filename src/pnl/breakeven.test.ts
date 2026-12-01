import { blackScholes, calculatePnLCurve, preparePnLPosition, MILLISECONDS_PER_DAY as DAY } from '../index';
import type { PnLLeg, PnLOptionLeg, PnLPosition } from './types';

const now = Date.UTC(2026, 10, 30, 21),
  expiry = now + 7 * DAY;
const market = { spot: 354, asOfTimestamp: now, riskFreeRate: 0.04, dividendYield: 0.004 };
const leg = (optionType: 'call' | 'put', strike: number, quantity: number, entryPrice: number): PnLOptionLeg => ({
  type: 'option',
  optionType,
  strike,
  quantity,
  entryPrice,
  expirationTimestamp: expiry,
  impliedVolatility: 0.25,
});
const atExpiry = (p: PnLPosition, priceRange = { min: 300, max: 400, points: 2 }) =>
  calculatePnLCurve(p, market, { evaluationTimestamp: expiry, priceRange });

// Independent payoff oracle, summed directly from the leg definitions.
function payoff(p: PnLPosition, spot: number) {
  let total = -(p.fees ?? 0);
  for (const l of p.legs) {
    if (l.type === 'stock') total += l.quantity * (spot - l.entryPrice);
    else {
      const intrinsic = Math.max(0, l.optionType === 'call' ? spot - l.strike : l.strike - spot);
      total += l.quantity * (l.multiplier ?? 100) * (intrinsic - l.entryPrice);
    }
  }
  return total;
}

describe('exact expiration break-evens under floating-point premiums', () => {
  test('a debit equal to the spread width yields an unbounded zero interval, not a 3e-13 profit', () => {
    const curve = atExpiry({ legs: [leg('call', 100.1, 1, 0.7), leg('call', 100.8, -1, 0)] });
    expect(curve.breakEvens).toMatchObject({ prices: [], ranges: [{ min: 100.8, max: null }] });
    expect(curve.expirationStatistics).toMatchObject({
      maxProfit: { kind: 'finite', amount: 0 },
      maxProfitRegions: [{ min: 100.8, max: null }],
    });
  });

  test.each([
    [0.7, 0.1 + 0.3, 350, 350.3],
    [5.3, 0.3, 350, 355],
    [2.71, 0.01, 352.5, 355.2],
    [1.15, 0.05, 354.9, 356],
  ])('long %p / short %p calls with debit = width', (long, short, k1, k2) => {
    const curve = atExpiry({ legs: [leg('call', k1, 1, long), leg('call', k2, -1, short)] });
    expect(curve.breakEvens!.prices).toEqual([]);
    expect(curve.breakEvens!.ranges).toEqual([{ min: k2, max: null }]);
  });

  test('a root that lands on a strike is reported once', () => {
    // Short 0.1 + 0.2 put credit equals the long put's premium: P&L is zero up to the short strike.
    const curve = atExpiry({ legs: [leg('put', 100, -1, 0.1 + 0.2), leg('put', 105, 1, 5.3)] });
    expect(curve.breakEvens).toMatchObject({ prices: [], ranges: [{ min: 0, max: 100 }] });
    const straddle = atExpiry({ legs: [leg('call', 355, 1, 0), leg('put', 355, 1, 0)] });
    expect(straddle.breakEvens).toMatchObject({ prices: [355], ranges: [] });
  });

  test('seeded random positions: every root is a zero and every crossing is reported', () => {
    let seed = 20261130;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let trial = 0; trial < 400; trial++) {
      const legs: PnLLeg[] = [];
      for (let i = 0, n = 1 + Math.floor(random() * 4); i < n; i++) {
        if (random() < 0.15)
          legs.push({ type: 'stock', quantity: random() < 0.5 ? -100 : 100, entryPrice: +(340 + random() * 30).toFixed(2) });
        else {
          const premium = random() < 0.5 ? +(random() * 12).toFixed(2) : random() * 12;
          legs.push(leg(random() < 0.5 ? 'call' : 'put', 330 + 5 * Math.floor(random() * 10), (1 + Math.floor(random() * 3)) * (random() < 0.5 ? -1 : 1), premium));
        }
      }
      const p: PnLPosition = { legs, fees: random() < 0.3 ? +(random() * 3).toFixed(2) : 0 };
      const { prices, ranges } = atExpiry(p).breakEvens!;
      const scale = 1e-9 * (1 + Math.abs(payoff(p, 0)));
      for (const root of prices) expect(Math.abs(payoff(p, root))).toBeLessThan(scale + 1e-9 * root * 300);
      for (const r of ranges) expect(Math.abs(payoff(p, r.max === null ? r.min + 50 : (r.min + r.max) / 2))).toBeLessThan(scale);
      for (let s = 0; s < 700; s += 0.5) {
        const a = payoff(p, s),
          b = payoff(p, s + 0.5);
        if (Math.sign(a) * Math.sign(b) < 0)
          expect(
            prices.some((x) => x >= s && x <= s + 0.5) || ranges.some((r) => r.min <= s + 0.5 && (r.max === null || r.max >= s))
          ).toBe(true);
      }
    }
  });
});

describe('numerical break-evens', () => {
  const position = { legs: [leg('call', 355, 1, 4.5)] };
  const prepared = preparePnLPosition(position, market);

  test('roots outside the plotted range need an explicit search domain', () => {
    const narrow = prepared.calculateCurve({ priceRange: { min: 300, max: 340, points: 50 } });
    expect(narrow.breakEvens).toMatchObject({ prices: [], complete: false, domain: { min: 300, max: 340 } });
    const wide = prepared.calculateCurve({
      priceRange: { min: 300, max: 340, points: 50 },
      rootSearch: { min: 300, max: 420, samples: 33 },
    });
    expect(wide.breakEvens!.domain).toEqual({ min: 300, max: 420 });
    expect(wide.breakEvens!.prices).toHaveLength(1);
    const root = wide.breakEvens!.prices[0];
    expect(prepared.calculatePoint({ spot: root }).pnl).toBeCloseTo(0, 6);
    // Roots outside the drawing domain are reported but not inserted as plotted points.
    expect(wide.points.every((p) => p.spot <= 340)).toBe(true);
  });

  test('tolerances are configurable and validated', () => {
    const loose = prepared.calculateCurve({ rootSearch: { spotTolerance: 1e-3, pnlTolerance: 1 } });
    expect(Math.abs(prepared.calculatePoint({ spot: loose.breakEvens!.prices[0] }).pnl)).toBeLessThan(1);
    expect(() => prepared.calculateCurve({ rootSearch: { samples: 2 } })).toThrow(/root samples/);
    expect(() => prepared.calculateCurve({ rootSearch: { spotTolerance: 0 } })).toThrow(/tolerance/);
  });

  test('a tangent root without a sign change is found', () => {
    // A short straddle's value peaks where d1 = 0. Selling it for exactly that minimum premium makes
    // the theoretical P&L touch zero at one spot and stay negative on both sides.
    const t = 7 / 365,
      sigma = 0.25;
    const peak = 355 * Math.exp(-(market.riskFreeRate - market.dividendYield + (sigma * sigma) / 2) * t);
    const bs = (optionType: 'call' | 'put') =>
      blackScholes({ ...market, spot: peak, strike: 355, optionType, volatility: sigma, timeToExpiry: t });
    const tuned = { legs: [leg('call', 355, -1, bs('call')), leg('put', 355, -1, bs('put'))] };
    const curve = calculatePnLCurve(tuned, market, { priceRange: { min: 300, max: 410, points: 7 } });
    expect(curve.breakEvens).toMatchObject({ converged: true, complete: false });
    expect(curve.breakEvens!.prices).toHaveLength(1);
    expect(curve.breakEvens!.prices[0]).toBeCloseTo(peak, 3);
    const p = preparePnLPosition(tuned, market);
    expect(p.calculatePoint({ spot: peak - 1 }).pnl).toBeLessThan(0);
    expect(p.calculatePoint({ spot: peak + 1 }).pnl).toBeLessThan(0);
  });
});
