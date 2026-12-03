import { intrinsicValue } from '../blackscholes/price';
import { finite } from '../pnl/grid';
import { prepareValuation } from '../pnl/valuation';
import type { PnLMarketContext, PnLPosition } from '../pnl/types';
import type { OptionType } from '../types';

export interface MarginOptions {
  /** `margin` (default) applies Regulation T and Cboe margin-account rules. `cash` applies cash-account rules. */
  account?: 'margin' | 'cash';
  /** Options on a broad-based index, or on an ETF tracking one: 15% instead of 20% on uncovered shorts. */
  broadBasedIndex?: boolean;
  /** Leverage factor of a leveraged ETF or ETN underlying. Multiplies the uncovered-short percentages. */
  leverageFactor?: number;
  /** European-style, cash-settled index options may form spreads in a cash account. */
  exerciseStyle?: 'american' | 'european';
}

export type MarginRule =
  | 'longOption'
  | 'longOptionMarginable'
  | 'longStock'
  | 'shortStock'
  | 'coveredCall'
  | 'coveredPut'
  | 'uncoveredCall'
  | 'uncoveredPut'
  | 'uncoveredStraddle'
  | 'cashSecuredPut'
  | 'spread';

export interface MarginComponent {
  rule: MarginRule;
  /** Indices into `position.legs`. */
  legs: number[];
  amount: number;
}

export interface MarginRequirement {
  permitted: boolean;
  /** Why the position is not permitted in this account. */
  reason?: string;
  /** Initial margin requirement, or null when the position is not permitted. */
  initialRequirement: number | null;
  /** Proceeds from short sales at the entry prices. */
  shortProceeds: number;
  /** Proceeds that may be applied toward the requirement. Cash-secured put proceeds may not. */
  proceedsApplied: number;
  /** Initial requirement less applied proceeds, floored at zero: the cash the position calls for. */
  netRequirement: number | null;
  components: MarginComponent[];
}

interface Lot {
  leg: number;
  type: OptionType;
  long: boolean;
  strike: number;
  expiration: number;
  units: number;
  price: number;
}

interface Treatment {
  permitted: boolean;
  reason?: string;
  total: number;
  withheld: number;
  components: MarginComponent[];
}

function addMonths(timestamp: number, months: number) {
  const date = new Date(timestamp);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.getTime();
}

/** Greatest loss from netting intrinsic values at every exercise price present. Premiums do not enter. */
function maximumPotentialLoss(lots: Lot[]) {
  let worst = 0;
  for (const price of new Set(lots.map((l) => l.strike))) {
    let value = 0;
    for (const l of lots) value += (l.long ? 1 : -1) * l.units * intrinsicValue(price, l.strike, l.type);
    worst = Math.min(worst, value);
  }
  return -worst;
}

/**
 * Pair each short with a long of the same type that expires on or after it, latest-expiring short first.
 * Mutates the remaining units and returns the matched portions.
 */
function pair(shorts: Lot[], longs: Lot[]) {
  const matched: Lot[] = [];
  const order = [...shorts].sort((a, b) => b.expiration - a.expiration || a.strike - b.strike);
  for (const short of order) {
    while (short.units > 0) {
      let best: Lot | undefined;
      for (const long of longs) {
        if (long.type !== short.type || long.units <= 0 || long.expiration < short.expiration) continue;
        if (
          !best ||
          long.expiration < best.expiration ||
          (long.expiration === best.expiration &&
            Math.abs(long.strike - short.strike) < Math.abs(best.strike - short.strike))
        )
          best = long;
      }
      if (!best) break;
      const units = Math.min(short.units, best.units);
      matched.push({ ...short, units }, { ...best, units });
      short.units -= units;
      best.units -= units;
    }
  }
  return matched;
}

/**
 * Strategy-based initial margin for a position under Cboe Rule 10.3 and Regulation T: the exchange
 * minimums from the Cboe Margin Manual. Firms may require more. Option values are the legs' entry
 * prices and the underlying value is `market.spot`.
 *
 * Long stock covers short calls and short stock covers short puts. Other shorts are paired with longs of
 * the same type that expire on or after them, and each spread group needs the lesser of its shorts'
 * uncovered requirement or its maximum potential loss, plus its longs paid in full. The result is the
 * lower of that treatment and margining every leg separately. Account-level minimums are not included.
 *
 * @throws RangeError for invalid positions, markets or options
 */
