import { count, finite, grid, sortedUnique } from './grid';
import type { PnLBreakEvens, PnLRootSearch } from './types';

/** Refine sign changes and local extrema independently of the rendering resolution. */
export function numericalRoots(
  value: (s: number) => number,
  min: number,
  max: number,
  anchors: number[],
  options: PnLRootSearch = {}
): PnLBreakEvens {
  min = options.min ?? min;
  max = options.max ?? max;
  const samples = count(options.samples ?? 129, 'root samples', 3);
  const xtol = finite(options.spotTolerance ?? 1e-8, 'spot tolerance', Number.MIN_VALUE);
  const ytol = finite(options.pnlTolerance ?? 1e-7, 'P&L tolerance', Number.MIN_VALUE);
  const xs = sortedUnique([
    ...grid({ min, max, points: samples }),
    ...anchors.filter((s) => s >= min && s <= max),
  ]);
  const ys = xs.map(value);
  let converged = true;
  const found: number[] = [];
  function bracket(a: number, b: number, fa: number, fb: number) {
    if (fa === 0 || fb === 0 || Math.sign(fa) === Math.sign(fb)) return;
    for (let i = 0; i < 100; i++) {
      const mid = a + (b - a) / 2;
      if (mid === a || mid === b) break;
      const fm = value(mid);
      if (fm === 0) {
        found.push(mid);
        return;
      }
      if (Math.sign(fa) === Math.sign(fm)) {
        a = mid;
        fa = fm;
      } else {
        b = mid;
        fb = fm;
      }
      if (b - a <= xtol && Math.min(Math.abs(fa), Math.abs(fb)) <= ytol) break;
    }
    if (Math.min(Math.abs(fa), Math.abs(fb)) <= ytol) found.push(Math.abs(fa) < Math.abs(fb) ? a : b);
    else converged = false;
  }
  for (let i = 0; i < xs.length; i++) {
    // Report isolated sampled zeros. Numerically flat tails do not establish intervals.
    if (ys[i] === 0 && ys[i - 1] !== 0 && ys[i + 1] !== 0) found.push(xs[i]);
    if (i) bracket(xs[i - 1], xs[i], ys[i - 1], ys[i]);
    if (!i || i === xs.length - 1) continue;
    const left = ys[i] - ys[i - 1],
      right = ys[i + 1] - ys[i];
    if (!(left * right < 0)) continue;
    // Search a local minimum or maximum. Two crossings may lie inside one coarse cell.
    const sign = left < 0 ? 1 : -1;
    let a = xs[i - 1],
      b = xs[i + 1];
    for (let j = 0; j < 100 && b - a > xtol; j++) {
      const u = a + (b - a) / 3,
        v = b - (b - a) / 3;
      if (sign * value(u) <= sign * value(v)) b = v;
      else a = u;
    }
    const x = (a + b) / 2,
      y = value(x);
    if (Math.abs(y) <= ytol) found.push(x);
    else {
      bracket(xs[i - 1], x, ys[i - 1], y);
      bracket(x, xs[i + 1], y, ys[i + 1]);
    }
  }
  const prices = sortedUnique(found).filter((x, i, all) => i === 0 || x - all[i - 1] > 4 * xtol);
  return { prices, ranges: [], domain: { min, max }, method: 'numerical', complete: false, converged };
}
