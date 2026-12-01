import { calculatePnLCurves, preparePnLPosition } from './floe';
import type { PnLCurveBatch } from './floe';
import { loadExampleData } from './strategies';

function time(label: string, run: () => PnLCurveBatch): PnLCurveBatch {
  for (let i = 0; i < 5; i++) run(); // warm up the JIT
  const samples: number[] = [];
  let batch = run();
  for (let i = 0; i < 15; i++) {
    const start = performance.now();
    batch = run();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  console.log(`${label}: median ${samples[7].toFixed(2)} ms, slowest ${samples[14].toFixed(2)} ms`);
  return batch;
}

async function main() {
  const { market, strategies } = await loadExampleData();

  // 100 screener rows. Prepare once, then reuse the prepared positions for every recalculation.
  const items = Array.from({ length: 100 }, (_, i) => {
    const { position } = strategies[i % strategies.length];
    return { prepared: preparePnLPosition({ ...position, id: position.id + '-' + i }, market) };
  });
  // 15% either side of the latest AAPL price.
  const priceRange = { min: Math.round(market.spot * 0.85), max: Math.round(market.spot * 1.15), points: 50 };

  // Expiration sparklines. Each row is evaluated at its own front expiration.
  const expiration = time('100 expiration curves × 50 points, with break-evens', () =>
    calculatePnLCurves(
      items.map((item) => ({
        ...item,
        options: { evaluationTimestamp: item.prepared.earliestExpiration! },
      })),
      { priceRange, includeStatistics: false }
    )
  );
  // Theoretical curves today, without break-evens or statistics.
  time('100 theoretical curves × 50 points, values only', () =>
    calculatePnLCurves(items, { priceRange, includeBreakEvens: false, includeStatistics: false })
  );

  const { pnl, grids, rows, pointsPerCurve } = expiration;
  console.log(
    `${rows.length} rows · ${pnl.length} values in one ${pnl.byteLength.toLocaleString()} byte Float64Array · ` +
      `${grids.length} shared grid · ${pointsPerCurve} points per curve`
  );
  // Zero-copy view of one row, ready to draw.
  const first = pnl.subarray(0, pointsPerCurve!);
  console.log(
    `${rows[0].scenario.positionId}: ${first.length} points, break-evens ${rows[0].breakEvens!.prices.map((x) => x.toFixed(2))}`
  );
}
main();