export function calculateMarginRequirement(
  position: PnLPosition,
  market: PnLMarketContext,
  options: MarginOptions = {}
): MarginRequirement {
  const v = prepareValuation(position, market);
  const account = options.account ?? 'margin';
  if (account !== 'margin' && account !== 'cash') throw new RangeError('Invalid account');
  const style = options.exerciseStyle ?? 'american';
  if (style !== 'american' && style !== 'european') throw new RangeError('Invalid exercise style');
  const leverage = finite(options.leverageFactor ?? 1, 'leverage factor', Number.MIN_VALUE);
  const rate = (options.broadBasedIndex ? 0.15 : 0.2) * leverage,
    floor = 0.1 * leverage;
  const spot = v.market.spot;
  const nineMonths = addMonths(v.market.asOfTimestamp, 9);

  const lots: Lot[] = [];
  const stock: { leg: number; units: number; price: number }[] = [];
  let shortProceeds = 0;
  v.legs.forEach((leg, i) => {
    if (leg.type === 'stock') {
      stock.push({ leg: i, units: leg.quantity, price: leg.entryPrice });
      if (leg.quantity < 0) shortProceeds -= leg.quantity * leg.entryPrice;
      return;
    }
    const units = Math.abs(leg.quantity) * (leg.multiplier ?? 100);
    const long = leg.quantity > 0;
    lots.push({
      leg: i,
      type: leg.optionType,
      long,
      strike: leg.strike,
      expiration: leg.expirationTimestamp,
      units,
      price: leg.entryPrice,
    });
    if (!long) shortProceeds += units * leg.entryPrice;
  });
  const oneExpiration = new Set(lots.map((l) => l.expiration)).size <= 1;

  // Per unit of the underlying: 100% of proceeds plus 20% of the underlying value less any
  // out-of-the-money amount, with a minimum of 10% of the underlying (calls) or strike (puts).
  const uncovered = (l: Lot) =>
    l.price +
    Math.max(
      rate * spot - Math.max(0, l.type === 'call' ? l.strike - spot : spot - l.strike),
      floor * (l.type === 'call' ? spot : l.strike)
    );

  /** Uncovered shorts. A short call and short put need the greater requirement plus the other's proceeds. */
  function uncoveredShorts(shorts: Lot[], components?: MarginComponent[]) {
    const side = (type: OptionType) =>
      shorts
        .filter((l) => l.type === type && l.units > 0)
        .map((lot) => ({ lot, units: lot.units, need: uncovered(lot) }))
        .sort((a, b) => b.need - a.need);
    const calls = side('call'),
      puts = side('put');
    let total = 0;
    const add = (rule: MarginRule, legs: number[], amount: number) => {
      total += amount;
      components?.push({ rule, legs, amount });
    };
    let i = 0,
      j = 0;
    while (i < calls.length && j < puts.length) {
      const c = calls[i],
        p = puts[j];
      const units = Math.min(c.units, p.units);
      add(
        'uncoveredStraddle',
        [c.lot.leg, p.lot.leg],
        units * (c.need >= p.need ? c.need + p.lot.price : p.need + c.lot.price)
      );
      c.units -= units;
      p.units -= units;
      if (!c.units) i++;
      if (!p.units) j++;
    }
    for (; i < calls.length; i++) add('uncoveredCall', [calls[i].lot.leg], calls[i].units * calls[i].need);
    for (; j < puts.length; j++) add('uncoveredPut', [puts[j].lot.leg], puts[j].units * puts[j].need);
    return total;
  }

  function assess(spreads: boolean): Treatment {
    const components: MarginComponent[] = [];
    let total = 0,
      withheld = 0;
    const add = (rule: MarginRule, legs: number[], amount: number) => {
      components.push({ rule, legs, amount });
      total += amount;
    };
    const refuse = (reason: string): Treatment => ({ permitted: false, reason, total: 0, withheld: 0, components: [] });

    let callCover = 0,
      putCover = 0;
    for (const s of stock) {
      if (s.units > 0) {
        add('longStock', [s.leg], s.units * s.price * (account === 'cash' ? 1 : 0.5));
        callCover += s.units;
      } else {
        if (account === 'cash') return refuse('Short stock is not permitted in a cash account');
        add('shortStock', [s.leg], -s.units * s.price * 1.5);
        putCover -= s.units;
      }
    }
    const shorts = lots.filter((l) => !l.long).map((l) => ({ ...l }));
    const longs = lots.filter((l) => l.long).map((l) => ({ ...l }));
    shorts.sort((a, b) => uncovered(b) - uncovered(a));
    for (const lot of shorts) {
      const call = lot.type === 'call';
      const units = Math.min(call ? callCover : putCover, lot.units);
      if (!(units > 0)) continue;
      const cover = stock.filter((s) => (call ? s.units > 0 : s.units < 0)).map((s) => s.leg);
      add(call ? 'coveredCall' : 'coveredPut', [...cover, lot.leg], 0);
      lot.units -= units;
      if (call) callCover -= units;
      else putCover -= units;
    }

    if (spreads && (account === 'margin' || (style === 'european' && oneExpiration))) {
      const group = pair(
        shorts.filter((l) => l.units > 0),
        longs
      );
      if (group.length) {
        const loss = maximumPotentialLoss(group);
        const shortSide = group.filter((l) => !l.long);
        add(
          'spread',
          Array.from(new Set(group.map((l) => l.leg))).sort((a, b) => a - b),
          account === 'margin' ? Math.min(uncoveredShorts(shortSide.map((l) => ({ ...l }))), loss) : loss
        );
        for (const l of group) if (l.long) add('longOption', [l.leg], l.units * l.price);
      }
    }

    const rest = shorts.filter((l) => l.units > 0);
    if (account === 'cash') {
      for (const l of rest) {
        if (l.type === 'call') return refuse('Uncovered calls are not permitted in a cash account');
        add('cashSecuredPut', [l.leg], l.units * l.strike);
        withheld += l.units * l.price;
      }
    } else total += uncoveredShorts(rest, components);

    for (const l of longs) {
      if (!(l.units > 0)) continue;
      const marginable = account === 'margin' && l.expiration > nineMonths;
      add(marginable ? 'longOptionMarginable' : 'longOption', [l.leg], l.units * l.price * (marginable ? 0.75 : 1));
    }
    return { permitted: true, total, withheld, components };
  }

  const treatments = [assess(true), assess(false)];
  const allowed = treatments.filter((t) => t.permitted);
  if (!allowed.length)
    return {
      permitted: false,
      reason: treatments[treatments.length - 1].reason,
      initialRequirement: null,
      shortProceeds,
      proceedsApplied: 0,
      netRequirement: null,
      components: [],
    };
  const best = allowed.reduce((a, b) => (b.total < a.total ? b : a));
  const proceedsApplied = shortProceeds - best.withheld;
  return {
    permitted: true,
    initialRequirement: best.total,
    shortProceeds,
    proceedsApplied,
    netRequirement: Math.max(0, best.total - proceedsApplied),
    components: best.components,
  };
}
