import {
  blackScholes,
  calculatePnL,
  calculatePositionMetrics,
  kellyFraction,
  probabilityOfFinishingAbove,
  probabilityOfFinishingBelow,
  probabilityOfFinishingBetween,
  MILLISECONDS_PER_DAY as DAY,
  MILLISECONDS_PER_YEAR as YEAR,
} from '../index';
import type { OptionType, PnLLeg, PnLMarketContext, PnLOptionLeg } from '../index';

const now = Date.UTC(2026, 0, 2);
const market: PnLMarketContext = { spot: 100, asOfTimestamp: now, riskFreeRate: 0.05, dividendYield: 0.01 };
const params = (volatility: number, timeToExpiry = 1, context = market) => ({
  spot: context.spot,
  volatility,
  timeToExpiry,
  riskFreeRate: context.riskFreeRate,
  dividendYield: context.dividendYield,
});
/** An option leg entered at its Black-Scholes value. */
const leg = (
  optionType: OptionType,
  quantity: number,
  strike: number,
  iv: number,
  years = 1,
  context = market
): PnLOptionLeg => ({
  type: 'option',
  optionType,
  quantity,
  strike,
  impliedVolatility: iv,
  expirationTimestamp: now + years * YEAR,
  entryPrice: blackScholes({ ...params(iv, years, context), strike, optionType }),
});
const metrics = (legs: PnLLeg[], options = {}, context = market) =>
  calculatePositionMetrics({ legs }, context, options);

test('a long call: POP, expected value and Kelly come from one lognormal distribution', () => {
  const call = leg('call', 1, 100, 0.2);
  const breakEven = 100 + call.entryPrice;
  const m = metrics([call]);
  expect(m.method).toBe('analytic');
  expect(m.horizonTimestamp).toBe(now + YEAR);
  expect(m.daysToExpiration).toBeCloseTo(365, 9);
  expect(m.volatility).toBe(0.2);
  expect(m.drift).toBeCloseTo(0.04, 15);
  expect(m.breakEvens).toHaveLength(1);
  expect(m.breakEvens[0]).toBeCloseTo(breakEven, 10);
  expect(m.maxProfit).toEqual({ kind: 'unlimited' });
  expect(m.maxLoss.kind === 'finite' && m.maxLoss.amount).toBeCloseTo(100 * call.entryPrice, 10);
  expect(m.rewardToRiskRatio).toBeNull();
  expect(m.probabilityOfProfit).toBeCloseTo(probabilityOfFinishingAbove(breakEven, params(0.2)), 12);
  // Under the risk-neutral drift the expected payoff is the forward value of the call.
  expect(m.expectedValue).toBeCloseTo(100 * (Math.exp(0.05) - 1) * call.entryPrice, 8);
  const p = m.probabilityOfProfit!;
  expect(p * m.averageProfit! - (1 - p) * m.averageLoss!).toBeCloseTo(m.expectedValue!, 8);
  expect(m.kellyFraction).toBeCloseTo(kellyFraction(p, m.averageProfit! / m.averageLoss!), 12);
  expect(m.greeks.delta).toBeCloseTo(calculatePnL({ legs: [call] }, market, { includeGreeks: true }).greeks!.delta, 12);
  // A real-world drift above the risk-free rate favors the call.
  expect(metrics([call], { drift: 0.12 }).expectedValue!).toBeGreaterThan(m.expectedValue! + 100);
});

test('a credit spread measures POP at its break-even with the mean IV of its legs', () => {
  const short = leg('put', -1, 100, 0.22),
    long = leg('put', 1, 95, 0.26);
  const credit = short.entryPrice - long.entryPrice;
  const m = metrics([short, long]);
  expect(m.volatility).toBeCloseTo(0.24, 15);
  expect(m.totalEntryCost).toBeCloseTo(-100 * credit, 10);
  expect(m.maxProfit.kind === 'finite' && m.maxProfit.amount).toBeCloseTo(100 * credit, 9);
  expect(m.maxLoss.kind === 'finite' && m.maxLoss.amount).toBeCloseTo(100 * (5 - credit), 9);
  expect(m.rewardToRiskRatio).toBeCloseTo(credit / (5 - credit), 10);
  expect(m.breakEvens[0]).toBeCloseTo(100 - credit, 10);
  expect(m.profitRegions).toHaveLength(1);
  expect(m.profitRegions[0].min).toBeCloseTo(100 - credit, 10);
  expect(m.profitRegions[0].max).toBeNull();
  expect(m.probabilityOfProfit).toBeCloseTo(probabilityOfFinishingAbove(100 - credit, params(0.24)), 12);
  expect(m.averageProfit!).toBeLessThanOrEqual(100 * credit + 1e-9);
  expect(m.averageLoss!).toBeLessThanOrEqual(100 * (5 - credit) + 1e-9);
});

