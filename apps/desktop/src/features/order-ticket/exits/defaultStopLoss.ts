import type { BrokerSymbol, OrderKind, QuoteSnapshot, RiskSide } from '../../../shared/bridge/types';
import { isPositiveFinite, parsePositiveNumber } from '../../../shared/finiteNumber';
import { priceDigitsFor, ticketPrice } from '../../../shared/format';
import { stopDistanceRule } from './stopDistance';

export function defaultStopLossPrice(
  entry: number,
  side: RiskSide,
  orderKind: OrderKind,
  instrument: BrokerSymbol | undefined,
  quote: QuoteSnapshot | undefined,
  range?: { min: number; max: number },
): string | undefined {
  if (!isPositiveFinite(entry)) {
    return undefined;
  }
  const rule = stopDistanceRule(instrument);
  const visible = range !== undefined && isPositiveFinite(range.max - range.min);
  const fallbackDistance = visible ? (range.max - range.min) * 0.25 : entry * 0.001;
  const minimum = rule ? rule.minimum : 0;
  const bid = parsePositiveNumber(quote?.bid);
  const ask = parsePositiveNumber(quote?.ask);
  const hasQuote = bid !== undefined && ask !== undefined;
  let reference = entry;
  if (orderKind === 'market' && hasQuote) {
    reference = side === 'buy' ? bid : ask;
  }
  const direction = side === 'buy' ? -1 : 1;
  const digits = priceDigitsFor(instrument, quote);
  const step = rule ? Math.max(rule.tick, rule.minimum * 0.25) : fallbackDistance * 0.25;
  let distance = rule ? rule.minimum + 2 * rule.tick : fallbackDistance;
  for (let attempt = 0; attempt < 5; attempt++) {
    let candidate = reference + direction * distance;
    if (visible) {
      const inset = rule ? rule.tick : Math.min(10 ** -digits, (range.max - range.min) * 0.1);
      candidate = side === 'buy' ? Math.min(candidate, range.max - inset) : Math.max(candidate, range.min + inset);
    }
    const stopLoss = ticketPrice(candidate, digits, rule?.tick);
    const actual = direction * (Number(stopLoss) - reference);
    if (isPositiveFinite(Number(stopLoss)) && actual > minimum) {
      if (visible && (Number(stopLoss) <= range.min || Number(stopLoss) >= range.max)) {
        return undefined;
      }
      return stopLoss;
    }
    distance += step;
  }
  return undefined;
}
