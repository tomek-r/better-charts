import { useState, type ReactNode } from 'react';
import { useStableActions } from '../../shared/identity/useStableActions';
import { OrderTicketStoresContext } from './draft/orderTicketContext';
import { createOrderTicketStores, type OrderTicketStores } from './draft/orderTicketStores';
import { useOrderTicketActionsProducer } from './lifecycle/useOrderTicketActionsProducer';
import { useOrderTicketBrokerNotices } from './submit/useOrderTicketBrokerActions';
import { useOrderTicketOffsetPriceSync } from './pricing/useOrderTicketPricingActions';
import { useChartResources } from '../chart/ChartWorkspaceProvider';
import { useBridgeSessionStores } from '../bridge/BridgeSessionProvider';

export function OrderTicketProvider({ children }: { children: ReactNode }) {
  const [stores] = useState(createOrderTicketStores);
  const { chart, stagedOrderState, instrumentDigitsRef, stagedActiveRef } = useChartResources();
  const bridgeStores = useBridgeSessionStores();
  const ticketActions = useOrderTicketActionsProducer({
    chart,
    stagedOrderState,
    instrumentDigitsRef,
    stagedActiveRef,
    bridgeStores,
    stores,
  });

  const actions = useStableActions(ticketActions);
  // The stores and the actions keep their identity for the provider's lifetime, so the value is built once.
  const [injection] = useState(() => ({ stores, actions }));

  return (
    <OrderTicketStoresContext value={injection}>
      <OrderTicketBrokerNotices stores={stores} />
      <OrderTicketOffsetPriceSync stores={stores} />
      {children}
    </OrderTicketStoresContext>
  );
}

function OrderTicketBrokerNotices({ stores }: { stores: OrderTicketStores }) {
  useOrderTicketBrokerNotices(stores);
  return null;
}

function OrderTicketOffsetPriceSync({ stores }: { stores: OrderTicketStores }) {
  useOrderTicketOffsetPriceSync(stores);
  return null;
}
