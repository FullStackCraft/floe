import { calculatePnLCurve, calculatePnLCurves, preparePnLPosition, MILLISECONDS_PER_DAY as DAY } from '../index';
import type { PnLBatchFailure, PnLBatchRow } from './index';
import { exampleData } from '../../site/src/examples/pnl/strategies';

const now = Date.UTC(2026, 10, 30, 21);
const { market, strategies } = exampleData(now, 354);
const positions = strategies.map((s) => s.position);
const priceRange = { min: 300, max: 410, points: 40 };

describe('compact batch curves', () => {
  test('uniform rows index by pointsPerCurve and equal individual curves bit for bit', () => {
    const items = positions.map((position) => ({ position, market }));
    const batch = calculatePnLCurves(items, { priceRange, includeBreakEvens: false, includeStatistics: false });
    expect(batch.grids).toHaveLength(1);
    expect(batch.pointsPerCurve).toBe(40);
    expect(batch.positionIds).toEqual(positions.map((p) => p.id));
    expect(batch.pnl).toHaveLength(40 * positions.length);
    positions.forEach((position, i) => {
      const row = batch.rows[i];
      expect(row).toMatchObject({ index: i, offset: 40 * i, length: 40, gridIndex: 0 });
      expect(row.scenario.positionId).toBe(position.id);
      const view = batch.pnl.subarray(i * 40, (i + 1) * 40);
      expect(view.buffer).toBe(batch.pnl.buffer);
      // Compact rows keep the base grid. An ordinary curve with spots supplied evaluates the same spots.
      const single = calculatePnLCurve(position, market, { spots: batch.grids[0], includeBreakEvens: false });
      expect(Array.from(view)).toEqual(single.points.filter((p) => batch.grids[0].includes(p.spot)).map((p) => p.pnl));
    });
  });

  test('ragged grids keep their own coordinates, and identical grids are stored once', () => {
    const lc = positions[2],
      ic = positions[16];
    const spots = [320, 330, 340, 350, 360, 370, 380, 390];
    const batch = calculatePnLCurves([
      { position: lc, market },
      { position: ic, market, options: { spots } },
      { prepared: preparePnLPosition(ic, market), options: { spots: Float64Array.from(spots) } },
      { position: { ...lc, id: 'MSFT' }, market: { ...market, spot: 480, ivSurfaces: [] } },
    ]);
    expect(batch.pointsPerCurve).toBeNull();
    expect(batch.grids).toHaveLength(3);
    expect(batch.rows[1].gridIndex).toBe(batch.rows[2].gridIndex);
    expect(batch.rows.map((r) => r.offset)).toEqual([0, 500, 508, 516]);
    expect(batch.positionIds).toEqual(['LC', 'IC', 'IC', 'MSFT']);
    // The default range spans spot and strikes, so a different underlying gets its own grid.
    const msft = batch.grids[batch.rows[3].gridIndex];
    expect(msft[0]).toBeLessThan(355);
    expect(msft[msft.length - 1]).toBeGreaterThan(480);
    // Exact roots land in metadata even though compact rows never insert extra points.
    expect(batch.rows[1].significantSpots).toEqual(expect.arrayContaining(batch.rows[1].breakEvens!.prices));
    expect(batch.rows[1].length).toBe(8);
  });

  test('typed arrays survive a structured-clone transfer', () => {
    const batch = calculatePnLCurves(positions.slice(0, 3).map((position) => ({ position, market })), { priceRange });
    const copy = Array.from(batch.pnl);
    const received = structuredClone(batch, { transfer: [batch.pnl.buffer, ...batch.grids.map((g) => g.buffer)] });
    expect(batch.pnl.byteLength).toBe(0);
    expect(Array.from(received.pnl)).toEqual(copy);
    // structuredClone builds objects in Node's realm, outside Jest's sandbox, so compare by value.
    expect(Array.isArray(received.rows[0].breakEvens!.prices)).toBe(true);
    expect(received.rows[0].breakEvens!.prices).toEqual(batch.rows[0].breakEvens!.prices);
  });

  test('detail flags add ordinary points alongside the packed buffer', () => {
    const batch = calculatePnLCurves([{ position: positions[2], market }], {
      priceRange: { ...priceRange, points: 5 },
      includeGreeks: true,
      includeLegBreakdown: true,
      includeExpirationCurve: true,
    });
    const row = batch.rows[0];
    expect(row.points).toHaveLength(5);
    expect(row.points!.map((p) => p.pnl)).toEqual(Array.from(batch.pnl));
    expect(row.points![0]).toMatchObject({ legs: [expect.any(Object)], greeks: expect.any(Object), expirationPnL: expect.any(Number) });
  });
});

describe('batch error handling', () => {
  const late = { evaluationTimestamp: now + 20 * DAY };
  const items = [
    { position: positions[14], market, options: late },
    { position: positions[2], market, options: late },
    { position: { legs: [] }, market, options: { priceRange } },
    { position: { legs: [] }, market },
  ];

  test('throw mode rejects the call and names the row', () => {
    expect(() => calculatePnLCurves(items, { priceRange })).toThrow(/^Batch row 1: Evaluation after earliest expiration/);
  });

  test('collect mode reports failures per row and keeps evaluating', () => {
    const batch = calculatePnLCurves(items, { onError: 'collect' });
    const [ok, after, invalid, unknown] = batch.rows;
    expect(ok.error).toBeUndefined();
    expect((ok as PnLBatchRow).scenario.evaluationTimestamp).toBe(now + 20 * DAY);
    expect(after).toMatchObject({ index: 1, positionId: 'LC', error: expect.stringMatching(/^Batch row 1: Evaluation after/) });
    expect(after.length).toBeGreaterThan(0);
    expect(Array.from(batch.pnl.subarray(after.offset, after.offset + after.length)).every(Number.isNaN)).toBe(true);
    expect(invalid).toMatchObject({ error: expect.stringMatching(/requires legs/), length: 40 });
    expect((unknown as PnLBatchFailure).gridIndex).toBe(-1);
    expect(unknown.length).toBe(0);
    expect(batch.pointsPerCurve).toBeNull();
    // The successful row matches its individual calculation.
    const single = calculatePnLCurves([items[0]]);
    expect(Array.from(batch.pnl.subarray(ok.offset, ok.offset + ok.length))).toEqual(Array.from(single.pnl));
    expect(() => calculatePnLCurves(items, { onError: 'ignore' as 'collect' })).toThrow(/error mode/);
  });
});
