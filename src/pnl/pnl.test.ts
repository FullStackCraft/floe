import {
  blackScholes,
  calculateGreeks,
  calculateImpliedVolatility,
  calculatePnL,
  calculatePnLCurve,
  calculatePnLCurves,
  calculatePnLSurface,
  preparePnLPosition,
  MILLISECONDS_PER_YEAR as YEAR,
} from '../index';
import type { PnLLeg, PnLOptionLeg, PnLPosition } from './types';
import { exampleData } from '../../site/src/examples/pnl/strategies';
import { numericalRoots } from './breakeven';

const now = Date.UTC(2026, 0, 2),
  expiry = now + YEAR;
const market = { spot: 100, asOfTimestamp: now, riskFreeRate: 0 };
const opt = (side: 'call' | 'put', quantity = 1, strike = 100, entryPrice = 5): PnLOptionLeg => ({
  type: 'option',
  optionType: side,
  quantity,
  strike,
  entryPrice,
  expirationTimestamp: expiry,
  impliedVolatility: 0.2,
});
const stock = (quantity: number): PnLLeg => ({ type: 'stock', quantity, entryPrice: 100 });
const position = (...legs: PnLLeg[]): PnLPosition => ({ id: 'trade', legs });
const expire = { evaluationTimestamp: expiry, priceRange: { min: 80, max: 120, points: 3 } };
const stats = (...legs: PnLLeg[]) => calculatePnLCurve(position(...legs), market, expire);

test('unrounded BSM, put-call parity, deterministic limits and legacy units', () => {
  const b = {
    spot: 100,
    strike: 100,
    volatility: 0.2,
    timeToExpiry: 1,
    riskFreeRate: 0.05,
    optionType: 'call' as const,
  };
  expect(blackScholes(b)).toBeCloseTo(10.450583572185565, 11);
  const call = blackScholes({ ...b, dividendYield: 0.02 });
  const put = blackScholes({ ...b, dividendYield: 0.02, optionType: 'put' });
  expect(call - put).toBeCloseTo(100 * (Math.exp(-0.02) - Math.exp(-0.05)), 12);
  expect(blackScholes({ ...b, volatility: 0 })).toBeCloseTo(100 * (1 - Math.exp(-0.05)), 12);
  expect(blackScholes({ ...b, spot: 0, optionType: 'put' })).toBe(100 * Math.exp(-0.05));
  expect(blackScholes({ ...b, spot: 110, timeToExpiry: 1e-14 })).toBeCloseTo(10, 10);
  expect(blackScholes({ ...b, spot: 1e-200 })).toBe(0);
  expect(blackScholes({ ...b, spot: 1e200 })).toBe(1e200);
  expect(calculateGreeks(b).price).toBe(10.45);
  expect(calculateImpliedVolatility(blackScholes(b), 100, 100, 0.05, 0, 1, 'call')).toBeCloseTo(20, 5);
  for (const invalid of [
    { spot: -1 },
    { volatility: -1 },
    { timeToExpiry: -1 },
    { strike: NaN },
    { riskFreeRate: Infinity },
  ])
    expect(() => blackScholes({ ...b, ...invalid })).toThrow();
});

test.each([
  [opt('call'), 105, 0],
  [opt('call', -1), 115, -1000],
  [opt('put'), 0, 9500],
  [opt('put', -1), 0, -9500],
  [stock(-3), 80, 60],
  [{ ...opt('call'), multiplier: 10 }, 120, 150],
] as [PnLLeg, number, number][])('signed intrinsic and fee accounting %j', (leg, spot, profit) => {
  const p = calculatePnL({ legs: [leg], fees: 2 }, market, {
    spot,
    evaluationTimestamp: expiry,
    includeLegBreakdown: true,
    volatilityResolver: () => {
      throw Error('expired leg requested IV');
    },
  });
  expect(p.pnl).toBe(profit - 2);
  expect(p.legs![0].pnl).toBe(profit);
  expect(p.positionValue - p.totalEntryCost - 2).toBe(p.pnl);
});

