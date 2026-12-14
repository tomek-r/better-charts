import { useMemo, useRef } from 'react';
import { useBridgeSessionHandles } from '../features/bridge/BridgeSessionProvider';
import { useChartWorkspaceRuntime } from '../features/chart/ChartWorkspaceProvider';
import { useExecutionActions } from '../features/execution/ExecutionProvider';
import { useOrderTicketStores } from '../features/order-ticket/draft/orderTicketContext';
import {
  useOrderTicketChartActions,
  useOrderTicketChartControls,
} from '../features/order-ticket/stagedOrder/useOrderTicketChartRuntime';
import {
  LifecycleAccountAndCheck,
  LifecycleBootstrapAndGestures,
  LifecycleChartMarket,
  LifecycleInitialization,
  LifecyclePortfolioStream,
  LifecycleTicketEntry,
  LifecycleTicketPreviewAndMirror,
} from './AppLifecycleEffects';

/**
 * Keeps cross-domain lifecycle effects in their frozen registration order.
 * Only the child whose effects read a given store field subscribes to it.
 */
export function AppLifecycle() {
  const workspace = useChartWorkspaceRuntime();
  const session = useBridgeSessionHandles();
  const execution = useExecutionActions();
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
      <LifecycleInitialization workspace={workspace} session={session} execution={execution} />
      <LifecyclePortfolioStream session={session} workspace={workspace} ticket={ticketActions} />
      <LifecycleChartMarket workspace={workspace} session={session} ticket={ticketActions} />
      <LifecycleAccountAndCheck
        workspace={workspace}
        session={session}
        controls={ticketControls}
        accountRefs={accountRefs}
      />
      <LifecycleTicketEntry />
      <LifecycleBootstrapAndGestures
        workspace={workspace}
        session={session}
        accountRefs={accountRefs}
        ticketActions={ticketActions}
        ticketControls={ticketControls}
        bridgeTicket={bridgeTicket}
      />
      <LifecycleTicketPreviewAndMirror workspace={workspace} session={session} execution={execution} />
    </>
  );
}
