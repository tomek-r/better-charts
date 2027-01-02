import type { BridgeState, WatchQuote } from '../../shared/bridge/types';
import {
  isStaleMarketQuote,
  marketStatusLabel,
  marketStatusOf,
  type MarketStatus,
} from '../chart/engine/legend/marketStatus';

/** The market dot of one listed symbol: its status and the label that names it. */
export interface WatchedMarket {
  readonly status: MarketStatus;
  readonly label: string;
}

/** What decides one listed symbol's dot: its quote, the transport state, the broker clock and whether it is offered. */
export interface WatchedMarketInput {
  readonly quote: WatchQuote | undefined;
  readonly bridgeState: BridgeState;
  readonly serverTimeMs: number | undefined;
  readonly isUnavailable: boolean;
}

/** What the dot says of a symbol this broker does not offer. */
const UNAVAILABLE_LABEL = 'Not offered by this broker';

/** The session facts a quote tells, with the broker clock when it is known. */
function quoteSession(quote: WatchQuote, serverTimeMs: number | undefined) {
  return { symbol: quote.symbol, isOpen: quote.isOpen, serverTimeMs };
}

/**
 * The market dot of one listed symbol, decided by the chart legend's own rules so the watchlist and the
 * chart agree on an open, closed or stale market. A missing quote, an unknown broker clock and a symbol the
 * broker does not offer never invent a session to read.
 */
export function watchedMarket({ quote, bridgeState, serverTimeMs, isUnavailable }: WatchedMarketInput): WatchedMarket {
  if (isUnavailable) {
    return { status: 'unknown', label: UNAVAILABLE_LABEL };
  }
  const session = quote === undefined ? undefined : quoteSession(quote, serverTimeMs);
  const lastQuoteMs = quote?.timeMs ?? undefined;
  const status = marketStatusOf({ bridgeState, session, shownSymbol: quote?.symbol, lastQuoteMs });
  const staleQuote = isStaleMarketQuote(session, lastQuoteMs);
  return { status, label: marketStatusLabel({ status, bridgeState, staleQuote }) };
}
