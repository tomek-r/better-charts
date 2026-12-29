// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { minimalChart } from '../e2e/helpers/openChartsWindow';
import { SharedBridgeProvider, useSharedBridge } from '../src/features/bridge/SharedBridgeProvider';
import { evenLayoutSizes } from '../src/features/chart/layout/chartLayoutSizes';
import { DEFAULT_CHART_LAYOUT, findChartLayout } from '../src/features/chart/layout/chartLayouts';
import { useChartTabActions } from '../src/features/open-charts/chartTabs';
import {
  OpenChartsProvider,
  OpenChartsScope,
  useAllLiveCharts,
  useCloseChart,
  useHiddenTabs,
  useOpenChartsStore,
  useOptionalShownTabId,
} from '../src/features/open-charts/OpenChartsProvider';
import { createFieldStore } from '../src/shared/store/fieldStore';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createTauriHost } from './helpers/tauriHost';

// The provider hooks own every shape used here, so the shapes are derived instead of restated.
type SharedBridge = ReturnType<typeof useSharedBridge>;
type OpenChartsStore = ReturnType<typeof useOpenChartsStore>;
type OpenChartsState = ReturnType<OpenChartsStore['getState']>;
type OpenChart = OpenChartsState['charts'][number];
type ChartGroup = OpenChartsState['groups'][number];
type SavedChart = ChartGroup['charts'][number];
type ChartSelection = SavedChart['selections'] extends ReadonlyMap<string, infer Selection> ? Selection : never;
type HiddenTabCache = NonNullable<OpenChartsState['hiddenTabs']>[number];
type TabActions = ReturnType<typeof useChartTabActions>;
type LiveCharts = ReturnType<typeof useAllLiveCharts>;
type BridgeStatus = ReturnType<SharedBridge['stores']['connection']['getState']>['status'];
type AccountSnapshot = ReturnType<SharedBridge['stores']['account']['getState']>['account'];

const ACTIVE_ACCOUNT_KEY = '7001@Demo-Server';
const ACTIVE_ACCOUNT_LOGIN = '7001';
const BROKER_SERVER = 'Demo-Server';
const FIRST_TAB = 'g1';
const SECOND_TAB = 'g2';
const THIRD_TAB = 'g3';
const SELECTED_SYMBOL = 'EURUSD';
const SELECTED_TIMEFRAME = 'M5';

const CONNECTED_STATUS: BridgeStatus = {
  state: 'connected',
  message: 'Connected',
  supportedTimeframes: ['M5', 'H1'],
};
const RESTRICTED_STATUS: BridgeStatus = { ...CONNECTED_STATUS, supportedTimeframes: ['H1'] };
const DISCONNECTED_STATUS: BridgeStatus = { ...CONNECTED_STATUS, state: 'disconnected' };

const ACCOUNT: NonNullable<AccountSnapshot> = {
  accountLogin: ACTIVE_ACCOUNT_LOGIN,
  brokerServer: BROKER_SERVER,
  balance: '10000',
  equity: '10000',
  margin: '0',
  freeMargin: '10000',
  currency: 'USD',
  marginLevel: '0',
  leverage: 100,
  marginMode: 0,
  tradeAllowed: true,
  expertAllowed: true,
};

const CANDLES = [
  {
    timeMs: 1_700_000_000_000,
    open: 1.1,
    high: 1.2,
    low: 1.0,
    close: 1.15,
    tickVolume: 10,
    spread: 1,
    realVolume: 5,
  },
];

const RAW_GROUPS = [
  {
    groupId: FIRST_TAB,
    name: 'First',
    layoutId: 'single',
    layoutSizes: null,
    sync: { symbol: false, interval: false, crosshair: false, time: false, dateRange: false },
    activeChartId: 'c1',
    isActive: true,
    charts: [{ chartId: 'c1', templateId: 'default', selections: {} }],
  },
  {
    groupId: SECOND_TAB,
    name: 'Second',
    layoutId: 'single',
    layoutSizes: null,
    sync: { symbol: false, interval: false, crosshair: false, time: false, dateRange: false },
    activeChartId: 'c2',
    isActive: false,
    charts: [
      {
        chartId: 'c2',
        templateId: 'default',
        selections: {
          [ACTIVE_ACCOUNT_KEY]: { symbol: SELECTED_SYMBOL, timeframe: SELECTED_TIMEFRAME },
        },
      },
    ],
  },
];

const captured: {
  shared?: SharedBridge;
  tabActions?: TabActions;
  store?: OpenChartsStore;
} = {};

