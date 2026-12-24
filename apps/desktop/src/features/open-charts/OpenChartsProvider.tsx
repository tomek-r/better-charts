import { createContext, useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import { useRequiredContext } from '../../shared/context/useRequiredContext';
import { errorText } from '../../shared/errorText';
import { useNotifyError } from '../../shared/ui/notification/ErrorNotifications';
import { BridgeSessionScope } from '../bridge/BridgeSessionProvider';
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
  createOpenChartsStore,
  openSavedChart,
  type OpenChartsStore,
  type SavedChartGroups,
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
  readonly resizeLayout: (layoutId: string, sizes: ChartLayoutSizes) => void;
  readonly saveLayoutSizes: () => void;
  readonly setSync: (sync: ChartSync) => void;
}

const OpenChartsContext = createContext<OpenChartsValue | null>(null);

/** A caller that provides a store alone names no other chart its window could make active. */
const NO_ACTIVATION = (): void => undefined;

/** A caller that provides a store alone changes no layout of its window. */
const NO_LAYOUT_CHANGE = (): void => undefined;

/** A caller that provides a store alone moves no divider of its window. */
const NO_RESIZE = (): void => undefined;

/** A caller that provides a store alone saves no size its window took. */
const NO_SAVE_SIZES = (): void => undefined;

/** A caller that provides a store alone stores no sync switch of its window. */
const NO_SYNC = (): void => undefined;

/** Does nothing, for a caller that provides a store alone and so changes no tab of its window. */
const NO_TAB_ACTION = (): void => undefined;

/** A caller that provides a store alone changes no tab of its window. */
const NO_TAB_ACTIONS: ChartTabActions = {
  showTab: NO_TAB_ACTION,
  addTab: NO_TAB_ACTION,
  closeTab: NO_TAB_ACTION,
  renameTab: NO_TAB_ACTION,
  reorderTabs: NO_TAB_ACTION,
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
    /** The saved groups a window opens its charts from, as the store reads them. */
    const savedGroups = (groups: readonly ChartGroup[]): SavedChartGroups => ({
      groups,
      backend,
      onSaveFailed: reportFailure,
    });
    // The window's key listeners are effects, so the charts must be mounted and those effects attached
    // in one synchronous step; without flushSync the window is on screen before its listeners listen
    // and a key pressed in between is lost.
    const mountCharts = (next: OpenChartsStore) => {
      // One queue for the window: a layout change and a tab change take their turns in it, so neither
      // overtakes the other.
      const sends = createWindowSends(next.getState().activeKey);
      /** Opens one saved chart of `groups`, which the charts a tab move opens come from. */
      const openChart = (groups: readonly ChartGroup[], chart: SavedChart): OpenChart =>
        openSavedChart(shared, savedGroups(groups), chart);
      const actions = createOpenChartActions({ store: next, backend, openChart, onFailed: reportFailure, sends });
      const tabActions = createChartTabActions({ store: next, backend, openChart, onFailed: reportFailure, sends });
      flushSync(() =>
        setOpenCharts({
          store: next,
          tabActions,
          activateChart: actions.activateChart,
          changeLayout: actions.changeLayout,
          resizeLayout: actions.resizeLayout,
          saveLayoutSizes: actions.saveLayoutSizes,
          setSync: actions.setSync,
        }),
      );
    };
    // Every other chart command names a chart the backend has open, so it hears which charts are open
    // before the charts mount and send any command of their own. A refused answer is reported, and the
    // charts mount anyway rather than leave the window empty.
    const showThenMount = async (next: OpenChartsStore): Promise<void> => {
      const { charts, activeKey, group } = next.getState();
      if (group !== undefined) {
        try {
          await backend.showCharts(
            charts.map((chart) => chart.key),
            activeKey,
          );
        } catch (error: unknown) {
          notifyError(errorText(error));
        }
      }
      if (unmounted) {
        return;
      }
      mountCharts(next);
    };
    /** Opens the window over the saved groups `groups`, once the active group has every chart it draws. */
    const openSavedGroups = async (groups: readonly ChartGroup[]): Promise<void> => {
      const withCharts = await groupsWithLayoutCharts(backend, groups, reportFailure);
      if (unmounted) {
        return;
      }
      await showThenMount(createOpenChartsStore(shared, savedGroups(withCharts)));
    };
    backend.loadGroups().then(
      (groups) => {
        if (unmounted) {
          return;
        }
        return openSavedGroups(groups);
      },
      (error: unknown) => {
        if (unmounted) {
          return;
        }
        notifyError(errorText(error));
        return showThenMount(createOpenChartsStore(shared));
      },
    );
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
 * The actions are the caller's own, so a scope given only a store makes no chart active, changes no layout,
 * moves no divider, stores no sync switch and changes no tab.
 */
export function OpenChartsScope({
  store,
  tabActions = NO_TAB_ACTIONS,
  activateChart = NO_ACTIVATION,
  changeLayout = NO_LAYOUT_CHANGE,
  resizeLayout = NO_RESIZE,
  saveLayoutSizes = NO_SAVE_SIZES,
  setSync = NO_SYNC,
  children,
}: {
  store: OpenChartsStore;
  tabActions?: ChartTabActions;
  activateChart?: (key: string) => void;
  changeLayout?: (layout: ChartLayout) => void;
  resizeLayout?: (layoutId: string, sizes: ChartLayoutSizes) => void;
  saveLayoutSizes?: () => void;
  setSync?: (sync: ChartSync) => void;
  children: ReactNode;
}) {
  const value = useMemo<OpenChartsValue>(
    () => ({ store, tabActions, activateChart, changeLayout, resizeLayout, saveLayoutSizes, setSync }),
    [store, tabActions, activateChart, changeLayout, resizeLayout, saveLayoutSizes, setSync],
  );
  return <OpenChartsContext value={value}>{children}</OpenChartsContext>;
}

/** What the window's open charts are provided as to the surfaces that read them. */
export function useOpenChartsValue(): OpenChartsValue {
  return useRequiredContext(OpenChartsContext, 'useOpenCharts must be used inside OpenChartsProvider.');
}

/** The store holding the window's open charts, which the hooks of the window's charts read. */
export function useOpenChartsStore(): OpenChartsStore {
  return useOpenChartsValue().store;
}

/** Every chart the window has open, the active one among them. */
export function useOpenCharts(): readonly OpenChart[] {
  const store = useOpenChartsStore();
  return useStore(store, (state) => state.charts);
}

/** The chart the window's shared surfaces follow. */
export function useActiveChart(): OpenChart {
  const store = useOpenChartsStore();
  return useStore(store, activeChartOf);
}

/** The key of the chart the window's shared surfaces follow. */
export function useActiveChartKey(): string {
  const store = useOpenChartsStore();
  return useStore(store, (state) => state.activeKey);
}

/** Makes another open chart the window's active one, telling the backend before the group is saved. */
export function useActivateChart(): (key: string) => void {
  return useOpenChartsValue().activateChart;
}

/** Changes the layout the window draws its charts in, creating or hiding charts as that layout needs. */
export function useChangeLayout(): (layout: ChartLayout) => void {
  return useOpenChartsValue().changeLayout;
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

/** The saved group the window shows, absent while the window has no saved group to open. */
export function useChartGroup(): ChartGroup | undefined {
  const store = useOpenChartsStore();
  return useStore(store, (state) => state.group);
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
