import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { OrderTicketEntryEffectsInput } from './useOrderTicketEntryEffects';
import type { OrderTicketInputs } from '../draft/orderTicketInputs';
import { useOrderTicketStores } from '../draft/orderTicketContext';
import { selectDraftOrderGeometry } from '../draft/orderTicketStores';

import type { QuoteSnapshot } from '../../../shared/bridge/types';

export function useOrderTicketEntryRuntime(
  inputs: Pick<OrderTicketInputs, 'quote'> & {
    getCurrentQuote?: () => QuoteSnapshot | undefined;
  },
): OrderTicketEntryEffectsInput {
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
    getCurrentQuote: inputs.getCurrentQuote,
    setEntry: setters.setEntry,
    setStopLoss: setters.setStopLoss,
    setTakeProfit: setters.setTakeProfit,
  };
}
