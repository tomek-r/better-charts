import type { AccountSnapshot, BridgeStatus, MarketSnapshot, QuoteSnapshot } from '../../shared/bridge/types';
import { HistoryViewportMode } from '../chart/engine/bars/historyViewportMode';
import type { Mt5DataAdapter } from '../chart/engine/bars/mt5DataAdapter';
import {
  normalizeAccount,
  normalizePortfolio,
  normalizeQuote,
  normalizeSnapshot,
  validCandlesOf,
} from './bridgePayloadNormalizers';
import type { SharedBridgeStores } from './bridgeSessionStores';
import type { fetchSharedBridgeState } from './fetchInitialBridgeState';
import type { LastChartSelection } from './lastChartSelection/lastChartSelection';
import type { SavedWindowRestoreState } from './lastChartSelection/savedWindowRestore';
import { applyAcceptedSnapshot } from './market/applyAcceptedSnapshot';
import type { BridgeEffectRun, BridgeMarketResources } from './market/bridgeMarketRuntime';
import type { SharedBridgeRun } from './sharedBridgeHandlers';
import type { BridgeSessionState } from './bridgeSession';

type ChartStateSession = Pick<
  BridgeSessionState,
  | 'setSnapshot'
  | 'setQuote'
  | 'setLatestCandle'
  | 'setChartError'
  | 'setSavedBarsShown'
  | 'dataKeyRef'
  | 'currentSymbol'
  | 'currentTimeframe'
  | 'mt5TimeframeRef'
  | 'latestCandleRef'
>;

type SharedBridgeState = Awaited<ReturnType<typeof fetchSharedBridgeState>>;

/** The chart's market and quote, shown against the shared status and account the caller read. */
interface ChartBridgeState {
  market: MarketSnapshot;
  quote: QuoteSnapshot | null;
  status: BridgeStatus;
  account: AccountSnapshot | undefined;
}

interface SharedStateDependencies {
  run: SharedBridgeRun;
  stores: SharedBridgeStores;
  rememberBridgeIdentity: (status: BridgeStatus) => void;
}

interface ChartStateDependencies {
  run: BridgeEffectRun;
  session: ChartStateSession;
  resources: BridgeMarketResources;
  restoreState: SavedWindowRestoreState;
  rememberBridgeIdentity: (status: BridgeStatus) => void;
}

/** Puts what the bridge already held at startup into the stores every chart shares. */
export function applySharedBridgeState(
  { run, stores, rememberBridgeIdentity }: SharedStateDependencies,
  initial: SharedBridgeState,
): void {
  const { status: bridge, account: initialAccount, portfolio: initialPortfolio } = initial;
  const { setStatus } = stores.connection.setters;
  const { setAccount } = stores.account.setters;
  const { setPortfolio } = stores.portfolio.setters;

  setStatus(bridge);
  run.bridgeState = bridge.state;
  rememberBridgeIdentity(bridge);
  if (initialAccount) {
    setAccount(normalizeAccount(initialAccount));
  }
  if (initialPortfolio) {
    setPortfolio(normalizePortfolio(initialPortfolio));
  }
}

/**
 * Puts the chart's share of what the bridge held at startup on screen, in the order its listeners later
 * rely on. Returns the window now shown and the account, which decide whether the saved window is reopened.
 */
export function applyChartBridgeState(
  { run, session, resources, restoreState, rememberBridgeIdentity }: ChartStateDependencies,
  adapter: Mt5DataAdapter | null,
  { market, quote: initialQuote, status: bridge, account }: ChartBridgeState,
): { shownWindow: LastChartSelection | undefined; account: AccountSnapshot | undefined } {
  adapter?.setHistoryReaderBound(bridge.historyReaderConnected !== false);
  // The chart keeps its own view of the session, so it starts from the shared status it has not heard yet.
  run.bridgeState = bridge.state;
  rememberBridgeIdentity(bridge);
  if (bridge.state !== 'connected') {
    adapter?.resetRequests();
  }
  const initialMarket = normalizeSnapshot(market);
  const accepted = { ...initialMarket, candles: validCandlesOf(initialMarket.candles) };
  if (run.bridgeState === 'connected' && accepted.symbol && accepted.timeframe) {
    applyAcceptedSnapshot({ chart: resources.chart, adapter, session }, accepted, {
      receivedCandleCount: initialMarket.candles.length,
      viewportMode: HistoryViewportMode.Reset,
    });
  }
  session.setSnapshot(accepted);
  if (initialQuote) {
    const nextQuote = normalizeQuote(initialQuote);
    if (!initialMarket.symbol || nextQuote.symbol === initialMarket.symbol) {
      session.setQuote(nextQuote);
    }
  }
  restoreState.supportedTimeframes = bridge.supportedTimeframes;
  if (run.bridgeState === 'connected' && account) {
    restoreState.connectedAccount = account;
  }
  const shownWindow =
    accepted.symbol && accepted.timeframe ? { symbol: accepted.symbol, timeframe: accepted.timeframe } : undefined;
  return { shownWindow, account };
}
