// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { Component, type ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import {
  BridgeSessionProvider,
  BridgeSessionScope,
  useBridgeActions,
  useBridgeSessionHandles,
  useBridgeSessionLifecycleRuntime,
  useBridgeSessionRuntime,
  useBridgeSessionStores,
  useBridgeStoresOf,
} from '../src/features/bridge/BridgeSessionProvider';
import { createBridgeSession, type BridgeSession } from '../src/features/bridge/bridgeSession';
import { createSharedBridgeStores, type BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { SharedBridgeProvider } from '../src/features/bridge/SharedBridgeProvider';
import { ChartWorkspaceProvider } from '../src/features/chart/ChartWorkspaceProvider';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import type {
  AccountSnapshot,
  BridgeStatus,
  MarketSnapshot,
  PortfolioSnapshot,
  QuoteSnapshot,
} from '../src/shared/bridge/types';

afterEach(cleanup);

/** The message a chart shows before the bridge has published any status. */
const WAITING_MESSAGE = 'Waiting for the local bridge to start.';

/** The status the shared connection store holds once the bridge reported connected. */
const CONNECTED_STATUS: BridgeStatus = { state: 'connected', message: 'EA connected.' };

/** The snapshot the market store holds once the bridge delivered a bar of the active symbol. */
const MARKET_SNAPSHOT: MarketSnapshot = {
  symbol: 'EURUSD',
  timeframe: 'M15',
  complete: true,
  candles: [
    {
      timeMs: 1_700_000_000_000,
      open: '1.08400',
      high: '1.08500',
      low: '1.08350',
      close: '1.08480',
      tickVolume: 120,
      spread: 8,
      realVolume: 120,
    },
  ],
};

/** The quote the quote store holds after one tick of the active symbol. */
const QUOTE_TICK: QuoteSnapshot = {
  symbol: 'EURUSD',
  timeMs: 1_700_000_001_000,
  bid: '1.08500',
  ask: '1.08520',
  last: '1.08510',
  volume: 12,
  volumeReal: '12',
  flags: 0,
};

/** The account the account store holds once the bridge reported one. */
const ACCOUNT_SNAPSHOT: AccountSnapshot = {
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  currency: 'USD',
  balance: '10000.00',
  equity: '10150.00',
  margin: '500.00',
  freeMargin: '9650.00',
  marginLevel: '2030.00',
  leverage: 100,
  marginMode: 2,
  tradeAllowed: true,
  expertAllowed: true,
};

/** The portfolio the portfolio store holds once the bridge reported one. */
const PORTFOLIO_SNAPSHOT: PortfolioSnapshot = {
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  capturedAtMs: 1_700_000_000_000,
  positions: [],
  orders: [],
};

/** One chart's bridge session, built on shared stores of its own and a workspace of its own. */
function createSessionRig(): BridgeSession {
  const shared = { stores: createSharedBridgeStores(), startup: createBridgeStartup() };
  return createBridgeSession({ shared, workspace: createChartWorkspace() });
}

interface ScopedHook<T> {
  /** The value the hook returned in its latest render. */
  value(): T;
  /** Re-renders the hook on another session injected by the scope around it. */
  swapSession(session: BridgeSession): void;
}

/** Mounts one bridge hook under the scope of `session`, so a case can read it and render it again. */
function renderScoped<T>(session: BridgeSession, readValue: () => T): ScopedHook<T> {
  const slot: { session: BridgeSession; revision: number } = { session, revision: 0 };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BridgeSessionScope session={slot.session}>{children}</BridgeSessionScope>
  );
  const hook = renderHook(({ revision }: { revision: number }) => ({ revision, value: readValue() }), {
    wrapper,
    initialProps: { revision: 0 },
  });
  return {
    value: () => hook.result.current.value,
    swapSession(next: BridgeSession): void {
      slot.session = next;
      slot.revision += 1;
      hook.rerender({ revision: slot.revision });
    },
  };
}

/** Reads the session stores of the chart it sits in and reports them, so two charts can be compared. */
function StoresProbe({
  chart,
  onStores,
}: {
  chart: number;
  onStores: (chart: number, stores: BridgeSessionStores) => void;
}) {
  onStores(chart, useBridgeSessionStores());
  return <span>{`chart ${chart}`}</span>;
}

/** Shows the connection status message the lifecycle runtime of its session carries. */
function StatusProbe() {
  const runtime = useBridgeSessionLifecycleRuntime();
  return <span>{runtime.status.message}</span>;
}

/** Renders the message of the error a hook below it threw, so a case can read that report. */
class MessageBoundary extends Component<{ children: ReactNode }, { message: string }> {
  state = { message: '' };

  static getDerivedStateFromError(error: Error): { message: string } {
    return { message: error.message };
  }

  render(): ReactNode {
    if (this.state.message !== '') {
      return <span>{this.state.message}</span>;
    }
    return this.props.children;
  }
}

/** Calls one bridge hook where no session scope provides one. */
function MisplacedHook({ useHook }: { useHook: () => unknown }) {
  useHook();
  return null;
}

