import type { IVSurface, OptionType } from '../types';

/**
 * A Float64Array backed by an ordinary, transferable ArrayBuffer. On TypeScript 5.7 and later this is
 * `Float64Array<ArrayBuffer>`, so `postMessage(result, [result.pnl.buffer])` type-checks.
 */
export type PnLFloat64Array = ReturnType<typeof Float64Array.from>;

export interface PnLOptionLeg {
  type: 'option';
  id?: string;
  optionType: OptionType;
  strike: number;
  expirationTimestamp: number;
  quantity: number;
  entryPrice: number;
  impliedVolatility?: number;
  multiplier?: number;
}
export interface PnLStockLeg {
  type: 'stock';
  id?: string;
  quantity: number;
  entryPrice: number;
}
export type PnLLeg = PnLOptionLeg | PnLStockLeg;
export interface PnLPosition {
  id?: string;
  symbol?: string;
  legs: readonly PnLLeg[];
  fees?: number;
}
export interface PnLMarketContext {
  spot: number;
  asOfTimestamp: number;
  riskFreeRate: number;
  dividendYield?: number;
  ivSurfaces?: readonly IVSurface[];
}
export type PnLVolatilityModel =
  | { kind: 'constant' | 'stickyStrike' | 'stickyMoneyness' }
  | {
      kind: 'coupled' | 'dynamic';
      betaReturn?: number;
      betaAbsReturn?: number;
      skew?: number;
      curvature?: number;
      annualDrift?: number;
    };
export interface PnLVolatilityContext {
  leg: Readonly<PnLOptionLeg>;
  referenceSpot: number;
  scenarioSpot: number;
  referenceTimestamp: number;
  evaluationTimestamp: number;
  timeToExpiry: number;
  elapsedTime: number;
  baseIV?: number;
}
export type PnLVolatilityResolver = (context: PnLVolatilityContext) => number;
export interface PnLScenario {
  spot?: number;
  evaluationTimestamp?: number;
  volatilityShift?: number;
  volatilityModel?: PnLVolatilityModel;
  volatilityResolver?: PnLVolatilityResolver;
}
export interface PnLOutputOptions {
  includeExpirationCurve?: boolean;
  includeLegBreakdown?: boolean;
  includeGreeks?: boolean;
  includeBreakEvens?: boolean;
  includeStatistics?: boolean;
}
export interface PnLPriceRange {
  min: number;
  max: number;
  points: number;
}
export interface PnLRootSearch {
  min?: number;
  max?: number;
  samples?: number;
  spotTolerance?: number;
  pnlTolerance?: number;
}
export interface PnLCurveOptions extends PnLScenario, PnLOutputOptions {
  priceRange?: PnLPriceRange;
  spots?: ArrayLike<number>;
  rootSearch?: PnLRootSearch;
}
export interface PnLRegion {
  min: number;
  max: number | null;
}
export type PnLBound = { kind: 'finite'; amount: number } | { kind: 'unlimited' } | { kind: 'unavailable' };
export interface PnLExpirationStatistics {
  maxProfit: PnLBound;
  maxLoss: PnLBound;
  maxProfitRegions: PnLRegion[];
  maxLossRegions: PnLRegion[];
}
export interface PnLBreakEvens {
  prices: number[];
  ranges: PnLRegion[];
  domain: PnLRegion;
  method: 'analytic' | 'numerical';
  complete: boolean;
  converged: boolean;
}
export interface PnLSampledStatistics {
  minPnL: number;
  maxPnL: number;
  minPnLSpot: number;
  maxPnLSpot: number;
}
/**
 * Conventional Black-Scholes Greeks with each leg's scenario IV held fixed, summed over signed units
 * (quantity × multiplier, or shares). Delta is currency per unit of spot, gamma per squared unit,
 * theta per calendar day, vega per volatility percentage point and rho per rate percentage point.
 */
export interface PnLGreeks {
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  rho: number;
}
/**
 * Total sensitivity of the scenario P&L to spot, including any IV change the volatility model or
 * resolver applies when spot moves. Central differences with a relative bump (in spot units),
 * one-sided at zero spot. Equal to the fixed-IV delta and gamma, up to finite-difference error, when IV
 * does not depend on spot. At an expiring strike the gamma reports the kink's slope change over the bump.
 */
export interface PnLScenarioSensitivities {
  delta: number;
  gamma: number;
  bump: number;
}
export interface PnLLegResult {
  legIndex: number;
  legId?: string;
  theoreticalPrice: number;
  positionValue: number;
  pnl: number;
  impliedVolatility?: number;
  timeToExpiry?: number;
}
export interface PnLScenarioMetadata {
  positionId?: string;
  symbol?: string;
  referenceSpot: number;
  referenceTimestamp: number;
  evaluationTimestamp: number;
  earliestExpiration: number | null;
  remainingYears: number | null;
  horizon: 'stock' | 'expiration' | 'frontExpiration';
  volatilityModel: PnLVolatilityModel | { kind: 'custom' };
  volatilityShift: number;
}
export interface PnLPoint {
  spot: number;
  positionValue: number;
  pnl: number;
  totalEntryCost: number;
  expirationPnL?: number;
  legs?: PnLLegResult[];
  greeks?: PnLGreeks;
  scenarioSensitivities?: PnLScenarioSensitivities;
}
export interface PnLCurveMetadata {
  scenario: PnLScenarioMetadata;
  currentSpot: number;
  pnlAtCurrentSpot: number;
  totalEntryCost: number;
  priceRange: PnLPriceRange;
  breakEvens?: PnLBreakEvens;
  expirationStatistics?: PnLExpirationStatistics;
  sampledStatistics?: PnLSampledStatistics;
}
export interface PnLCurveResult extends PnLCurveMetadata {
  points: PnLPoint[];
}
export type PnLScenarioDimension = 'spot' | 'time' | 'volatilityShift';
export interface PnLScenarioAxis {
  dimension: PnLScenarioDimension;
  values: ArrayLike<number>;
}
export interface PnLSurfaceOptions extends PnLScenario {
  x: PnLScenarioAxis;
  y: PnLScenarioAxis;
}
export interface PnLSurfaceResult {
  x: { dimension: PnLScenarioDimension; values: PnLFloat64Array };
  y: { dimension: PnLScenarioDimension; values: PnLFloat64Array };
  width: number;
  height: number;
  pnl: PnLFloat64Array;
  minPnL: number;
  maxPnL: number;
  scenario: PnLScenarioMetadata;
  fixedSpot: number;
}
