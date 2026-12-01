import {
  calculateImpliedVolatility,
  calculatePnL,
  calculatePnLCurve,
  preparePnLPosition,
  MILLISECONDS_PER_DAY as DAY,
  MILLISECONDS_PER_YEAR as YEAR,
} from '../index';
import type { PnLMarketContext, PnLOptionLeg, PnLPosition, PnLScenario } from './types';
import { exampleData } from '../../site/src/examples/pnl/strategies';

const now = Date.UTC(2026, 10, 30, 21),
  expiry = now + 30 * DAY;
const market: PnLMarketContext = { spot: 354, asOfTimestamp: now, riskFreeRate: 0.04, dividendYield: 0.004 };
const leg = (optionType: 'call' | 'put', strike: number, quantity: number, iv = 0.25): PnLOptionLeg => ({
  type: 'option',
  optionType,
  strike,
  quantity,
  entryPrice: 5,
  expirationTimestamp: expiry,
  impliedVolatility: iv,
});
const condor: PnLPosition = {
  legs: [leg('put', 330, 1), leg('put', 340, -1), leg('call', 370, -1), leg('call', 380, 1)],
};

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

describe('expiration and limiting valuations', () => {
  test('expiration P&L ignores rates, dividends and volatility', () => {
    const spots = [300, 330, 335.5, 354, 371, 400];
    const base = calculatePnLCurve(condor, market, { evaluationTimestamp: expiry, spots }).points;
    const other = calculatePnLCurve(
      { legs: condor.legs.map((l) => ({ ...l, impliedVolatility: 0.9 })) },
      { ...market, riskFreeRate: 0.2, dividendYield: 0.1 },
      { evaluationTimestamp: expiry, spots, volatilityShift: 0.3 }
    ).points;
    expect(other.map((p) => p.pnl)).toEqual(base.map((p) => p.pnl));
  });

  test('zero volatility prices the discounted deterministic payoff', () => {
    const t = (expiry - now) / YEAR;
    const p = calculatePnL({ legs: [leg('call', 340, 1, 0), leg('put', 370, 1, 0)] }, market, {
      spot: 354,
      includeLegBreakdown: true,
    });
    const forward = 354 * Math.exp(-0.004 * t);
    expect(p.legs![0].theoreticalPrice).toBeCloseTo(forward - 340 * Math.exp(-0.04 * t), 12);
    expect(p.legs![1].theoreticalPrice).toBeCloseTo(370 * Math.exp(-0.04 * t) - forward, 12);
  });

  test('theoretical P&L converges to the expiration payoff', () => {
    const prepared = preparePnLPosition(condor, market);
    for (const spot of [320, 335, 345, 365, 375, 390]) {
      const atExpiry = prepared.calculatePoint({ spot, evaluationTimestamp: expiry }).pnl;
      const minuteBefore = prepared.calculatePoint({ spot, evaluationTimestamp: expiry - 60000 }).pnl;
      expect(minuteBefore).toBeCloseTo(atExpiry, 2);
    }
  });

  test('put-call parity holds for the engine’s leg prices', () => {
    const t = (expiry - now) / YEAR;
    for (const spot of [0, 200, 354, 500]) {
      const legs = calculatePnL({ legs: [leg('call', 355, 1), leg('put', 355, 1)] }, market, {
        spot,
        includeLegBreakdown: true,
      }).legs!;
      expect(legs[0].theoreticalPrice - legs[1].theoreticalPrice).toBeCloseTo(
        spot * Math.exp(-0.004 * t) - 355 * Math.exp(-0.04 * t),
        10
      );
    }
  });

  test('deep in- and out-of-the-money contracts stay finite', () => {
    const p = calculatePnL({ legs: [leg('call', 1, 1), leg('put', 1e6, 1), leg('call', 1e6, -1)] }, market, {
      includeLegBreakdown: true,
    });
    expect(p.legs!.every((l) => Number.isFinite(l.theoreticalPrice) && l.theoreticalPrice >= 0)).toBe(true);
    expect(p.legs![2].theoreticalPrice).toBe(0);
  });
});