test('global bounds, exact roots and regions independent of drawing domain', () => {
  expect(stats(opt('call', -1)).expirationStatistics?.maxLoss).toEqual({ kind: 'unlimited' });
  const covered = stats(stock(100), opt('call', -1));
  expect(covered.expirationStatistics).toMatchObject({
    maxProfit: { kind: 'finite', amount: 500 },
    maxLoss: { amount: 9500 },
    maxProfitRegions: [{ min: 100, max: null }],
    maxLossRegions: [{ min: 0, max: 0 }],
  });
  expect(stats(opt('call')).expirationStatistics?.maxProfit.kind).toBe('unlimited');
  expect(stats(opt('put'), stock(100)).expirationStatistics?.maxLoss).toEqual({
    kind: 'finite',
    amount: 500,
  });
  expect(stats(opt('call'), opt('put')).breakEvens?.prices).toEqual([90, 110]);
  expect(stats(opt('call', 1, 150, 20)).breakEvens?.prices).toEqual([170]);
  expect(stats(opt('call', 1, 100, 0)).breakEvens?.ranges).toEqual([{ min: 0, max: 100 }]);
  expect(stats(opt('put', 1, 100, 0)).breakEvens?.ranges).toEqual([{ min: 100, max: null }]);
  expect(stats(opt('call'), opt('call', -1)).breakEvens).toMatchObject({
    prices: [],
    ranges: [{ min: 0, max: null }],
  });
  expect(stats(opt('put', 1, 100, 100)).breakEvens?.prices).toEqual([0]);
  expect(stats(opt('call', 1, 100, 0), opt('put', 1, 100, 0)).breakEvens?.prices).toEqual([100]);
  expect(stats(opt('call', 1, 100, 1), opt('call', -1, 100, 2)).breakEvens?.prices).toEqual([]);
  expect(stats(opt('call'), opt('call', -2, 110)).expirationStatistics?.maxLoss.kind).toBe('unlimited');
});

test('independent strategy payoff oracle for every example', () => {
  const { market: m, strategies } = exampleData(now, 354);
  for (const { position: p } of strategies) {
    const prep = preparePnLPosition(p, m);
    const front = prep.earliestExpiration!;
    const curve = prep.calculateCurve({
      evaluationTimestamp: front,
      priceRange: { min: 300, max: 400, points: 13 },
    });
    for (const pt of curve.points) {
      let expected = 0;
      for (const l of p.legs) {
        if (l.type === 'stock') expected += l.quantity * (pt.spot - l.entryPrice);
        else {
          const price =
            l.expirationTimestamp === front
              ? Math.max(0, (l.optionType === 'put' ? -1 : 1) * (pt.spot - l.strike))
              : blackScholes({
                  ...m,
                  spot: pt.spot,
                  optionType: l.optionType,
                  strike: l.strike,
                  volatility: l.impliedVolatility!,
                  timeToExpiry: (l.expirationTimestamp - front) / YEAR,
                });
          expected += l.quantity * 100 * (price - l.entryPrice);
        }
      }
      expect(pt.pnl).toBeCloseTo(expected, 9);
    }
    expect(curve.expirationStatistics!.maxLoss.kind === 'unavailable').toBe(
      p.legs.some((l) => l.type === 'option' && l.expirationTimestamp > front)
    );
  }
});

