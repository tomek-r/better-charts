// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import {
  marketHasCandles,
  useBridgeAccount,
  useBridgeAccountCurrency,
  useBridgeAccountIdentity,
  useBridgeAccountSelector,
  useBridgeChartState,
  useBridgeConnectionSelector,
  useBridgeMarket,
  useBridgeMarketSelector,
  useBridgePortfolio,
  useBridgeQuote,
  useBridgeQuoteSelector,
  useHasCandles,
  useLastSymbolSelection,
  useOlderBarsProgress,
  useSavedBarsShown,
  useSavedChartNamed,
  useTauriAvailable,
  useTickPickPending,
  type BridgeChartState,
  type BridgeMarket,
} from '../src/features/bridge/bridgeSelectors';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import type {
  AccountSnapshot,
  BridgeStatus,
  BrokerSymbol,
  Candle,
  MarketSnapshot,
  PortfolioSnapshot,
  QuoteSnapshot,
} from '../src/shared/bridge/types';
import {
  brokerSymbolOf,
  candleOf,
  connectedStatusOf,
  marketSnapshotOf,
  portfolioOf,
  quoteOf,
} from './helpers/tradingData';
import { bridgeSessionWrapperOf, createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { TRADED_ACCOUNT } from './helpers/tradedAccount';

/** The connected bridge the session holds after the handshake succeeded. */
const CONNECTED: BridgeStatus = connectedStatusOf({
  state: 'connected',
  marketSession: undefined,
  protocolVersion: '1.0',
});

/** The status the shared bridge store starts with, before the sidecar answered. */
const DISCONNECTED: BridgeStatus = {
  state: 'disconnected',
  message: 'Waiting for the local bridge to start.',
};

/** One accepted live candle of the chart's symbol. */
const CANDLE: Candle = candleOf({
  timeMs: 1_700_000_000_000,
  open: '1.08500',
  high: '1.08550',
  low: '1.08450',
  close: '1.08520',
  tickVolume: 42,
  spread: 10,
  realVolume: 3,
});

/** The window an empty market holds before any history lands. */
const EMPTY_SNAPSHOT: MarketSnapshot = { complete: false, candles: [] };

/** A landed window of history candles with no live candle beside it. */
const CANDLE_WINDOW: MarketSnapshot = marketSnapshotOf({
  symbol: 'EURUSD',
  timeframe: 'M5',
  complete: true,
  candles: [CANDLE],
});

/** The instrument metadata the bridge reported for the chart's symbol. */
const EURUSD: BrokerSymbol = brokerSymbolOf({
  symbol: 'EURUSD',
  description: 'Euro vs US dollar',
  digits: 5,
  tickSize: '0.00001',
  pointSize: '0.00001',
  contractSize: '100000',
  tickValueProfit: undefined,
  tickValueLoss: undefined,
  tickValueCurrency: undefined,
  volumeMin: '0.01',
  volumeMax: '100.00',
  volumeStep: '0.01',
  stopsLevel: 0,
  freezeLevel: 0,
  fillingMode: 1,
  orderMode: 15,
  expirationMode: 4,
  tradeExecution: 2,
  tradeMode: 4,
});

/** The metadata the session still holds from the symbol the user left behind. */
const OTHER_INSTRUMENT: BrokerSymbol = {
  ...EURUSD,
  symbol: 'GBPUSD',
  description: 'Pound vs US dollar',
};

/** One quote of the chart's symbol. */
const QUOTE: QuoteSnapshot = quoteOf('EURUSD', '1.08520', '1.08526', {
  timeMs: 1_700_000_000_500,
  last: '1.08523',
  volume: 10,
  volumeReal: '2.5',
  flags: 6,
});

/** The account's portfolio, empty of positions and pending orders. */
const PORTFOLIO: PortfolioSnapshot = portfolioOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  capturedAtMs: 1_700_000_000_000,
  positions: [],
  orders: [],
});

/** The saved chart whose timeframe MetaTrader 5 does not offer, so the wait notice names it. */
const UNSERVED_SAVED_CHART: LastChartSelection = { symbol: 'EURUSD', timeframe: 'MN1' };

