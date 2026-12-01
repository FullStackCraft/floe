/*
 * Informational CPU and memory benchmarks for the P&L engine. Timing never fails a build.
 * Runs against the compiled CommonJS entry point that package consumers load: npm run benchmark:pnl
 */
const { performance } = require('node:perf_hooks');
const os = require('node:os');
const {
  blackScholes,
  calculateGreeks,
  preparePnLPosition,
  calculatePnLCurve,
  calculatePnLCurves,
} = require('../dist');

const WARMUP = 5,
  RUNS = 25;
const now = Date.UTC(2026, 0, 2),
  expiry = now + 7 * 86400000;
const market = { asOfTimestamp: now, spot: 100, riskFreeRate: 0.04 };
const option = (strike, quantity) => ({
  type: 'option',
  optionType: 'call',
  quantity,
  strike,
  expirationTimestamp: expiry,
  entryPrice: 3,
  impliedVolatility: 0.25,
});
const single = { legs: [option(100, 1)] };
const four = { legs: [option(90, 1), option(95, -1), option(105, -1), option(110, 1)] };
const minimal = { includeBreakEvens: false, includeStatistics: false };
const range = (points) => ({ min: 75, max: 125, points });
const coords = (min, max, n) => Float64Array.from({ length: n }, (_, i) => min + ((max - min) * i) / (n - 1));
const rows = [];
let checksum = 0;

/** `run` returns a checksum, so the work cannot be optimized away, and the numeric output size. */
function bench(name, evaluations, valuations, run) {
  for (let i = 0; i < WARMUP; i++) checksum += run().check;
  const times = [],
    heaps = [],
    buffers = [];
  let bytes = 0;
  for (let i = 0; i < RUNS; i++) {
    global.gc?.();
    const before = process.memoryUsage(),
      start = performance.now();
    const result = run();
    times.push(performance.now() - start);
    const after = process.memoryUsage();
    heaps.push(after.heapUsed - before.heapUsed);
    buffers.push(after.arrayBuffers - before.arrayBuffers);
    bytes = result.bytes;
    checksum += result.check;
  }
  const quantile = (xs, q) => xs.slice().sort((a, b) => a - b)[Math.ceil(xs.length * q) - 1];
  const median = quantile(times, 0.5);
  rows.push({
    workload: name,
    medianMs: +median.toFixed(3),
    p95Ms: +quantile(times, 0.95).toFixed(3),
    maxMs: +Math.max(...times).toFixed(3),
    evaluations,
    optionValuations: valuations,
    evalPerSec: Math.round((evaluations * 1000) / median),
    numericKB: +(bytes / 1024).toFixed(1),
    heapDeltaKB: Math.round(quantile(heaps, 0.5) / 1024),
    bufferDeltaKB: Math.round(quantile(buffers, 0.5) / 1024),
  });
}

function batch(label, n, points, position, { expiryOnly = false, dynamic = false } = {}) {
  const items = Array.from({ length: n }, () => ({ prepared: preparePnLPosition(position, market) }));
  const options = {
    ...minimal,
    priceRange: range(points),
    evaluationTimestamp: expiryOnly ? expiry : now,
    volatilityModel: dynamic ? { kind: 'coupled', betaReturn: -0.2, betaAbsReturn: 0.3 } : { kind: 'constant' },
  };
  // Each curve also evaluates P&L at the reference spot.
  bench(label, n * (points + 1), expiryOnly ? 0 : n * (points + 1) * position.legs.length, () => {
    const b = calculatePnLCurves(items, options);
    return {
      check: b.pnl[b.pnl.length - 1],
      bytes: b.pnl.byteLength + b.grids.reduce((sum, g) => sum + g.byteLength, 0),
    };
  });
}

console.log(
  [
    `Node ${process.version} (V8 ${process.versions.v8})`,
    `${os.type()} ${os.release()} ${process.arch}`,
    `${os.cpus()[0].model}, ${os.cpus().length} logical CPUs`,
    `${Math.round(os.totalmem() / 2 ** 30)} GB RAM`,
    `${WARMUP} warm-ups, median and p95 of ${RUNS} runs`,
  ].join(' · ')
);

