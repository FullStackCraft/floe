import { DAYS_PER_YEAR } from '../types';
import { finite } from '../pnl/grid';

/**
 * Potential profit per unit of potential loss, such as maximum profit ÷ maximum loss.
 *
 * @throws RangeError when `loss` is not positive or an input is not finite
 */
export function rewardToRiskRatio(profit: number, loss: number): number {
  finite(profit, 'profit');
  finite(loss, 'loss', Number.MIN_VALUE);
  return profit / loss;
}

/**
 * Kelly criterion: the fraction of capital to risk on a bet that wins `payoffRatio` per unit lost with
 * probability `probability`, f* = p − (1 − p) / b. A negative fraction means the bet has a negative
 * edge. An infinite payoff ratio gives f* = p.
 *
 * @throws RangeError when `probability` is outside [0, 1] or `payoffRatio` is not positive
 */
export function kellyFraction(probability: number, payoffRatio: number): number {
  if (!(probability >= 0 && probability <= 1)) throw new RangeError('Invalid probability');
  if (!(payoffRatio > 0)) throw new RangeError('Invalid payoff ratio');
  return probability - (1 - probability) / payoffRatio;
}

export interface AnnualizedReturnOptions {
  /** `simple` scales linearly, r · daysPerYear / days. `compound` reinvests, (1 + r)^(daysPerYear / days) − 1. */
  compounding?: 'simple' | 'compound';
  /** Defaults to 365 calendar days. */
  daysPerYear?: number;
}

/**
 * Annualize a return earned over `days`.
 *
 * @throws RangeError when `days` is not positive, a compounded return is below −1, or the result
 * overflows
 */
export function annualizedReturn(
  periodReturn: number,
  days: number,
  options: AnnualizedReturnOptions = {}
): number {
  const { compounding = 'simple', daysPerYear = DAYS_PER_YEAR } = options;
  if (compounding !== 'simple' && compounding !== 'compound') throw new RangeError('Invalid compounding');
  finite(periodReturn, 'return', compounding === 'compound' ? -1 : -Infinity);
  finite(days, 'days', Number.MIN_VALUE);
  finite(daysPerYear, 'days per year', Number.MIN_VALUE);
  const result =
    compounding === 'simple'
      ? (periodReturn * daysPerYear) / days
      : Math.pow(1 + periodReturn, daysPerYear / days) - 1;
  if (!Number.isFinite(result)) throw new RangeError('Annualized return overflow');
  return result;
}
