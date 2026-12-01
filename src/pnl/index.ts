import { prepareValuation } from './valuation';
import { curveGrid, curveWriter, defaultRange } from './curve';
import { surface } from './surface';
import { coordinates, finite, grid } from './grid';
import type {
  PnLMarketContext,
  PnLPosition,
  PnLScenario,
  PnLOutputOptions,
  PnLCurveOptions,
  PnLCurveResult,
  PnLSurfaceOptions,
  PnLCurveMetadata,
  PnLPoint,
  PnLFloat64Array,
} from './types';

export * from './types';
type PointOptions = PnLScenario & PnLOutputOptions;

function engine(position: PnLPosition, market: PnLMarketContext) {
  const valuation = prepareValuation(position, market);
  return { valuation, write: curveWriter(valuation) };
}
const engines = new WeakMap<object, ReturnType<typeof engine>>();

/** Snapshot a strategy and its market data for repeated synchronous valuations. */
export function preparePnLPosition(position: PnLPosition, market: PnLMarketContext) {
  const state = engine(position, market);
  const v = state.valuation;
  const prepared = {
    earliestExpiration: v.earliest,
    totalEntryCost: v.totalEntryCost,
    calculatePoint(options: PointOptions = {}) {
      const spot = finite(options.spot ?? v.market.spot, 'spot', 0);
      const slice = v.compile(options);
      const point = slice.point(spot, options);
      if (options.includeExpirationCurve)
        point.expirationPnL =
          v.earliest === null || v.earliest === slice.metadata.evaluationTimestamp
            ? point.pnl
            : v.compile({ ...options, evaluationTimestamp: v.earliest }).pnl(spot);
      return { ...point, scenario: slice.metadata };
    },
    calculateCurve(options: PnLCurveOptions = {}): PnLCurveResult {
      const { meta, points } = state.write(options, curveGrid(v, options));
      return { ...meta, points };
    },
    calculateSurface(options: PnLSurfaceOptions) {
      return surface(v, options);
    },
    resolveSmile(legIndex: number, strikes: ArrayLike<number>, scenario: PnLScenario = {}) {
      return v.resolveSmile(legIndex, coordinates(strikes, 'smile strikes', Number.MIN_VALUE), scenario);
    },
    calculateEnvelope(options: PnLCurveOptions, scenarios: readonly PnLScenario[]) {
      if (!scenarios.length) throw new RangeError('Envelope requires scenarios');
      const spots = curveGrid(v, options);
      const minPnL = new Float64Array(spots.length).fill(Infinity);
      const maxPnL = new Float64Array(spots.length).fill(-Infinity);
      for (const stress of scenarios) {
        const slice = v.compile({ ...options, ...stress });
        for (let i = 0; i < spots.length; i++) {
          const value = slice.pnl(spots[i]);
          minPnL[i] = Math.min(minPnL[i], value);
          maxPnL[i] = Math.max(maxPnL[i], value);
        }
      }
      return { spots, minPnL, maxPnL };
    },
  };
  engines.set(prepared, state);
  return prepared;
}
export type PreparedPnLPosition = ReturnType<typeof preparePnLPosition>;

/** Evaluate one hypothetical state against the supplied entry prices. */
export function calculatePnL(position: PnLPosition, market: PnLMarketContext, scenario: PointOptions = {}) {
  return preparePnLPosition(position, market).calculatePoint(scenario);
}
/** Evaluate a spot slice and optionally calculate roots and statistics. */
export function calculatePnLCurve(
  position: PnLPosition,
  market: PnLMarketContext,
  options: PnLCurveOptions = {}
) {
  return preparePnLPosition(position, market).calculateCurve(options);
}
/** Evaluate a rectangular slice across two distinct dimensions in row-major order. */
export function calculatePnLSurface(
  position: PnLPosition,
  market: PnLMarketContext,
  options: PnLSurfaceOptions
) {
  return preparePnLPosition(position, market).calculateSurface(options);
}

export type PnLBatchItem = (
  | { position: PnLPosition; market: PnLMarketContext }
  | { prepared: PreparedPnLPosition }
) & { options?: PnLCurveOptions };
export interface PnLBatchOptions extends PnLCurveOptions {
  /**
   * `throw` (default) rejects the whole call, naming the zero-based row. `collect` records the
   * message on that row, fills its span with NaN when its grid is known, and continues.
   */
  onError?: 'throw' | 'collect';
}
export interface PnLBatchRow extends PnLCurveMetadata {
  index: number;
  offset: number;
  length: number;
  gridIndex: number;
  significantSpots: number[];
  points?: PnLPoint[];
  error?: undefined;
}
/**
 * A row that failed in `collect` mode. `gridIndex` is -1 and `length` 0 when no grid could be built.
 * Narrow with `row.error !== undefined`, not a truthiness check.
 */
export interface PnLBatchFailure {
  index: number;
  positionId?: string;
  offset: number;
  length: number;
  gridIndex: number;
  error: string;
}
export interface PnLCurveBatch<Row = PnLBatchRow> {
  /** Distinct price grids. Rows with identical coordinates share one array. */
  grids: PnLFloat64Array[];
  /** Every row's P&L, concatenated in input order. Row `i` occupies `[rows[i].offset, rows[i].offset + rows[i].length)`. */
  pnl: PnLFloat64Array;
  rows: Row[];
  positionIds: (string | undefined)[];
  /** Common row length when every row has the same length, so `pnl.subarray(i * n, (i + 1) * n)` works. Otherwise null. */
  pointsPerCurve: number | null;
}

