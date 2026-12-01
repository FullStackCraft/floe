import type { OptionType, IVSurface } from '../types';
import { MILLISECONDS_PER_YEAR } from '../types';
import { interpolateIVAtStrike } from '../hedgeflow/regime';
import { finite, coordinates } from './grid';
import type { PnLMarketContext, PnLOptionLeg, PnLScenario, PnLVolatilityModel } from './types';

interface Smile {
  years: number;
  strikes: number[];
  ivs: number[];
}
export type SmileBook = Record<OptionType, Smile[]>;

/** Snapshot legacy percentage surfaces once. Each side has its own term structure. */
export function indexSmiles(surfaces: readonly IVSurface[], asOf: number): SmileBook {
  const book: SmileBook = { call: [], put: [] };
  for (const surface of surfaces) {
    const years = (finite(surface.expirationDate, 'surface expiration') - asOf) / MILLISECONDS_PER_YEAR;
    if (years <= 0) continue;
    const strikes = Array.from(coordinates(surface.strikes, 'surface strikes', Number.MIN_VALUE));
    const ivs = (surface.smoothedIVs.length ? surface.smoothedIVs : surface.rawIVs).map(
      (iv) => finite(iv, 'surface IV', 0) / 100
    );
    if (strikes.length !== ivs.length || !['call', 'put'].includes(surface.putCall))
      throw new RangeError('Invalid IV surface');
    book[surface.putCall].push({ years, strikes, ivs });
  }
  for (const smiles of Object.values(book)) {
    smiles.sort((a, b) => a.years - b.years);
    if (smiles.some((s, i) => i > 0 && s.years === smiles[i - 1].years))
      throw new RangeError('Duplicate smile expiration');
  }
  return book;
}

// Freeze the tenor bracket in the evaluator, so moving spot only interpolates strikes.
function smileAt(smiles: Smile[], years: number): ((strike: number) => number) | undefined {
  if (!smiles.length) return undefined;
  const upper = smiles.find((s) => s.years >= years) ?? smiles[smiles.length - 1];
  const lower = smiles[Math.max(0, smiles.indexOf(upper) - 1)];
  const at = (s: Smile, k: number) => interpolateIVAtStrike(s.strikes, s.ivs, k);
  if (years >= upper.years || upper === lower) return (k) => at(upper, k);
  const weight = (years - lower.years) / (upper.years - lower.years);
  return (k) =>
    Math.sqrt(
      ((1 - weight) * lower.years * at(lower, k) ** 2 + weight * upper.years * at(upper, k) ** 2) / years
    );
}

export function validateModel(model: PnLVolatilityModel) {
  if (!['constant', 'stickyStrike', 'stickyMoneyness', 'dynamic', 'coupled'].includes(model.kind))
    throw new RangeError('Unknown volatility model');
  if (model.kind === 'dynamic' || model.kind === 'coupled') {
    for (const v of [model.betaReturn, model.betaAbsReturn, model.skew, model.curvature, model.annualDrift]) {
      if (v !== undefined) finite(v, 'volatility coefficient');
    }
  }
}

/** The leg's own IV, else the reference surface at its strike and original tenor. Never a default. */
export function baselineIV(leg: Readonly<PnLOptionLeg>, market: PnLMarketContext, book: SmileBook) {
  if (leg.impliedVolatility !== undefined) return leg.impliedVolatility;
  const years = (leg.expirationTimestamp - market.asOfTimestamp) / MILLISECONDS_PER_YEAR;
  return smileAt(book[leg.optionType], years)?.(leg.strike);
}

export function prepareVolatility(leg: Readonly<PnLOptionLeg>, market: PnLMarketContext, book: SmileBook) {
  const years = (leg.expirationTimestamp - market.asOfTimestamp) / MILLISECONDS_PER_YEAR;
  const smiles = book[leg.optionType];
  const reference = smileAt(smiles, years);
  let base = leg.impliedVolatility;
  return (scenario: PnLScenario, timestamp: number, time: number): number | ((spot: number) => number) => {
    base ??= reference?.(leg.strike);
    const model = scenario.volatilityModel ?? { kind: 'constant' };
    const shift = scenario.volatilityShift ?? 0;
    const shifted = (iv: number) => Math.max(0, finite(iv + shift, 'resolved IV'));
    const elapsedTime = (timestamp - market.asOfTimestamp) / MILLISECONDS_PER_YEAR;
    const resolver = scenario.volatilityResolver;
    if (resolver)
      return (scenarioSpot) =>
        shifted(
          resolver({
            leg,
            baseIV: base,
            referenceSpot: market.spot,
            scenarioSpot,
            referenceTimestamp: market.asOfTimestamp,
            evaluationTimestamp: timestamp,
            timeToExpiry: time,
            elapsedTime,
          })
        );
    if (base === undefined) throw new RangeError('Missing IV for option leg ' + (leg.id ?? leg.strike));
    const baseline = base;
    if (model.kind === 'constant') return shifted(baseline);
    if ((model.kind === 'stickyStrike' || model.kind === 'stickyMoneyness') && !reference) {
      throw new RangeError('Sticky volatility models require an IV surface for this option side');
    }
    if (model.kind === 'stickyStrike') return shifted(reference!(leg.strike));
    if (market.spot <= 0)
      throw new RangeError('Relative volatility models require a positive reference spot');
    const equivalentStrike = (spot: number) => (spot === 0 ? Infinity : leg.strike * (market.spot / spot));
    if (model.kind === 'stickyMoneyness') return (spot) => shifted(reference!(equivalentStrike(spot)));
    if (model.kind !== 'dynamic' && model.kind !== 'coupled')
      throw new RangeError('Unexpected volatility model');
    const smile = model.kind === 'dynamic' ? smileAt(smiles, time) : undefined;
    return (spot) => {
      const logReturn = Math.log(Math.max(spot / market.spot, 1e-8));
      const m = Math.log(leg.strike / market.spot) - logReturn;
      const iv = smile ? smile(equivalentStrike(spot)) : baseline;
      return shifted(
        iv +
          (model.betaReturn ?? 0) * logReturn +
          (model.betaAbsReturn ?? 0) * Math.abs(logReturn) +
          (model.skew ?? 0) * m +
          (model.curvature ?? 0) * m * m +
          (model.annualDrift ?? 0) * elapsedTime
      );
    };
  };
}
