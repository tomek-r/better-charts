import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { OrderTicketEntryEffectsInput } from './useOrderTicketEntryEffects';
import type { OrderTicketInputs } from '../draft/orderTicketInputs';
import { useOrderTicketStores } from '../draft/orderTicketContext';
import { selectDraftOrderGeometry } from '../draft/orderTicketStores';

export function useOrderTicketEntryRuntime(inputs: Pick<OrderTicketInputs, 'quote'>): OrderTicketEntryEffectsInput {
  const stores = useOrderTicketStores();
  const draft = useStore(
    stores.draft,
    useShallow((state) => ({
      ...selectDraftOrderGeometry(state),
      priceMode: state.priceMode,
      stagedDragging: state.stagedDragging,
    })),
  );
  const setters = stores.setters.draft;

  return {
    ...selectDraftOrderGeometry(draft),
    priceMode: draft.priceMode,
    stagedDragging: draft.stagedDragging,
    quote: inputs.quote,
    setEntry: setters.setEntry,
    setStopLoss: setters.setStopLoss,
    setTakeProfit: setters.setTakeProfit,
  };
}