interface MisplacedCase {
  readonly name: string;
  readonly useHook: () => unknown;
  readonly message: string;
}

/** Every bridge hook, and the report a call outside a provider raises for it. */
const MISPLACED_HOOKS: readonly MisplacedCase[] = [
  {
    name: 'useBridgeSessionStores',
    useHook: () => useBridgeSessionStores(),
    message: 'useBridgeSessionStores must be used inside BridgeSessionProvider.',
  },
  {
    name: 'useBridgeSessionHandles',
    useHook: () => useBridgeSessionHandles(),
    message: 'useBridgeSessionHandles must be used inside BridgeSessionProvider.',
  },
  {
    name: 'useBridgeSessionLifecycleRuntime',
    useHook: () => useBridgeSessionLifecycleRuntime(),
    message: 'useBridgeSessionLifecycleRuntime must be used inside BridgeSessionProvider.',
  },
  {
    // The full runtime builds on the lifecycle hook, so a misplaced call reports the lifecycle hook's name.
    name: 'useBridgeSessionRuntime',
    useHook: () => useBridgeSessionRuntime(),
    message: 'useBridgeSessionLifecycleRuntime must be used inside BridgeSessionProvider.',
  },
  {
    name: 'useBridgeActions',
    useHook: () => useBridgeActions(),
    message: 'useBridgeActions must be used inside BridgeSessionProvider.',
  },
  {
    name: 'useBridgeStoresOf',
    useHook: () => useBridgeStoresOf('useChartToolStores'),
    message: 'useChartToolStores must be used inside BridgeSessionProvider.',
  },
];

test('a bridge session scope renders its children', () => {
  render(
    <BridgeSessionScope session={createSessionRig()}>
      <span>chart pane</span>
    </BridgeSessionScope>,
  );

  expect(screen.getByText('chart pane').textContent).toBe('chart pane');
});

test('the provider renders two charts whose stores share the connection and own their market and quote', () => {
  const reported: BridgeSessionStores[] = [];
  const keep = (chart: number, stores: BridgeSessionStores): void => {
    reported[chart] = stores;
  };
  render(
    <SharedBridgeProvider>
      <ChartWorkspaceProvider>
        <BridgeSessionProvider>
          <StoresProbe chart={0} onStores={keep} />
        </BridgeSessionProvider>
      </ChartWorkspaceProvider>
      <ChartWorkspaceProvider>
        <BridgeSessionProvider>
          <StoresProbe chart={1} onStores={keep} />
        </BridgeSessionProvider>
      </ChartWorkspaceProvider>
    </SharedBridgeProvider>,
  );

  expect(screen.getByText('chart 0').textContent).toBe('chart 0');
  expect(screen.getByText('chart 1').textContent).toBe('chart 1');
  expect(reported[0].connection).toBe(reported[1].connection);
  expect(reported[0].account).toBe(reported[1].account);
  expect(reported[0].portfolio).toBe(reported[1].portfolio);
  expect(reported[0].market).not.toBe(reported[1].market);
  expect(reported[0].quote).not.toBe(reported[1].quote);
});

test('the provider injects a session whose connection status its chart reads', () => {
  render(
    <SharedBridgeProvider>
      <ChartWorkspaceProvider>
        <BridgeSessionProvider>
          <StatusProbe />
        </BridgeSessionProvider>
      </ChartWorkspaceProvider>
    </SharedBridgeProvider>,
  );

  expect(screen.getByText(WAITING_MESSAGE).textContent).toBe(WAITING_MESSAGE);
});

test('useBridgeSessionStores returns the stores of the scope the hook is called in', () => {
  const session = createSessionRig();

  const stores = renderScoped(session, () => useBridgeSessionStores()).value();

  expect(stores).toBe(session.stores);
});

test('useBridgeStoresOf returns the stores of the scope the hook is called in', () => {
  const session = createSessionRig();

  const stores = renderScoped(session, () => useBridgeStoresOf('useChartToolStores')).value();

  expect(stores).toBe(session.stores);
});

test('useBridgeActions returns the actions of the session in scope', () => {
  const session = createSessionRig();

  const actions = renderScoped(session, () => useBridgeActions()).value();

  expect(actions).toBe(session.actions);
});

test('the handles carry the runtime and the setters of every bridge store', () => {
  const session = createSessionRig();

  const handles = renderScoped(session, () => useBridgeSessionHandles()).value();

  expect(handles.stores).toBe(session.stores);
  expect(handles.marketData).toBe(session.marketData);
  expect(handles.selection).toBe(session.selection);
  expect(handles.startup).toBe(session.startup);
  expect(handles.actions).toBe(session.actions);
  expect(handles.mounted).toBe(session.mounted);
  expect(handles.requestedTickIntervalRef).toBe(session.requestedTickIntervalRef);
  expect(handles.historyWaitSetters).toBe(session.historyWaitSetters);
  expect(handles.setStatus).toBe(session.stores.connection.setters.setStatus);
  expect(handles.setSnapshot).toBe(session.stores.market.setters.setSnapshot);
  expect(handles.setQuote).toBe(session.stores.quote.setters.setQuote);
  expect(handles.setAccount).toBe(session.stores.account.setters.setAccount);
  expect(handles.setPortfolio).toBe(session.stores.portfolio.setters.setPortfolio);
});

