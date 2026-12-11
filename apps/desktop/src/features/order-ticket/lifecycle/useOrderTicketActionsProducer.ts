import { useOrderTicketResets } from '../draft/useOrderTicketResets';
import { useOrderTicketPricingActions } from '../pricing/useOrderTicketPricingActions';
import { useOrderTicketSideFlip } from '../sideFlip/useOrderTicketSideFlip';
import { useOrderTicketSizingActions } from '../sizing/useOrderTicketSizingActions';
import { useOrderTicketStaging } from '../stagedOrder/useOrderTicketStaging';
import { useOrderTicketBrokerActions } from '../submit/useOrderTicketBrokerActions';
import type { OrderTicketInputs } from '../draft/orderTicketInputs';
import type { OrderTicketStores } from '../draft/orderTicketStores';
import type { BridgeSessionStores } from '../../bridge/bridgeSessionStores';

export type OrderTicketActionInputs = {
  stores: OrderTicketStores;
  bridgeStores: BridgeSessionStores;
} & Pick<OrderTicketInputs, 'chart' | 'stagedOrderState' | 'instrumentDigitsRef' | 'stagedActiveRef'>;

/** Build ticket commands from the draft, pricing, sizing, and broker hooks. */
export function useOrderTicketActionsProducer({ stores, bridgeStores, ...refs }: OrderTicketActionInputs) {
  const { resetOrderDraft, resetTicketToDefaults } = useOrderTicketResets(bridgeStores, stores);
  const { enableRiskStopLoss, quoteEntryFor, stageOrderDraft, clearStagedWidget, unstageOrderDraft } =
    useOrderTicketStaging({ ...refs, bridgeStores }, stores, resetOrderDraft);
  const stageFromQuote = useOrderTicketSideFlip({ ...refs, bridgeStores }, stores, {
    resetOrderDraft,
    stageOrderDraft,
    quoteEntryFor,
  });
  const draft = {
    resetOrderDraft,
    resetTicketToDefaults,
    enableRiskStopLoss,
    stageOrderDraft,
    clearStagedWidget,
    unstageOrderDraft,
    stageFromQuote,
  };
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
