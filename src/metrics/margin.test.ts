import { calculateMarginRequirement } from '../index';
import type { MarginOptions, OptionType, PnLLeg } from '../index';

// Worked examples from the Cboe Margin Manual's sample calculations.
const asOf = Date.UTC(2021, 0, 4);
const months = (n: number) => {
  const date = new Date(asOf);
  date.setUTCMonth(date.getUTCMonth() + n);
  return date.getTime();
};
const option = (optionType: OptionType, quantity: number, strike: number, entryPrice: number, expiry = 2): PnLLeg => ({
  type: 'option',
  optionType,
  quantity,
  strike,
  entryPrice,
  expirationTimestamp: months(expiry),
});
const stock = (quantity: number, entryPrice: number): PnLLeg => ({ type: 'stock', quantity, entryPrice });
const margin = (spot: number, legs: PnLLeg[], options: MarginOptions = {}) =>
  calculateMarginRequirement({ legs }, { spot, asOfTimestamp: asOf, riskFreeRate: 0 }, options);
const expectMargin = (result: ReturnType<typeof margin>, requirement: number, net: number) => {
  expect(result.permitted).toBe(true);
  expect(result.initialRequirement).toBeCloseTo(requirement, 6);
  expect(result.netRequirement).toBeCloseTo(net, 6);
};

test('long options are paid in full, or 75% with more than nine months left', () => {
  expectMargin(margin(128.5, [option('call', 1, 125, 5, 6)]), 500, 500);
  const leaps = margin(78, [option('call', 1, 80, 12, 18)]);
  expectMargin(leaps, 900, 900);
  expect(leaps.components).toEqual([{ rule: 'longOptionMarginable', legs: [0], amount: 900 }]);
  expectMargin(margin(78, [option('call', 1, 80, 12, 18)], { account: 'cash' }), 1200, 1200);
  expectMargin(margin(78, [option('call', 1, 80, 12, 9)]), 1200, 1200);
});

test('uncovered shorts need their proceeds plus 20% of the underlying less any out-of-the-money amount', () => {
  expectMargin(margin(95, [option('put', -1, 80, 2)]), 1000, 800);
  expectMargin(margin(19.5, [option('put', -1, 20, 1.5)]), 540, 390);
  expectMargin(margin(128.5, [option('call', -1, 120, 8.4)]), 3410, 2570);
  expectMargin(margin(26.38, [option('call', -1, 30, 0.05)]), 268.8, 263.8);
  // Broad-based indexes use 15%. Leveraged ETFs scale both percentages.
  expectMargin(margin(445.35, [option('put', -1, 410, 0.1)], { broadBasedIndex: true }), 4110, 4100);
  expectMargin(margin(433.35, [option('put', -1, 430, 7.8)], { broadBasedIndex: true }), 6945.25, 6165.25);
  expectMargin(margin(970, [option('put', -1, 725, 3)], { leverageFactor: 2 }), 14800, 14500);
  expectMargin(margin(1050.3, [option('call', -1, 1250, 2)], { leverageFactor: 1.5 }), 15954.5, 15754.5);
});

test('a short call and a short put need the greater requirement plus the other side’s proceeds', () => {
  const straddle = margin(92.63, [option('call', -1, 90, 7), option('put', -1, 90, 3.7)]);
  expectMargin(straddle, 2922.6, 1852.6);
  expect(straddle.components.map((c) => c.rule)).toEqual(['uncoveredStraddle']);
  expectMargin(
    margin(433.35, [option('put', -1, 435, 7.2), option('call', -1, 435, 5.5)], { broadBasedIndex: true }),
    7770.25,
    6500.25
  );
});

test('spreads need the lesser of the uncovered requirement or the maximum potential loss, plus longs in full', () => {
  // Debit put spread: no loss is possible, so only the long is paid for.
  expectMargin(margin(255, [option('put', 1, 250, 3), option('put', -1, 240, 0.95)]), 300, 205);
  // Credit put spread on a broad-based index.
  expectMargin(
    margin(433.35, [option('put', 1, 425, 6.4), option('put', -1, 430, 7.8)], { broadBasedIndex: true }),
    1140,
    360
  );
  // Credit call spread.
  const credit = margin(128.5, [option('call', 1, 125, 3.8), option('call', -1, 120, 8.4)]);
  expectMargin(credit, 880, 40);
  expect(credit.components).toEqual([
    { rule: 'spread', legs: [0, 1], amount: 500 },
    { rule: 'longOption', legs: [0], amount: 380 },
  ]);
  // A long that expires before its short leaves both legs separate.
  expectMargin(margin(75, [option('call', 1, 70, 5, 2), option('call', -1, 70, 8, 5)]), 2800, 2000);
});