test('calendar, optional detail, reference premium and immutable preparation', () => {
  const back = { ...opt('put'), expirationTimestamp: expiry + YEAR };
  const front = opt('put', -1);
  const p = position(front, back, stock(1)),
    m = { ...market };
  const prep = preparePnLPosition(p, m);
  const a = prep.calculatePoint({ ...expire, includeLegBreakdown: true, includeGreeks: true });
  // ATM, r=q=0, one year: 100*(2*N(0.1)-1).
  expect(a.pnl).toBeCloseTo(796.55674554058, 8);
  expect(a.legs![0].impliedVolatility).toBeUndefined();
  expect(a.legs![1].timeToExpiry).toBe(1);
  expect(a.greeks!.gamma).toBeGreaterThan(0);
  expect(a.totalEntryCost).toBe(100);
  back.strike = 150;
  m.spot = 50;
  expect(prep.calculatePoint(expire).pnl).toBe(a.pnl);
  expect(prep.calculatePoint().legs).toBeUndefined();
  expect(() => prep.calculatePoint({ evaluationTimestamp: expiry + 1 })).toThrow(/earliest/);
  expect(() => prep.calculatePoint({ evaluationTimestamp: now - 1 })).toThrow();
  expect(calculatePnL(position(opt('call')), market).pnl).toBeCloseTo(296.55674554, 7);
});

test('model units, surface tenor interpolation, coupled and custom stress', () => {
  const leg = { ...opt('call'), impliedVolatility: undefined };
  const surface = {
    putCall: 'call' as const,
    expirationDate: expiry,
    strikes: [80, 100, 120],
    smoothedIVs: [40, 30, 20],
    rawIVs: [],
  };
  const prep = preparePnLPosition(position(leg), { ...market, ivSurfaces: [surface] });
  surface.smoothedIVs[1] = 99;
  const iv = (model: Parameters<typeof prep.calculatePoint>[0]) =>
    prep.calculatePoint({ ...model, includeLegBreakdown: true }).legs![0].impliedVolatility!;
  expect(iv({ spot: 125 })).toBe(0.3);
  expect(iv({ spot: 125, volatilityModel: { kind: 'stickyStrike' }, volatilityShift: -0.05 })).toBe(0.25);
  expect(iv({ spot: 125, volatilityModel: { kind: 'stickyMoneyness' } })).toBe(0.4);
  const ret = Math.log(1.25);
  const model = { kind: 'dynamic' as const, betaReturn: -0.2, betaAbsReturn: 0.1, skew: 0.3, curvature: 2 };
  const dynamic = iv({ spot: 125, volatilityModel: model, volatilityShift: 0.05 });
  expect(dynamic).toBeCloseTo(0.45 - 0.4 * ret + 2 * ret * ret, 12);
  expect(
    prep.resolveSmile(0, [100], { spot: 125, volatilityModel: model, volatilityShift: 0.05 })
      .impliedVolatilities[0]
  ).toBe(dynamic);
  expect(iv({ volatilityModel: { kind: 'coupled', betaReturn: -0.5 }, spot: 125 })).toBeCloseTo(
    0.3 - 0.5 * ret
  );
  expect(iv({ volatilityShift: -1 })).toBe(0);
  expect(iv({ volatilityModel: model, volatilityResolver: () => 0.4, volatilityShift: 0.1 })).toBe(0.5);
  const missing = preparePnLPosition(position(leg), market);
  expect(() => missing.calculatePoint()).toThrow(/Missing IV/);
  expect(missing.calculatePoint({ volatilityResolver: (ctx) => ctx.baseIV ?? 0.2 }).pnl).toBeCloseTo(
    296.55674554,
    7
  );
  expect(missing.calculatePoint(expire).pnl).toBe(-500);
  const interp = preparePnLPosition(position(leg), {
    ...market,
    ivSurfaces: [
      { ...surface, expirationDate: now + YEAR / 2, smoothedIVs: [20, 20, 20] },
      { ...surface, expirationDate: now + 1.5 * YEAR, smoothedIVs: [40, 40, 40] },
    ],
  });
  expect(interp.calculatePoint({ includeLegBreakdown: true }).legs![0].impliedVolatility).toBeCloseTo(
    Math.sqrt(0.13)
  );
});