interface SessionRig {
  /** The bridge stores the mounted session holds, so a case can publish what a hook reads. */
  readonly stores: BridgeSessionStores;
  /** Puts the hook under test inside the session's scope. */
  readonly wrapper: ReturnType<typeof bridgeSessionWrapperOf>;
}

/** Mounts one chart's bridge session on stores of its own; nothing of the host is asked. */
function mountSession(): SessionRig {
  const session = createIsolatedBridgeSession();
  return { stores: session.stores, wrapper: bridgeSessionWrapperOf(session) };
}

afterEach(cleanup);

test('useBridgeConnectionSelector hands over both fields of the connection it reads', () => {
  const { stores, wrapper } = mountSession();
  const hook = renderHook(() => useBridgeConnectionSelector((connection) => connection), { wrapper });

  expect(hook.result.current).toStrictEqual({ status: DISCONNECTED, tauriAvailable: true });

  act(() => {
    stores.connection.setState({ status: CONNECTED, tauriAvailable: false });
  });
  expect(hook.result.current).toStrictEqual({ status: CONNECTED, tauriAvailable: false });
});

test('useTauriAvailable follows the availability alone and ignores a status change', () => {
  const { stores, wrapper } = mountSession();
  const hook = renderHook(() => useTauriAvailable(), { wrapper });

  expect(hook.result.current).toBe(true);

  act(() => {
    stores.connection.setState({ status: CONNECTED });
  });
  expect(hook.result.current).toBe(true);

  act(() => {
    stores.connection.setState({ tauriAvailable: false });
  });
  expect(hook.result.current).toBe(false);
});

interface HookNameCase {
  /** The hook, and the name its misplaced call must report. */
  readonly name: string;
  /**
   * The hook call the probe makes with none of its providers above it; a hook of its own, since it calls one,
   * so the probe's body is read as a hook call and not as a misplaced one.
   */
  readonly useProbe: () => unknown;
}

/** Every hook that names itself in the message a call outside a bridge session throws. */
const HOOK_NAME_CASES: readonly HookNameCase[] = [
  { name: 'useBridgeConnectionSelector', useProbe: () => useBridgeConnectionSelector((connection) => connection) },
  { name: 'useTauriAvailable', useProbe: () => useTauriAvailable() },
  { name: 'useBridgeMarketSelector', useProbe: () => useBridgeMarketSelector((market) => market) },
  { name: 'useTickPickPending', useProbe: () => useTickPickPending() },
  { name: 'useSavedChartNamed', useProbe: () => useSavedChartNamed() },
  { name: 'useOlderBarsProgress', useProbe: () => useOlderBarsProgress() },
  { name: 'useBridgeQuoteSelector', useProbe: () => useBridgeQuoteSelector((quote) => quote) },
  { name: 'useBridgeAccountSelector', useProbe: () => useBridgeAccountSelector((account) => account) },
  { name: 'useBridgePortfolio', useProbe: () => useBridgePortfolio() },
  { name: 'useLastSymbolSelection', useProbe: () => useLastSymbolSelection() },
];

/** The message one hook call throws, caught inside the probe so React sees no render error. */
function messageOf(read: () => unknown): string {
  let message = '';
  function Probe(): null {
    try {
      read();
    } catch (error) {
      message = error instanceof Error ? error.message : '';
    }
    return null;
  }
  render(<Probe />);
  return message;
}

for (const hooked of HOOK_NAME_CASES) {
  test(`${hooked.name} names itself when no bridge session sits above its caller`, () => {
    expect(messageOf(hooked.useProbe)).toBe(`${hooked.name} must be used inside BridgeSessionProvider.`);
  });
}

