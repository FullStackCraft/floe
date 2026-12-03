import { intrinsicValue } from '../blackscholes/price';
import { MILLISECONDS_PER_DAY, MILLISECONDS_PER_YEAR } from '../types';
import { numericalRoots } from '../pnl/breakeven';
import { finite, sortedUnique } from '../pnl/grid';
import { expirationPayoff } from '../pnl/payoff';
import { prepareValuation } from '../pnl/valuation';
import type { Valuation } from '../pnl/valuation';
import type {
  PnLBound,
  PnLGreeks,
  PnLMarketContext,
  PnLPoint,
  PnLPosition,
  PnLRegion,
  PnLScenario,
} from '../pnl/types';
import { lognormal, mass, partialMean, priceAt, quantileOf } from './lognormal';
import type { Lognormal } from './lognormal';
import { kellyFraction } from './returns';

export interface PositionMetricsOptions extends PnLScenario {
  /**
   * Volatility of the price from the evaluation time to the horizon. Defaults to the mean scenario IV of
   * the option legs that expire at the horizon.
   */
  volatility?: number;
  /** Expected growth rate of the price. Defaults to the risk-neutral `riskFreeRate − dividendYield`. */
  drift?: number;
}

export interface PositionMetrics {
  /** Net entry cost from the entry prices, before fees. Positive for a net debit, negative for a net credit. */
  totalEntryCost: number;
  /** Earliest option expiration, where the P&L is measured. Null for a stock-only position. */
  horizonTimestamp: number | null;
  /** Calendar days from the evaluation time to the horizon. */
  daysToExpiration: number | null;
  /**
   * `analytic` when every option expires at the horizon. `numerical` when later legs are valued at the
   * horizon with the scenario's volatility model, at no less than intrinsic value.
   */
  method: 'analytic' | 'numerical';
  maxProfit: PnLBound;
  maxLoss: PnLBound;
  breakEvens: number[];
  /** Price ranges at the horizon where the P&L is positive. `max: null` is unbounded. */
  profitRegions: PnLRegion[];
  /** Volatility of the price distribution, or null without a horizon. */
  volatility: number | null;
  /** Drift of the price distribution. */
  drift: number;
  /** P(P&L at the horizon > 0). */
  probabilityOfProfit: number | null;
  /** E[P&L at the horizon] over the whole distribution. */
  expectedValue: number | null;
  /** E[P&L | profit]. */
  averageProfit: number | null;
  /** E[−P&L | loss], as a positive amount. */
  averageLoss: number | null;
  /** maxProfit ÷ maxLoss when both are finite and the loss is positive. */
  rewardToRiskRatio: number | null;
  /** W − (1 − W) / R, with W = P(profit) ÷ P(profit or loss) and R = averageProfit ÷ averageLoss. */
  kellyFraction: number | null;
  /** Position Greeks at the scenario spot and time. */
  greeks: PnLGreeks;
}

type Outcomes = Pick<
  PositionMetrics,
  'probabilityOfProfit' | 'expectedValue' | 'averageProfit' | 'averageLoss' | 'rewardToRiskRatio' | 'kellyFraction'
>;

const ratio = (profit: PnLBound, loss: PnLBound) =>
  profit.kind === 'finite' && loss.kind === 'finite' && loss.amount > 0 ? profit.amount / loss.amount : null;

function addRegion(regions: PnLRegion[], min: number, max: number | null) {
  const last = regions[regions.length - 1];
  if (last && last.max === min) last.max = max;
  else regions.push({ min, max });
}

/** `win` and `lose` are probabilities. `gain` and `loss` are E[P&L⁺] and E[P&L⁻]. */
function outcomes(win: number, lose: number, gain: number, loss: number, top: PnLBound, bottom: PnLBound): Outcomes {
  win = Math.min(1, Math.max(0, win));
  lose = Math.min(1, Math.max(0, lose));
  const averageProfit = win > 0 ? gain / win : null;
  const averageLoss = lose > 0 ? -loss / lose : null;
  return {
    probabilityOfProfit: win,
    expectedValue: gain + loss,
    averageProfit,
    averageLoss,
    rewardToRiskRatio: ratio(top, bottom),
    kellyFraction:
      averageProfit !== null && averageLoss !== null && averageProfit > 0 && averageLoss > 0
        ? kellyFraction(win / (win + lose), averageProfit / averageLoss)
        : null,
  };
}

// A deterministic price lands on one P&L value.
const certain = (pnl: number, top: PnLBound, bottom: PnLBound) =>
  outcomes(Number(pnl > 0), Number(pnl < 0), Math.max(pnl, 0), Math.min(pnl, 0), top, bottom);

