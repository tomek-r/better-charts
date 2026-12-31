import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { MoneyAccount } from '../../shared/accountFormat';
import type {
  AccountSnapshot,
  BridgeStatus,
  BrokerSymbol,
  Candle,
  MarketSnapshot,
  PortfolioSnapshot,
  QuoteSnapshot,
} from '../../shared/bridge/types';
import { useBridgeStoresOf } from './BridgeSessionProvider';
import type { BridgeSessionStores } from './bridgeSessionStores';

export interface BridgeConnection {
  status: BridgeStatus;
  tauriAvailable: boolean;
}

export interface BridgeMarket {
  /** Latest accepted history window; live frames are exposed through latestCandle. */
  snapshot: MarketSnapshot;
  /** Current accepted raw candle, including live bar updates. */
  latestCandle: Candle | undefined;
  instrument: BrokerSymbol | undefined;
  symbolLoading: boolean;
  chartError: string | undefined;
  /** Whether the chart draws saved bars before its live window landed. */
  savedBarsShown: boolean;
}

/** Chart UI state whose consumers do not need quote or candle updates. */
export interface BridgeChartState {
  symbol: string | undefined;
  timeframe: string | undefined;
  description: string | undefined;
  symbolLoading: boolean;
  hasCandles: boolean;
  chartError: string | undefined;
}

/** The fields that say whose account it is; a balance or equity tick of it stays the same identity. */
export type AccountIdentity = Pick<AccountSnapshot, 'accountLogin' | 'brokerServer'>;

export function useBridgeConnectionSelector<T>(selector: (connection: BridgeConnection) => T): T {
  const stores = useBridgeStoresOf('useBridgeConnectionSelector');
  return useStore(
    stores.connection,
    useShallow(({ status, tauriAvailable }) => selector({ status, tauriAvailable })),
  );
}

/** Read this separately when a consumer needs Tauri availability but not status updates. */
export function useTauriAvailable(): boolean {
  const stores = useBridgeStoresOf('useTauriAvailable');
  return useStore(stores.connection, (state) => state.tauriAvailable);
}

function selectMarket(state: ReturnType<BridgeSessionStores['market']['getState']>): BridgeMarket {
  return {
    snapshot: state.snapshot,
    latestCandle: state.latestCandle,
    instrument: state.instrument,
    symbolLoading: state.symbolLoading,
    chartError: state.chartError,
    savedBarsShown: state.savedBarsShown,
  };
}

export function useBridgeMarketSelector<T>(selector: (market: BridgeMarket) => T): T {
  const stores = useBridgeStoresOf('useBridgeMarketSelector');
  return useStore(
    stores.market,
    useShallow((state) => selector(selectMarket(state))),
  );
}

export function useBridgeMarket(): BridgeMarket {
  return useBridgeMarketSelector((market) => market);
}

/** A history window or a live candle is a chart: either one gives the workspace something to draw. */
export function marketHasCandles(market: BridgeMarket): boolean {
  return market.snapshot.candles.length > 0 || market.latestCandle !== undefined;
}

/** As its own primitive subscription, so a candle tick that leaves the answer unchanged reaches no screen. */
export function useHasCandles(): boolean {
  return useBridgeMarketSelector(marketHasCandles);
}

/**
 * Whether the chart draws saved bars before its live window landed. Those bars are a picture: no symbol, price
 * or quote of the session comes from them.
 */
export function useSavedBarsShown(): boolean {
  return useBridgeMarketSelector((market) => market.savedBarsShown);
}

/**
 * A pick or restore whose bars a tick interval reads from raw ticks is not a chart until those bars land:
 * until then the workspace shows the same empty waiting screen the app starts on.
 */
export function useTickPickPending(): boolean {
  const stores = useBridgeStoresOf('useTickPickPending');
  return useStore(stores.market, (state) => state.tickPickPending);
}

/**
 * Whether the wait notice names the saved chart instead of a wait: its restore keeps asking for its symbol,
 * or its timeframe is one MetaTrader 5 does not offer, so the chart stays empty until a pick.
 */
export function useSavedChartNamed(): boolean {
  const stores = useBridgeStoresOf('useSavedChartNamed');
  return useStore(
    stores.market,
    (state) => state.retriedSavedSymbol !== undefined || state.unservedSavedChart !== undefined,
  );
}

/**
 * The loaded share (0 to 1) of the older bars the chart misses; 1 means the last fill completed,
 * undefined while no fill is loading or completed.
 */
export function useOlderBarsProgress(): number | undefined {
  const stores = useBridgeStoresOf('useOlderBarsProgress');
  return useStore(stores.market, (state) => state.olderBarsProgress);
}

export function useBridgeQuoteSelector<T>(selector: (quote: QuoteSnapshot | undefined) => T): T {
  const stores = useBridgeStoresOf('useBridgeQuoteSelector');
  return useStore(stores.quote, (state) => selector(state.quote));
}

export function useBridgeQuote(): QuoteSnapshot | undefined {
  return useBridgeQuoteSelector((quote) => quote);
}

export function useBridgeChartState(): BridgeChartState {
  return useBridgeMarketSelector((market) => {
    const symbol = market.snapshot.symbol;
    return {
      symbol,
      timeframe: market.snapshot.timeframe,
      description: market.instrument?.symbol === symbol ? market.instrument?.description : undefined,
      symbolLoading: market.symbolLoading,
      hasCandles: marketHasCandles(market),
      chartError: market.chartError,
    };
  });
}

export function useBridgeAccountSelector<T>(selector: (account: AccountSnapshot | undefined) => T): T {
  const stores = useBridgeStoresOf('useBridgeAccountSelector');
  return useStore(stores.account, (state) => selector(state.account));
}

export function useBridgeAccount(): AccountSnapshot | undefined {
  return useBridgeAccountSelector((account) => account);
}

/** Picks account fields shallowly, so a snapshot that leaves them alone keeps the pick's identity. */
function useAccountPick<T>(pick: (account: AccountSnapshot) => T): T | undefined {
  return useBridgeAccountSelector(useShallow((account) => (account ? pick(account) : undefined)));
}

/** The account's identity alone; a balance or equity tick of the same login and server reaches no reader. */
export function useBridgeAccountIdentity(): AccountIdentity | undefined {
  return useAccountPick((account) => ({
    accountLogin: account.accountLogin,
    brokerServer: account.brokerServer,
  }));
}

/** The account's money fields alone; the overlay reprices on a currency change and not on an equity tick. */
export function useBridgeAccountCurrency(): MoneyAccount | undefined {
  return useAccountPick((account) => ({
    currency: account.currency,
    currencyDigits: account.currencyDigits,
  }));
}

export function useBridgePortfolio(): PortfolioSnapshot | undefined {
  const stores = useBridgeStoresOf('useBridgePortfolio');
  return useStore(stores.portfolio, (state) => state.portfolio);
}

export function useLastSymbolSelection(): BrokerSymbol | undefined {
  const stores = useBridgeStoresOf('useLastSymbolSelection');
  return useStore(stores.market, (state) => state.lastSymbolSelection);
}
