import { useOrderTicketSideFlip } from '../sideFlip/useOrderTicketSideFlip';
import { useOrderTicketStaging, type StagingInputs } from '../stagedOrder/useOrderTicketStaging';
import type { OrderTicketStores } from './orderTicketStores';
import { useOrderTicketResets } from './useOrderTicketResets';

/** Stable chart refs plus the bridge stores: everything else is read lazily from those stores. */
type DraftInputs = StagingInputs;

export function useOrderTicketDraft(inputs: DraftInputs, stores: OrderTicketStores) {
  const { bridgeStores } = inputs;
  const { resetOrderDraft, resetTicketToDefaults } = useOrderTicketResets(bridgeStores, stores);
  const { enableRiskStopLoss, quoteEntryFor, stageOrderDraft, clearStagedWidget, unstageOrderDraft } =
    useOrderTicketStaging(inputs, stores, resetOrderDraft);
  const stageFromQuote = useOrderTicketSideFlip(inputs, stores, { resetOrderDraft, stageOrderDraft, quoteEntryFor });

  return {
    resetOrderDraft,
    resetTicketToDefaults,
    enableRiskStopLoss,
    stageOrderDraft,
    clearStagedWidget,
    unstageOrderDraft,
    stageFromQuote,
  };
}
