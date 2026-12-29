import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import { useRequiredContext } from '../../shared/context/useRequiredContext';
import { errorText } from '../../shared/errorText';
import { useNotifyError } from '../../shared/ui/notification/ErrorNotifications';
import { BridgeSessionScope } from '../bridge/BridgeSessionProvider';
import { accountIdentityKey, restorableSelection } from '../bridge/lastChartSelection/lastChartSelection';
import { loadSavedBarsForWindow } from '../bridge/savedBars/savedBarsPicture';
import { useSharedBridge } from '../bridge/SharedBridgeProvider';
import type { ChartGroup, ChartSync, SavedChart } from '../chart-groups/chartGroups';
import { createTauriChartGroupsBackend, type ChartGroupsBackend } from '../chart-groups/chartGroupsBackend';
import { ChartWorkspaceScope } from '../chart/ChartWorkspaceProvider';
import { ChartSettingsScope } from '../chart/chartSettings/ChartSettingsProvider';
import { ChartHistoryScope } from '../chart/history/ChartHistoryProvider';
import type { ChartLayoutSizes } from '../chart/layout/chartLayoutSizes';
import type { ChartLayout } from '../chart/layout/chartLayouts';
import { createChartTabActions, type ChartTabActions } from './chartTabActions';
import { chartsForLayout } from './chartsForLayout';
import type { OpenChart } from './openChart';
import { createOpenChartActions, type OpenChartActions } from './openChartActions';
import {
  activeChartOf,
  allLiveChartsOf,
  createOpenChartsStore,
  hiddenTabsOf,
  openSavedChart,
  type HiddenTabCache,
  type OpenChartsFields,
  type OpenChartsStore,
} from './openChartsStore';
import { createWindowSends } from './windowSends';

/**
 * What a window's open charts are provided as: their store, the tabs they are saved as, and how another
 * chart, layout or size takes over.
 */
interface OpenChartsValue {
  readonly store: OpenChartsStore;
  readonly tabActions: ChartTabActions;
  readonly activateChart: (key: string) => void;
  readonly changeLayout: (layout: ChartLayout) => void;
  readonly closeChart: (key: string) => void;
  readonly resizeLayout: (layoutId: string, sizes: ChartLayoutSizes) => void;
  readonly saveLayoutSizes: () => void;
  readonly setSync: (sync: ChartSync) => void;
}

const OpenChartsContext = createContext<OpenChartsValue | null>(null);

const noAction = (): void => undefined;

/** What a scope given only a store answers with: it changes no chart, layout, divider, sync switch or tab. */
const NO_ACTIONS: Omit<OpenChartsValue, 'store'> = {
  tabActions: {
    showTab: noAction,
    addTab: noAction,
    closeTab: noAction,
    renameTab: noAction,
    reorderTabs: noAction,
  },
  activateChart: noAction,
  changeLayout: noAction,
  closeChart: noAction,
  resizeLayout: noAction,
  saveLayoutSizes: noAction,
  setSync: noAction,
};

/**
 * The saved groups with the charts the active group's layout has panes for and does not hold yet: the
 * missing ones are created one after the other before the store is made. A refused answer is reported,
 * and the window opens the charts there are.
 */
async function groupsWithLayoutCharts(
  backend: ChartGroupsBackend,
  groups: readonly ChartGroup[],
  onFailed: (error: unknown) => void,
): Promise<readonly ChartGroup[]> {
  const active = groups.find((group) => group.isActive);
  if (active === undefined || active.charts.length >= active.layout.paneCount) {
    return groups;
  }
  try {
    const { groupCharts } = await chartsForLayout(backend, active, active.layout);
    return groups.map((group) => (group === active ? { ...active, charts: groupCharts } : group));
  } catch (error: unknown) {
    onFailed(error);
    return groups;
  }
}

