import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useStore } from 'zustand';
import { DEFAULT_TIMEFRAME } from '../../shared/bridge/timeframes';
import type { ChartGroup } from '../chart-groups/chartGroups';
import type { ChartTabActions } from './chartTabActions';
import { activeChartOf, savedTabsOf, type OpenChartsStore } from './openChartsStore';
import { useOpenChartsStore, useOpenChartsValue } from './OpenChartsProvider';
import { shownSelectionOf } from './shownSelection';

/**
 * Reads the window's saved tabs, answering the same array while neither the saved groups nor the group
 * on screen changed, so a render over unchanged tabs hands on the tabs it read before.
 */
function tabsReader(store: OpenChartsStore): () => readonly ChartGroup[] {
  let lastGroups: readonly ChartGroup[] | undefined;
  let lastGroup: ChartGroup | undefined;
  let tabs: readonly ChartGroup[] = [];
  return () => {
    const state = store.getState();
    if (state.groups !== lastGroups || state.group !== lastGroup) {
      lastGroups = state.groups;
      lastGroup = state.group;
      tabs = savedTabsOf(state);
    }
    return tabs;
  };
}

/** Every saved tab the window holds, in tab order, the tab on screen standing in for its own entry. */
export function useChartTabs(): readonly ChartGroup[] {
  const store = useOpenChartsStore();
  const subscribe = useCallback((onChange: () => void) => store.subscribe(onChange), [store]);
  const readTabs = useMemo(() => tabsReader(store), [store]);
  return useSyncExternalStore(subscribe, readTabs);
}

/** The id of the tab the window shows, absent while the window has no saved group to show. */
export function useShownTabId(): string | undefined {
  const store = useOpenChartsStore();
  return useStore(store, (state) => state.group?.groupId);
}

/** What the window's tabs can do: the tab it shows, and which tabs it holds. */
export function useChartTabActions(): ChartTabActions {
  return useOpenChartsValue().tabActions;
}

/** Adds a tab on `symbol` for `accountKey`, on the interval the active chart shows, read when called. */
export function useAddSymbolTab(): (symbol: string, accountKey: string | undefined) => void {
  const store = useOpenChartsStore();
  const tabActions = useChartTabActions();
  return useCallback(
    (symbol: string, accountKey: string | undefined) => {
      const { timeframe } = shownSelectionOf(activeChartOf(store.getState()));
      tabActions.addTab({ symbol, timeframe: timeframe ?? DEFAULT_TIMEFRAME, accountKey });
    },
    [store, tabActions],
  );
}