batch('expiration · 100 curves × 50 · 1 leg', 100, 50, single, { expiryOnly: true });
batch('expiration · 100 × 500 · 1 leg', 100, 500, single, { expiryOnly: true });
batch('expiration · 1,000 × 500 · 1 leg', 1000, 500, single, { expiryOnly: true });
batch('expiration · 100 × 500 · 4 legs', 100, 500, four, { expiryOnly: true });
batch('theoretical · 1 × 500 · 1 leg', 1, 500, single);
batch('theoretical · 100 × 500 · 1 leg', 100, 500, single);
batch('theoretical · 1,000 × 500 · 1 leg', 1000, 500, single);
batch('theoretical · 100 × 500 · 4 legs', 100, 500, four);
batch('coupled IV · 100 × 500 · 4 legs', 100, 500, four, { dynamic: true });

for (const [n, width] of [
  [1, 200],
  [100, 200],
  [1, 500],
]) {
  const prepared = Array.from({ length: n }, () => preparePnLPosition(single, market));
  const options = {
    x: { dimension: 'spot', values: coords(75, 125, width) },
    y: { dimension: 'time', values: coords(now, expiry, 100) },
  };
  bench(`surface · ${n} × ${width} × 100 spot/time`, n * width * 100, n * width * 100, () => {
    const surfaces = prepared.map((p) => p.calculateSurface(options));
    return { check: surfaces.reduce((s, v) => s + v.minPnL, 0), bytes: n * (width * 100 + width + 100) * 8 };
  });
}

// Repeated recalculation as a slider moves. 501 points include the strike and reference spot,
// so ordinary curves insert no extra coordinates and evaluation counts stay exact.
for (const [name, n, prepared, options] of [
  ['slider · 1 prepared curve × 501, values only', 1, true, minimal],
  ['slider · 1 prepared curve × 501, roots + stats', 1, true, {}],
  ['slider · 100 unprepared curves × 501', 100, false, minimal],
  ['slider · 100 prepared curves × 501', 100, true, minimal],
  ['slider · 1 curve × 501, legs + Greeks', 1, true, { ...minimal, includeLegBreakdown: true, includeGreeks: true }],
]) {
  const position = preparePnLPosition(single, market);
  const points = 501;
  const label = name + (options.includeBreakEvens === false ? '' : ' (+ root search)');
  bench(label, n * (points + 1), n * (points + 1), () => {
    let check = 0,
      bytes = 0;
    for (let i = 0; i < n; i++) {
      const o = { ...options, priceRange: range(points), volatilityShift: i * 0.0001 };
      const c = prepared ? position.calculateCurve(o) : calculatePnLCurve(single, market, o);
      check += c.points[c.points.length - 1].pnl;
      // Point objects hold four numbers. Detail adds seven leg fields, five Greeks and three sensitivities.
      bytes += c.points.length * (4 + (options.includeGreeks ? 15 : 0)) * 8;
    }
    return { check, bytes };
  });
}

for (const [name, price] of [
  ['blackScholes price only × 100k', blackScholes],
  ['calculateGreeks (all Greeks) × 100k', (p) => calculateGreeks(p).price],
]) {
  const p = {
    spot: 100,
    strike: 100,
    optionType: 'call',
    riskFreeRate: 0.04,
    volatility: 0.25,
    timeToExpiry: 7 / 365,
  };
  bench(name, 100000, 100000, () => {
    let check = 0;
    for (let i = 0; i < 100000; i++) {
      p.spot = 90 + (i % 200) / 10;
      check += price(p);
    }
    return { check, bytes: 0 };
  });
}

console.table(rows);
console.log(
  `Checksum ${checksum}. Numeric output excludes metadata and object overhead. ` +
    'Heap and ArrayBuffer deltas are medians of process.memoryUsage() differences after a forced GC.'
);
