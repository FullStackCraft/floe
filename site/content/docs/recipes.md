---
title: Recipes
description: Practical examples showing how to combine floe functions for real-world use cases.
order: 3
---

## Calculate Dealer Exposures Using Smoothed IV

```typescript
import {
  getIVSurfaces,
  calculateGammaVannaCharmExposures,
  OptionChain,
} from "@fullstackcraftllc/floe";

// Assume we have a large array of all options across all expiries for a given symbol
// As well as the spot price, risk-free rate, and dividend yield
// This would typically come from your broker API or market data provider
const spot = 450.50; // Current underlying price
const riskFreeRate = 0.05;   // as decimal (5%)
const dividendYield = 0.02;  // as decimal (2%)
const options = [...]; // array of NormalizedOption

// Bundle everything into the OptionChain type
const chain: OptionChain = {
  symbol: 'SPY',
  spot,
  riskFreeRate,
  dividendYield,
  options
};

// Build IV surfaces with smoothing applied
const ivSurfaces = getIVSurfaces('blackscholes', 'totalvariance', chain);

// Calculate dealer gamma, vanna, and charm exposures
const exposureVariants = calculateGammaVannaCharmExposures(chain, ivSurfaces);
const exposures = exposureVariants.map(e => ({ spotPrice: e.spotPrice, expiration: e.expiration, ...e.canonical }));

// Each expiration now has aggregated exposure metrics
for (const expiry of exposures) {
  console.log(`Expiration: ${new Date(expiry.expiration).toDateString()}`);
  console.log(`  Total Gamma: ${expiry.totalGammaExposure.toLocaleString()}`);
  console.log(`  Total Vanna: ${expiry.totalVannaExposure.toLocaleString()}`);
  console.log(`  Total Charm: ${expiry.totalCharmExposure.toLocaleString()}`);
  console.log(`  Max Gamma Strike: ${expiry.strikeOfMaxGamma}`);
}
```


## Calculate Greeks Based on Market IV

```typescript
import {
  calculateGreeks,
  calculateImpliedVolatility,
  getTimeToExpirationInYears,
} from "@fullstackcraftllc/floe";

// Market data for an option
const optionData = {
  optionType: 'call' as const,
  strike: 105,
  expirationTimestamp: 1711929600000,  // example expiration date
  marketPrice: 2.50,  // observed market price of the option
};

const spot = 100;
const riskFreeRate = 0.05;   // as decimal (5%)
const dividendYield = 0.02;  // as decimal (2%)

// Calculate time to expiration
const timeToExpiry = getTimeToExpirationInYears(optionData.expirationTimestamp);

// First, calculate the IV from the market price
// calculateImpliedVolatility returns IV as a percentage (e.g., 20.0 for 20%)
const ivPercent = calculateImpliedVolatility(
  optionData.marketPrice,  // price
  spot,                     // spot
  optionData.strike,        // strike
  riskFreeRate,             // riskFreeRate
  dividendYield,            // dividendYield
  timeToExpiry,             // timeToExpiry
  optionData.optionType     // optionType
);

console.log(`Implied Volatility: ${ivPercent.toFixed(2)}%`);

// Then use that IV to re-calculate the Greeks
// Note: calculateGreeks expects volatility as a decimal (0.20 for 20%)
const greeks = calculateGreeks({
  spot,
  strike: optionData.strike,
  timeToExpiry,
  riskFreeRate,
  volatility: ivPercent / 100,  // Convert percentage to decimal
  optionType: optionData.optionType,
  dividendYield,
});

console.log(`Theoretical Price: $${greeks.price.toFixed(2)}`);
console.log(`Delta: ${greeks.delta.toFixed(4)}`);
console.log(`Gamma: ${greeks.gamma.toFixed(6)}`);
console.log(`Theta: ${greeks.theta.toFixed(4)} per day`);
console.log(`Vega: ${greeks.vega.toFixed(4)} per 1% vol`);
```


## Price an AAPL calendar at its front expiration

The short call expires in seven days. The long call has 23 days left at that horizon. FLOE prices both legs at the same hypothetical spot and returns the sampled extrema and break-even search domain.

```typescript
import { preparePnLPosition } from '@fullstackcraftllc/floe';
const now = Date.now(), day = 86400000;
const market = { asOfTimestamp: now, spot: 354, riskFreeRate: 0.04 };
const call = { type: 'option', optionType: 'call', strike: 355, impliedVolatility: 0.25 } as const;
const spread = preparePnLPosition({ symbol: 'AAPL', legs: [
  { ...call, quantity: -1, entryPrice: 4, expirationTimestamp: now + 7 * day },
  { ...call, quantity: 1, entryPrice: 9, expirationTimestamp: now + 30 * day },
] }, market);
const front = spread.calculateCurve({ evaluationTimestamp: spread.earliestExpiration! });
console.log(front.breakEvens, front.sampledStatistics);
const stress = spread.calculateEnvelope({ spots: [340, 350, 360, 370] },
  [-0.05, 0, 0.05].map(volatilityShift => ({ volatilityShift })));
console.log(stress.minPnL, stress.maxPnL);
```


## Interactive P&L chart in vanilla TypeScript

The full source of the vanilla TypeScript simulator on the [profit and loss example](../examples/profit-and-loss) page and in the [playground](../playground). It fetches the latest AAPL trade, builds illustrative positions around that price, and draws them as an area chart: green where the position makes money, red where it loses, with yellow dots at break-evens. Move the pointer over the chart, drag a finger across it, or focus it and use the arrow keys to get a vertical line and a small label window with the price, its change from the current price, and each curve's P&L at that point.

`chart.ts` has no framework code. It turns curves into SVG marks and works out the hover line and label. It also lays the chart out at its rendered width, so the text stays full size on a phone. The React version below reuses it unchanged.

Mount the simulator on any element (`index.ts`):

<!-- include-example mount.ts -->

`vanilla.ts` builds the controls and handles pointer and keyboard input:

<!-- include-example vanilla.ts -->

`chart.ts` draws the axes, shaded curve, lines, break-evens, hover line and label window:

<!-- include-example chart.ts -->

`model.ts` selects a strategy, applies the controls and formats the statistics. `strategies.ts` and `quote.ts` fetch the quote and build the positions. If the quote request fails, the example uses a stored closing price instead.

<details>
<summary>model.ts, strategies.ts and quote.ts</summary>

<!-- include-example model.ts -->

<!-- include-example strategies.ts -->

<!-- include-example quote.ts -->

</details>

## Interactive P&L chart in React

The same simulator as a React component. It shares `chart.ts`, `model.ts`, `strategies.ts` and `quote.ts` with the vanilla TypeScript version above. Only the rendering differs. `Plot` also works on its own: pass it any curves from `calculateCurve` and the current price.

Load the data, then render the simulator (`App.tsx`):

<!-- include-example App.tsx -->

`react.tsx` holds the `Plot`, `Stats` and `Simulator` components:

<!-- include-example react.tsx -->