/**
 * Calculate many independent curves into one packed Float64Array. Input order and position IDs are
 * preserved. Rows with the same coordinates share one grid array. Use `onError: 'collect'` to keep
 * evaluating after a row fails.
 */
export function calculatePnLCurves(
  items: readonly PnLBatchItem[],
  defaults?: PnLCurveOptions & { onError?: 'throw' }
): PnLCurveBatch;
export function calculatePnLCurves(
  items: readonly PnLBatchItem[],
  defaults: PnLBatchOptions
): PnLCurveBatch<PnLBatchRow | PnLBatchFailure>;
export function calculatePnLCurves(
  items: readonly PnLBatchItem[],
  defaults: PnLBatchOptions = {}
): PnLCurveBatch<PnLBatchRow | PnLBatchFailure> {
  const { onError = 'throw', ...shared } = defaults;
  if (onError !== 'throw' && onError !== 'collect') throw new RangeError('Invalid batch error mode');
  const grids: PnLFloat64Array[] = [];
  const indices = new Map<string | ArrayLike<number>, number>();
  const candidates = new Map<string, number[]>();
  function intern(coords: PnLFloat64Array) {
    const key = [coords.length, coords[0], coords[coords.length - 1]].join('/');
    const group = candidates.get(key) ?? [];
    const existing = group.find((i) => grids[i].every((v, j) => v === coords[j]));
    if (existing !== undefined) return existing;
    const index = grids.push(coords) - 1;
    group.push(index);
    candidates.set(key, group);
    return index;
  }
  function gridFor(options: PnLCurveOptions, valuation?: ReturnType<typeof engine>['valuation']) {
    if (!valuation && !options.spots && !options.priceRange) return -1;
    const range = options.priceRange ?? (valuation ? defaultRange(valuation) : undefined);
    const key = options.spots ?? [range!.min, range!.max, range!.points].join('/');
    let gridIndex = indices.get(key);
    if (gridIndex === undefined) {
      gridIndex = intern(options.spots ? coordinates(options.spots, 'spots', 0) : grid(range!));
      indices.set(key, gridIndex);
    }
    return gridIndex;
  }
  const message = (i: number, e: unknown) => 'Batch row ' + i + ': ' + (e instanceof Error ? e.message : e);
  let size = 0;
  type Plan = {
    index: number;
    positionId?: string;
    state?: ReturnType<typeof engine>;
    options: PnLCurveOptions;
    offset: number;
    length: number;
    gridIndex: number;
    error?: string;
  };
  const plan = items.map((item, index): Plan => {
    const valid = typeof item === 'object' && item !== null;
    const own = valid ? item.options : undefined;
    const options: PnLCurveOptions = { ...shared, ...own };
    if (own?.spots && !own.priceRange) delete options.priceRange;
    if (own?.priceRange && !own.spots) delete options.spots;
    let positionId = valid && 'position' in item ? item.position?.id : undefined;
    let state: ReturnType<typeof engine> | undefined;
    let gridIndex = -1;
    try {
      if (!valid) throw new TypeError('Expected a batch item');
      state = 'prepared' in item ? engines.get(item.prepared) : engine(item.position, item.market);
      if (!state) throw new TypeError('Expected a prepared FLOE position');
      positionId = state.valuation.id;
      if (options.spots && options.priceRange) throw new RangeError('Choose spots or a price range');
      gridIndex = gridFor(options, state.valuation);
    } catch (e) {
      // Throw mode raises this when evaluation reaches the row, so the first failing row is named.
      // Keep the row rectangular when its own options still define a valid grid.
      try {
        gridIndex = options.spots && options.priceRange ? -1 : gridFor(options);
      } catch {
        gridIndex = -1;
      }
      const length = gridIndex < 0 ? 0 : grids[gridIndex].length;
      const offset = size;
      size += length;
      return { index, positionId, options, offset, length, gridIndex, error: message(index, e) };
    }
    const offset = size,
      length = grids[gridIndex].length;
    size += length;
    return { index, positionId, state, options, offset, length, gridIndex };
  });
  const pnl = new Float64Array(size);
  const rows = plan.map((p): PnLBatchRow | PnLBatchFailure => {
    const failure = (error: string): PnLBatchFailure => {
      pnl.fill(NaN, p.offset, p.offset + p.length);
      return {
        index: p.index,
        ...(p.positionId === undefined ? {} : { positionId: p.positionId }),
        offset: p.offset,
        length: p.length,
        gridIndex: p.gridIndex,
        error,
      };
    };
    if (p.error !== undefined || !p.state) {
      const error = p.error ?? message(p.index, 'not evaluated');
      if (onError === 'throw') throw new RangeError(error);
      return failure(error);
    }
    try {
      const { meta, points, significantSpots } = p.state.write(p.options, grids[p.gridIndex], {
        values: pnl,
        offset: p.offset,
      });
      return {
        ...meta,
        index: p.index,
        offset: p.offset,
        length: p.length,
        gridIndex: p.gridIndex,
        significantSpots,
        ...(points.length ? { points } : {}),
      };
    } catch (e) {
      if (onError === 'throw') throw new RangeError(message(p.index, e));
      return failure(message(p.index, e));
    }
  });
  const lengths = new Set(plan.map((p) => p.length));
  return {
    grids,
    pnl,
    rows,
    positionIds: plan.map((p) => p.positionId),
    pointsPerCurve: lengths.size === 1 && plan.length ? plan[0].length : null,
  };
}
