import { useEffect, useRef } from 'react';
import type { OrderKind, QuoteSnapshot, RiskSide } from '../../../shared/bridge/types';
import { quoteDigits, ticketPrice } from '../../../shared/format';
import type { OrderTicketDraftStore, OrderTicketStores } from '../draft/orderTicketStores';
import { quoteTextFor } from '../sideFlip/sideFlip';

export type OrderTicketEntryEffectsInput = Pick<
  OrderTicketDraftStore,
  | 'riskSide'
  | 'entry'
  | 'orderKind'
  | 'priceMode'
  | 'stagedOnChart'
  | 'stagedDragging'
  | 'ticketStage'
  | 'stopLoss'
  | 'takeProfit'
> & {
  tickSize?: number;
  quote: QuoteSnapshot | undefined;
  /** Lazy fallback read used when an unstaged ticket switches orderKind/riskSide without subscribing to every tick. */
  getCurrentQuote?: () => QuoteSnapshot | undefined;
  setEntry: OrderTicketStores['setters']['draft']['setEntry'];
  setStopLoss: OrderTicketStores['setters']['draft']['setStopLoss'];
  setTakeProfit: OrderTicketStores['setters']['draft']['setTakeProfit'];
};

// Entry reseed from the live quote and the market follow register between the
// portfolio guard and the bridge-listener effect, so effect order stays fixed.
export function useOrderTicketEntryEffects(ticket: OrderTicketEntryEffectsInput): void {
  const previousMarketSelection = useRef<{ orderKind: OrderKind; riskSide: RiskSide } | undefined>(undefined);
  const {
    quote,
    getCurrentQuote,
    riskSide,
    entry,
    setEntry,
    orderKind,
    priceMode,
    stagedOnChart,
    stagedDragging,
    ticketStage,
    stopLoss,
    takeProfit,
    tickSize,
    setStopLoss,
    setTakeProfit,
  } = ticket;
  useEffect(() => {
    if (!stagedDragging && quote && !entry && !(priceMode === 'offset' && orderKind !== 'market')) {
      setEntry(quoteTextFor(riskSide, quote));
    }
  }, [quote, riskSide, entry, priceMode, orderKind, stagedDragging, setEntry]);
  // A staged market order follows quote ticks while it is being edited.
  // Translate enabled exits by the same delta to preserve their distances.
  useEffect(() => {
    const selectionChanged =
      previousMarketSelection.current !== undefined &&
      (previousMarketSelection.current.orderKind !== orderKind ||
        previousMarketSelection.current.riskSide !== riskSide);
    previousMarketSelection.current = { orderKind, riskSide };
    const effectiveQuote = quote ?? (selectionChanged ? getCurrentQuote?.() : undefined);
    // Hold the draft's reference and exits under the pointer; release catches
    // up to the latest quote while preserving the edited distances.
    if (stagedDragging || orderKind !== 'market' || !effectiveQuote) {
      return;
    }
    const nextEntryText = quoteTextFor(riskSide, effectiveQuote);
    const nextEntry = Number(nextEntryText);
    if (!Number.isFinite(nextEntry) || nextEntry <= 0) {
      return;
    }
    if (!stagedOnChart || ticketStage !== 'edit') {
      if (selectionChanged) {
        setEntry(nextEntryText);
      }
      return;
    }

    const previousEntry = Number(entry);
    if (!Number.isFinite(previousEntry) || previousEntry <= 0) {
      setEntry(nextEntryText);
      return;
    }
    const delta = nextEntry - previousEntry;
    if (delta === 0) {
      return;
    }
    const digits = quoteDigits(effectiveQuote.bid, effectiveQuote.ask);
    // A switched-off exit keeps its price, so it must follow the quote too: otherwise it
    // comes back stale (a SELL stop below the market) when the user switches it on again.
    const shiftLevel = (value: string, update: (next: string) => void) => {
      if (!value.trim()) {
        return;
      }
      const level = Number(value);
      if (Number.isFinite(level) && level > 0) {
        update(ticketPrice(level + delta, digits, tickSize));
      }
    };
    shiftLevel(stopLoss, setStopLoss);
    shiftLevel(takeProfit, setTakeProfit);
    setEntry(nextEntryText);
  }, [
    orderKind,
    riskSide,
    quote,
    getCurrentQuote,
    stagedOnChart,
    stagedDragging,
    ticketStage,
    entry,
    stopLoss,
    takeProfit,
    tickSize,
    setEntry,
    setStopLoss,
    setTakeProfit,
  ]);
}