/** Holds the window's open charts for its lifetime, so the surfaces they share read the one active chart. */
export function OpenChartsProvider({ children }: { children: ReactNode }) {
  const shared = useSharedBridge();
  const notifyError = useNotifyError();
  // One store for the lifetime of the window: the charts it holds outlive every surface that shows them.
  const [openCharts, setOpenCharts] = useState<OpenChartsValue | undefined>(undefined);

  useEffect(() => {
    let unmounted = false;
    const backend = createTauriChartGroupsBackend();
    const reportFailure = (error: unknown) => notifyError(errorText(error));

    const mountWindow = (store: OpenChartsStore): void => {
      // One queue for the window: a layout change and a tab change take their turns in it, so neither
      // overtakes the other.
      const sends = createWindowSends(store.getState().activeKey);
      /** Opens one saved chart of `groups`, which the charts a tab move opens come from. */
      const openChart = (groups: readonly ChartGroup[], chart: SavedChart): OpenChart =>
        openSavedChart(shared, { groups, backend, onSaveFailed: reportFailure }, chart);
      const preloadSavedBars = async (charts: readonly OpenChart[]): Promise<void> => {
        const status = shared.stores.connection.getState().status;
        const account = shared.stores.account.getState().account;
        const accountKey = accountIdentityKey(account?.accountLogin, account?.brokerServer);
        if (status.state !== 'connected' || accountKey === undefined) {
          return;
        }
        await Promise.all(
          charts.map(async (chart) => {
            const saved = restorableSelection(chart.session.selection.load(accountKey), status.supportedTimeframes);
            if (saved === undefined) {
              return;
            }
            const bars = await loadSavedBarsForWindow(chart.workspace.chartBridge, accountKey, saved);
            if (bars !== undefined && bars.length > 0) {
              chart.session.preloadedSavedBarsRef.current = { accountKey, selection: saved, bars };
              chart.session.setSavedBarsShown(true);
            }
          }),
        );
      };
      const actions = createOpenChartActions({ store, backend, openChart, onFailed: reportFailure, sends });
      const tabActions = createChartTabActions({
        store,
        backend,
        openChart,
        preloadSavedBars,
        onFailed: reportFailure,
        sends,
      });
      // The window's key listeners are effects, so the charts must be mounted and those effects attached
      // in one synchronous step; without flushSync the window is on screen before its listeners listen and
      // a key pressed in between is lost.
      flushSync(() =>
        setOpenCharts({
          store,
          tabActions,
          activateChart: actions.activateChart,
          changeLayout: actions.changeLayout,
          closeChart: actions.closeChart,
          resizeLayout: actions.resizeLayout,
          saveLayoutSizes: actions.saveLayoutSizes,
          setSync: actions.setSync,
        }),
      );
    };

    /** Opens the window over the saved groups, mounting its charts however the backend answers them. */
    const openWindow = async (): Promise<void> => {
      let groups: readonly ChartGroup[] | undefined;
      try {
        groups = await backend.loadGroups();
      } catch (error: unknown) {
        if (!unmounted) {
          // A refused load is reported, and the window opens one chart without a group.
          reportFailure(error);
        }
      }
      if (unmounted) {
        return;
      }
      let store: OpenChartsStore;
      if (groups === undefined) {
        store = createOpenChartsStore(shared);
      } else {
        const withCharts = await groupsWithLayoutCharts(backend, groups, reportFailure);
        if (unmounted) {
          return;
        }
        store = createOpenChartsStore(shared, { groups: withCharts, backend, onSaveFailed: reportFailure });
      }
      // Every other chart command names a chart the backend has open, so it hears which charts are open
      // before the charts mount and send any command of their own. A refused answer is reported, and the
      // charts mount anyway rather than leave the window empty.
      const { charts, activeKey, group } = store.getState();
      if (group !== undefined) {
        try {
          await backend.showCharts(
            charts.map((chart) => chart.key),
            activeKey,
          );
        } catch (error: unknown) {
          reportFailure(error);
        }
        if (unmounted) {
          return;
        }
      }
      mountWindow(store);
    };

    void openWindow();
    return () => {
      unmounted = true;
    };
  }, [notifyError, shared]);

  if (openCharts === undefined) {
    return null;
  }
  return <OpenChartsContext value={openCharts}>{children}</OpenChartsContext>;
}

/**
 * Provides the open charts a caller already holds, so every surface reads the one store it was given.
 * The actions are the caller's own, so a scope given only a store changes nothing of its window.
 */
