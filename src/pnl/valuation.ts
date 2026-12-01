import { discountedPrice, intrinsicValue } from '../blackscholes/price';
import { calculateGreeks } from '../blackscholes';
import { DAYS_PER_YEAR, MILLISECONDS_PER_YEAR } from '../types';
import { finite, sortedUnique } from './grid';
import { baselineIV, indexSmiles, prepareVolatility, validateModel } from './volatility';
import type {
  PnLPosition,
  PnLMarketContext,
  PnLScenario,
  PnLOutputOptions,
  PnLPoint,
  PnLGreeks,
  PnLScenarioMetadata,
  PnLScenarioSensitivities,
  PnLOptionLeg,
  PnLFloat64Array,
} from './types';

/** Central differences of the scenario P&L in spot, one-sided at the zero-spot boundary. */
function sensitivities(pnl: (spot: number) => number, spot: number): PnLScenarioSensitivities {
  const bump = Math.max(spot, 1) * 1e-4;
  const mid = pnl(spot);
  if (spot >= bump) {
    const up = pnl(spot + bump),
      down = pnl(spot - bump);
    return { delta: (up - down) / (2 * bump), gamma: (up - 2 * mid + down) / (bump * bump), bump };
  }
  const one = pnl(spot + bump),
    two = pnl(spot + 2 * bump);
  return { delta: (4 * one - 3 * mid - two) / (2 * bump), gamma: (mid - 2 * one + two) / (bump * bump), bump };
}

function edgeGreeks(
  leg: PnLOptionLeg,
  spot: number,
  ds: number,
  dk: number,
  t: number,
  r: number,
  q: number
): PnLGreeks {
  const sign = leg.optionType === 'call' ? 1 : -1;
  const diff = sign * (spot * ds - dk);
  const weight = diff === 0 ? 0.5 : Number(diff > 0);
  return {
    delta: sign * ds * weight,
    gamma: 0,
    vega: 0,
    theta: t === 0 ? 0 : (sign * weight * (q * spot * ds - r * dk)) / DAYS_PER_YEAR,
    rho: sign * weight * t * dk * 0.01,
  };
}

