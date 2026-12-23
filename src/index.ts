/**
 * @fullstackcraftllc/floe - Options Analytics Library
 * 
 * A comprehensive TypeScript library for options pricing, Greeks calculation,
 * and dealer exposure analysis across multiple brokers.
 */

// Core types
export * from './types';

// Black-Scholes pricing and Greeks
export {
  blackScholes,
  calculateGreeks,
  calculateImpliedVolatility,
  getMillisecondsToExpiration,
  getTimeToExpirationInYears,
} from './blackscholes';

// Volatility surface construction
export {
  getIVSurfaces,
  getIVForStrike,
} from './volatility';

// Smoothing algorithms
export {
  smoothTotalVarianceSmile,
} from './volatility/smoothing';

// Exposure calculations
export {
  calculateGammaVannaCharmExposures,
  calculateSharesNeededToCover,
} from './exposure';

// Statistical utilities
export {
  cumulativeNormalDistribution,
  normalPDF,
} from './utils/statistics';

// OCC symbol utilities
export {
  buildOCCSymbol,
  parseOCCSymbol,
  generateStrikesAroundSpot,
  generateOCCSymbolsForStrikes,
  generateOCCSymbolsAroundSpot,
} from './utils/occ';
export type {
  OCCSymbolParams,
  ParsedOCCSymbol,
  StrikeGenerationParams,
} from './utils/occ';

// Implied PDF (probability density function)
export {
  estimateImpliedProbabilityDistribution,
  estimateImpliedProbabilityDistributions,
  getProbabilityInRange,
  getCumulativeProbability,
  getQuantile,
  // Exposure-adjusted PDF
  estimateExposureAdjustedPDF,
  getEdgeAtPrice,
  getSignificantAdjustmentLevels,
  DEFAULT_ADJUSTMENT_CONFIG,
  LOW_VOL_CONFIG,
  CRISIS_CONFIG,
  OPEX_CONFIG,
} from './impliedpdf';
export type {
  StrikeProbability,
  ImpliedProbabilityDistribution,
  ImpliedPDFResult,
  // Exposure-adjusted PDF types
  ExposureAdjustmentConfig,
  AdjustedPDFResult,
  PDFComparison,
} from './impliedpdf';

// Hedge flow analysis (impulse curve, charm integral, regime derivation, pressure cloud)
export {
  // Regime derivation from IV surface
  deriveRegimeParams,
  interpolateIVAtStrike,
  // Hedge impulse curve
  computeHedgeImpulseCurve,
  // Charm integral
  computeCharmIntegral,
  // Pressure cloud (stability/acceleration zones)
  computePressureCloud,
  // Combined analysis
  analyzeHedgeFlow,
} from './hedgeflow';
export type {
  // Regime types
  MarketRegime,
  RegimeParams,
  // Hedge impulse types
  HedgeImpulseConfig,
  HedgeImpulsePoint,
  HedgeImpulseCurve,
  ZeroCrossing,
  ImpulseExtremum,
  DirectionalAsymmetry,
  ImpulseRegime,
  // Charm integral types
  CharmIntegralConfig,
  CharmBucket,
  CharmIntegral,
  // Combined analysis
  HedgeFlowAnalysis,
  // Pressure cloud types
  HedgeContractEstimates,
  PressureZone,
  RegimeEdge,
  PressureLevel,
  PressureCloudConfig,
  PressureCloud,
} from './hedgeflow';

// Client
export { FloeClient, Broker } from './client/FloeClient';
export { TradierClient } from './client/brokers/TradierClient';
export { TastyTradeClient, TastyTradeApiError } from './client/brokers/TastyTradeClient';
export type {
  TastyTradeClientOptions,
  TastyTradeNestedOptionChain,
  TastyTradeNestedExpiration,
  TastyTradeNestedStrike,
} from './client/brokers/TastyTradeClient';
export { TradeStationClient } from './client/brokers/TradeStationClient';
export {
  WebullClient,
  createWebullAuthToken,
  parseWebullAuthToken,
} from './client/brokers/WebullClient';
export type {
  ParsedWebullAuthToken,
  WebullAuthTokenConfig,
  WebullClientOptions,
} from './client/brokers/WebullClient';
export type { AggressorSide, IntradayTrade } from './client/brokers/TradierClient';

// Broker adapters
export {
  genericAdapter,
  schwabAdapter,
  ibkrAdapter,
  tdaAdapter,
  brokerAdapters,
  getAdapter,
  createOptionChain,
} from './adapters';

// Model-free implied volatility (variance swap / VIX methodology)
export {
  computeVarianceSwapIV,
  computeImpliedVolatility,
} from './iv';
export type {
  VarianceSwapResult,
  ImpliedVolatilityResult,
} from './iv';

// Realized volatility (tick-based quadratic variation)
export {
  computeRealizedVolatility,
} from './rv';
export type {
  PriceObservation,
  RealizedVolatilityResult,
} from './rv';

// Vol response model (IV response residual / vol bid-offered z-score)
export {
  computeVolResponseZScore,
  buildVolResponseObservation,
} from './volresponse';
export type {
  VolResponseObservation,
  VolResponseCoefficients,
  VolResponseConfig,
  VolResponseResult,
} from './volresponse';

// Dataset API clients (Hindsight + Dealer minute surfaces + AMT + Options Screeners)
export {
  ApiClient,
  NewApiClient,
  APIError,
} from './apiclient';
export type {
  FetchLike,
  ApiContext,
  CtxEquivalent,
  HindsightDataRequest,
  DealerMinuteSurfacesRequest,
  AMTRequest,
  HindsightEvent,
  DealerMinuteSurface,
  AMTSessionStatsRow,
  AMTEventsRow,
  MinuteSurface,
  SurfacePoint,
  OptionsScreenerRequest,
  OptionsScreenerResponse,
} from './apiclient';

// Option and stock profit and loss scenarios
export * from './pnl';

// Trade metrics and strategy-based margin
export * from './metrics';
export * from './price';
