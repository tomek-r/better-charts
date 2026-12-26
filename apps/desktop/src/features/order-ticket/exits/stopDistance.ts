import type { BrokerSymbol, OrderKind, QuoteSnapshot, RiskSide } from '../../../shared/bridge/types';
import { parsePositiveNumber } from '../../../shared/finiteNumber';
import { withMinusSign } from '../../../shared/format';
import { isLimitPriceValid, orderEntryPrice } from '../pricing/orderEntryPrice';

/** Ticks of margin the EA/Rust preflight requires beyond the broker's stops level. */
export const STOP_DISTANCE_MIN_TICKS = 20;

/**
 * Check/submit guard that mirrors the EA/Rust preflight: the required distance is the shared
 * stopDistanceRule minimum, rendered in points (price / pointSize). Market levels are measured from live
 * quote sides (BUY: SL vs bid, TP vs ask; SELL mirrored). Pending levels use their executable entry
 * reference, and stop_limit uses its resting limit price rather than its trigger. A distance at or below the
 * minimum violates the EA's strict "distance > min" requirement; unknown/invalid instrument sizes disable the
 * guard.
 */
export type StopDistanceGuard = {
  slTooClose: boolean;
  tpTooClose: boolean;
  reason?: string;
};

type StopDistanceRule = { point: number; tick: number; minimum: number };

/**
 * The broker's stop-distance rule in price units: the wider of the broker's stops level in points and
 * STOP_DISTANCE_MIN_TICKS ticks, with the sizes needed to measure a level and to report it in points.
 * Undefined without an instrument or when either of its sizes is unusable.
 */
export function stopDistanceRule(instrument: BrokerSymbol | undefined): StopDistanceRule | undefined {
  if (!instrument) {
    return undefined;
  }
  const point = parsePositiveNumber(instrument.pointSize);
  const tick = parsePositiveNumber(instrument.tickSize);
  if (point === undefined || tick === undefined) {
    return undefined;
  }
  return { point, tick, minimum: Math.max(instrument.stopsLevel * point, STOP_DISTANCE_MIN_TICKS * tick) };
}

/** The quote side each level is measured from: a BUY closes at the bid and opens at the ask, a SELL mirrored. */
function quoteReferences(buy: boolean, bid: number, ask: number) {
  return buy ? { slReference: bid, tpReference: ask } : { slReference: ask, tpReference: bid };
}

export function stopDistanceGuard(
  instrument: BrokerSymbol | undefined,
  side: RiskSide,
  entry: string,
  stopLoss: string | undefined,
  takeProfit: string | undefined,
  quote: QuoteSnapshot | undefined,
  orderKind: OrderKind,
  limitPrice: string,
): StopDistanceGuard | undefined {
  const rule = stopDistanceRule(instrument);
  if (!rule) {
    return undefined;
  }
  const buy = side === 'buy';
  // NaN for a missing level: no comparison holds, so it is never too close.
  const stopValue = parsePositiveNumber(stopLoss) ?? NaN;
  const takeValue = parsePositiveNumber(takeProfit) ?? NaN;
  const bid = parsePositiveNumber(quote?.bid);
  const ask = parsePositiveNumber(quote?.ask);
  if (parsePositiveNumber(entry) === undefined || !isLimitPriceValid(orderKind, limitPrice)) {
    return { slTooClose: false, tpTooClose: false, reason: undefined };
  }
  const reference = Number(orderEntryPrice(orderKind, entry, limitPrice));
  const useQuote = orderKind === 'market' && bid !== undefined && ask !== undefined;
  const { slReference, tpReference } = useQuote
    ? quoteReferences(buy, bid, ask)
    : { slReference: reference, tpReference: reference };
  const measure = (referencePrice: number, level: number, levelAbove: boolean) => {
    const distance = levelAbove ? level - referencePrice : referencePrice - level;
    // Decimal prices such as 98.20 - 98 can land a few ULPs above 0.20.
    // Keep the strict `distance > minimum` contract stable at that boundary.
    const tolerance = Number.EPSILON * 4 * Math.max(referencePrice, level, 1);
    return { distance, tooClose: distance <= rule.minimum + tolerance };
  };
  const stop = measure(slReference, stopValue, !buy);
  const take = measure(tpReference, takeValue, buy);
  const points = (distance: number) => Math.round(distance / rule.point);
  const minimumPoints = Math.round(rule.minimum / rule.point);
  // A too-close stop blocks without wording; the SL band keeps drafts out of it.
  // A take profit on the wrong side measures a negative distance, and this message is display text.
  const reason =
    !stop.tooClose && take.tooClose
      ? `take_profit too close: distance ${withMinusSign(String(points(take.distance)))} pts, required >= ` +
        `${minimumPoints} pts (${STOP_DISTANCE_MIN_TICKS} ticks margin)`
      : undefined;
  return { slTooClose: stop.tooClose, tpTooClose: take.tooClose, reason };
}
