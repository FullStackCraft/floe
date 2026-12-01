import { blackScholes, calculatePnLCurve, MILLISECONDS_PER_YEAR as YEAR, MILLISECONDS_PER_DAY as DAY } from '../index';
import type { PnLBound, PnLLeg, PnLOptionLeg, PnLPosition, PnLRegion } from './types';
import { exampleData } from '../../site/src/examples/pnl/strategies';

// Fixed reference time: the November 30, 2026 AAPL close used by the documentation.
const now = Date.UTC(2026, 10, 30, 21);
const { market, strategies } = exampleData(now, 354);
const position = (id: string) => strategies.find((s) => s.position.id === id)!.position;
const option = (id: string, i: number) => position(id).legs[i] as PnLOptionLeg;
const K = (id: string, i: number) => option(id, i).strike;
const P = (id: string, i: number) => option(id, i).entryPrice;
const M = 100;

interface Expected {
  breakEvens: number[];
  maxProfit: number | 'unlimited';
  maxLoss: number | 'unlimited';
  profitRegions?: PnLRegion[];
  lossRegions?: PnLRegion[];
}

// Textbook formulas, written independently of the engine's piecewise-linear sweep.
const formulas: Record<string, () => Expected> = {
  CC: () => {
    const strike = K('CC', 1),
      c = P('CC', 1),
      s = market.spot;
    return {
      breakEvens: [s - c],
      maxProfit: M * (strike - s + c),
      maxLoss: M * (s - c),
      profitRegions: [{ min: strike, max: null }],
      lossRegions: [{ min: 0, max: 0 }],
    };
  },
  CSP: () => ({
    breakEvens: [K('CSP', 0) - P('CSP', 0)],
    maxProfit: M * P('CSP', 0),
    maxLoss: M * (K('CSP', 0) - P('CSP', 0)),
    profitRegions: [{ min: K('CSP', 0), max: null }],
    lossRegions: [{ min: 0, max: 0 }],
  }),
  LC: () => ({
    breakEvens: [K('LC', 0) + P('LC', 0)],
    maxProfit: 'unlimited',
    maxLoss: M * P('LC', 0),
    lossRegions: [{ min: 0, max: K('LC', 0) }],
  }),
  LP: () => ({
    breakEvens: [K('LP', 0) - P('LP', 0)],
    maxProfit: M * (K('LP', 0) - P('LP', 0)),
    maxLoss: M * P('LP', 0),
    profitRegions: [{ min: 0, max: 0 }],
    lossRegions: [{ min: K('LP', 0), max: null }],
  }),
  CDS: () => {
    const debit = P('CDS', 0) - P('CDS', 1);
    return {
      breakEvens: [K('CDS', 0) + debit],
      maxProfit: M * (K('CDS', 1) - K('CDS', 0) - debit),
      maxLoss: M * debit,
      profitRegions: [{ min: K('CDS', 1), max: null }],
      lossRegions: [{ min: 0, max: K('CDS', 0) }],
    };
  },
  CCS: () => {
    const credit = P('CCS', 0) - P('CCS', 1);
    return {
      breakEvens: [K('CCS', 0) + credit],
      maxProfit: M * credit,
      maxLoss: M * (K('CCS', 1) - K('CCS', 0) - credit),
      profitRegions: [{ min: 0, max: K('CCS', 0) }],
      lossRegions: [{ min: K('CCS', 1), max: null }],
    };
  },
  PDS: () => {
    const debit = P('PDS', 0) - P('PDS', 1);
    return {
      breakEvens: [K('PDS', 0) - debit],
      maxProfit: M * (K('PDS', 0) - K('PDS', 1) - debit),
      maxLoss: M * debit,
      profitRegions: [{ min: 0, max: K('PDS', 1) }],
      lossRegions: [{ min: K('PDS', 0), max: null }],
    };
  },
  PCS: () => {
    const credit = P('PCS', 0) - P('PCS', 1);
    return {
      breakEvens: [K('PCS', 0) - credit],
      maxProfit: M * credit,
      maxLoss: M * (K('PCS', 0) - K('PCS', 1) - credit),
      profitRegions: [{ min: K('PCS', 0), max: null }],
      lossRegions: [{ min: 0, max: K('PCS', 1) }],
    };
  },
  LSTRAD: () => {
    const debit = P('LSTRAD', 0) + P('LSTRAD', 1),
      strike = K('LSTRAD', 0);
    return {
      breakEvens: [strike - debit, strike + debit],
      maxProfit: 'unlimited',
      maxLoss: M * debit,
      lossRegions: [{ min: strike, max: strike }],
    };
  },
  LSTRANGLE: () => {
    const debit = P('LSTRANGLE', 0) + P('LSTRANGLE', 1);
    return {
      breakEvens: [K('LSTRANGLE', 0) - debit, K('LSTRANGLE', 1) + debit],
      maxProfit: 'unlimited',
      maxLoss: M * debit,
      lossRegions: [{ min: K('LSTRANGLE', 0), max: K('LSTRANGLE', 1) }],
    };
  },
  LEAPS: () => ({
    breakEvens: [K('LEAPS', 0) + P('LEAPS', 0)],
    maxProfit: 'unlimited',
    maxLoss: M * P('LEAPS', 0),
  }),
  PLEAPS: () => ({
    breakEvens: [K('PLEAPS', 0) - P('PLEAPS', 0)],
    maxProfit: M * (K('PLEAPS', 0) - P('PLEAPS', 0)),
    maxLoss: M * P('PLEAPS', 0),
  }),
  IC: () => {
    const credit = P('IC', 1) + P('IC', 2) - P('IC', 0) - P('IC', 3);
    const width = Math.max(K('IC', 1) - K('IC', 0), K('IC', 3) - K('IC', 2));
    return {
      breakEvens: [K('IC', 1) - credit, K('IC', 2) + credit],
      maxProfit: M * credit,
      maxLoss: M * (width - credit),
      profitRegions: [{ min: K('IC', 1), max: K('IC', 2) }],
      lossRegions: [
        { min: 0, max: K('IC', 0) },
        { min: K('IC', 3), max: null },
      ],
    };
  },
  BF: () => {
    const debit = P('BF', 0) - 2 * P('BF', 1) + P('BF', 2);
    return {
      breakEvens: [K('BF', 0) + debit, K('BF', 2) - debit],
      maxProfit: M * (K('BF', 1) - K('BF', 0) - debit),
      maxLoss: M * debit,
      profitRegions: [{ min: K('BF', 1), max: K('BF', 1) }],
      lossRegions: [
        { min: 0, max: K('BF', 0) },
        { min: K('BF', 2), max: null },
      ],
    };
  },
};