test('useBridgeMarket exposes exactly the six market fields a chart reads', () => {
  const { stores, wrapper } = mountSession();
  const hook = renderHook(() => useBridgeMarket(), { wrapper });

  expect(hook.result.current).toStrictEqual({
    snapshot: EMPTY_SNAPSHOT,
    latestCandle: undefined,
    instrument: undefined,
    symbolLoading: false,
    chartError: undefined,
    savedBarsShown: false,
  });

  act(() => {
    stores.market.setState({
      snapshot: CANDLE_WINDOW,
      latestCandle: CANDLE,
      instrument: EURUSD,
      lastSymbolSelection: EURUSD,
      symbolLoading: true,
      chartError: 'History request could not be sent.',
      savedBarsShown: true,
    });
  });
  expect(hook.result.current).toStrictEqual({
    snapshot: CANDLE_WINDOW,
    latestCandle: CANDLE,
    instrument: EURUSD,
    symbolLoading: true,
    chartError: 'History request could not be sent.',
    savedBarsShown: true,
  });
});

test('useBridgeMarketSelector computes its answer from the market the session holds', () => {
  const { stores, wrapper } = mountSession();
  const selectSymbol = (market: BridgeMarket): string => market.instrument?.symbol ?? 'none';
  const hook = renderHook(() => useBridgeMarketSelector(selectSymbol), { wrapper });

  expect(hook.result.current).toBe('none');

  act(() => {
    stores.market.setState({ instrument: EURUSD });
  });
  expect(hook.result.current).toBe('EURUSD');
});

interface CandleCase {
  /** The market state, named by the snapshot and the live candle it holds. */
  readonly name: string;
  readonly snapshot: MarketSnapshot;
  readonly latestCandle: Candle | undefined;
  /** Whether that market gives the chart something to draw. */
  readonly hasCandles: boolean;
}

const CANDLE_CASES: readonly CandleCase[] = [
  {
    name: 'an empty window with no live candle',
    snapshot: EMPTY_SNAPSHOT,
    latestCandle: undefined,
    hasCandles: false,
  },
  {
    name: 'a window of history candles alone',
    snapshot: CANDLE_WINDOW,
    latestCandle: undefined,
    hasCandles: true,
  },
  {
    name: 'a live candle alone on an empty window',
    snapshot: EMPTY_SNAPSHOT,
    latestCandle: CANDLE,
    hasCandles: true,
  },
  {
    name: 'a window of history candles and a live candle',
    snapshot: CANDLE_WINDOW,
    latestCandle: CANDLE,
    hasCandles: true,
  },
];

for (const candleCase of CANDLE_CASES) {
  test(`marketHasCandles answers ${candleCase.hasCandles} for ${candleCase.name}`, () => {
    const market: BridgeMarket = {
      snapshot: candleCase.snapshot,
      latestCandle: candleCase.latestCandle,
      instrument: undefined,
      symbolLoading: false,
      chartError: undefined,
      savedBarsShown: false,
    };

    expect(marketHasCandles(market)).toBe(candleCase.hasCandles);
  });
}

test('useHasCandles turns true on the first live candle and back once the window is empty', () => {
  const { stores, wrapper } = mountSession();
  const hook = renderHook(() => useHasCandles(), { wrapper });

  expect(hook.result.current).toBe(false);

  act(() => {
    stores.market.setState({ latestCandle: CANDLE });
  });
  expect(hook.result.current).toBe(true);

  act(() => {
    stores.market.setState({ latestCandle: undefined, snapshot: CANDLE_WINDOW });
  });
  expect(hook.result.current).toBe(true);

  act(() => {
    stores.market.setState({ snapshot: EMPTY_SNAPSHOT });
  });
  expect(hook.result.current).toBe(false);
});

test('useSavedBarsShown reports whether the chart draws the bars saved for its window', () => {
  const { stores, wrapper } = mountSession();
  const hook = renderHook(() => useSavedBarsShown(), { wrapper });

  expect(hook.result.current).toBe(false);

  act(() => {
    stores.market.setState({ savedBarsShown: true });
  });
  expect(hook.result.current).toBe(true);
});

test('useTickPickPending reports a pick whose bars a tick interval still owes', () => {
  const { stores, wrapper } = mountSession();
  const hook = renderHook(() => useTickPickPending(), { wrapper });

  expect(hook.result.current).toBe(false);

  act(() => {
    stores.market.setState({ tickPickPending: true });
  });
  expect(hook.result.current).toBe(true);
});

