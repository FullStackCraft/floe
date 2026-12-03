import { finite } from '../pnl/grid';
import { lognormal, mass } from './lognormal';
import type { LognormalPriceParams } from './lognormal';

export type { LognormalPriceParams };

/**
 * Probability that a lognormal price finishes strictly above `price` at the horizon, N(d₂). With the
 * default risk-neutral drift this is the probability that a call struck at `price` finishes in the money.
 *
 * @throws RangeError when `price` is negative or an input is not finite
 *
 * @example
 * ```typescript
 * const p = probabilityOfFinishingAbove(105, {
 *   spot: 100,
 *   volatility: 0.2,
 *   timeToExpiry: 0.25,
 *   riskFreeRate: 0.05,
 * });
 * ```
 */
export function probabilityOfFinishingAbove(price: number, params: LognormalPriceParams): number {
  return mass(lognormal(params), finite(price, 'price', 0), Infinity);
}

/** Probability that a lognormal price finishes strictly below `price` at the horizon, N(−d₂). */
export function probabilityOfFinishingBelow(price: number, params: LognormalPriceParams): number {
  return mass(lognormal(params), 0, finite(price, 'price', 0));
}

/**
 * Probability that a lognormal price finishes strictly between `lower` and `upper` at the horizon.
 * `upper` may be `Infinity`.
 */
export function probabilityOfFinishingBetween(
  lower: number,
  upper: number,
  params: LognormalPriceParams
): number {
  finite(lower, 'lower price', 0);
  if (!(upper > lower)) throw new RangeError('Expected lower < upper');
  return mass(lognormal(params), lower, upper);
}
