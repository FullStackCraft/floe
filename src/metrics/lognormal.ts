import { normalCDF } from '../blackscholes/price';
import { finite } from '../pnl/grid';

/**
 * A lognormal price at a horizon. Rates, drift and volatility are annualized decimals, and time is in
 * years.
 */
export interface LognormalPriceParams {
  /** Price of the underlying now. */
  spot: number;
  /** Volatility of the log price. */
  volatility: number;
  /** Years to the horizon. */
  timeToExpiry: number;
  riskFreeRate: number;
  dividendYield?: number;
  /** Expected growth rate of the price. Defaults to the risk-neutral `riskFreeRate − dividendYield`. */
  drift?: number;
}

/** S_T = mean · exp(deviation · Z − deviation² / 2) with Z standard normal. */
export interface Lognormal {
  /** Expected price at the horizon, spot · e^(drift · T). */
  mean: number;
  /** σ√T. Zero makes the price deterministic at `mean`. */
  deviation: number;
}

export function lognormal(params: LognormalPriceParams): Lognormal {
  const spot = finite(params.spot, 'spot', 0);
  const volatility = finite(params.volatility, 'volatility', 0);
  const years = finite(params.timeToExpiry, 'time to expiry', 0);
  const rate = finite(params.riskFreeRate, 'interest rate');
  const dividendYield = finite(params.dividendYield ?? 0, 'dividend yield');
  const drift = params.drift === undefined ? rate - dividendYield : finite(params.drift, 'drift');
  const mean = spot * Math.exp(drift * years);
  const deviation = volatility * Math.sqrt(years);
  if (!Number.isFinite(mean) || !Number.isFinite(deviation)) throw new RangeError('Price distribution overflow');
  return { mean, deviation };
}

// Φ(a) − Φ(b) for a ≥ b, taken in whichever tail keeps precision.
function band(a: number, b: number): number {
  if (b >= 0) return normalCDF(-b) - normalCDF(-a);
  if (a <= 0) return normalCDF(a) - normalCDF(b);
  return 1 - normalCDF(-a) - normalCDF(b);
}

// ln(mean / k) / deviation + shift. A level of 0 sits at +∞ and an infinite level at −∞.
function level(d: Lognormal, k: number, shift: number): number {
  if (k <= 0) return Infinity;
  if (k === Infinity) return -Infinity;
  return Math.log(d.mean / k) / d.deviation + shift;
}

// A lower bound of zero includes a zero price, so `below` covers the whole lower tail.
const within = (x: number, lower: number, upper: number) => (lower <= 0 || x > lower) && x < upper;

/** P(lower < S_T < upper). `upper` may be Infinity. */
export function mass(d: Lognormal, lower: number, upper: number): number {
  if (!(upper > lower)) return 0;
  if (d.deviation === 0 || d.mean === 0) return within(d.mean, lower, upper) ? 1 : 0;
  const half = d.deviation / 2;
  return band(level(d, lower, -half), level(d, upper, -half));
}

/** E[S_T · 1{lower < S_T < upper}]. */
export function partialMean(d: Lognormal, lower: number, upper: number): number {
  if (!(upper > lower)) return 0;
  if (d.deviation === 0 || d.mean === 0) return within(d.mean, lower, upper) ? d.mean : 0;
  const half = d.deviation / 2;
  return d.mean * band(level(d, lower, half), level(d, upper, half));
}

/** Price at a standard normal quantile z. */
export function priceAt(d: Lognormal, z: number): number {
  return d.mean * Math.exp(d.deviation * z - (d.deviation * d.deviation) / 2);
}

/** Standard normal quantile of a positive price. Requires a positive deviation. */
export function quantileOf(d: Lognormal, price: number): number {
  return (Math.log(price / d.mean) + (d.deviation * d.deviation) / 2) / d.deviation;
}
