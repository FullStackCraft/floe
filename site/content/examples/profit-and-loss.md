---
title: Profit & Loss Analysis
description: Calculate expiration payoffs, theoretical P&L curves, break-even prices, volatility scenarios, and multidimensional P&L surfaces for single-leg and multi-leg options strategies.
order: 8
---

Expiration dates are generated dynamically: 7 days for standard contracts, 30 days for calendar back legs, and 540 days for LEAPS. All P&L values, break-evens, and statistics are calculated directly in-browser by `floe`.

Select a strategy and explore its legs, expiration payoff (front-leg expiration for calendars), current theoretical P&L, and sensitivity to a +/-25 percentage-point shift in implied volatility.

Green and red shading indicate profit and loss, the dashed line marks the current AAPL price, and yellow dots indicate break-evens. Inspect any chart using your mouse, touchscreen, or keyboard arrow keys.

Expand the sections below to explore time decay, volatility smile dynamics, stress envelopes, heatmaps, and all 18 strategies. Both simulator implementations are available in the [playground](../playground), with complete source code in the [recipes](../documentation/recipes). For probability of profit, expected value, Kelly sizing, and Reg T margin on these same strategies, see [Trade Metrics & Margin](./trade-metrics-and-margin).
