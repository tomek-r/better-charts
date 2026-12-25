import type {
  AccountSnapshot,
  BridgeStatus,
  BrokerSymbol,
  Candle,
  HistoryUnavailable,
  MarketSnapshot,
  PortfolioSnapshot,
  QuoteSnapshot,
} from '../../shared/bridge/types';
import { createFieldStore } from '../../shared/store/fieldStore';
import type { LastChartSelection } from './lastChartSelection/lastChartSelection';

interface BridgeConnectionStoreState {
  status: BridgeStatus;
  tauriAvailable: boolean;
}

interface BridgeMarketStoreState {
  snapshot: MarketSnapshot;
  latestCandle: Candle | undefined;
  instrument: BrokerSymbol | undefined;
  lastSymbolSelection: BrokerSymbol | undefined;
  loadingTimeframe: string | undefined;
  symbolLoading: boolean;
  /** A pick or restore whose bars a tick interval reads from raw ticks: the chart waits until they land. */
  tickPickPending: boolean;
  /**
   * The loaded share (0 to 1) of the older bars the chart misses; 1 means the last fill completed,
   * undefined while no fill is loading or completed.
   */
  olderBarsProgress: number | undefined;
  chartError: string | undefined;
  /** When the pending initial history request of the current selection started; drives the wait notice. */
  historyWaitStartedAtMs: number | undefined;
  /**
   * The symbol the last history request asked for; kept after its window lands, because a tick-built chart
   * still waits for that symbol's ticks.
   */
  historyWaitSymbol: string | undefined;
  /** The selection whose series the EA could not synchronize in time. */
  historyUnavailable: HistoryUnavailable | undefined;
  /** The saved chart's symbol while its restore keeps asking for it, so the notice stays steady between the asks. */
  retriedSavedSymbol: string | undefined;
  /** The saved chart whose timeframe the terminal does not offer; the chart stays empty until the user picks. */
  unservedSavedChart: LastChartSelection | undefined;
  /**
   * True while the chart draws the bars saved for the window it is about to be asked for, as a picture
   * that window's live bars replace whole.
   */
  savedBarsShown: boolean;
}

interface BridgeQuoteStoreState {
  quote: QuoteSnapshot | undefined;
}

interface BridgeAccountStoreState {
  account: AccountSnapshot | undefined;
}

interface BridgePortfolioStoreState {
  portfolio: PortfolioSnapshot | undefined;
}

const emptySnapshot: MarketSnapshot = { complete: false, candles: [] };

/** The bridge stores every chart shares: the connection and the account the bridge publishes for it. */
export function createSharedBridgeStores() {
  return {
    connection: createFieldStore<BridgeConnectionStoreState>({
      status: { state: 'disconnected', message: 'Waiting for the local bridge to start.' },
      tauriAvailable: true,
    }),
    account: createFieldStore<BridgeAccountStoreState>({ account: undefined }),
    portfolio: createFieldStore<BridgePortfolioStoreState>({ portfolio: undefined }),
  };
}

export type SharedBridgeStores = ReturnType<typeof createSharedBridgeStores>;

/** The chart's own stores, holding the shared ones unchanged. */
export function createBridgeSessionStores(shared: SharedBridgeStores) {
  return {
    ...shared,
    market: createFieldStore<BridgeMarketStoreState>({
      snapshot: emptySnapshot,
      latestCandle: undefined,
      instrument: undefined,
      lastSymbolSelection: undefined,
      loadingTimeframe: undefined,
      symbolLoading: false,
      tickPickPending: false,
      olderBarsProgress: undefined,
      chartError: undefined,
      historyWaitStartedAtMs: undefined,
      historyWaitSymbol: undefined,
      historyUnavailable: undefined,
      retriedSavedSymbol: undefined,
      unservedSavedChart: undefined,
      savedBarsShown: false,
    }),
    quote: createFieldStore<BridgeQuoteStoreState>({ quote: undefined }),
  };
}

export type BridgeSessionStores = ReturnType<typeof createBridgeSessionStores>;
