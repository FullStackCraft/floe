import type { PnLFloat64Array, PnLPriceRange } from '../pnl/types';

export function finite(value: number, name: string, minimum = -Infinity): number {
  if (!Number.isFinite(value) || value < minimum) throw new RangeError('Invalid ' + name);
  return value;
}
export function count(value: number, name: string, min = 1): number {
  if (!Number.isSafeInteger(value) || value < min) throw new RangeError('Invalid ' + name);
  return value;
}
export function coordinates(values: ArrayLike<number>, name: string, minimum = -Infinity): PnLFloat64Array {
  count(values.length, name);
  const result = Float64Array.from(values);
  for (let i = 0; i < result.length; i++) {
    finite(result[i], name, minimum);
    if (i && result[i] <= result[i - 1]) throw new RangeError(name + ' must increase strictly');
  }
  return result;
}
export function grid({ min, max, points }: PnLPriceRange): PnLFloat64Array {
  finite(min, 'range minimum', 0);
  finite(max, 'range maximum', 0);
  count(points, 'grid points', 2);
  if (max <= min) throw new RangeError('Expected min < max');
  return Float64Array.from({ length: points }, (_, i) =>
    i === points - 1 ? max : min + (max - min) * (i / (points - 1))
  );
}
export function sortedUnique(values: Iterable<number>): number[] {
  return Array.from(new Set(values)).sort((a, b) => a - b);
}
