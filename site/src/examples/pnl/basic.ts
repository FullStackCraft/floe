import { calculatePnL, preparePnLPosition } from './floe';
import { loadExampleData } from './strategies';

const usd = (x: number) => x.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

async function main() {
  // Illustrative AAPL positions priced around the latest AAPL trade, sharing one reference timestamp.
  const { quote, market, strategies } = await loadExampleData();
  console.log(`AAPL ${usd(quote.price)}${quote.live ? '' : ' (fallback close, live quote unavailable)'}`);
  const longCall = strategies.find((s) => s.position.id === 'LC')!.position;
  const prepared = preparePnLPosition(longCall, market);
  const expiration = prepared.earliestExpiration!;
  const rally = Math.round(market.spot * 1.03);

  // Theoretical value now if AAPL rallied 3%, with leg detail and fixed-IV Greeks.
  const today = calculatePnL(longCall, market, { spot: rally, includeLegBreakdown: true, includeGreeks: true });
  console.log(
    `Now at ${usd(rally)}: P&L ${usd(today.pnl)} · value ${usd(today.positionValue)} · cost ${usd(today.totalEntryCost)}`
  );
  console.log('Leg detail:', today.legs);
  console.log('Greeks with IV held fixed:', today.greeks);

  // The same spot at expiration uses intrinsic value only. No IV is needed there.
  const atExpiry = calculatePnL(longCall, market, { spot: rally, evaluationTimestamp: expiration });
  console.log(`At expiration at ${usd(rally)}: P&L ${usd(atExpiry.pnl)}`);

  // Exact break-even and bounds of the expiration payoff.
  const curve = prepared.calculateCurve({ evaluationTimestamp: expiration });
  const { maxProfit, maxLoss } = curve.expirationStatistics!;
  console.log(`Break-even ${curve.breakEvens!.prices.map(usd).join(', ')}`);
  console.log(
    `Maximum profit: ${maxProfit.kind === 'finite' ? usd(maxProfit.amount) : maxProfit.kind} · ` +
      `maximum loss: ${maxLoss.kind === 'finite' ? usd(maxLoss.amount) : maxLoss.kind}`
  );
}
main();
