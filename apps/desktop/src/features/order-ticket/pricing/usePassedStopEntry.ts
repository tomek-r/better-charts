import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useBridgeQuoteSelector } from '../../bridge/bridgeSelectors';
import type { OrderKind, QuoteSnapshot } from '../../../shared/bridge/types';
import type { OrderTicketStores } from '../draft/orderTicketStores';
import { passedStopEntryGuidance } from './passedStopEntry';

/** Only a Stop / Stop Limit rejection can yield passed-entry guidance, so only it needs live prices. */
function needsLiveQuote(orderKind: OrderKind, orderCheckError: string | undefined): boolean {
  return (orderKind === 'stop' || orderKind === 'stop_limit') && Boolean(orderCheckError);
}

/**
 * The guidance for a Stop / Stop Limit trigger the market passed, from the ticket's current draft and check error.
 * A caller that already holds a quote passes it; other callers subscribe to the live quote, which the selector
 * reads only for a Stop rejection — every other ticket sees `undefined` and never re-renders on a quote tick.
 */
export function usePassedStopEntry(stores: OrderTicketStores, quote?: QuoteSnapshot): string | undefined {
  const orderCheckError = useStore(stores.broker, (state) => state.orderCheckError);
  const { riskSide, orderKind, entry } = useStore(
    stores.draft,
    useShallow((state) => ({ riskSide: state.riskSide, orderKind: state.orderKind, entry: state.entry })),
  );
  const liveQuote = useBridgeQuoteSelector((value) =>
    quote === undefined && needsLiveQuote(orderKind, orderCheckError) ? value : undefined,
  );
  return passedStopEntryGuidance({
    orderCheckError,
    orderKind,
    side: riskSide,
    entry,
    quote: quote ?? liveQuote,
  });
}
