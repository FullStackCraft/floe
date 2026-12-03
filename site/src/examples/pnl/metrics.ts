import {
  annualizedReturn,
  calculatePositionMetrics,
  kellyFraction,
  probabilityOfFinishingAbove,
  probabilityOfFinishingBelow,
  probabilityOfFinishingBetween,
  rewardToRiskRatio,
} from './floe';
import { loadExampleData } from './strategies';

const usd = (x: number) => x.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const pct = (x: number | null) => (x === null ? 'n/a' : (x * 100).toFixed(1) + '%');

async function main() {
  const { quote, market, strategies } = await loadExampleData();
  const find = (id: string) => strategies.find((s) => s.position.id === id)!.position;
  console.log(`AAPL ${usd(quote.price)}${quote.live ? '' : ' (fallback close)'}`);

  // 1. Lognormal finishing probabilities over a 7-day horizon (25% IV, risk-neutral drift).
  const lower = Math.round(market.spot * 0.97);
  const upper = Math.round(market.spot * 1.03);
  const dist = {
    spot: market.spot,
    volatility: 0.25,
    timeToExpiry: 7 / 365,
    riskFreeRate: market.riskFreeRate,
    dividendYield: market.dividendYield,
  };
  console.log(
    `7d lognormal probabilities: below ${usd(lower)} = ${pct(probabilityOfFinishingBelow(lower, dist))} · ` +
      `between ${usd(lower)}–${usd(upper)} = ${pct(probabilityOfFinishingBetween(lower, upper, dist))} · ` +
      `above ${usd(upper)} = ${pct(probabilityOfFinishingAbove(upper, dist))}`
  );

  // 2. Position-level trade metrics across analytic (same-expiry) and numerical (calendar) strategies.
  for (const id of ['PCS', 'LSTRAD', 'IC', 'LCCS']) {
    const m = calculatePositionMetrics(find(id), market);
    console.log(
      `${id} (${m.method}, ${m.daysToExpiration?.toFixed(0)}d): ` +
        `POP ${pct(m.probabilityOfProfit)} · EV ${usd(m.expectedValue!)} · ` +
        `avg win ${usd(m.averageProfit!)} / avg loss ${usd(m.averageLoss!)} · ` +
        `R:R ${m.rewardToRiskRatio === null ? 'n/a' : m.rewardToRiskRatio.toFixed(2)} · ` +
        `Kelly ${pct(m.kellyFraction)}`
    );
  }

  // 3. Real-world drift view vs risk-neutral baseline on a 7-day long call.
  const lcNeutral = calculatePositionMetrics(find('LC'), market);
  const lcBullish = calculatePositionMetrics(find('LC'), market, { drift: 0.2, volatility: 0.28 });
  console.log(
    `Long call view: risk-neutral POP ${pct(lcNeutral.probabilityOfProfit)} (EV ${usd(lcNeutral.expectedValue!)}) → ` +
      `20% drift / 28% vol POP ${pct(lcBullish.probabilityOfProfit)} (EV ${usd(lcBullish.expectedValue!)})`
  );

  // 4. Standalone return and sizing primitives on the put credit spread and covered call.
  const pcs = calculatePositionMetrics(find('PCS'), market);
  const cc = calculatePositionMetrics(find('CC'), market);
  if (pcs.maxProfit.kind === 'finite' && pcs.maxLoss.kind === 'finite' && cc.maxProfit.kind === 'finite') {
    const rr = rewardToRiskRatio(pcs.maxProfit.amount, pcs.maxLoss.amount);
    const kelly = kellyFraction(pcs.probabilityOfProfit!, pcs.averageProfit! / pcs.averageLoss!);
    const ccPeriodReturn = cc.maxProfit.amount / cc.totalEntryCost;
    const simpleAnn = annualizedReturn(ccPeriodReturn, cc.daysToExpiration!);
    const compoundAnn = annualizedReturn(ccPeriodReturn, cc.daysToExpiration!, { compounding: 'compound' });
    console.log(
      `Primitives: PCS reward/risk ${rr.toFixed(2)} · Kelly ${pct(kelly)} | ` +
        `Covered call max return ${pct(ccPeriodReturn)} (${pct(simpleAnn)} simple / ${pct(compoundAnn)} compound)`
    );
  }
}
main();
