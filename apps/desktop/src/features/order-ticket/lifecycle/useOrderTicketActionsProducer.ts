import { useOrderTicketBrokerActions } from '../submit/useOrderTicketBrokerActions';
import { useOrderTicketDraft } from '../draft/useOrderTicketDraft';
import { useOrderTicketPricingActions } from '../pricing/useOrderTicketPricingActions';
import { useOrderTicketSizingActions } from '../sizing/useOrderTicketSizingActions';
import type { OrderTicketInputs } from '../draft/orderTicketInputs';
import type { OrderTicketStores } from '../draft/orderTicketStores';
import type { BridgeSessionStores } from '../../bridge/bridgeSessionStores';

export type OrderTicketActionInputs = {
  stores: OrderTicketStores;
  bridgeStores: BridgeSessionStores;
} & Pick<OrderTicketInputs, 'chart' | 'stagedOrderState' | 'instrumentDigitsRef' | 'stagedActiveRef'>;

/** Build ticket commands from the draft, pricing, sizing, and broker hooks. */
export function useOrderTicketActionsProducer({ stores, bridgeStores, ...refs }: OrderTicketActionInputs) {
  const draft = useOrderTicketDraft({ ...refs, bridgeStores }, stores);
  const brokerActions = useOrderTicketBrokerActions(bridgeStores, stores, draft.resetTicketToDefaults);
  const pricing = useOrderTicketPricingActions(bridgeStores, stores);
  const sizing = useOrderTicketSizingActions(stores, bridgeStores, draft.enableRiskStopLoss);

  return {
    ...pricing,
    ...draft,
    ...sizing,
    ...brokerActions,
  };
}