function expectBound(actual: PnLBound | undefined, expected: number | 'unlimited') {
  if (expected === 'unlimited') expect(actual).toEqual({ kind: 'unlimited' });
  else {
    expect(actual?.kind).toBe('finite');
    expect(actual?.kind === 'finite' && actual.amount).toBeCloseTo(expected, 8);
  }
}
function expectAnalytic(p: PnLPosition, e: Expected) {
  const front = Math.min(...p.legs.flatMap((l) => (l.type === 'option' ? [l.expirationTimestamp] : [])));
  // Three plotted points: break-evens and bounds must not depend on chart resolution.
  const curve = calculatePnLCurve(p, market, {
    evaluationTimestamp: front,
    priceRange: { min: 340, max: 370, points: 3 },
  });
  const be = curve.breakEvens!;
  expect(be).toMatchObject({ method: 'analytic', complete: true, converged: true, ranges: [] });
  expect(be.prices).toHaveLength(e.breakEvens.length);
  e.breakEvens.forEach((x, i) => expect(be.prices[i]).toBeCloseTo(x, 9));
  const stats = curve.expirationStatistics!;
  expectBound(stats.maxProfit, e.maxProfit);
  expectBound(stats.maxLoss, e.maxLoss);
  if (e.profitRegions) expect(stats.maxProfitRegions).toEqual(e.profitRegions);
  if (e.lossRegions) expect(stats.maxLossRegions).toEqual(e.lossRegions);
}