test('adaptive root search refines crossings and tangencies and flags discontinuities', () => {
  const r = numericalRoots((x) => (x - 2.345) ** 2 * (x - 6.789), 0, 10, []);
  expect(r.prices).toHaveLength(2);
  expect(r.prices[0]).toBeCloseTo(2.345, 6);
  expect(r.prices[1]).toBeCloseTo(6.789, 6);
  expect(r).toMatchObject({ domain: { min: 0, max: 10 }, complete: false, converged: true });
  expect(numericalRoots((x) => (x < 1.234 ? -1 : 1), 0, 2, []).converged).toBe(false);
  const curve = calculatePnLCurve(position(opt('put')), market, {
    priceRange: { min: 80, max: 120, points: 2 },
  });
  const root = curve.breakEvens!.prices[0];
  expect(calculatePnL(position(opt('put')), market, { spot: root }).pnl).toBeCloseTo(0, 6);
  expect(curve.points.some((p) => p.spot === root)).toBe(true);
});

test('compact grids, envelopes, surface permutations, and optional output equivalence', () => {
  const p = position(opt('call', -1), opt('put', 2, 90)),
    prep = preparePnLPosition(p, market);
  const spots = [85, 100, 115],
    shifts = [-0.15, 0, 0.3];
  const options = { spots, includeBreakEvens: false, includeStatistics: false };
  const batch = calculatePnLCurves(
    [
      { prepared: prep },
      { position: p, market },
      {
        position: { ...p, id: 'other', symbol: 'ABC' },
        market: { ...market, spot: 14 },
        options: { spots: [1, 15] },
      },
    ],
    options
  );
  expect(batch.grids.length).toBe(2);
  expect(batch.rows.map((r) => r.offset)).toEqual([0, 3, 6]);
  expect(batch.rows[2].scenario.symbol).toBe('ABC');
  expect(batch.rows[0].breakEvens).toBeUndefined();
  expect(batch.rows[0].points).toBeUndefined();
  const env = prep.calculateEnvelope(
    { spots },
    shifts.map((volatilityShift) => ({ volatilityShift }))
  );
  for (const [i, spot] of spots.entries()) {
    const pnls = shifts.map((volatilityShift) => calculatePnL(p, market, { spot, volatilityShift }).pnl);
    expect(env.minPnL[i]).toBe(Math.min(...pnls));
    expect(env.maxPnL[i]).toBe(Math.max(...pnls));
    expect(batch.pnl[i]).toBe(pnls[1]);
    expect(batch.pnl[3 + i]).toBe(pnls[1]);
  }
  for (const dimensions of [
    ['time', 'spot'],
    ['spot', 'time'],
    ['volatilityShift', 'spot'],
    ['spot', 'volatilityShift'],
    ['time', 'volatilityShift'],
    ['volatilityShift', 'time'],
  ] as const) {
    const axes = { spot: spots, time: [now, expiry], volatilityShift: shifts };
    const [xd, yd] = dimensions;
    const surface = calculatePnLSurface(p, market, {
      x: { dimension: xd, values: axes[xd] },
      y: { dimension: yd, values: axes[yd] },
    });
    let i = 0;
    for (const y of axes[yd])
      for (const x of axes[xd])
        expect(surface.pnl[i++]).toBe(
          prep.calculatePoint({
            [xd === 'time' ? 'evaluationTimestamp' : xd]: x,
            [yd === 'time' ? 'evaluationTimestamp' : yd]: y,
          }).pnl
        );
  }
  expect(() => prep.calculateCurve({ spots: [1, 1] })).toThrow();
  expect(() =>
    prep.calculateSurface({ x: { dimension: 'spot', values: [1] }, y: { dimension: 'spot', values: [1] } })
  ).toThrow();
  expect(() => calculatePnLCurves([{ position: p, market: { ...market, spot: NaN } }])).toThrow(/row 0/);
  expect(() => prep.calculatePoint({ volatilityResolver: () => NaN })).toThrow();
  expect(() => preparePnLPosition(position({ ...opt('call'), multiplier: 0 }), market)).toThrow();
});