function analytic(v: Valuation, d: Lognormal) {
  const payoff = expirationPayoff(v.legs, v.fees);
  const { maxProfit, maxLoss } = payoff.statistics;
  const profitRegions: PnLRegion[] = [];
  for (const piece of payoff.pieces) if (piece.sign > 0) addRegion(profitRegions, piece.min, piece.max);
  let result: Outcomes;
  if (d.deviation === 0 || d.mean === 0) {
    const x = d.mean;
    const piece = payoff.pieces.find((p) => x >= p.min && (p.max === null || x <= p.max))!;
    result = certain(piece.intercept + piece.slope * x, maxProfit, maxLoss);
  } else {
    // Each piece is linear with one sign, so its share of E[P&L] has a closed form.
    let win = 0,
      lose = 0,
      gain = 0,
      loss = 0;
    for (const piece of payoff.pieces) {
      if (!piece.sign) continue;
      const upper = piece.max ?? Infinity;
      const p = mass(d, piece.min, upper);
      const e = piece.intercept * p + piece.slope * partialMean(d, piece.min, upper);
      if (piece.sign > 0) {
        win += p;
        gain += e;
      } else {
        lose += p;
        loss += e;
      }
    }
    result = outcomes(win, lose, gain, loss, maxProfit, maxLoss);
  }
  return {
    method: 'analytic' as const,
    maxProfit: { ...maxProfit },
    maxLoss: { ...maxLoss },
    breakEvens: [...payoff.roots.prices],
    profitRegions,
    ...result,
  };
}

const RANGE = 8; // Standard deviations covered by the numerical integration.
const STEPS = 400;
const density = (z: number) => Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI);

function numerical(v: Valuation, scenario: PnLScenario, horizon: number, d: Lognormal) {
  const front = v.compile({ ...scenario, evaluationTimestamp: horizon });
  const cache = new Map<number, number>();
  // Later legs are worth at least their intrinsic value, as American-style options are.
  const value = (spot: number) => {
    let pnl = cache.get(spot);
    if (pnl !== undefined) return pnl;
    const point = front.point(spot, { includeLegBreakdown: true });
    pnl = point.pnl;
    for (const leg of point.legs!) {
      const source = v.legs[leg.legIndex];
      if (source.type !== 'option' || !leg.timeToExpiry) continue;
      const floor = intrinsicValue(spot, source.strike, source.optionType);
      if (floor > leg.theoreticalPrice)
        pnl += source.quantity * (source.multiplier ?? 100) * (floor - leg.theoreticalPrice);
    }
    cache.set(spot, pnl);
    return pnl;
  };

  // With every leg at intrinsic value far above the strikes, only calls and stock keep a slope.
  let slope = 0,
    scale = 0;
  for (const leg of v.legs) {
    const units = leg.type === 'stock' ? leg.quantity : leg.quantity * (leg.multiplier ?? 100);
    scale += Math.abs(units);
    if (leg.type === 'stock' || leg.optionType === 'call') slope += units;
  }
  if (Math.abs(slope) <= 1e-12 * scale) slope = 0;

  const low = v.strikes[0],
    high = v.strikes[v.strikes.length - 1];
  const zs =
    d.deviation > 0 ? Array.from({ length: STEPS + 1 }, (_, i) => -RANGE + (2 * RANGE * i) / STEPS) : [];
  const far = Math.max(20 * Math.max(high, d.mean), zs.length ? 2 * priceAt(d, RANGE) : 0);
  const prices = sortedUnique([
    0,
    far,
    d.mean,
    ...v.strikes,
    ...Array.from({ length: 201 }, (_, i) => (low / 4) * Math.pow((16 * high) / low, i / 200)),
    ...zs.map((z) => priceAt(d, z)),
  ]).filter((x) => x <= far);
  let top = -Infinity,
    bottom = Infinity;
  for (const x of prices) {
    const y = value(x);
    top = Math.max(top, y);
    bottom = Math.min(bottom, y);
  }
  const maxProfit: PnLBound = slope > 0 ? { kind: 'unlimited' } : { kind: 'finite', amount: Math.max(0, top) };
  const maxLoss: PnLBound = slope < 0 ? { kind: 'unlimited' } : { kind: 'finite', amount: Math.max(0, -bottom) };

  const roots = numericalRoots(value, 0, far, prices);
  const edges = [0, ...roots.prices, Infinity];
  const profitRegions: PnLRegion[] = [];
  let win = 0,
    lose = 0;
  for (let i = 0; i + 1 < edges.length; i++) {
    const a = edges[i],
      b = edges[i + 1];
    const y = value(b === Infinity ? Math.max(far, 2 * a) : (a + b) / 2);
    const sign = y > 0 ? 1 : y < 0 ? -1 : b === Infinity ? Math.sign(slope) : 0;
    if (sign > 0) {
      win += mass(d, a, b);
      addRegion(profitRegions, a, b === Infinity ? null : b);
    } else if (sign < 0) lose += mass(d, a, b);
  }

  let result: Outcomes;
  if (d.deviation === 0 || d.mean === 0) result = certain(value(d.mean), maxProfit, maxLoss);
  else {
    // Simpson's rule in standard normal space. Break-evens and strikes are nodes, so the P&L keeps one
    // sign and has no kink inside any interval.
    const nodes = sortedUnique([
      ...zs,
      ...[...roots.prices, ...v.strikes].filter((x) => x > 0).map((x) => quantileOf(d, x)),
    ]).filter((z) => z >= -RANGE && z <= RANGE);
    const weighted = (z: number) => {
      const y = value(priceAt(d, z)),
        w = density(z);
      return [Math.max(y, 0) * w, Math.min(y, 0) * w];
    };
    let gain = 0,
      loss = 0,
      left = weighted(nodes[0]);
    for (let i = 1; i < nodes.length; i++) {
      const middle = weighted((nodes[i - 1] + nodes[i]) / 2),
        right = weighted(nodes[i]);
      const h = (nodes[i] - nodes[i - 1]) / 6;
      gain += h * (left[0] + 4 * middle[0] + right[0]);
      loss += h * (left[1] + 4 * middle[1] + right[1]);
      left = right;
    }
    result = outcomes(win, lose, gain, loss, maxProfit, maxLoss);
  }
  return {
    method: 'numerical' as const,
    maxProfit,
    maxLoss,
    breakEvens: roots.prices,
    profitRegions,
    ...result,
  };
}

