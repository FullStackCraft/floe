---
title: Getting Started
description: Install floe and start calculating options analytics in minutes.
order: 1
---

## Installation

Install floe via npm:

```bash
npm install @fullstackcraftllc/floe
```

## Quick Start

Import the functions you need and start calculating:

```typescript
import { blackScholes, calculateGreeks } from "@fullstackcraftllc/floe";

// Calculate option price
const price = blackScholes({
  spot: 100,
  strike: 105,
  timeToExpiry: 0.25,
  riskFreeRate: 0.05,
  volatility: 0.20,
  optionType: "call"
});

console.log(`Option Price: $${price.toFixed(2)}`);

// Calculate all Greeks at once
const greeks = calculateGreeks({
  spot: 100,
  strike: 105,
  timeToExpiry: 0.25,
  riskFreeRate: 0.05,
  volatility: 0.20,
  optionType: "call"
});

console.log(`Delta: ${greeks.delta.toFixed(4)}`);
console.log(`Gamma: ${greeks.gamma.toFixed(6)}`);
console.log(`Theta: ${greeks.theta.toFixed(4)} per day`);
console.log(`Vega: ${greeks.vega.toFixed(4)} per 1% vol`);
```

## Core Concepts

floe provides these main categories of functions:

1. **Pricing** - Black-Scholes-Merton option pricing with dividend adjustments
2. **Greeks** - Complete suite of first, second, and third-order Greeks via `calculateGreeks()`
3. **Implied Volatility** - Calculate IV from market prices via `calculateImpliedVolatility()`
4. **IV Surfaces** - Build smoothed volatility surfaces across strikes and expirations
5. **Dealer Exposures** - Gamma, vanna, and charm exposure calculations
6. **Implied PDF** - Risk-neutral probability density function from option prices
7. **Real-Time Data** - Broker-agnostic streaming of normalized options data via `FloeClient`
8. **Vol Response** - Expanding-window regression to classify whether IV is bid or offered relative to the price path via `computeVolResponseZScore()`
9. **P&L, Trade Metrics & Margin** - Multi-leg scenario payoffs, probability of profit, expected value, Kelly sizing, and Reg T / Cboe strategy-based margin

All functions use structured parameter objects for clarity and full TypeScript type safety.

## Next Steps

- Read the [API Reference](/documentation/api-reference) for complete function documentation
- Check out [Examples](/examples) for real-world usage patterns

## Calculate an expiration payoff

Supply entry premiums per unit, contract counts and one reference timestamp. This illustrative AAPL trade uses a $3 entry premium and the default 100-share multiplier.

```typescript
import { calculatePnLCurve } from '@fullstackcraftllc/floe';

const now = Date.now();
const expirationTimestamp = now + 7 * 86400000;
const curve = calculatePnLCurve({
  symbol: 'AAPL',
  legs: [{ type: 'option', optionType: 'call', strike: 355, expirationTimestamp, quantity: 1, entryPrice: 3 }],
}, { spot: 354, asOfTimestamp: now, riskFreeRate: 0.04 }, { evaluationTimestamp: expirationTimestamp });

console.log(curve.breakEvens?.prices); // [358]
console.log(curve.expirationStatistics?.maxLoss); // { kind: 'finite', amount: 300 }
```

Explore all strategies, volatility models and simulator controls in [Profit & Loss Analysis](../examples/profit-and-loss), and probability of profit, expected value, Kelly sizing and Reg T margin in [Trade Metrics & Margin](../examples/trade-metrics-and-margin).

## Overlay a terminal price curve

Use the payoff above as the source of coordinates. P&L adds strikes and other significant prices to its grid, so passing its final spots keeps every point aligned.

```typescript
import { calculatePriceCurve } from '@fullstackcraftllc/floe';

const price = calculatePriceCurve(
  { spot: 354, asOfTimestamp: now, riskFreeRate: 0.04 },
  { evaluationTimestamp: expirationTimestamp, volatility: 0.25,
    spots: curve.points.map(p => p.spot) }
);
console.log(price.expectedMoves.oneSigma, price.coveredProbability);
```

Plot density on a second vertical axis. Try the [Price Curves example](../examples/price-curves) to compare all three models.