let host: ReturnType<typeof createTauriHost>;

beforeEach(() => {
  host = createTauriHost();
  captured.shared = undefined;
  captured.tabActions = undefined;
  captured.store = undefined;
});

afterEach(() => {
  cleanup();
  host.restore();
  vi.restoreAllMocks();
});

function makeSavedChart(chartId: string): SavedChart {
  return { chartId, templateId: 'default', selections: new Map<string, ChartSelection>() };
}

function makeGroup(groupId: string, chartIds: readonly string[]): ChartGroup {
  const layout = findChartLayout('columns-1-1') ?? DEFAULT_CHART_LAYOUT;
  const charts = chartIds.map((chartId) => makeSavedChart(chartId));
  return {
    groupId,
    name: undefined,
    layout,
    sizes: evenLayoutSizes(layout),
    sync: { symbol: false, interval: false, crosshair: false, time: false, dateRange: false },
    activeChartId: charts[0]?.chartId ?? '',
    isActive: false,
    charts,
  };
}

function makeTabWindow(groupId: string, chartKeys: readonly string[]): HiddenTabCache {
  return { groupId, charts: chartKeys.map((key) => minimalChart(key)) };
}

function makeState(overrides: Partial<OpenChartsState> = {}): OpenChartsState {
  return {
    charts: overrides.charts ?? [],
    activeKey: overrides.activeKey ?? '',
    group: overrides.group,
    groups: overrides.groups ?? [],
    hiddenTabs: overrides.hiddenTabs ?? [],
  };
}

function chartKeys(charts: LiveCharts | undefined): string[] {
  return (charts ?? []).map((chart) => chart.key);
}

function renderLiveCharts(store: OpenChartsStore) {
  const rendered: LiveCharts[] = [];
  function LiveChartsProbe() {
    rendered.push(useAllLiveCharts());
    return null;
  }
  const scopeOf = (scopeStore: OpenChartsStore) => (
    <OpenChartsScope store={scopeStore}>
      <LiveChartsProbe />
    </OpenChartsScope>
  );
  const view = render(scopeOf(store));
  return {
    latest: (): LiveCharts | undefined => rendered.at(-1),
    rerenderWith: (nextStore: OpenChartsStore) => view.rerender(scopeOf(nextStore)),
  };
}

function ShownTabProbe() {
  return <span data-testid="shown-tab">{useOptionalShownTabId() ?? 'none'}</span>;
}

describe('useHiddenTabs', () => {
  it('reads an empty default and follows hiddenTabs updates', () => {
    const store = createFieldStore(makeState());
    const seen: string[][] = [];
    function HiddenTabsProbe() {
      seen.push(useHiddenTabs().map((tab) => tab.groupId));
      return null;
    }

    render(
      <OpenChartsScope store={store}>
        <HiddenTabsProbe />
      </OpenChartsScope>,
    );
    expect(seen.at(-1)).toEqual([]);

    act(() => {
      store.setState({ hiddenTabs: [makeTabWindow(SECOND_TAB, ['c2'])] });
    });

    expect(seen.at(-1)).toEqual([SECOND_TAB]);
  });
});

function CloseChartProbe({ onReady }: { readonly onReady: (close: ReturnType<typeof useCloseChart>) => void }) {
  const close = useCloseChart();
  useEffect(() => {
    onReady(close);
  }, [close, onReady]);
  return null;
}

describe('useCloseChart', () => {
  it('returns the callback handed to the scope', () => {
    const closeChart = vi.fn();
    const onReady = vi.fn();

    render(
      <OpenChartsScope store={createFieldStore(makeState())} closeChart={closeChart}>
        <CloseChartProbe onReady={onReady} />
      </OpenChartsScope>,
    );

    expect(onReady).toHaveBeenCalledWith(closeChart);
  });

  it('falls back to a no-op when the scope has no callback', () => {
    const onReady = vi.fn();

    render(
      <OpenChartsScope store={createFieldStore(makeState())}>
        <CloseChartProbe onReady={onReady} />
      </OpenChartsScope>,
    );

    expect(onReady.mock.calls.at(-1)?.[0]).toBeTypeOf('function');
  });
});