test('a long straddle profits in two tails', () => {
  const call = leg('call', 1, 100, 0.2),
    put = leg('put', 1, 100, 0.2);
  const cost = call.entryPrice + put.entryPrice;
  const m = metrics([call, put]);
  expect(m.profitRegions).toHaveLength(2);
  expect(m.profitRegions[0].min).toBe(0);
  expect(m.profitRegions[0].max).toBeCloseTo(100 - cost, 10);
  expect(m.profitRegions[1].min).toBeCloseTo(100 + cost, 10);
  expect(m.profitRegions[1].max).toBeNull();
  expect(m.probabilityOfProfit).toBeCloseTo(
    probabilityOfFinishingBelow(100 - cost, params(0.2)) + probabilityOfFinishingAbove(100 + cost, params(0.2)),
    12
  );
});

test('probabilities start from the scenario while the payoff keeps the entry prices', () => {
  const call = leg('call', 1, 100, 0.2);
  const breakEven = 100 + call.entryPrice;
  const m = metrics([call], { spot: 110, evaluationTimestamp: now + YEAR / 2, volatilityShift: 0.05 });
  expect(m.daysToExpiration).toBeCloseTo(182.5, 9);
  expect(m.volatility).toBeCloseTo(0.25, 15);
  expect(m.breakEvens[0]).toBeCloseTo(breakEven, 10);
  expect(m.probabilityOfProfit).toBeCloseTo(
    probabilityOfFinishingAbove(breakEven, { ...params(0.25, 0.5), spot: 110 }),
    12
  );
  expect(metrics([call], { volatility: 0.3 }).volatility).toBe(0.3);

  // At expiration the outcome is known.
  const expired = metrics([call], { spot: 120, evaluationTimestamp: now + YEAR });
  expect(expired.daysToExpiration).toBe(0);
  expect(expired.probabilityOfProfit).toBe(1);
  expect(expired.expectedValue).toBeCloseTo(100 * (20 - call.entryPrice), 9);
  expect(expired.kellyFraction).toBeNull();
});

test('a stock-only position has no horizon', () => {
  const m = metrics([{ type: 'stock', quantity: 100, entryPrice: 100 }]);
  expect(m.horizonTimestamp).toBeNull();
  expect(m.daysToExpiration).toBeNull();
  expect(m.probabilityOfProfit).toBeNull();
  expect(m.maxProfit).toEqual({ kind: 'unlimited' });
  expect(m.maxLoss).toEqual({ kind: 'finite', amount: 10000 });
  expect(m.greeks.delta).toBe(100);
});

test('a calendar is valued at the front expiration and matches the risk-neutral forward identity', () => {
  // Without dividends a European call is never worth less than intrinsic value, so the identity is exact.
  const flat = { ...market, dividendYield: 0 };
  const years = 30 / 365;
  const near = leg('call', -1, 100, 0.25, years, flat),
    far = leg('call', 1, 100, 0.25, 90 / 365, flat);
  const debit = 100 * (far.entryPrice - near.entryPrice);
  const m = metrics([near, far], {}, flat);
  expect(m.method).toBe('numerical');
  expect(m.horizonTimestamp).toBe(near.expirationTimestamp);
  expect(m.daysToExpiration).toBeCloseTo(30, 9);
  // Discounted option prices are martingales, so E[P&L] = (e^(rT) − 1) · debit at fair entry prices.
  expect(m.expectedValue).toBeCloseTo((Math.exp(0.05 * years) - 1) * debit, 3);
  expect(m.maxLoss.kind === 'finite' && m.maxLoss.amount).toBeCloseTo(debit, 8);
  // The peak sits near the strike, where the near call expires worthless and the far call has 60 days left.
  const atStrike =
    100 * blackScholes({ ...params(0.25, 60 / 365, flat), strike: 100, optionType: 'call' }) - debit;
  const peak = m.maxProfit.kind === 'finite' ? m.maxProfit.amount : NaN;
  expect(peak).toBeGreaterThanOrEqual(atStrike - 1e-9);
  expect(peak).toBeLessThan(atStrike + 1);
  expect(m.breakEvens).toHaveLength(2);
  expect(m.profitRegions).toEqual([{ min: m.breakEvens[0], max: m.breakEvens[1] }]);
  expect(m.probabilityOfProfit).toBeCloseTo(
    probabilityOfFinishingBetween(m.breakEvens[0], m.breakEvens[1], params(0.25, years, flat)),
    12
  );
  expect(m.kellyFraction).not.toBeNull();
});

test('later legs count at least intrinsic value, so a long calendar risks its debit', () => {
  // With a positive rate a European put trades below intrinsic value deep in the money.
  const near = leg('put', -1, 100, 0.3, 30 / 365),
    far = leg('put', 1, 100, 0.3);
  const m = metrics([near, far]);
  expect(m.maxLoss.kind === 'finite' && m.maxLoss.amount).toBeCloseTo(100 * (far.entryPrice - near.entryPrice), 6);

  // Two short calls against one long call leave an uncovered call.
  const ratio = metrics([leg('call', -2, 100, 0.3, 30 / 365), leg('call', 1, 100, 0.3)]);
  expect(ratio.maxLoss).toEqual({ kind: 'unlimited' });
  expect(ratio.rewardToRiskRatio).toBeNull();
  expect(ratio.daysToExpiration).toBeCloseTo((30 * DAY) / DAY, 9);
});