export function OpenChartsScope({
  store,
  tabActions = NO_ACTIONS.tabActions,
  activateChart = NO_ACTIONS.activateChart,
  changeLayout = NO_ACTIONS.changeLayout,
  closeChart = NO_ACTIONS.closeChart,
  resizeLayout = NO_ACTIONS.resizeLayout,
  saveLayoutSizes = NO_ACTIONS.saveLayoutSizes,
  setSync = NO_ACTIONS.setSync,
  children,
}: { store: OpenChartsStore; children: ReactNode } & Partial<Omit<OpenChartsValue, 'store'>>) {
  const value = useMemo<OpenChartsValue>(
    () => ({ store, tabActions, activateChart, changeLayout, closeChart, resizeLayout, saveLayoutSizes, setSync }),
    [store, tabActions, activateChart, changeLayout, closeChart, resizeLayout, saveLayoutSizes, setSync],
  );
  return <OpenChartsContext value={value}>{children}</OpenChartsContext>;
}

export function useOpenChartsValue(): OpenChartsValue {
  return useRequiredContext(OpenChartsContext, 'useOpenCharts must be used inside OpenChartsProvider.');
}

export function useOpenChartsStore(): OpenChartsStore {
  return useOpenChartsValue().store;
}

/** What `selector` reads of the window's open charts, subscribed to the store that holds them. */
function useOpenChartsState<Selected>(selector: (state: OpenChartsFields) => Selected): Selected {
  return useStore(useOpenChartsStore(), selector);
}

/** Every chart the window has open on the visible tab, the active one among them. */
export function useOpenCharts(): readonly OpenChart[] {
  return useOpenChartsState((state) => state.charts);
}

/** Visited tabs kept mounted and live behind the visible tab, most-recently-used first. */
export function useHiddenTabs(): readonly HiddenTabCache[] {
  return useOpenChartsState(hiddenTabsOf);
}

function allLiveChartsReader(store: OpenChartsStore): () => readonly OpenChart[] {
  let lastCharts: readonly OpenChart[] | undefined;
  let lastHidden: readonly HiddenTabCache[] | undefined;
  let lastGroups: readonly ChartGroup[] | undefined;
  let lastGroup: ChartGroup | undefined;
  let cached!: readonly OpenChart[];
  return () => {
    const state = store.getState();
    if (
      state.charts !== lastCharts ||
      state.hiddenTabs !== lastHidden ||
      state.groups !== lastGroups ||
      state.group !== lastGroup
    ) {
      lastCharts = state.charts;
      lastHidden = state.hiddenTabs;
      lastGroups = state.groups;
      lastGroup = state.group;
      cached = allLiveChartsOf(state);
    }
    return cached;
  };
}

/** Every live chart across the visible tab and cached hidden tabs, in stable tab order. */
export function useAllLiveCharts(): readonly OpenChart[] {
  const store = useOpenChartsStore();
  const subscribe = useCallback((onChange: () => void) => store.subscribe(onChange), [store]);
  const readCharts = useMemo(() => allLiveChartsReader(store), [store]);
  return useSyncExternalStore(subscribe, readCharts);
}

const NOOP_SUBSCRIBE = (): (() => void) => () => undefined;

/** The active tab's group id when inside `OpenChartsProvider`, else undefined. */
export function useOptionalShownTabId(): string | undefined {
  const context = useContext(OpenChartsContext);
  const subscribe = useCallback(
    (onChange: () => void) => (context === null ? NOOP_SUBSCRIBE() : context.store.subscribe(onChange)),
    [context],
  );
  const getSnapshot = useCallback(() => context?.store.getState().group?.groupId, [context]);
  return useSyncExternalStore(subscribe, getSnapshot);
}

export function useActiveChart(): OpenChart {
  return useOpenChartsState(activeChartOf);
}

export function useActiveChartKey(): string {
  return useOpenChartsState((state) => state.activeKey);
}

/** Makes another open chart the window's active one, telling the backend before the group is saved. */
export function useActivateChart(): (key: string) => void {
  return useOpenChartsValue().activateChart;
}

/** Changes the layout the window draws its charts in, creating or hiding charts as that layout needs. */
export function useChangeLayout(): (layout: ChartLayout) => void {
  return useOpenChartsValue().changeLayout;
}

