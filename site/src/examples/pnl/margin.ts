import {
  annualizedReturn,
  calculateMarginRequirement,
  calculatePositionMetrics,
  MILLISECONDS_PER_DAY,
} from './floe';
import type { PnLPosition } from './floe';
import { loadExampleData } from './strategies';

const usd = (x: number | null) =>
  x === null ? 'n/a' : x.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const pct = (x: number) => (x * 100).toFixed(1) + '%';

async function main() {
  const { market, strategies } = await loadExampleData();
  const find = (id: string) => strategies.find((s) => s.position.id === id)!.position;

  // 1. Compare Reg T margin vs cash-account rules across common AAPL strategies.
  for (const id of ['CC', 'CSP', 'IC', 'CCS', 'LEAPS']) {
    const position = find(id);
    const regT = calculateMarginRequirement(position, market, { account: 'margin' });
    const cash = calculateMarginRequirement(position, market, { account: 'cash' });
    const rules = regT.components.map((c) => `${c.rule}:${usd(c.amount)}`).join(', ');
    console.log(
      `${id} — Reg T initial ${usd(regT.initialRequirement)}, net ${usd(regT.netRequirement)} [${rules}] | ` +
        `Cash: ${cash.permitted ? `net ${usd(cash.netRequirement)}` : `not permitted (${cash.reason})`}`
    );
  }

  // 2. Annualized return on net Reg T margin requirement for an AAPL iron condor.
  const icMetrics = calculatePositionMetrics(find('IC'), market);
  const icMargin = calculateMarginRequirement(find('IC'), market);
  if (icMetrics.maxProfit.kind === 'finite' && icMargin.netRequirement) {
    const roc = icMetrics.maxProfit.amount / icMargin.netRequirement;
    console.log(
      `Iron condor return on net margin: ${pct(roc)} in ${icMetrics.daysToExpiration?.toFixed(0)}d ` +
        `(${pct(annualizedReturn(roc, icMetrics.daysToExpiration!))} annualized simple)`
    );
  }

  // 3. Broad-based European index spread in a cash account (15% base rate, cash-settled).
  const expiry = market.asOfTimestamp + 14 * MILLISECONDS_PER_DAY;
  const indexSpread: PnLPosition = {
    symbol: 'SPX',
    legs: [
      { type: 'option', optionType: 'put', strike: 5850, quantity: 1, entryPrice: 18, expirationTimestamp: expiry },
      { type: 'option', optionType: 'put', strike: 5900, quantity: -1, entryPrice: 31, expirationTimestamp: expiry },
    ],
  };
  const spxCash = calculateMarginRequirement(
    indexSpread,
    { spot: 5920, asOfTimestamp: market.asOfTimestamp, riskFreeRate: 0.04 },
    { account: 'cash', broadBasedIndex: true, exerciseStyle: 'european' }
  );
  console.log(`European index spread in cash account: initial ${usd(spxCash.initialRequirement)}, net ${usd(spxCash.netRequirement)}`);

  // 4. Uncovered short put on a 2x leveraged ETF scales the Reg T uncovered percentages.
  const shortPut: PnLPosition = {
    legs: [{ type: 'option', optionType: 'put', strike: 75, quantity: -1, entryPrice: 1.8, expirationTimestamp: expiry }],
  };
  const etfMarket = { spot: 82, asOfTimestamp: market.asOfTimestamp, riskFreeRate: 0.04 };
  const standard = calculateMarginRequirement(shortPut, etfMarket);
  const leveraged2x = calculateMarginRequirement(shortPut, etfMarket, { leverageFactor: 2 });
  console.log(`Short put net margin: 1x underlying ${usd(standard.netRequirement)} vs 2x leveraged ETF ${usd(leveraged2x.netRequirement)}`);
}
main();
