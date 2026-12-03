import { annualizedReturn, kellyFraction, rewardToRiskRatio } from '../index';

test('reward-to-risk, Kelly and annualized return follow the textbook formulas', () => {
  // A 200 profit against a 1,000 loss, won 70% of the time over 30 days.
  const ratio = rewardToRiskRatio(200, 1000);
  expect(ratio).toBeCloseTo(0.2, 15);
  expect(kellyFraction(0.7, ratio)).toBeCloseTo(-0.8, 12);
  expect(annualizedReturn(ratio, 30)).toBeCloseTo(2.4333333333333, 10);

  const spread = rewardToRiskRatio(250, 1750);
  expect(kellyFraction(0.6, spread)).toBeCloseTo(-2.2, 12);
  expect(annualizedReturn(spread, 45)).toBeCloseTo(1.15873015873, 10);

  // An even-money bet stakes 2p − 1. An unbounded payoff stakes p.
  expect(kellyFraction(0.55, 1)).toBeCloseTo(0.1, 12);
  expect(kellyFraction(0.4, Infinity)).toBe(0.4);

  expect(annualizedReturn(0.01, 7, { compounding: 'compound' })).toBeCloseTo(Math.pow(1.01, 365 / 7) - 1, 12);
  expect(annualizedReturn(-1, 30, { compounding: 'compound' })).toBe(-1);
  expect(annualizedReturn(0.1, 252, { daysPerYear: 252 })).toBeCloseTo(0.1, 15);
});

test('return primitives reject invalid inputs', () => {
  expect(() => rewardToRiskRatio(100, 0)).toThrow(RangeError);
  expect(() => rewardToRiskRatio(NaN, 1)).toThrow(RangeError);
  expect(() => kellyFraction(1.1, 1)).toThrow(RangeError);
  expect(() => kellyFraction(NaN, 1)).toThrow(RangeError);
  expect(() => kellyFraction(0.5, 0)).toThrow(RangeError);
  expect(() => annualizedReturn(0.1, 0)).toThrow(RangeError);
  expect(() => annualizedReturn(-1.5, 30, { compounding: 'compound' })).toThrow(RangeError);
  expect(() => annualizedReturn(5, 1e-300, { compounding: 'compound' })).toThrow(RangeError);
  expect(() => annualizedReturn(0.1, 30, { compounding: 'monthly' as never })).toThrow(RangeError);
});
