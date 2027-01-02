import type { BridgeState, BridgeStatus, MarketSessionStatus } from '../../../../shared/bridge/types';

/** Whether the market of the symbol on screen is open, as far as the bridge can tell. */
export type MarketStatus = 'open' | 'closed' | 'unknown';

/** How far behind the broker clock a quote may be before an open schedule displays as closed. */
export const STALE_MARKET_QUOTE_MS = 30 * 60_000;

/**
 * What the market status and its staleness read of a broker session: `isOpen` is the one field both need,
 * the symbol and the broker clock stay optional, and `serverTimeMs` being undefined means the clock is
 * unknown, when no quote can be stale. Other report fields stay allowed but never decide the status.
 */
type SessionFacts = Pick<MarketSessionStatus, 'isOpen'> & Partial<MarketSessionStatus>;

/** What the decision reads: the transport state, the EA's latest report, the symbol on screen and its latest quote time. */
interface MarketStatusInput {
  bridgeState: BridgeState;
  /** The EA's report for its own active symbol; absent until a heartbeat carries one. */
  session: SessionFacts | undefined;
  /** The symbol the chart shows, absent until it has one; only a report naming it describes it. */
  shownSymbol: string | undefined;
  /** Latest quote timestamp in broker server ms for `shownSymbol`, when known. */
  lastQuoteMs?: number | undefined;
}

interface MarketStatusLabelInput {
  status: MarketStatus;
  bridgeState: BridgeState;
  staleQuote?: boolean;
}

/** A connected bridge that has not reported the shown symbol yet. */
export const NO_MARKET_SESSION_LABEL = 'Market status unknown';

const STALE_QUOTE_CLOSED_LABEL = 'Market closed (no recent quotes)';

const SESSION_LABELS: Record<'open' | 'closed', string> = {
  open: 'Market open',
  closed: 'Market closed',
};

const UNKNOWN_LABELS: Record<BridgeState, string> = {
  connected: NO_MARKET_SESSION_LABEL,
  disconnected: 'Market status unknown: MT5 disconnected',
  connecting: 'Market status unknown: MT5 connecting',
  protocol_error: 'Market status unknown: MT5 connection error',
};

/**
 * The session that describes `symbol`, which is the one the dot reports. The EA reports one session per
 * followed symbol, so the shown symbol's own entry describes it; an older backend reports only its active
 * symbol, and that one report is the fallback.
 */
export function sessionOfSymbol(
  status: Pick<BridgeStatus, 'marketSession' | 'marketSessions'>,
  symbol: string | undefined,
): MarketSessionStatus | undefined {
  const sessions = status.marketSessions ?? [];
  return sessions.find((session) => session.symbol === symbol) ?? status.marketSession;
}

/**
 * True when the broker schedule says open but the symbol's latest quote is at least
 * `STALE_MARKET_QUOTE_MS` behind `session.serverTimeMs` (e.g. bank holidays where MT5's weekly
 * schedule still reports open and `SYMBOL_TRADE_MODE` remains enabled).
 */
export function isStaleMarketQuote(session: SessionFacts | undefined, lastQuoteMs: number | undefined): boolean {
  const serverTimeMs = session?.serverTimeMs;
  if (
    !session?.isOpen ||
    lastQuoteMs === undefined ||
    !Number.isFinite(lastQuoteMs) ||
    lastQuoteMs <= 0 ||
    serverTimeMs === undefined ||
    !Number.isFinite(serverTimeMs) ||
    serverTimeMs <= 0
  ) {
    return false;
  }
  return serverTimeMs - lastQuoteMs >= STALE_MARKET_QUOTE_MS;
}

/**
 * The market status of the symbol on screen. The EA reports the session of its own active
 * symbol, so a report left over from the symbol the user just switched away from says nothing
 * about this one.
 */
export function marketStatusOf({ bridgeState, session, shownSymbol, lastQuoteMs }: MarketStatusInput): MarketStatus {
  if (bridgeState !== 'connected' || !session || session.symbol !== shownSymbol) {
    return 'unknown';
  }
  return !session.isOpen || isStaleMarketQuote(session, lastQuoteMs) ? 'closed' : 'open';
}

/** The open market's own symbol and server time while `status` is open, which the countdown counts from. */
export function openMarketClockOf(
  status: MarketStatus,
  session: MarketSessionStatus | undefined,
): { symbol: string; timeMs: number } | undefined {
  if (status !== 'open' || session === undefined) {
    return undefined;
  }
  return { symbol: session.symbol, timeMs: session.serverTimeMs };
}

/** The dot's tooltip and screen-reader label: open, closed, or why the status is unknown. */
export function marketStatusLabel({ status, bridgeState, staleQuote }: MarketStatusLabelInput): string {
  if (status === 'closed' && staleQuote) {
    return STALE_QUOTE_CLOSED_LABEL;
  }
  if (status !== 'unknown') {
    return SESSION_LABELS[status];
  }
  return UNKNOWN_LABELS[bridgeState];
}
