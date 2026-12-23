import { calculatePriceCurve as curve, calculatePnLCurve, blackScholes, type NormalizedOption } from '../index';
const market = { spot: 100, asOfTimestamp: 0, riskFreeRate: 0.04 };
const evaluationTimestamp = 365 * 86400000;
const opts = { evaluationTimestamp, volatility: 0.2 };
function call(strike: number): NormalizedOption {
  const bid = blackScholes({
    spot: 100,
    strike,
    optionType: 'call',
    timeToExpiry: 1,
    volatility: 0.2,
    riskFreeRate: 0.04,
  });
  return {
    strike,
    bid,
    ask: bid,
    expirationTimestamp: evaluationTimestamp,
    optionType: 'call',
    underlying: 'TEST',
  } as NormalizedOption;
}
function implied(callOptions: NormalizedOption[], spots?: number[]) {
  return curve(market, { evaluationTimestamp, model: { kind: 'implied', callOptions }, spots });
}
test('one-year analytical fixtures and equal tails', () => {
  const g = curve(market, { ...opts, model: { kind: 'gaussian', drift: 0.05 }, spots: [85, 105, 125] });
  expect(g.mean).toBe(105);
  expect(g.standardDeviation).toBe(20);
  expect(g.points[1].density).toBeCloseTo(0.019947114, 8);
  expect(g.points[0].cdf).toBeCloseTo(0.158655254, 8);
  expect(g.coveredProbability).toBeCloseTo(0.682689492, 8);
  const l = curve(market, { ...opts, spots: [0, 100] });
  expect(l.model).toBe('lognormal');
  expect(l.points[0]).toEqual({ spot: 0, density: 0, cdf: 0 });
  expect(l.mean).toBe(100);
  expect(l.median).toBeCloseTo(98.01986733, 7);
  expect(l.standardDeviation).toBeCloseTo(20.20167671, 7);
  expect(l.points[1].density).toBeCloseTo(0.019847627, 8);
  expect(l.points[1].cdf).toBeCloseTo(0.539827837, 8);
  expect(l.expectedMoves.oneSigma.lower).toBeCloseTo(80.25188, 4);
  expect(l.expectedMoves.oneSigma.upper).toBeCloseTo(119.72174, 4);
  expect(curve(market, opts).points).toHaveLength(500);
  expect(curve(market, opts).expectedMoves).toEqual(l.expectedMoves);
});
for (const kind of ['gaussian', 'lognormal'] as const)
  test(kind + ' integration and ranges', () => {
    const config = { ...opts, model: { kind } };
    const d = curve(market, { ...config, priceRange: { min: 0, max: 400, points: 4001 } });
    let area = 0;
    d.points.slice(1).forEach((p, i) => {
      area += (p.density + d.points[i].density) * 0.05;
      if (p.cdf < d.points[i].cdf) throw Error('CDF decreased');
    });
    expect(area).toBeCloseTo(1, 5);
    for (const { lower, upper, probability } of Object.values(d.expectedMoves))
      expect(curve(market, { ...config, spots: [lower, upper] }).coveredProbability).toBeCloseTo(probability, 10);
  });
test.each([true, false])('recovers Black-Scholes, irregular=%s', (irregular) => {
  const calls = Array.from({ length: 1841 }, (_, i) => call(20 + i / 8 + (irregular && i % 2 ? 0.04 : 0)));
  const d = implied(calls, [0, 100, 250]);
  if (d.model !== 'implied') throw Error();
  expect(d.diagnostics.rawMass).toBeCloseTo(1, 4);
  expect(d.mean).toBeCloseTo(104.08108, 2);
  expect(d.standardDeviation).toBeCloseTo(21.026, 1);
  expect(d.points[1].cdf).toBeCloseTo(0.460172, 4);
  expect(d.points[1].density).toBeCloseTo(0.0198476, 5);
  expect(d.coveredProbability).toBe(1);
  for (const b of Object.values(d.expectedMoves))
    expect(implied(calls, [b.lower, b.upper]).coveredProbability).toBeCloseTo(b.probability, 10);
});
test('triangular density, clipped noise and invalid quotes', () => {
  const a = [90, 100, 110].map(call);
  const d = implied(a, [90, 95, 100, 110]);
  expect(d.points[1].cdf).toBeCloseTo(0.125);
  expect(d.standardDeviation).toBeCloseTo(Math.sqrt(100 / 6));
  const noisy = implied(
    [...a, { ...call(120), bid: 0, ask: 0 }].map((c, i) => ({ ...c, bid: [12, 8, 1, 0.1][i], ask: [12, 8, 1, 0.1][i] })),
  );
  if (noisy.model === 'implied') expect(noisy.diagnostics.clippedStrikes).toBe(1);
  for (const invalid of [
    a.slice(1),
    [...a, a[0]],
    a.map((c) => ({ ...c, bid: 1, ask: 1 })),
    ...[{ expirationTimestamp: 2 }, { bid: -1 }, { ask: 0 }, { optionType: 'put' as const }].map((change) => [
      { ...a[0], ...change },
      ...a.slice(1),
    ]),
  ])
    expect(() => implied(invalid)).toThrow(RangeError);
});
test('uses exact P&L coordinates', () => {
  const pnl = calculatePnLCurve(
    {
      legs: [
        {
          type: 'option',
          optionType: 'call',
          strike: 101,
          expirationTimestamp: evaluationTimestamp,
          quantity: 1,
          entryPrice: 3,
          impliedVolatility: 0.2,
        },
      ],
    },
    market,
    { evaluationTimestamp, priceRange: { min: 50, max: 150, points: 10 } },
  );
  const spots = pnl.points.map((p) => p.spot);
  expect(spots).toContain(101);
  expect(curve(market, { ...opts, spots }).points.map((p) => p.spot)).toEqual(spots);
});
test('rejects degenerate inputs', () => {
  for (const patch of [
    { volatility: 0 },
    { volatility: -1 },
    { evaluationTimestamp: 0 },
    { evaluationTimestamp: -1 },
    { spots: [2, 1] },
    { spots: [1], priceRange: { min: 0, max: 1, points: 2 } },
  ])
    expect(() => curve(market, { ...opts, ...patch })).toThrow(RangeError);
});