function horizonVolatility(v: Valuation, point: PnLPoint, horizon: number) {
  let sum = 0,
    count = 0;
  for (const leg of point.legs!) {
    const source = v.legs[leg.legIndex];
    if (source.type === 'option' && source.expirationTimestamp === horizon && leg.impliedVolatility !== undefined) {
      sum += leg.impliedVolatility;
      count++;
    }
  }
  return count ? sum / count : 0;
}

/**
 * Probability of profit, expected value, average win and loss, Kelly fraction, reward-to-risk, break-evens
 * and Greeks for a position, measured at its earliest expiration.
 *
 * The payoff comes from the legs' entry prices. The price distribution starts from the scenario spot,
 * time and IV, and is lognormal with risk-neutral drift unless `drift` is given. At fair prices the
 * risk-neutral expected value is close to zero. Pass a `drift` or a forecast `volatility` for a
 * real-world view.
 *
 * @throws RangeError for invalid positions, markets or scenarios, as the P&L functions do
 */
export function calculatePositionMetrics(
  position: PnLPosition,
  market: PnLMarketContext,
  options: PositionMetricsOptions = {}
): PositionMetrics {
  const v = prepareValuation(position, market);
  const slice = v.compile(options);
  const spot = finite(options.spot ?? v.market.spot, 'spot', 0);
  const now = slice.metadata.evaluationTimestamp;
  const point = slice.point(spot, { includeGreeks: true, includeLegBreakdown: true });
  const drift =
    options.drift === undefined ? v.market.riskFreeRate - v.market.dividendYield : finite(options.drift, 'drift');
  const horizon = v.earliest;
  const shared = { totalEntryCost: v.totalEntryCost, horizonTimestamp: horizon, drift, greeks: point.greeks! };
  if (horizon === null) {
    const payoff = expirationPayoff(v.legs, v.fees);
    const { maxProfit, maxLoss } = payoff.statistics;
    const profitRegions: PnLRegion[] = [];
    for (const piece of payoff.pieces) if (piece.sign > 0) addRegion(profitRegions, piece.min, piece.max);
    return {
      ...shared,
      daysToExpiration: null,
      method: 'analytic',
      maxProfit: { ...maxProfit },
      maxLoss: { ...maxLoss },
      breakEvens: [...payoff.roots.prices],
      profitRegions,
      volatility: null,
      probabilityOfProfit: null,
      expectedValue: null,
      averageProfit: null,
      averageLoss: null,
      rewardToRiskRatio: ratio(maxProfit, maxLoss),
      kellyFraction: null,
    };
  }
  const volatility =
    options.volatility === undefined
      ? horizonVolatility(v, point, horizon)
      : finite(options.volatility, 'volatility', 0);
  const d = lognormal({
    spot,
    volatility,
    timeToExpiry: (horizon - now) / MILLISECONDS_PER_YEAR,
    riskFreeRate: v.market.riskFreeRate,
    dividendYield: v.market.dividendYield,
    drift,
  });
  return {
    ...shared,
    daysToExpiration: (horizon - now) / MILLISECONDS_PER_DAY,
    volatility,
    ...(v.horizon === 'expiration' ? analytic(v, d) : numerical(v, options, horizon, d)),
  };
}
