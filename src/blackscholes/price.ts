import type { BlackScholesParams, OptionType } from '../types';

/** Payoff of one option at expiration, per unit of the underlying. */
export function intrinsicValue(spot: number, strike: number, type: OptionType): number {
  return Math.max(0, type === 'call' ? spot - strike : strike - spot);
}

// West's rational normal-tail approximation preserves small OTM premiums and
// avoids subtracting two nearly equal probabilities in the negative tail.
export function normalCDF(x: number): number {
  const z = Math.abs(x);
  if (z > 38) return x > 0 ? 1 : 0;
  let tail: number;
  if (z < 7.0710678118654755) {
    const numerator =
      (((((0.0352624965998911 * z + 0.700383064443688) * z + 6.37396220353165) * z + 33.912866078383) * z +
        112.079291497871) *
        z +
        221.213596169931) *
        z +
      220.206867912376;
    const denominator =
      ((((((0.0883883476483184 * z + 1.75566716318264) * z + 16.064177579207) * z + 86.7807322029461) * z +
        296.564248779674) *
        z +
        637.333633378831) *
        z +
        793.826512519948) *
        z +
      440.413735824752;
    tail = (Math.exp((-z * z) / 2) * numerator) / denominator;
  } else {
    tail =
      Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI) / (z + 1 / (z + 2 / (z + 3 / (z + 4 / (z + 0.65)))));
  }
  return x > 0 ? 1 - tail : tail;
}

/**
 * Internal fast path. `s` is the dividend-discounted spot, `k` the rate-discounted strike and
 * `deviation` is sigma * sqrt(T). Inputs are trusted, so callers validate them once.
 */
export function discountedPrice(s: number, k: number, deviation: number, type: OptionType): number {
  if (!Number.isFinite(s) || !Number.isFinite(k)) throw new RangeError('Discounted price overflow');
  // Zero volatility leaves the discounted forward payoff. Zero spot or strike are deterministic too.
  if (deviation === 0 || s === 0 || k === 0) return intrinsicValue(s, k, type);
  const half = deviation / 2;
  const center = Math.log(s / k) / deviation;
  const sign = type === 'call' ? 1 : -1;
  // The discounted intrinsic value is the European lower bound. It also absorbs rounding in deep ITM tails.
  return Math.max(
    intrinsicValue(s, k, type),
    sign * (s * normalCDF(sign * (center + half)) - k * normalCDF(sign * (center - half)))
  );
}

const nonnegative = (x: number) => x >= 0 && x < Infinity;

/**
 * European Black-Scholes-Merton premium per unit of the underlying, at full double precision.
 *
 * Computes the price only, without Greeks or rounding. At zero time to expiration it returns the
 * intrinsic value. At zero volatility it returns the discounted deterministic payoff
 * `max(0, ±(S·e^(−qT) − K·e^(−rT)))`. A zero spot is valid, so a put is worth `K·e^(−rT)` there.
 *
 * @param params - Volatility, rates and dividend yield are annualized decimals. Time is in years.
 * @returns Option premium per unit
 * @throws RangeError when spot, volatility or time is negative, the strike is not positive,
 * any input is not finite, or the option type is neither `call` nor `put`
 *
 * @example
 * ```typescript
 * const price = blackScholes({
 *   spot: 100,
 *   strike: 105,
 *   timeToExpiry: 0.25,
 *   volatility: 0.20,
 *   riskFreeRate: 0.05,
 *   optionType: 'call'
 * });
 * ```
 */
export function blackScholes(params: BlackScholesParams): number {
  const { spot, strike, timeToExpiry: t, volatility, riskFreeRate, dividendYield = 0, optionType } = params;
  // Plain comparisons reject NaN and infinities without allocating on this hot path.
  if (
    !nonnegative(spot) ||
    !(strike > 0 && strike < Infinity) ||
    !nonnegative(t) ||
    !nonnegative(volatility) ||
    !Number.isFinite(riskFreeRate) ||
    !Number.isFinite(dividendYield) ||
    (optionType !== 'call' && optionType !== 'put')
  ) {
    throw new RangeError('Invalid Black-Scholes parameters');
  }
  if (t === 0) return intrinsicValue(spot, strike, optionType);
  return discountedPrice(
    spot * Math.exp(-dividendYield * t),
    strike * Math.exp(-riskFreeRate * t),
    volatility * Math.sqrt(t),
    optionType
  );
}