describe('useAllLiveCharts', () => {
  it('keeps the same array when only the active chart key changes', () => {
    const store = createFieldStore(makeState({ charts: [minimalChart('c1')], activeKey: 'c1' }));
    const { latest } = renderLiveCharts(store);
    const first = latest();

    act(() => {
      store.setState({ activeKey: 'c9' });
    });

    expect(latest()).toBe(first);
  });

  it('recomputes when the visible charts change', () => {
    const store = createFieldStore(makeState({ charts: [minimalChart('c1')] }));
    const { latest } = renderLiveCharts(store);
    const first = latest();

    act(() => {
      store.setState({ charts: [minimalChart('c1'), minimalChart('c2')] });
    });

    expect(latest()).not.toBe(first);
  });

  function twoTabLiveStore(withHiddenTab: boolean) {
    const firstTab = makeGroup(FIRST_TAB, ['c1']);
    const secondTab = makeGroup(SECOND_TAB, ['c2']);
    const store = createFieldStore(
      makeState({
        charts: [minimalChart('c1')],
        activeKey: 'c1',
        groups: [firstTab, secondTab],
        group: firstTab,
        hiddenTabs: withHiddenTab ? [makeTabWindow(SECOND_TAB, ['c2'])] : [],
      }),
    );
    return { firstTab, secondTab, store, ...renderLiveCharts(store) };
  }

  it('recomputes when the hidden tabs change', () => {
    const { store, latest } = twoTabLiveStore(false);
    const first = latest();

    act(() => {
      store.setState({ hiddenTabs: [makeTabWindow(SECOND_TAB, ['c2'])] });
    });

    expect(latest()).not.toBe(first);
  });

  it('recomputes and reorders the live charts when the tabs are reordered', () => {
    const { firstTab, secondTab, store, latest } = twoTabLiveStore(true);
    const first = latest();
    const keysBefore = chartKeys(first);

    act(() => {
      store.setState({ groups: [secondTab, firstTab] });
    });

    expect(latest()).not.toBe(first);
    expect(chartKeys(latest())).toEqual([...keysBefore].reverse());
  });

  it('recomputes when only the shown tab changes', () => {
    const { secondTab, store, latest } = twoTabLiveStore(true);
    const first = latest();

    act(() => {
      store.setState({ group: secondTab });
    });

    expect(latest()).not.toBe(first);
  });

  it('follows the store the scope is given', () => {
    const firstStore = createFieldStore(makeState({ charts: [minimalChart('c1')] }));
    const secondStore = createFieldStore(makeState({ charts: [minimalChart('c2')] }));
    const { latest, rerenderWith } = renderLiveCharts(firstStore);
    expect(chartKeys(latest())).toEqual(['c1']);

    rerenderWith(secondStore);
    expect(chartKeys(latest())).toEqual(['c2']);

    act(() => {
      secondStore.setState({ charts: [minimalChart('c3')] });
    });
    expect(chartKeys(latest())).toEqual(['c3']);

    act(() => {
      firstStore.setState({ charts: [minimalChart('c4')] });
    });
    expect(chartKeys(latest())).toEqual(['c3']);
  });
});

describe('useOptionalShownTabId', () => {
  it('returns undefined outside a scope', () => {
    const { getByTestId } = render(<ShownTabProbe />);

    expect(getByTestId('shown-tab').textContent).toBe('none');
  });

  it('returns undefined while no tab is shown', () => {
    const store = createFieldStore(makeState());
    const { getByTestId } = render(
      <OpenChartsScope store={store}>
        <ShownTabProbe />
      </OpenChartsScope>,
    );

    expect(getByTestId('shown-tab').textContent).toBe('none');
  });

  it('follows the shown tab of the store', () => {
    const store = createFieldStore(makeState({ group: makeGroup(FIRST_TAB, ['c1']) }));
    const { getByTestId } = render(
      <OpenChartsScope store={store}>
        <ShownTabProbe />
      </OpenChartsScope>,
    );
    expect(getByTestId('shown-tab').textContent).toBe(FIRST_TAB);

    act(() => {
      store.setState({ group: makeGroup(SECOND_TAB, ['c2']) });
    });

    expect(getByTestId('shown-tab').textContent).toBe(SECOND_TAB);
  });

  it('follows the store the scope is swapped to', () => {
    const firstStore = createFieldStore(makeState({ group: makeGroup(FIRST_TAB, ['c1']) }));
    const secondStore = createFieldStore(makeState({ group: makeGroup(SECOND_TAB, ['c2']) }));
    const { getByTestId, rerender } = render(
      <OpenChartsScope store={firstStore}>
        <ShownTabProbe />
      </OpenChartsScope>,
    );
    expect(getByTestId('shown-tab').textContent).toBe(FIRST_TAB);

    rerender(
      <OpenChartsScope store={secondStore}>
        <ShownTabProbe />
      </OpenChartsScope>,
    );
    expect(getByTestId('shown-tab').textContent).toBe(SECOND_TAB);

    act(() => {
      secondStore.setState({ group: makeGroup(THIRD_TAB, ['c3']) });
    });
    expect(getByTestId('shown-tab').textContent).toBe(THIRD_TAB);
  });
});

