---
title: Trade Metrics & Margin
description: Calculate lognormal finishing probabilities, probability of profit, expected value, Kelly sizing, annualized returns, and Cboe / Reg T strategy-based margin requirements.
order: 9
---

FLOE pairs its P&L engine with closed-form and numerical trade metrics plus strategy-based initial margin under Regulation T and Cboe Rule 10.3. Below are standalone examples touching each new function (all runnable in the [playground](../playground)), followed at the bottom of the page by an interactive live explorer across all 18 AAPL strategies.

## Lognormal Finishing Probabilities & Sizing Primitives

Use `probabilityOfFinishingAbove`, `probabilityOfFinishingBelow`, and `probabilityOfFinishingBetween` directly when evaluating price targets or strike bands without constructing a position, and `rewardToRiskRatio`, `kellyFraction`, and `annualizedReturn` for standalone sizing and return normalization:

```typescript
import {
  annualizedReturn,
  kellyFraction,
  probabilityOfFinishingAbove,
  probabilityOfFinishingBelow,
  probabilityOfFinishingBetween,
  rewardToRiskRatio,
} from "@fullstackcraftllc/floe";

const lognormalParams = {
  spot: 354,
  volatility: 0.25,
  timeToExpiry: 30 / 365,
  riskFreeRate: 0.04,
  dividendYield: 0.004,
};

// Risk-neutral finishing probabilities (pass `drift` for a real-world growth assumption)
const pBelow340 = probabilityOfFinishingBelow(340, lognormalParams);
const pBand     = probabilityOfFinishingBetween(340, 370, lognormalParams);
const pAbove370 = probabilityOfFinishingAbove(370, lognormalParams);
console.log({ pBelow340, pBand, pAbove370 });

// Standalone sizing and return primitives
const rr       = rewardToRiskRatio(160, 340);                         // 0.4706
const kelly    = kellyFraction(0.72, rr);                             // +0.125 (12.5% of capital)
const simple   = annualizedReturn(160 / 340, 30);                     // simple 365/30 scaling
const compound = annualizedReturn(160 / 340, 30, { compounding: "compound" });
console.log({ rr, kelly, simple, compound });
```

## Position-Level Trade Metrics (`calculatePositionMetrics`)

`calculatePositionMetrics` evaluates probability of profit, expected value, conditional average win and loss, Kelly fraction, reward-to-risk, break-evens, profit regions, and Greeks at a strategy's earliest expiration (`method: 'analytic'` when all options share one expiration, or `method: 'numerical'` for calendars and diagonals):

<!-- include-example metrics.ts -->

## Strategy-Based Margin (`calculateMarginRequirement`)

`calculateMarginRequirement` pairs covered stock, spreads, straddles, uncovered shorts, cash-secured puts, and marginable LEAPS (>9 months at 75%) under both `'margin'` (Reg T / Cboe Rule 10.3) and `'cash'` account rules, taking the lower of paired strategy margin and leg-by-leg margin:

<!-- include-example margin.ts -->
