import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { AppLifecycle } from '../../src/lifecycle/AppLifecycle';
import { ChartLifecycle } from '../../src/lifecycle/ChartLifecycle';
import { useBridgeSessionRuntime } from '../../src/features/bridge/BridgeSessionProvider';
import { useChartWorkspaceRuntime } from '../../src/features/chart/ChartWorkspaceProvider';
import { OpenChartScope, useActiveChart } from '../../src/features/open-charts/OpenChartsProvider';
import { OrderTicketProvider } from '../../src/features/order-ticket/OrderTicketProvider';
import { useOrderTicketActions, useOrderTicketStores } from '../../src/features/order-ticket/draft/orderTicketContext';
import type { Candle } from '../../src/shared/bridge/types';
import { useStore } from 'zustand';
import { HarnessChartSurface, HarnessProviderShell } from './harnessProviders';

function LiveProbe() {
  const session = useBridgeSessionRuntime();
  const workspace = useChartWorkspaceRuntime();
  const stores = useOrderTicketStores();
  const actions = useOrderTicketActions();
  const entry = useStore(stores.draft, (draft) => draft.entry);
  useEffect(() => {
    const target = window as unknown as {
      __initialLiveHistory?: Candle[];
      __readLiveProbe?: () => unknown;
    };
    if (session.snapshot.symbol && !target.__initialLiveHistory) {
      target.__initialLiveHistory = session.snapshot.candles;
    }
    target.__readLiveProbe = () => ({
      historyStable: target.__initialLiveHistory === session.snapshot.candles,
      historyLength: session.snapshot.candles.length,
      latest: session.latestCandle,
      currentPrice: workspace.stagedOrderState.current.currentPrice,
    });
  }, [session, workspace]);
  return (
    <>
      <output data-testid="live-close">{session.latestCandle?.close}</output>
      <output data-testid="live-entry">{entry}</output>
      <button onClick={() => actions.stageOrderDraft('buy', true)}>Stage live fallback</button>
    </>
  );
}

/**
 * The active chart's own lifecycle, run the way the app runs it: inside that chart's scope, before the
 * window's shared lifecycle.
 */
function LiveChartLifecycle() {
  const chart = useActiveChart();
  return (
    <OpenChartScope chart={chart}>
      <ChartLifecycle chart={chart} />
    </OpenChartScope>
  );
}

export function mountLiveCandleHarness(container: HTMLElement) {
  createRoot(container).render(
    <HarnessProviderShell>
      {() => (
        <>
          <HarnessChartSurface />
          <OrderTicketProvider>
            <LiveChartLifecycle />
            <AppLifecycle />
            <LiveProbe />
          </OrderTicketProvider>
        </>
      )}
    </HarnessProviderShell>,
  );
}