interface NamedWaitCase {
  /** The market state the wait notice reads, named by what it holds. */
  readonly name: string;
  readonly retriedSavedSymbol: string | undefined;
  readonly unservedSavedChart: LastChartSelection | undefined;
  /** Whether the notice names a saved chart instead of the wait. */
  readonly named: boolean;
}

const NAMED_WAIT_CASES: readonly NamedWaitCase[] = [
  {
    name: 'no saved chart asking again and none unserved',
    retriedSavedSymbol: undefined,
    unservedSavedChart: undefined,
    named: false,
  },
  {
    name: 'a saved chart whose restore keeps asking for its symbol',
    retriedSavedSymbol: 'EURUSD',
    unservedSavedChart: undefined,
    named: true,
  },
  {
    name: 'a saved chart whose timeframe the terminal does not offer',
    retriedSavedSymbol: undefined,
    unservedSavedChart: UNSERVED_SAVED_CHART,
    named: true,
  },
  {
    name: 'both a retried symbol and an unserved saved chart',
    retriedSavedSymbol: 'EURUSD',
    unservedSavedChart: UNSERVED_SAVED_CHART,
    named: true,
  },
];

for (const namedCase of NAMED_WAIT_CASES) {
  test(`useSavedChartNamed answers ${namedCase.named} for ${namedCase.name}`, () => {
    const { stores, wrapper } = mountSession();
    stores.market.setState({
      retriedSavedSymbol: namedCase.retriedSavedSymbol,
      unservedSavedChart: namedCase.unservedSavedChart,
    });

    const hook = renderHook(() => useSavedChartNamed(), { wrapper });

    expect(hook.result.current).toBe(namedCase.named);
  });
}

interface ProgressCase {
  /** The share of the older bars a fill loaded, named by what that share is. */
  readonly name: string;
  readonly progress: number | undefined;
}

const PROGRESS_CASES: readonly ProgressCase[] = [
  { name: 'no fill loading or completed', progress: undefined },
  { name: 'a fill that has loaded nothing yet', progress: 0 },
  { name: 'a fill halfway through', progress: 0.5 },
  { name: 'a fill that completed', progress: 1 },
];

for (const progressCase of PROGRESS_CASES) {
  test(`useOlderBarsProgress reports ${String(progressCase.progress)} for ${progressCase.name}`, () => {
    const { stores, wrapper } = mountSession();
    stores.market.setState({ olderBarsProgress: progressCase.progress });

    const hook = renderHook(() => useOlderBarsProgress(), { wrapper });

    expect(hook.result.current).toBe(progressCase.progress);
  });
}

test('useBridgeQuoteSelector hands the quote to the selector and undefined while there is none', () => {
  const { stores, wrapper } = mountSession();
  const selectSymbol = (quote: QuoteSnapshot | undefined): string => quote?.symbol ?? 'none';
  const hook = renderHook(() => useBridgeQuoteSelector(selectSymbol), { wrapper });

  expect(hook.result.current).toBe('none');

  act(() => {
    stores.quote.setState({ quote: QUOTE });
  });
  expect(hook.result.current).toBe('EURUSD');

  act(() => {
    stores.quote.setState({ quote: undefined });
  });
  expect(hook.result.current).toBe('none');
});

test('useBridgeAccountSelector hands the account to the selector and undefined while there is none', () => {
  const { stores, wrapper } = mountSession();
  const selectLogin = (account: AccountSnapshot | undefined): string => account?.accountLogin ?? 'none';
  const hook = renderHook(() => useBridgeAccountSelector(selectLogin), { wrapper });

  expect(hook.result.current).toBe('none');

  act(() => {
    stores.account.setState({ account: TRADED_ACCOUNT });
  });
  expect(hook.result.current).toBe('50123456');
});

interface ChartStateCase {
  /** The market state, named by the symbol relation it holds. */
  readonly name: string;
  readonly snapshot: MarketSnapshot;
  readonly instrument: BrokerSymbol | undefined;
  readonly symbolLoading: boolean;
  readonly chartError: string | undefined;
  /** What the chart header reads from that market. */
  readonly state: BridgeChartState;
}

