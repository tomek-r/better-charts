import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import { useRequiredContext } from '../../shared/context/useRequiredContext';
import { errorText } from '../../shared/errorText';
import { useNotifyError } from '../../shared/ui/notification/ErrorNotifications';
import { BridgeSessionScope } from '../bridge/BridgeSessionProvider';
import { useSharedBridge } from '../bridge/SharedBridgeProvider';
import { createTauriChartGroupsBackend } from '../chart-groups/chartGroupsBackend';
import { ChartWorkspaceScope } from '../chart/ChartWorkspaceProvider';
import { ChartSettingsScope } from '../chart/chartSettings/ChartSettingsProvider';
import { ChartHistoryScope } from '../chart/history/ChartHistoryProvider';
import type { OpenChart } from './openChart';
import { activeChartOf, createOpenChartsStore, type OpenChartsStore } from './openChartsStore';

const OpenChartsContext = createContext<OpenChartsStore | null>(null);

/** Holds the window's open charts for its lifetime, so the surfaces they share read the one active chart. */
export function OpenChartsProvider({ children }: { children: ReactNode }) {
  const shared = useSharedBridge();
  const notifyError = useNotifyError();
  // One store for the lifetime of the window: the charts it holds outlive every surface that shows them.
  const [store, setStore] = useState<OpenChartsStore | undefined>(undefined);

  useEffect(() => {
    let unmounted = false;
    // The window's key listeners are effects, so the charts must be mounted and those effects attached
    // in one synchronous step; without flushSync the window is on screen before its listeners listen
    // and a key pressed in between is lost.
    const showCharts = (next: OpenChartsStore) => {
      flushSync(() => setStore(next));
    };
    const backend = createTauriChartGroupsBackend();
    backend.loadGroups().then(
      (groups) => {
        if (unmounted) {
          return;
        }
        showCharts(
          createOpenChartsStore(shared, {
            groups,
            backend,
            onSaveFailed: (error) => notifyError(errorText(error)),
          }),
        );
      },
      (error: unknown) => {
        if (unmounted) {
          return;
        }
        notifyError(errorText(error));
        showCharts(createOpenChartsStore(shared));
      },
    );
    return () => {
      unmounted = true;
    };
  }, [notifyError, shared]);

  if (store === undefined) {
    return null;
  }
  return <OpenChartsScope store={store}>{children}</OpenChartsScope>;
}

/** Provides the open charts a caller already holds, so every surface reads the one store it was given. */
export function OpenChartsScope({ store, children }: { store: OpenChartsStore; children: ReactNode }) {
  return <OpenChartsContext value={store}>{children}</OpenChartsContext>;
}

function useOpenChartsStore(): OpenChartsStore {
  return useRequiredContext(OpenChartsContext, 'useOpenCharts must be used inside OpenChartsProvider.');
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