describe('Option Screener strategies at expiration', () => {
  test.each(Object.keys(formulas))('%s matches closed-form break-evens and bounds', (id) => {
    expectAnalytic(position(id), formulas[id]());
  });

  test('debits are positive and credits negative', () => {
    const cost = (id: string) => calculatePnLCurve(position(id), market).totalEntryCost;
    for (const id of ['CC', 'LC', 'LP', 'CDS', 'PDS', 'LSTRAD', 'LSTRANGLE', 'LCCS', 'LPCS', 'LEAPS', 'PLEAPS', 'BF'])
      expect(cost(id)).toBeGreaterThan(0);
    for (const id of ['CSP', 'CCS', 'PCS', 'SCCS', 'SPCS', 'IC']) expect(cost(id)).toBeLessThan(0);
    expect(cost('CSP')).toBeCloseTo(-M * P('CSP', 0), 10);
    expect(cost('CC')).toBeCloseTo(100 * market.spot - M * P('CC', 1), 9);
  });

  test.each(['LCCS', 'LPCS', 'SCCS', 'SPCS'])('%s front-leg break-evens agree with a Black-Scholes oracle', (id) => {
    const p = position(id);
    const [front, back] = p.legs as PnLOptionLeg[];
    const t = (back.expirationTimestamp - front.expirationTimestamp) / YEAR;
    const oracle = (spot: number) =>
      M * front.quantity * (Math.max(0, (front.optionType === 'call' ? 1 : -1) * (spot - front.strike)) - front.entryPrice) +
      M *
        back.quantity *
        (blackScholes({ ...market, spot, strike: back.strike, optionType: back.optionType, volatility: back.impliedVolatility!, timeToExpiry: t }) -
          back.entryPrice);
    const curve = calculatePnLCurve(p, market, {
      evaluationTimestamp: front.expirationTimestamp,
      priceRange: { min: 300, max: 410, points: 3 },
    });
    expect(curve.scenario.horizon).toBe('frontExpiration');
    expect(curve.expirationStatistics).toMatchObject({ maxProfit: { kind: 'unavailable' }, maxLoss: { kind: 'unavailable' } });
    const be = curve.breakEvens!;
    expect(be).toMatchObject({ method: 'numerical', complete: false, converged: true, domain: { min: 300, max: 410 } });
    expect(be.prices).toHaveLength(2);
    for (const root of be.prices) {
      expect(Math.abs(oracle(root))).toBeLessThan(1e-6);
      // A genuine crossing, not a tangency: the sign differs a cent either side.
      expect(Math.sign(oracle(root - 0.01))).toBe(-Math.sign(oracle(root + 0.01)));
    }
    // Long calendars profit between their break-evens, short calendars lose there.
    const mid = oracle((be.prices[0] + be.prices[1]) / 2);
    expect(id.startsWith('L') ? mid > 0 : mid < 0).toBe(true);
  });
});

describe('strategies beyond the screener', () => {
  const expiry = now + 7 * DAY;
  const premium = (optionType: 'call' | 'put', strike: number) =>
    blackScholes({ ...market, spot: market.spot, strike, optionType, volatility: 0.25, timeToExpiry: 7 / 365 });
  const leg = (optionType: 'call' | 'put', strike: number, quantity: number): PnLOptionLeg => ({
    type: 'option',
    optionType,
    strike,
    quantity,
    expirationTimestamp: expiry,
    entryPrice: premium(optionType, strike),
  });
  const shares: PnLLeg = { type: 'stock', quantity: 100, entryPrice: market.spot };

  test('protective put', () => {
    const p = premium('put', 345);
    expectAnalytic(
      { legs: [shares, leg('put', 345, 1)] },
      {
        breakEvens: [market.spot + p],
        maxProfit: 'unlimited',
        maxLoss: M * (market.spot - 345 + p),
        lossRegions: [{ min: 0, max: 345 }],
      }
    );
  });

  test('uncovered short call', () => {
    const c = premium('call', 365);
    expectAnalytic(
      { legs: [leg('call', 365, -1)] },
      { breakEvens: [365 + c], maxProfit: M * c, maxLoss: 'unlimited', profitRegions: [{ min: 0, max: 365 }] }
    );
  });

  test('1x2 call ratio spread', () => {
    const net = premium('call', 350) - 2 * premium('call', 360);
    expectAnalytic(
      { legs: [leg('call', 350, 1), leg('call', 360, -2)] },
      {
        breakEvens: net > 0 ? [350 + net, 370 - net] : [370 - net],
        maxProfit: M * (10 - net),
        maxLoss: 'unlimited',
        profitRegions: [{ min: 360, max: 360 }],
      }
    );
  });

  test('collar', () => {
    const net = premium('put', 340) - premium('call', 370);
    expectAnalytic(
      { legs: [shares, leg('put', 340, 1), leg('call', 370, -1)] },
      {
        breakEvens: [market.spot + net],
        maxProfit: M * (370 - market.spot - net),
        maxLoss: M * (market.spot - 340 + net),
        profitRegions: [{ min: 370, max: null }],
        lossRegions: [{ min: 0, max: 340 }],
      }
    );
  });

  test('jade lizard', () => {
    const credit = premium('put', 340) + premium('call', 365) - premium('call', 375);
    expect(credit).toBeLessThan(10);
    expectAnalytic(
      { legs: [leg('put', 340, -1), leg('call', 365, -1), leg('call', 375, 1)] },
      {
        breakEvens: [340 - credit, 365 + credit],
        maxProfit: M * credit,
        maxLoss: M * (340 - credit),
        profitRegions: [{ min: 340, max: 365 }],
        lossRegions: [{ min: 0, max: 0 }],
      }
    );
  });
});