const CHART_STATE_CASES: readonly ChartStateCase[] = [
  {
    name: 'an empty market before a symbol lands',
    snapshot: EMPTY_SNAPSHOT,
    instrument: undefined,
    symbolLoading: false,
    chartError: undefined,
    state: {
      symbol: undefined,
      timeframe: undefined,
      description: undefined,
      symbolLoading: false,
      hasCandles: false,
      chartError: undefined,
    },
  },
  {
    name: 'a symbol matching the instrument its metadata names',
    snapshot: CANDLE_WINDOW,
    instrument: EURUSD,
    symbolLoading: true,
    chartError: 'History request could not be sent.',
    state: {
      symbol: 'EURUSD',
      timeframe: 'M5',
      description: 'Euro vs US dollar',
      symbolLoading: true,
      hasCandles: true,
      chartError: 'History request could not be sent.',
    },
  },
  {
    name: 'a symbol while the instrument still names the symbol left behind',
    snapshot: marketSnapshotOf({ symbol: 'EURUSD', timeframe: 'H1', complete: false }),
    instrument: OTHER_INSTRUMENT,
    symbolLoading: false,
    chartError: undefined,
    state: {
      symbol: 'EURUSD',
      timeframe: 'H1',
      description: undefined,
      symbolLoading: false,
      hasCandles: false,
      chartError: undefined,
    },
  },
];

for (const chartCase of CHART_STATE_CASES) {
  test(`useBridgeChartState describes ${chartCase.name}`, () => {
    const { stores, wrapper } = mountSession();
    stores.market.setState({
      snapshot: chartCase.snapshot,
      instrument: chartCase.instrument,
      symbolLoading: chartCase.symbolLoading,
      chartError: chartCase.chartError,
    });

    const hook = renderHook(() => useBridgeChartState(), { wrapper });

    expect(hook.result.current).toStrictEqual(chartCase.state);
  });
}

interface SessionFieldCase {
  /** The hook reading one store field, named by the field it reads. */
  readonly name: string;
  /** The hook itself, so no case calls one from a function that is neither a component nor a hook. */
  readonly read: () => unknown;
  /** Publishes that field as the bridge does when its value lands. */
  readonly publish: (stores: BridgeSessionStores) => void;
  /** What the hook answers once the value landed. */
  readonly landed: unknown;
}

const SESSION_FIELD_CASES: readonly SessionFieldCase[] = [
  {
    name: 'useBridgeQuote reads the quote of the session',
    read: useBridgeQuote,
    publish: (stores) => stores.quote.setState({ quote: QUOTE }),
    landed: QUOTE,
  },
  {
    name: 'useBridgeAccount reads the account of the session',
    read: useBridgeAccount,
    publish: (stores) => stores.account.setState({ account: TRADED_ACCOUNT }),
    landed: TRADED_ACCOUNT,
  },
  {
    name: 'useBridgePortfolio reads the portfolio of the session',
    read: useBridgePortfolio,
    publish: (stores) => stores.portfolio.setState({ portfolio: PORTFOLIO }),
    landed: PORTFOLIO,
  },
  {
    name: 'useLastSymbolSelection reads the symbol the chart last picked',
    read: useLastSymbolSelection,
    publish: (stores) => stores.market.setState({ lastSymbolSelection: EURUSD }),
    landed: EURUSD,
  },
];

for (const fieldCase of SESSION_FIELD_CASES) {
  test(`${fieldCase.name} and nothing before it lands`, () => {
    const { stores, wrapper } = mountSession();
    const hook = renderHook(fieldCase.read, { wrapper });

    expect(hook.result.current).toBeUndefined();

    act(() => {
      fieldCase.publish(stores);
    });
    expect(hook.result.current).toBe(fieldCase.landed);
  });
}

test('a selector hook stops reading the session once its component unmounts', () => {
  const { stores, wrapper } = mountSession();
  let reads = 0;
  const selectSavedBars = (market: BridgeMarket): boolean => {
    reads += 1;
    return market.savedBarsShown;
  };
  const hook = renderHook(() => useBridgeMarketSelector(selectSavedBars), { wrapper });
  const readsWhileMounted = reads;

  hook.unmount();
  act(() => {
    stores.market.setState({ savedBarsShown: true });
  });

  expect(readsWhileMounted).toBeGreaterThan(0);
  expect(reads).toBe(readsWhileMounted);
});