/** Closes one chart from a multi-chart layout and adjusts the layout to the remaining charts. */
export function useCloseChart(): (key: string) => void {
  return useOpenChartsValue().closeChart;
}

/** Both halves of a divider's move: the store change at once, and the one save when the divider is let go. */
export function useResizeLayout(): Pick<OpenChartActions, 'resizeLayout' | 'saveLayoutSizes'> {
  const { resizeLayout, saveLayoutSizes } = useOpenChartsValue();
  return useMemo(() => ({ resizeLayout, saveLayoutSizes }), [resizeLayout, saveLayoutSizes]);
}

/** Takes the window's sync switches: the store at once, then one save of the group it holds at that turn. */
export function useSetChartSync(): (sync: ChartSync) => void {
  return useOpenChartsValue().setSync;
}

export function useChartGroup(): ChartGroup | undefined {
  return useOpenChartsState((state) => state.group);
}

/** What the window reads of one open chart while it answers for every open chart at once. */
export type ChartMarketState = ReturnType<OpenChart['session']['stores']['market']['getState']>;

/**
 * Subscribes to every open chart's market store, following the charts the window holds: any change of any
 * chart's market data reaches `onChange`, and so does a chart joining the window or leaving it.
 */
function subscribeEveryMarket(store: OpenChartsStore, onChange: () => void): () => void {
  let followed: readonly OpenChart[] = [];
  let unsubscribes: (() => void)[] = [];
  const followCharts = (): void => {
    const charts = store.getState().charts;
    if (charts === followed) {
      return;
    }
    for (const unsubscribe of unsubscribes) {
      unsubscribe();
    }
    followed = charts;
    unsubscribes = charts.map((chart) => chart.session.stores.market.subscribe(onChange));
  };
  followCharts();
  const unsubscribeCharts = store.subscribe(() => {
    followCharts();
    onChange();
  });
  return () => {
    unsubscribeCharts();
    for (const unsubscribe of unsubscribes) {
      unsubscribe();
    }
  };
}

/**
 * Whether every open chart satisfies `selector`, subscribed to each chart's own market store: one answer for the
 * window, which with one open chart is exactly what that chart's own market state says.
 */
export function useEveryOpenChart(selector: (market: ChartMarketState) => boolean): boolean {
  const store = useOpenChartsStore();
  const subscribe = useCallback((onChange: () => void) => subscribeEveryMarket(store, onChange), [store]);
  return useSyncExternalStore(subscribe, () =>
    store.getState().charts.every((chart) => selector(chart.session.stores.market.getState())),
  );
}

/**
 * Answers whether a chart is the one the window's shared surfaces follow. The answer is read from the
 * store when asked, so a listener built for one chart follows whichever chart took over.
 */
export function useIsActiveChart(): (chartKey: string) => boolean {
  const store = useOpenChartsStore();
  return useCallback((chartKey: string) => store.getState().activeKey === chartKey, [store]);
}

/**
 * The active chart's symbol, read when asked: the shared bridge listeners follow whichever chart is
 * active without being rebuilt, and every reply they receive answers that chart's symbol.
 */
export function useActiveChartSymbolRef(): { current: string | undefined } {
  const store = useOpenChartsStore();
  return useMemo(
    () => ({
      get current(): string | undefined {
        return activeChartOf(store.getState()).session.currentSymbol.current;
      },
    }),
    [store],
  );
}

/** Nests one chart's four records, so its pane and the surfaces that follow it read that chart alone. */
export function OpenChartScope({ chart, children }: { chart: OpenChart; children: ReactNode }) {
  return (
    <ChartWorkspaceScope workspace={chart.workspace}>
      <BridgeSessionScope session={chart.session}>
        <ChartSettingsScope record={chart.settings}>
          <ChartHistoryScope record={chart.history}>{children}</ChartHistoryScope>
        </ChartSettingsScope>
      </BridgeSessionScope>
    </ChartWorkspaceScope>
  );
}

/**
 * The chart the window's shared surfaces follow. It carries no key, so another chart becoming active
 * hands those surfaces the other chart's records without remounting them.
 */
export function ActiveChartScope({ children }: { children: ReactNode }) {
  return <OpenChartScope chart={useActiveChart()}>{children}</OpenChartScope>;
}