export function prepareValuation(position: PnLPosition, input: PnLMarketContext) {
  const market = {
    spot: finite(input.spot, 'reference spot', 0),
    asOfTimestamp: finite(input.asOfTimestamp, 'reference time'),
    riskFreeRate: finite(input.riskFreeRate, 'interest rate'),
    dividendYield: finite(input.dividendYield ?? 0, 'dividend yield'),
  };
  const id = position.id,
    symbol = position.symbol;
  const fees = finite(position.fees ?? 0, 'fees', 0);
  if (!position.legs.length) throw new RangeError('Position requires legs');
  const book = indexSmiles(input.ivSurfaces ?? [], market.asOfTimestamp);
  const legs = position.legs.map((inputLeg) => {
    const leg = Object.freeze({ ...inputLeg });
    finite(leg.entryPrice, 'entry price', 0);
    finite(leg.quantity, 'quantity');
    if (!leg.quantity) throw new RangeError('Zero quantity leg');
    if (leg.type === 'stock') return { leg, units: leg.quantity };
    if (leg.type !== 'option' || !['call', 'put'].includes(leg.optionType))
      throw new RangeError('Invalid leg type');
    finite(leg.strike, 'strike', Number.MIN_VALUE);
    finite(leg.expirationTimestamp, 'expiration', market.asOfTimestamp);
    if (leg.impliedVolatility !== undefined) finite(leg.impliedVolatility, 'leg IV', 0);
    const units = leg.quantity * finite(leg.multiplier ?? 100, 'multiplier', Number.MIN_VALUE);
    return { leg, units, volatility: prepareVolatility(leg, market, book) };
  });
  const options = legs.flatMap(({ leg }) => (leg.type === 'option' ? [leg] : []));
  const strikes = sortedUnique(options.map((l) => l.strike));
  const expiries = sortedUnique(options.map((l) => l.expirationTimestamp));
  const earliest = expiries.length ? expiries[0] : null;
  const totalEntryCost = legs.reduce((sum, l) => sum + l.units * l.leg.entryPrice, 0);
  const horizon = expiries.length > 1 ? 'frontExpiration' : earliest === null ? 'stock' : 'expiration';
  function compile(scenario: PnLScenario) {
    const timestamp = finite(
      scenario.evaluationTimestamp ?? market.asOfTimestamp,
      'evaluation time',
      market.asOfTimestamp
    );
    if (earliest !== null && timestamp > earliest)
      throw new RangeError('Evaluation after earliest expiration');
    finite(scenario.volatilityShift ?? 0, 'IV shift');
    if (scenario.volatilityModel) validateModel(scenario.volatilityModel);
    const metadata: PnLScenarioMetadata = {
      positionId: id,
      symbol,
      referenceSpot: market.spot,
      referenceTimestamp: market.asOfTimestamp,
      evaluationTimestamp: timestamp,
      earliestExpiration: earliest,
      horizon,
      remainingYears: earliest === null ? null : (earliest - timestamp) / MILLISECONDS_PER_YEAR,
      volatilityShift: scenario.volatilityShift ?? 0,
      volatilityModel: scenario.volatilityResolver
        ? { kind: 'custom' }
        : { ...(scenario.volatilityModel ?? { kind: 'constant' }) },
    };
    const terms = legs.map(({ leg, units, volatility }) => {
      const t = leg.type === 'option' ? (leg.expirationTimestamp - timestamp) / MILLISECONDS_PER_YEAR : 0;
      const iv = t ? volatility!(scenario, timestamp, t) : undefined;
      const sqrtT = Math.sqrt(t);
      const ds = Math.exp(-market.dividendYield * t);
      const dk = leg.type === 'option' ? leg.strike * Math.exp(-market.riskFreeRate * t) : 0;
      const std = typeof iv === 'number' ? iv * sqrtT : 0;
      const price =
        leg.type === 'stock'
          ? (s: number) => s
          : !t
          ? (s: number) => intrinsicValue(s, leg.strike, leg.optionType)
          : (s: number, sigma?: number) =>
              discountedPrice(
                s * ds,
                dk,
                typeof iv === 'function' ? (sigma ?? iv(s)) * sqrtT : std,
                leg.optionType
              );
      return { leg, units, iv, t, ds, dk, price };
    });
    function pnl(spot: number) {
      let sum = -fees;
      for (const term of terms) sum += term.units * (term.price(spot) - term.leg.entryPrice);
      return sum;
    }
    function point(spot: number, flags: PnLOutputOptions): PnLPoint {
      const result: PnLPoint = { spot, totalEntryCost, pnl: -fees, positionValue: 0 };
      if (flags.includeLegBreakdown) result.legs = [];
      if (flags.includeGreeks) result.greeks = { delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
      for (let legIndex = 0; legIndex < terms.length; legIndex++) {
        const term = terms[legIndex];
        const { leg, units, t, ds, dk } = term;
        const iv = typeof term.iv === 'function' ? term.iv(spot) : term.iv;
        const price = term.price(spot, iv),
          value = units * price,
          profit = units * (price - leg.entryPrice);
        result.pnl += profit;
        result.positionValue += value;
        result.legs?.push({
          legIndex,
          legId: leg.id,
          theoreticalPrice: price,
          positionValue: value,
          pnl: profit,
          impliedVolatility: iv,
          timeToExpiry: leg.type === 'option' ? t : undefined,
        });
        if (result.greeks) {
          if (leg.type === 'stock') result.greeks.delta += units;
          else {
            const g =
              t && iv && spot
                ? calculateGreeks({
                    ...market,
                    spot,
                    strike: leg.strike,
                    timeToExpiry: t,
                    volatility: iv,
                    optionType: leg.optionType,
                  })
                : edgeGreeks(leg, spot, ds, dk, t, market.riskFreeRate, market.dividendYield);
            for (const key of Object.keys(result.greeks) as (keyof PnLGreeks)[])
              result.greeks[key] += units * g[key];
          }
        }
      }
      if (flags.includeGreeks) result.scenarioSensitivities = sensitivities(pnl, spot);
      return result;
    }
    return { pnl, point, metadata };
  }
  function resolveSmile(legIndex: number, strikes: PnLFloat64Array, scenario: PnLScenario) {
    const leg = legs[legIndex]?.leg;
    if (leg?.type !== 'option') throw new RangeError('Expected an option leg index');
    const timestamp = finite(
      scenario.evaluationTimestamp ?? market.asOfTimestamp,
      'evaluation time',
      market.asOfTimestamp
    );
    if (earliest !== null && timestamp > earliest)
      throw new RangeError('Evaluation after earliest expiration');
    finite(scenario.volatilityShift ?? 0, 'IV shift');
    if (scenario.volatilityModel) validateModel(scenario.volatilityModel);
    const t = (leg.expirationTimestamp - timestamp) / MILLISECONDS_PER_YEAR;
    if (!t) throw new RangeError('Expired options have no scenario IV');
    const spot = finite(scenario.spot ?? market.spot, 'spot', 0);
    const impliedVolatilities = strikes.map((strike) => {
      const target = Object.freeze({ ...leg, strike });
      const iv = prepareVolatility(target, market, book)(scenario, timestamp, t);
      return typeof iv === 'number' ? iv : iv(spot);
    });
    return { strikes, impliedVolatilities };
  }
  /** Largest baseline IV among option legs, or undefined when none is known. Used for display ranges only. */
  function referenceVolatility() {
    let max: number | undefined;
    for (const { leg } of legs) {
      if (leg.type !== 'option') continue;
      const iv = baselineIV(leg, market, book);
      if (iv !== undefined && Number.isFinite(iv) && (max === undefined || iv > max)) max = iv;
    }
    return max;
  }
  return {
    id,
    market,
    earliest,
    strikes,
    horizon,
    totalEntryCost,
    fees,
    legs: legs.map((l) => l.leg),
    resolveSmile,
    referenceVolatility,
    compile,
  };
}
export type Valuation = ReturnType<typeof prepareValuation>;
