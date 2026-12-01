import { coordinates, finite } from './grid';
import type { Valuation } from './valuation';
import type { PnLScenarioAxis, PnLSurfaceOptions, PnLSurfaceResult } from './types';

function axis(input: PnLScenarioAxis) {
  if (!['spot', 'time', 'volatilityShift'].includes(input.dimension))
    throw new RangeError('Invalid axis dimension');
  return {
    dimension: input.dimension,
    values: coordinates(input.values, input.dimension, input.dimension === 'spot' ? 0 : -Infinity),
  };
}
export function surface(v: Valuation, options: PnLSurfaceOptions): PnLSurfaceResult {
  const x = axis(options.x),
    y = axis(options.y);
  if (x.dimension === y.dimension) throw new RangeError('Duplicate surface dimensions');
  const fixedSpot = finite(options.spot ?? v.market.spot, 'spot', 0);
  const width = x.values.length,
    height = y.values.length;
  const pnl = new Float64Array(width * height);
  let minPnL = Infinity,
    maxPnL = -Infinity;
  // Put spot in the inner loop even when it is on the vertical plotting axis.
  const transpose = y.dimension === 'spot';
  const [outer, inner] = transpose ? [x, y] : [y, x];
  const scenario = { ...options };
  const metadata = v.compile({
    ...scenario,
    evaluationTimestamp:
      x.dimension === 'time'
        ? x.values[0]
        : y.dimension === 'time'
        ? y.values[0]
        : scenario.evaluationTimestamp,
    volatilityShift:
      x.dimension === 'volatilityShift'
        ? x.values[0]
        : y.dimension === 'volatilityShift'
        ? y.values[0]
        : scenario.volatilityShift,
  }).metadata;
  const field = (dim: PnLScenarioAxis['dimension']) => (dim === 'time' ? 'evaluationTimestamp' : dim);
  for (let i = 0; i < outer.values.length; i++) {
    scenario[field(outer.dimension)] = outer.values[i];
    const slice = inner.dimension === 'spot' ? v.compile(scenario) : undefined;
    for (let j = 0; j < inner.values.length; j++) {
      let value: number;
      if (slice) value = slice.pnl(inner.values[j]);
      else {
        scenario[field(inner.dimension)] = inner.values[j];
        value = v.compile(scenario).pnl(fixedSpot);
      }
      pnl[transpose ? j * width + i : i * width + j] = value;
      minPnL = Math.min(minPnL, value);
      maxPnL = Math.max(maxPnL, value);
    }
  }
  return { x, y, width, height, pnl, minPnL, maxPnL, scenario: metadata, fixedSpot };
}
