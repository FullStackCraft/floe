import {
  blackScholes,
  probabilityOfFinishingAbove,
  probabilityOfFinishingBelow,
  probabilityOfFinishingBetween,
} from '../index';

const base = { spot: 100, volatility: 0.2, timeToExpiry: 1, riskFreeRate: 0.05 };

test('lognormal probabilities match N(d2) computed independently', () => {
  // Reference values from Python's math.erf.
  expect(probabilityOfFinishingAbove(100, base)).toBeCloseTo(0.5596176923702425, 13);
  expect(probabilityOfFinishingAbove(100, { ...base, drift: 0.1 })).toBeCloseTo(0.6554217416103241, 13);
  const withYield = { ...base, dividendYield: 0.02 };
  expect(probabilityOfFinishingBetween(90, 110, withYield)).toBeCloseTo(0.3831103524010947, 13);
  expect(probabilityOfFinishingBelow(95, withYield)).toBeCloseTo(0.3796247519959931, 13);
  expect(probabilityOfFinishingAbove(95, withYield) + probabilityOfFinishingBelow(95, withYield)).toBeCloseTo(1, 14);
  expect(probabilityOfFinishingBetween(0, Infinity, withYield)).toBeCloseTo(1, 14);
});

test('the risk-neutral probability of finishing in the money is the discounted strike slope of the call price', () => {
  const params = { ...base, dividendYield: 0.01, timeToExpiry: 0.5 };
  const call = (strike: number) => blackScholes({ ...params, strike, optionType: 'call' });
  const h = 1e-3;
  const slope = ((call(105 - h) - call(105 + h)) / (2 * h)) * Math.exp(params.riskFreeRate * params.timeToExpiry);
  expect(probabilityOfFinishingAbove(105, params)).toBeCloseTo(slope, 7);
});

test('tails keep precision and degenerate distributions are deterministic', () => {
  const tail = probabilityOfFinishingAbove(1000, base);
  expect(tail).toBeGreaterThan(0);
  expect(tail).toBeLessThan(1e-25);
  expect(probabilityOfFinishingBetween(1000, 1001, base)).toBeGreaterThan(0);

  const expired = { ...base, timeToExpiry: 0 };
  expect(probabilityOfFinishingAbove(99, expired)).toBe(1);
  expect(probabilityOfFinishingAbove(100, expired)).toBe(0);
  expect(probabilityOfFinishingBelow(100, expired)).toBe(0);
  // Zero volatility grows the price at the drift: 100 · e^0.05 ≈ 105.13.
  expect(probabilityOfFinishingAbove(105, { ...base, volatility: 0 })).toBe(1);
  expect(probabilityOfFinishingAbove(106, { ...base, volatility: 0 })).toBe(0);
  expect(probabilityOfFinishingBelow(1, { ...base, spot: 0 })).toBe(1);
});

test('probability functions reject invalid inputs', () => {
  expect(() => probabilityOfFinishingAbove(-1, base)).toThrow(RangeError);
  expect(() => probabilityOfFinishingAbove(100, { ...base, volatility: -0.1 })).toThrow(RangeError);
  expect(() => probabilityOfFinishingAbove(100, { ...base, timeToExpiry: NaN })).toThrow(RangeError);
  expect(() => probabilityOfFinishingBetween(110, 90, base)).toThrow(RangeError);
  expect(() => probabilityOfFinishingBetween(90, NaN, base)).toThrow(RangeError);
});