test('boxes and butterflies use the maximum potential loss across every strike', () => {
  const longBox = [option('call', 1, 40, 15.4), option('call', -1, 50, 7.2), option('put', 1, 50, 1.75), option('put', -1, 40, 0.4)];
  expectMargin(margin(50, longBox), 1715, 955);
  const shortBox = [option('call', -1, 50, 17.3), option('call', 1, 60, 8.4), option('put', -1, 60, 1.25), option('put', 1, 50, 0.3)];
  expectMargin(margin(66, shortBox), 1870, 15);
  expectMargin(margin(550, [option('put', 1, 540, 5.6), option('put', -2, 550, 7.2), option('put', 1, 555, 9.8)]), 2040, 600);
  expectMargin(margin(550, [option('call', 1, 545, 12.4), option('call', -2, 550, 8.8), option('call', 1, 565, 2)]), 2440, 680);
  // Iron condors risk only one side at a time, even when the sides expire on different dates.
  for (const callExpiry of [2, 3]) {
    const condor = margin(77, [
      option('put', 5, 60, 0.5),
      option('put', -5, 70, 1.5),
      option('call', -10, 85, 2, callExpiry),
      option('call', 10, 90, 1, callExpiry),
    ]);
    expect(condor.components.find((c) => c.rule === 'spread')?.amount).toBeCloseTo(5000, 9);
    expect(condor.initialRequirement).toBeCloseTo(5000 + 250 + 1000, 9);
  }
});

test('stock covers the short options against it', () => {
  const covered = margin(92.38, [stock(100, 92.38), option('call', -1, 90, 7)]);
  expectMargin(covered, 4619, 3919);
  expect(covered.components).toEqual([
    { rule: 'longStock', legs: [0], amount: 4619 },
    { rule: 'coveredCall', legs: [0, 1], amount: 0 },
  ]);
  expectMargin(margin(255, [stock(-100, 255), option('put', -1, 250, 3)]), 38250, 12450);
  // One hundred shares cover one of two short calls. The other is uncovered.
  const half = margin(100, [stock(100, 100), option('call', -2, 105, 2)]);
  expectMargin(half, 5000 + 200 + Math.max(2000 - 500, 1000), 6700 - 400);
});

test('a ratio spread pairs what it can and leaves the extra short uncovered', () => {
  const ratio = margin(100, [option('call', 1, 100, 5), option('call', -2, 105, 3)]);
  expectMargin(ratio, 500 + 300 + 1500, 500 + 300 + 1500 - 600);
});

test('cash accounts secure puts with cash and refuse uncovered calls and short stock', () => {
  const csp = margin(100, [option('put', -1, 95, 2)], { account: 'cash' });
  expectMargin(csp, 9500, 9500);
  expect(csp.shortProceeds).toBe(200);
  expect(csp.proceedsApplied).toBe(0);
  expectMargin(margin(100, [stock(100, 100), option('call', -1, 105, 2)], { account: 'cash' }), 10000, 9800);

  const callSpread = margin(100, [option('call', 1, 105, 1), option('call', -1, 100, 3)], { account: 'cash' });
  expect(callSpread.permitted).toBe(false);
  expect(callSpread.reason).toMatch(/Uncovered calls/);
  expect(callSpread.initialRequirement).toBeNull();
  expect(margin(100, [stock(-100, 100)], { account: 'cash' }).permitted).toBe(false);

  // An American put spread is margined as a long put and a cash-secured put.
  expectMargin(margin(100, [option('put', 1, 95, 1), option('put', -1, 100, 3)], { account: 'cash' }), 10100, 10100);
  // European cash-settled index spreads that expire together may be spread in a cash account.
  expectMargin(
    margin(433.35, [option('put', 1, 425, 6.4), option('put', -1, 430, 7.8)], {
      account: 'cash',
      broadBasedIndex: true,
      exerciseStyle: 'european',
    }),
    1140,
    360
  );
});

test('margin options are validated', () => {
  const legs = [option('put', -1, 95, 2)];
  expect(() => margin(100, legs, { account: 'ira' as never })).toThrow(RangeError);
  expect(() => margin(100, legs, { leverageFactor: 0 })).toThrow(RangeError);
  expect(() => margin(100, legs, { exerciseStyle: 'bermudan' as never })).toThrow(RangeError);
  expect(() => margin(-1, legs)).toThrow(RangeError);
});
