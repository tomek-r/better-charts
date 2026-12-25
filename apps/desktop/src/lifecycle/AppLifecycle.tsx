import { useMemo, useRef } from 'react';
import { useBridgeSessionHandles } from '../features/bridge/BridgeSessionProvider';
import { useSharedBridge } from '../features/bridge/SharedBridgeProvider';
import { useChartWorkspaceRuntime } from '../features/chart/ChartWorkspaceProvider';
import { useActiveChartSymbolRef } from '../features/open-charts/OpenChartsProvider';
import { useOrderTicketStores } from '../features/order-ticket/draft/orderTicketContext';
import {
  useOrderTicketChartActions,
  useOrderTicketChartControls,
} from '../features/order-ticket/stagedOrder/useOrderTicketChartRuntime';
import {
  LifecycleAccountAndCheck,
  LifecycleBootstrapAndGestures,
  LifecycleExecution,
  LifecycleTicketChartReset,
  LifecycleTicketEntry,
  LifecycleTicketPreviewAndMirror,
} from './AppLifecycleEffects';

/**
 * Keeps the effects the window runs once — whatever chart is active — in their frozen registration order.
 * Only the child whose effects read a given store field subscribes to it; every chart's own effects run
 * in its ChartLifecycle, before this.
 */
export function AppLifecycle() {
  const workspace = useChartWorkspaceRuntime();
  const session = useBridgeSessionHandles();
  const sharedBridge = useSharedBridge();
  const activeChartSymbol = useActiveChartSymbolRef();
  const ticketActions = useOrderTicketChartActions();
  const ticketControls = useOrderTicketChartControls();
  const stores = useOrderTicketStores();
  // Stable for the life of the ticket stores, so a bridge effect can depend on the port itself.
  const bridgeTicket = useMemo(
    () => ({
      riskVersion: stores.coordination.riskVersion,
      riskBrokerVersion: stores.coordination.riskBrokerVersion,
      riskPreviewDisplayRef: stores.coordination.riskPreviewDisplayRef,
      orderCheckGeneration: stores.coordination.orderCheckGeneration,
      orderCheckPending: stores.coordination.orderCheckPending,
      setRiskPreview: stores.setters.broker.setRiskPreview,
      setRiskLoading: stores.setters.broker.setRiskLoading,
      setRiskError: stores.setters.broker.setRiskError,
      setOrderCheck: stores.setters.broker.setOrderCheck,
      setOrderCheckLoading: stores.setters.broker.setOrderCheckLoading,
      setOrderCheckError: stores.setters.broker.setOrderCheckError,
    }),
    [stores],
  );
  const accountLoginRef = useRef<string | undefined>(undefined);
  const brokerServerRef = useRef<string | undefined>(undefined);
  const accountRefs = useMemo(() => ({ accountLoginRef, brokerServerRef }), [accountLoginRef, brokerServerRef]);

  return (
    <>
      <LifecycleExecution />
      <LifecycleAccountAndCheck session={session} accountRefs={accountRefs} />
      <LifecycleTicketChartReset session={session} controls={ticketControls} />
      <LifecycleTicketEntry />
      <LifecycleBootstrapAndGestures
        workspace={workspace}
        accountRefs={accountRefs}
        ticketActions={ticketActions}
        bridgeTicket={bridgeTicket}
        sharedBridge={sharedBridge}
        currentSymbol={activeChartSymbol}
      />
      <LifecycleTicketPreviewAndMirror workspace={workspace} session={session} />
    </>
  );
}
