import type { OrderKind, RiskSide } from '../../../../shared/bridge/types';

export interface StagedOrderQuote {
  bid: number;
  ask: number;
}

interface SpreadRange {
  low: number;
  high: number;
}

function isPositiveFinite(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0;
}

function isTradableSide(side: RiskSide): side is 'buy' | 'sell' {
  return side === 'buy' || side === 'sell';
}

function resolveSpread(quote: StagedOrderQuote | undefined, currentPrice: number | undefined): SpreadRange | undefined {
  if (quote !== undefined && isPositiveFinite(quote.bid) && isPositiveFinite(quote.ask)) {
    return { low: Math.min(quote.bid, quote.ask), high: Math.max(quote.bid, quote.ask) };
  }
  if (isPositiveFinite(currentPrice)) {
    return { low: currentPrice, high: currentPrice };
  }
  return undefined;
}

export function resolveStagedDragOrderKind(
  price: number,
  side: RiskSide,
  quote: StagedOrderQuote | undefined,
  currentPrice?: number,
): OrderKind | undefined {
  if (!isPositiveFinite(price) || !isTradableSide(side)) {
    return undefined;
  }
  const spread = resolveSpread(quote, currentPrice);
  if (spread === undefined) {
    return undefined;
  }
  if (price >= spread.low && price <= spread.high) {
    return 'market';
  }
  const belowSpread = price < spread.low;
  if (side === 'buy') {
    return belowSpread ? 'limit' : 'stop';
  }
  return belowSpread ? 'stop' : 'limit';
}