function BridgeCapture() {
  const shared = useSharedBridge();
  useEffect(() => {
    captured.shared = shared;
  }, [shared]);
  return null;
}

function ProviderProbe() {
  const tabActions = useChartTabActions();
  const store = useOpenChartsStore();
  useEffect(() => {
    captured.tabActions = tabActions;
    captured.store = store;
  }, [tabActions, store]);
  return null;
}

function stubChartsWindow(loadCachedBars: () => unknown): void {
  host.replies['load_chart_groups'] = () => RAW_GROUPS;
  host.replies['show_charts'] = () => undefined;
  host.replies['activate_chart_group'] = () => undefined;
  host.replies['load_cached_bars'] = loadCachedBars;
}

async function mountProvider(loadCachedBars: () => unknown): Promise<void> {
  stubChartsWindow(loadCachedBars);
  render(
    <ErrorNotificationsProvider>
      <SharedBridgeProvider>
        <BridgeCapture />
        <OpenChartsProvider>
          <ProviderProbe />
        </OpenChartsProvider>
      </SharedBridgeProvider>
    </ErrorNotificationsProvider>,
  );
  await waitFor(() => {
    expect(captured.tabActions).toBeDefined();
    expect(captured.shared).toBeDefined();
  });
}

function setBridge(status: BridgeStatus): void {
  captured.shared?.stores.connection.setState({ status });
  captured.shared?.stores.account.setState({ account: ACCOUNT });
}

async function showSecondTab(): Promise<void> {
  await act(async () => {
    await Promise.resolve(captured.tabActions?.showTab(SECOND_TAB));
  });
}

function visibleChart(): OpenChart | undefined {
  return captured.store?.getState().charts.at(0);
}

describe('OpenChartsProvider saved-bar preloading', () => {
  it('preloads the cached bars of the shown saved selection', async () => {
    const loadCachedBars = vi.fn(() => CANDLES);
    await mountProvider(loadCachedBars);
    setBridge(CONNECTED_STATUS);

    await showSecondTab();

    await waitFor(() => {
      expect(visibleChart()?.session.preloadedSavedBarsRef.current).toBeDefined();
    });
    expect(loadCachedBars).toHaveBeenCalled();
    expect(visibleChart()?.session.preloadedSavedBarsRef.current).toEqual({
      accountKey: ACTIVE_ACCOUNT_KEY,
      selection: { symbol: SELECTED_SYMBOL, timeframe: SELECTED_TIMEFRAME },
      bars: CANDLES,
    });
    expect(visibleChart()?.session.stores.market.getState().savedBarsShown).toBe(true);
  });

  it('loads no bars while the bridge is not connected', async () => {
    const loadCachedBars = vi.fn(() => CANDLES);
    await mountProvider(loadCachedBars);
    setBridge(DISCONNECTED_STATUS);

    await showSecondTab();

    expect(loadCachedBars).not.toHaveBeenCalled();
  });

  it('loads no bars without an account', async () => {
    const loadCachedBars = vi.fn(() => CANDLES);
    await mountProvider(loadCachedBars);
    captured.shared?.stores.connection.setState({ status: CONNECTED_STATUS });

    await showSecondTab();

    expect(loadCachedBars).not.toHaveBeenCalled();
  });

  it('loads no bars for a selection the bridge cannot restore', async () => {
    const loadCachedBars = vi.fn(() => CANDLES);
    await mountProvider(loadCachedBars);
    setBridge(RESTRICTED_STATUS);

    await showSecondTab();

    expect(loadCachedBars).not.toHaveBeenCalled();
  });

  it('keeps the saved bars hidden when the window has none cached', async () => {
    const loadCachedBars = vi.fn((): unknown[] => []);
    await mountProvider(loadCachedBars);
    setBridge(CONNECTED_STATUS);

    await showSecondTab();

    await waitFor(() => {
      expect(loadCachedBars).toHaveBeenCalled();
    });
    expect(visibleChart()?.session.preloadedSavedBarsRef.current).toBeUndefined();
    expect(visibleChart()?.session.stores.market.getState().savedBarsShown).toBe(false);
  });
});
