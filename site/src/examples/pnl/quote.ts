/**
 * Latest trade for a US ticker from the Finnhub quote proxy that vannacharm.com runs. The proxy
 * caches each symbol for 60 seconds and allows requests from any origin.
 */
export interface Quote {
  symbol: string;
  price: number;
  /** Time of the last trade in Unix milliseconds. */
  timestamp: number;
  /** False when the price is a stored fallback rather than a fresh quote. */
  live: boolean;
}

export const QUOTE_ENDPOINT = 'https://vannacharm.com/.netlify/functions/finnhubQuote';

/** Rejects on network errors, timeouts, HTTP errors and unknown symbols. */
export async function fetchQuote(symbol: string, timeoutMs = 5000): Promise<Quote> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${QUOTE_ENDPOINT}?symbol=${encodeURIComponent(symbol)}`, {
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Quote request failed with HTTP ${response.status}`);
    // Finnhub fields: c is the last price and t the Unix time in seconds. Unknown symbols return c = 0.
    const quote = (await response.json()) as { c: number; t: number };
    if (!(quote.c > 0)) throw new Error(`No quote for ${symbol}`);
    return { symbol, price: quote.c, timestamp: quote.t > 0 ? quote.t * 1000 : Date.now(), live: true };
  } finally {
    clearTimeout(timer);
  }
}