test('the handles keep one identity across renders and store changes', () => {
  const session = createSessionRig();
  const renders = { count: 0 };
  const hook = renderScoped(session, () => {
    renders.count += 1;
    return useBridgeSessionHandles();
  });
  const first = hook.value();
  const mounted = renders.count;

  hook.swapSession(session);
  act(() => {
    session.stores.connection.setters.setStatus(CONNECTED_STATUS);
    session.stores.quote.setters.setQuote(QUOTE_TICK);
  });

  expect(hook.value()).toBe(first);
  expect(renders.count).toBe(mounted + 1);
});

test('the handles follow the runtime when the scope injects another session', () => {
  const first = createSessionRig();
  const second = createSessionRig();
  const hook = renderScoped(first, () => useBridgeSessionHandles());
  const before = hook.value();

  hook.swapSession(second);

  expect(hook.value()).not.toBe(before);
  expect(hook.value().stores).toBe(second.stores);
  expect(hook.value().actions).toBe(second.actions);
  expect(hook.value().setStatus).toBe(second.stores.connection.setters.setStatus);
});

test('the lifecycle runtime merges the store states and every setter under the session runtime', () => {
  const session = createSessionRig();
  const { stores } = session;
  act(() => {
    stores.connection.setters.setStatus(CONNECTED_STATUS);
    stores.market.setters.setSnapshot(MARKET_SNAPSHOT);
    stores.account.setters.setAccount(ACCOUNT_SNAPSHOT);
    stores.portfolio.setters.setPortfolio(PORTFOLIO_SNAPSHOT);
    stores.quote.setters.setQuote(QUOTE_TICK);
  });

  const runtime = renderScoped(session, () => useBridgeSessionLifecycleRuntime()).value();

  expect(runtime.stores).toBe(stores);
  expect(runtime.mounted).toBe(session.mounted);
  expect(runtime.status).toBe(CONNECTED_STATUS);
  expect(runtime.tauriAvailable).toBe(true);
  expect(runtime.snapshot).toBe(MARKET_SNAPSHOT);
  expect(runtime.latestCandle).toBeUndefined();
  expect(runtime.instrument).toBeUndefined();
  expect(runtime.symbolLoading).toBe(false);
  expect(runtime.chartError).toBeUndefined();
  expect(runtime.account).toBe(ACCOUNT_SNAPSHOT);
  expect(runtime.portfolio).toBe(PORTFOLIO_SNAPSHOT);
  expect(runtime.setStatus).toBe(stores.connection.setters.setStatus);
  expect(runtime.setTauriAvailable).toBe(stores.connection.setters.setTauriAvailable);
  expect(runtime.setSnapshot).toBe(stores.market.setters.setSnapshot);
  expect(runtime.setQuote).toBe(stores.quote.setters.setQuote);
  expect(runtime.setAccount).toBe(stores.account.setters.setAccount);
  expect(runtime.setPortfolio).toBe(stores.portfolio.setters.setPortfolio);
  expect('quote' in runtime).toBe(false);
});

test('the lifecycle runtime re-renders on the stores it merges and not on a quote tick', () => {
  const session = createSessionRig();
  const renders = { count: 0 };
  const hook = renderScoped(session, () => {
    renders.count += 1;
    return useBridgeSessionLifecycleRuntime();
  });
  const mounted = renders.count;

  act(() => {
    session.stores.market.setters.setSymbolLoading(true);
  });
  expect(hook.value().symbolLoading).toBe(true);
  expect(renders.count).toBe(mounted + 1);

  act(() => {
    session.stores.quote.setters.setQuote(QUOTE_TICK);
  });
  expect(renders.count).toBe(mounted + 1);
});

test('the bridge session runtime adds the quote the quote store holds to the lifecycle state', () => {
  const session = createSessionRig();
  const hook = renderScoped(session, () => useBridgeSessionRuntime());

  expect(hook.value().quote).toBeUndefined();
  expect(hook.value().stores).toBe(session.stores);
  expect(hook.value().status).toBe(session.stores.connection.getState().status);
  expect(hook.value().setAccount).toBe(session.stores.account.setters.setAccount);
  expect('quote' in hook.value()).toBe(true);

  act(() => {
    session.stores.quote.setters.setQuote(QUOTE_TICK);
  });
  expect(hook.value().quote).toBe(QUOTE_TICK);
  expect(hook.value().stores).toBe(session.stores);

  act(() => {
    session.stores.quote.setters.setQuote(undefined);
  });
  expect(hook.value().quote).toBeUndefined();
});

for (const misplaced of MISPLACED_HOOKS) {
  test(`${misplaced.name} reports its hook name outside a bridge session provider`, () => {
    render(
      <MessageBoundary>
        <MisplacedHook useHook={misplaced.useHook} />
      </MessageBoundary>,
    );

    expect(screen.getByText(misplaced.message).textContent).toBe(misplaced.message);
  });
}
