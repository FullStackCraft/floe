import { preparePnLPosition } from './floe';
import type { PnLBound, PnLRegion } from './floe';
import { loadExampleData } from './strategies';

const usd = (x: number) => x.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const bound = (b: PnLBound) => (b.kind === 'finite' ? usd(b.amount) : b.kind);
const regions = (rs: PnLRegion[]) =>
  rs
    .map((r) =>
      r.max === null ? `${usd(r.min)} and above` : r.max === r.min ? usd(r.min) : `${usd(r.min)}–${usd(r.max)}`
    )
    .join(' and ');

async function main() {
  const { market, strategies } = await loadExampleData();
  const find = (id: string) => strategies.find((s) => s.position.id === id)!.position;

  // Iron condor: one expiration, so break-evens and bounds are exact.
  const condor = preparePnLPosition(find('IC'), market);
  const expiry = condor.calculateCurve({ evaluationTimestamp: condor.earliestExpiration! });
  const stats = expiry.expirationStatistics!;
  console.log(`AAPL ${usd(market.spot)} · iron condor entry ${usd(expiry.totalEntryCost)} (negative is a credit)`);
  console.log(`Break-evens ${expiry.breakEvens!.prices.map(usd).join(' and ')} (${expiry.breakEvens!.method})`);
  console.log(`Maximum profit ${bound(stats.maxProfit)} at ${regions(stats.maxProfitRegions)}`);
  console.log(`Maximum loss ${bound(stats.maxLoss)} at ${regions(stats.maxLossRegions)}`);

  // Today, seven days before expiration, the same position has time value.
  const today = condor.calculateCurve();
  console.log(`Theoretical P&L now at ${usd(market.spot)}: ${usd(today.pnlAtCurrentSpot)}`);

  // Calendar: the reference horizon is the front expiration and the back leg keeps its time value.
  const calendar = preparePnLPosition(find('LCCS'), market);
  const front = calendar.calculateCurve({ evaluationTimestamp: calendar.earliestExpiration! });
  const roots = front.breakEvens!;
  console.log(
    `Long call calendar at the front expiration: break-evens ${roots.prices.map(usd).join(' and ')}, ` +
      `searched ${usd(roots.domain.min)} to ${usd(roots.domain.max!)}, complete=${roots.complete}`
  );
  console.log(
    `Lifetime bounds: ${front.expirationStatistics!.maxProfit.kind} · sampled range ` +
      `${usd(front.sampledStatistics!.minPnL)} to ${usd(front.sampledStatistics!.maxPnL)}`
  );
}
main();
