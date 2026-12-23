import { MILLISECONDS_PER_YEAR, type NormalizedOption } from '../types';
import type { PnLMarketContext, PnLPriceRange } from '../pnl/types';
import { normalCDF } from '../blackscholes/price';
import { normalPDF } from '../utils/statistics';
import { lognormal, priceAt, quantileOf } from '../metrics/lognormal';
import { coordinates, finite, grid } from '../utils/priceGrid';
import { implied } from './implied';

export type PriceMarketContext = PnLMarketContext;
export type PriceRange = PnLPriceRange;
type Parametric = { kind: 'gaussian' | 'lognormal'; drift?: number };
type Implied = { kind: 'implied'; callOptions: readonly NormalizedOption[] };
export type PriceModel = Parametric | Implied;
export type PriceCurveOptions = { evaluationTimestamp: number; spots?: ArrayLike<number>; priceRange?: PriceRange } & (
  | { model?: Parametric; volatility: number }
  | { model: Implied; volatility?: never }
);
export interface PricePoint {
  spot: number;
  density: number;
  cdf: number;
}
export interface PriceInterval {
  lower: number;
  upper: number;
  probability: number;
}
export interface PriceDiagnostics {
  rawMass: number;
  clippedStrikes: number;
  minStrike: number;
  maxStrike: number;
}
export type PriceCurveResult = {
  currentSpot: number;
  asOfTimestamp: number;
  evaluationTimestamp: number;
  priceRange: PriceRange;
  points: PricePoint[];
  mean: number;
  median: number;
  standardDeviation: number;
  coveredProbability: number;
  expectedMoves: { oneSigma: PriceInterval; twoSigma: PriceInterval; threeSigma: PriceInterval };
} & (
  | { model: Parametric['kind']; volatility: number; drift: number }
  | { model: 'implied'; diagnostics: PriceDiagnostics }
);

function distribution(market: PriceMarketContext, options: PriceCurveOptions, years: number) {
  const { spot, riskFreeRate } = market;
  const model = options.model;
  if (model?.kind === 'implied') {
    const d = implied(model.callOptions, options.evaluationTimestamp, Math.exp(riskFreeRate * years));
    return {
      ...d,
      at: (z: number) => d.quantile(normalCDF(z)),
      meta: { model: model.kind, diagnostics: d.diagnostics },
    };
  }
  const kind = model?.kind ?? 'lognormal';
  if (kind !== 'gaussian' && kind !== 'lognormal') throw new RangeError('Unknown price model');
  const volatility = finite(options.volatility!, 'volatility', Number.MIN_VALUE);
  const drift = finite(model?.drift ?? 0, 'drift');
  const meta = { model: kind, volatility, drift };
  if (kind === 'gaussian') {
    const mean = spot * (1 + drift * years),
      standardDeviation = spot * volatility * Math.sqrt(years);
    return {
      meta,
      mean,
      standardDeviation,
      at: (z: number) => mean + standardDeviation * z,
      sample: (x: number) => {
        const z = (x - mean) / standardDeviation;
        return { spot: x, density: normalPDF(z) / standardDeviation, cdf: normalCDF(z) };
      },
    };
  }
  const d = lognormal({ spot, volatility, drift, riskFreeRate, timeToExpiry: years });
  return {
    meta,
    mean: d.mean,
    standardDeviation: d.mean * Math.sqrt(Math.expm1(d.deviation ** 2)),
    at: (z: number) => priceAt(d, z),
    sample: (x: number) => {
      if (x === 0) return { spot: x, density: 0, cdf: 0 };
      const z = quantileOf(d, x);
      return { spot: x, density: normalPDF(z) / (x * d.deviation), cdf: normalCDF(z) };
    },
  };
}

/** Terminal density per price unit. Times are epoch milliseconds, rates and volatilities annual decimals. */
export function calculatePriceCurve(market: PriceMarketContext, options: PriceCurveOptions): PriceCurveResult {
  const { spot, asOfTimestamp, riskFreeRate } = market;
  const { evaluationTimestamp, spots, priceRange } = options;
  finite(spot, 'spot', Number.MIN_VALUE);
  finite(riskFreeRate, 'risk-free rate');
  const years =
    (finite(evaluationTimestamp, 'evaluationTimestamp') - finite(asOfTimestamp, 'asOfTimestamp')) /
    MILLISECONDS_PER_YEAR;
  finite(years, 'time horizon (must be positive)', Number.MIN_VALUE);
  if (spots && priceRange) throw new RangeError('Choose spots or a price range');
  const { mean, standardDeviation, at, sample, meta } = distribution(market, options, years);
  finite(mean, 'mean');
  finite(standardDeviation, 'standard deviation', Number.MIN_VALUE);
  const interval = (z: number) => ({
    lower: finite(at(-z), 'lower quantile'),
    upper: finite(at(z), 'upper quantile'),
    probability: 1 - 2 * normalCDF(-z),
  });
  const expectedMoves = { oneSigma: interval(1), twoSigma: interval(2), threeSigma: interval(3) };
  const defaults =
    meta.model === 'implied'
      ? { min: meta.diagnostics.minStrike, max: meta.diagnostics.maxStrike }
      : {
          min: Math.max(0, expectedMoves.threeSigma.lower),
          max: Math.max(spot * Number.EPSILON, expectedMoves.threeSigma.upper),
        };
  const xs = spots ? coordinates(spots, 'spots', 0) : grid(priceRange ?? { ...defaults, points: 500 });
  const points = Array.from(xs, sample);
  const last = points.length - 1;
  return {
    ...meta,
    currentSpot: spot,
    asOfTimestamp,
    evaluationTimestamp,
    mean,
    median: at(0),
    standardDeviation,
    expectedMoves,
    points,
    priceRange: { min: xs[0], max: xs[last], points: xs.length },
    coveredProbability: points[last].cdf - points[0].cdf,
  };
}