/** One currency digit more than the account carries now, so publishing it changes the money fields. */
const MORE_CURRENCY_DIGITS = (TRADED_ACCOUNT.currencyDigits ?? 0) + 1;

/** A login the bridge has not published yet, so publishing it changes the account's identity. */
const SWITCHED_LOGIN = '50123457';

/** An equity a tick above the traded account's: account amounts are decimal strings, so it is written as one. */
const TICKED_EQUITY = '10051.00';

interface AccountReaderRig {
  /** The session's bridge stores, so a case can publish the account the bridge next reports. */
  readonly stores: BridgeSessionStores;
  /** How many times the reader of each account field rendered since the two mounted. */
  readonly renders: { identity: number; currency: number };
  /** What the identity reader hands its component now. */
  readonly identity: () => ReturnType<typeof useBridgeAccountIdentity>;
  /** What the currency reader hands its component now. */
  readonly currency: () => ReturnType<typeof useBridgeAccountCurrency>;
}

/** Mounts both readers on one session, so a case counts the renders an account the bridge publishes causes. */
function mountAccountReaders(account: AccountSnapshot | undefined): AccountReaderRig {
  const session = mountSession();
  if (account !== undefined) {
    session.stores.account.setState({ account });
  }
  const renders = { identity: 0, currency: 0 };
  const identity = renderHook(
    () => {
      renders.identity += 1;
      return useBridgeAccountIdentity();
    },
    { wrapper: session.wrapper },
  );
  const currency = renderHook(
    () => {
      renders.currency += 1;
      return useBridgeAccountCurrency();
    },
    { wrapper: session.wrapper },
  );
  return {
    stores: session.stores,
    renders,
    identity: () => identity.result.current,
    currency: () => currency.result.current,
  };
}

test('neither account reader has a value while no account is known', () => {
  const readers = mountAccountReaders(undefined);

  expect(readers.identity()).toBeUndefined();
  expect(readers.currency()).toBeUndefined();
});

test('an equity tick of the same login and currency renders neither account reader again', () => {
  const readers = mountAccountReaders(TRADED_ACCOUNT);
  const rendersBeforeTick = { ...readers.renders };

  act(() => {
    // Every equity tick republishes a snapshot with a changed equity; login, server and currency stay.
    readers.stores.account.setState({
      account: { ...TRADED_ACCOUNT, equity: TICKED_EQUITY },
    });
  });

  expect(readers.renders).toStrictEqual(rendersBeforeTick);
});

test('a changed login renders the identity reader alone', () => {
  const readers = mountAccountReaders(TRADED_ACCOUNT);
  const rendersBeforeSwitch = { ...readers.renders };

  act(() => {
    readers.stores.account.setState({ account: { ...TRADED_ACCOUNT, accountLogin: SWITCHED_LOGIN } });
  });

  expect(readers.renders).toStrictEqual({
    identity: rendersBeforeSwitch.identity + 1,
    currency: rendersBeforeSwitch.currency,
  });
  expect(readers.identity()).toStrictEqual({
    accountLogin: SWITCHED_LOGIN,
    brokerServer: TRADED_ACCOUNT.brokerServer,
  });
});

test('changed currency digits render the currency reader alone', () => {
  const readers = mountAccountReaders(TRADED_ACCOUNT);
  const rendersBeforeChange = { ...readers.renders };

  act(() => {
    readers.stores.account.setState({
      account: { ...TRADED_ACCOUNT, currencyDigits: MORE_CURRENCY_DIGITS },
    });
  });

  expect(readers.renders).toStrictEqual({
    identity: rendersBeforeChange.identity,
    currency: rendersBeforeChange.currency + 1,
  });
  expect(readers.currency()).toStrictEqual({
    currency: TRADED_ACCOUNT.currency,
    currencyDigits: MORE_CURRENCY_DIGITS,
  });
});