describe('API consistency', () => {
  test('curve points equal single-point evaluations exactly', () => {
    const scenario: PnLScenario = { evaluationTimestamp: now + 10 * DAY, volatilityShift: 0.03 };
    const curve = calculatePnLCurve(condor, market, { ...scenario, priceRange: { min: 300, max: 410, points: 23 } });
    for (const point of curve.points)
      expect(calculatePnL(condor, market, { ...scenario, spot: point.spot }).pnl).toBe(point.pnl);
    expect(curve.pnlAtCurrentSpot).toBe(calculatePnL(condor, market, scenario).pnl);
  });

  test('frozen inputs are accepted and never mutated; outputs are deterministic', () => {
    const position = deepFreeze(JSON.parse(JSON.stringify(condor)) as PnLPosition);
    const context = deepFreeze({ ...market });
    const run = () =>
      calculatePnLCurve(position, context, {
        priceRange: { min: 300, max: 410, points: 50 },
        includeGreeks: true,
        includeLegBreakdown: true,
      });
    const first = run();
    expect(JSON.stringify(position)).toBe(JSON.stringify(condor));
    expect(run()).toEqual(first);
  });

  test('invalid numbers are rejected', () => {
    const bad = (patch: Partial<PnLOptionLeg>) => () => calculatePnL({ legs: [{ ...leg('call', 355, 1), ...patch }] }, market);
    expect(bad({ strike: 0 })).toThrow(/strike/);
    expect(bad({ entryPrice: -1 })).toThrow(/entry price/);
    expect(bad({ quantity: NaN })).toThrow(/quantity/);
    expect(bad({ expirationTimestamp: now - 1 })).toThrow(/expiration/);
    expect(bad({ impliedVolatility: -0.1 })).toThrow(/leg IV/);
    expect(() => calculatePnL(condor, { ...market, riskFreeRate: NaN })).toThrow(/interest rate/);
    expect(() => calculatePnL(condor, market, { spot: -1 })).toThrow(/spot/);
    expect(() => calculatePnL(condor, market, { volatilityShift: Infinity })).toThrow(/IV shift/);
  });

  test('legacy IV inversion keeps its non-throwing contract for unusable quotes', () => {
    expect(calculateImpliedVolatility(5, NaN, 355, 0.04, 0, 0.1, 'call')).toBe(0);
    expect(calculateImpliedVolatility(5, 354, 355, NaN, 0, 0.1, 'call')).toBe(0);
    expect(calculateImpliedVolatility(Infinity, 354, 355, 0.04, 0, 0.1, 'call')).toBe(0);
  });
});

describe('sensitivities', () => {
  test('fixed-IV Greeks and scenario sensitivities agree when IV does not move with spot', () => {
    const p = calculatePnL(condor, market, { spot: 350, includeGreeks: true });
    // Greeks are rounded per unit to 1e-5 before scaling by 100 units per contract.
    expect(p.scenarioSensitivities!.delta).toBeCloseTo(p.greeks!.delta, 2);
    expect(p.scenarioSensitivities!.gamma).toBeCloseTo(p.greeks!.gamma, 2);
  });

  test('scenario sensitivities include the volatility model, fixed-IV Greeks do not', () => {
    const coupled: PnLScenario = { volatilityModel: { kind: 'coupled', betaReturn: -0.8 } };
    const long = { legs: [leg('call', 355, 1)] };
    const p = calculatePnL(long, market, { ...coupled, spot: 354, includeGreeks: true });
    const fixed = calculatePnL(long, market, { spot: 354, includeGreeks: true });
    expect(p.greeks!.delta).toBeCloseTo(fixed.greeks!.delta, 10);
    // Independent difference quotient of the coupled scenario.
    const h = 0.01;
    const slope =
      (calculatePnL(long, market, { ...coupled, spot: 354 + h }).pnl - calculatePnL(long, market, { ...coupled, spot: 354 - h }).pnl) /
      (2 * h);
    expect(p.scenarioSensitivities!.delta).toBeCloseTo(slope, 3);
    // Falling IV on rallies lowers a long call's total delta below its fixed-IV delta.
    expect(p.scenarioSensitivities!.delta).toBeLessThan(p.greeks!.delta - 5);
    // At zero spot the difference is one-sided and finite.
    const zero = calculatePnL(long, market, { spot: 0, includeGreeks: true }).scenarioSensitivities!;
    expect(Number.isFinite(zero.delta) && Number.isFinite(zero.gamma)).toBe(true);
  });
});

describe('default price range', () => {
  test('widens by two standard deviations to the earliest expiration when IV is known', () => {
    const t = 30 / 365,
      width = 2 * 0.25 * Math.sqrt(t);
    const range = calculatePnLCurve(condor, market, { includeBreakEvens: false }).priceRange;
    expect(range.min).toBeCloseTo(330 * Math.exp(-width), 9);
    expect(range.max).toBeCloseTo(380 * Math.exp(width), 9);
  });

  test('falls back to 20% without IV and caps very long maturities', () => {
    const noIV = { legs: [{ ...leg('call', 360, 1), impliedVolatility: undefined }] };
    const range = calculatePnLCurve(noIV, market, { evaluationTimestamp: expiry }).priceRange;
    expect(range.min).toBeCloseTo(354 * 0.8, 9);
    const leaps = { legs: [{ ...leg('call', 300, 1, 0.6), expirationTimestamp: now + 3 * 365 * DAY }] };
    const wide = calculatePnLCurve(leaps, market, { includeBreakEvens: false }).priceRange;
    expect(wide.max).toBeCloseTo(354 * Math.exp(0.75), 6);
  });
});

describe('illustrative AAPL dataset', () => {
  test('every built-in model reproduces the entry premiums at the reference state', () => {
    const { market: m, strategies } = exampleData(now, 354);
    for (const { position } of strategies) {
      const prepared = preparePnLPosition(position, m);
      for (const kind of ['constant', 'stickyStrike', 'stickyMoneyness', 'coupled', 'dynamic'] as const)
        expect(Math.abs(prepared.calculatePoint({ volatilityModel: { kind } }).pnl)).toBeLessThan(1e-9);
    }
  });
});
