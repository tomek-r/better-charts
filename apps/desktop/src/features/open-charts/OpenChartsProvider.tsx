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
import { createOpenChartActions } from './openChartActions';
import { activeChartOf, createOpenChartsStore, type OpenChartsStore } from './openChartsStore';

/** What a window's open charts are provided as: the store they live in and how another one becomes active. */
interface OpenChartsValue {
  readonly store: OpenChartsStore;
  readonly activateChart: (key: string) => void;
}

const OpenChartsContext = createContext<OpenChartsValue | null>(null);

/** A caller that provides a store alone names no other chart its window could make active. */
const NO_ACTIVATION = (): void => undefined;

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
    // The window's key listeners are effects, so the charts must be mounted and those effects attached
    // in one synchronous step; without flushSync the window is on screen before its listeners listen
    // and a key pressed in between is lost.
    const mountCharts = (next: OpenChartsStore) => {
      flushSync(() =>
        setOpenCharts({
          store: next,
          activateChart: createOpenChartActions({ store: next, backend, onFailed: reportFailure }).activateChart,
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
    backend.loadGroups().then(
      (groups) => {
        if (unmounted) {
          return;
        }
        return showThenMount(createOpenChartsStore(shared, { groups, backend, onSaveFailed: reportFailure }));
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
 * The action is the caller's own, so a scope given only a store names no chart to make active.
 */
export function OpenChartsScope({
  store,
  activateChart = NO_ACTIVATION,
  children,
}: {
  store: OpenChartsStore;
  activateChart?: (key: string) => void;
  children: ReactNode;
}) {
  const value = useMemo<OpenChartsValue>(() => ({ store, activateChart }), [store, activateChart]);
  return <OpenChartsContext value={value}>{children}</OpenChartsContext>;
}

function useOpenChartsValue(): OpenChartsValue {
  return useRequiredContext(OpenChartsContext, 'useOpenCharts must be used inside OpenChartsProvider.');
}

function useOpenChartsStore(): OpenChartsStore {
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
