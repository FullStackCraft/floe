import { blackScholes, MILLISECONDS_PER_DAY } from './floe';
import type { OptionType, PnLMarketContext, PnLOptionLeg, PnLPosition, PnLLeg } from './floe';
import { fetchQuote } from './quote';
import type { Quote } from './quote';

export const DAY = MILLISECONDS_PER_DAY;

/** Used when the live quote is unavailable: the AAPL close on November 30, 2026 (Apple Investor Relations). */
export const fallbackQuote: Quote = { symbol: 'AAPL', price: 354, timestamp: Date.UTC(2026, 10, 30, 21), live: false };

// Illustrative, not observed, implied volatilities in percent for 17 strikes centered on the
// at-the-money strike. A downside skew that flattens as maturity grows.
const smiles: Record<number, number[]> = {
  7: [30.7, 29.7, 28.8, 28, 27.2, 26.6, 26, 25.5, 25, 24.6, 24.3, 24, 23.8, 23.7, 23.6, 23.5, 23.5],
  30: [30.9, 30.3, 29.6, 29.1, 28.6, 28.1, 27.7, 27.3, 27, 26.7, 26.5, 26.2, 26.1, 25.9, 25.8, 25.7, 25.7],
  540: [29.8, 29.5, 29.3, 29, 28.8, 28.6, 28.4, 28.2, 28, 27.8, 27.7, 27.5, 27.4, 27.3, 27.2, 27.1, 27],
};

/**
 * One internally consistent AAPL dataset around `spot`. Every leg takes its IV from the same surface
 * the market context carries, and FLOE prices its entry premium at that IV. Premiums are illustrative.
 */
export function exampleData(asOfTimestamp: number, spot: number) {
  const riskFreeRate = 0.04,
    dividendYield = 0.004;
  // Strike spacing of at least 1.2% of spot, so $5 for AAPL near $350. Offsets below count strikes.
  const step = [1, 2.5, 5, 10, 25].find((s) => s >= spot * 0.012) ?? 50;
  const atm = Math.round(spot / step) * step;
  const strikes = smiles[7].map((_, i) => atm + (i - 8) * step);
  const market: PnLMarketContext = {
    spot,
    asOfTimestamp,
    riskFreeRate,
    dividendYield,
    ivSurfaces: Object.entries(smiles).flatMap(([days, ivs]) =>
      (['call', 'put'] as const).map((putCall) => ({
        putCall,
        expirationDate: asOfTimestamp + Number(days) * DAY,
        strikes,
        rawIVs: ivs,
        smoothedIVs: ivs,
      }))
    ),
  };
  function option(optionType: OptionType, quantity: number, offset = 0, days = 7): PnLOptionLeg {
    const strike = atm + offset * step;
    const impliedVolatility = smiles[days][offset + 8] / 100;
    const entryPrice = blackScholes({
      spot,
      strike,
      optionType,
      timeToExpiry: days / 365,
      volatility: impliedVolatility,
      riskFreeRate,
      dividendYield,
    });
    return {
      type: 'option',
      optionType,
      quantity,
      strike,
      expirationTimestamp: asOfTimestamp + days * DAY,
      impliedVolatility,
      entryPrice,
    };
  }
  const c = (q: number, k = 0, d = 7) => option('call', q, k, d);
  const p = (q: number, k = 0, d = 7) => option('put', q, k, d);
  const stock: PnLLeg = { type: 'stock', quantity: 100, entryPrice: spot };
  const make = (
    id: string,
    name: string,
    ...legs: PnLLeg[]
  ): { name: string; position: PnLPosition & { id: string } } => ({
    name,
    position: { id, symbol: 'AAPL', legs },
  });
  const strategies = [
    make('CC', 'Covered call', stock, c(-1, 1)),
    make('CSP', 'Cash-secured put', p(-1, -1)),
    make('LC', 'Long call', c(1)),
    make('LP', 'Long put', p(1)),
    make('CDS', 'Call debit spread', c(1, -1), c(-1, 1)),
    make('CCS', 'Call credit spread', c(-1, -1), c(1, 1)),
    make('PDS', 'Put debit spread', p(1, 1), p(-1, -1)),
    make('PCS', 'Put credit spread', p(-1, 1), p(1, -1)),
    make('LSTRAD', 'Long straddle', c(1), p(1)),
    make('LSTRANGLE', 'Long strangle', p(1, -2), c(1, 2)),
    make('LCCS', 'Long call calendar', c(-1), c(1, 0, 30)),
    make('LPCS', 'Long put calendar', p(-1), p(1, 0, 30)),
    make('SCCS', 'Short call calendar', c(1), c(-1, 0, 30)),
    make('SPCS', 'Short put calendar', p(1), p(-1, 0, 30)),
    make('LEAPS', 'Call LEAPS', c(1, -4, 540)),
    make('PLEAPS', 'Put LEAPS', p(1, 4, 540)),
    make('IC', 'Iron condor', p(1, -4), p(-1, -2), c(-1, 2), c(1, 4)),
    make('BF', 'Call butterfly', c(1, -2), c(-2), c(1, 2)),
  ];
  return { market, strategies };
}

/** Fetch AAPL's latest trade and build the dataset around it, timestamped when the quote arrives. */
export async function loadExampleData() {
  const quote = await fetchQuote('AAPL').catch((error: unknown) => {
    console.warn('Live AAPL quote unavailable, using the November 30, 2026 close.', error);
    return fallbackQuote;
  });
  return { quote, ...exampleData(Date.now(), quote.price) };
}
export type Dataset = Awaited<ReturnType<typeof loadExampleData>>;
