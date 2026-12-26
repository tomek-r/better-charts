import { useCallback } from 'react';
import type { RiskSide } from '../../../shared/bridge/types';
import { quoteDigits, positiveTickSize, ticketPrice } from '../../../shared/format';
import { resolveStagedDragOrderKind, type StagedOrderQuote } from '../../chart/engine/trading/stagedOrderKind';
import type { BridgeSessionStores } from '../../bridge/bridgeSessionStores';
import { flipExits, sideReference, type FlippedExits } from './sideFlip';
import type { OrderTicketInputs } from '../draft/orderTicketInputs';
import type { OrderTicketStores } from '../draft/orderTicketStores';

type SideFlipInputs = {
  instrumentDigitsRef: OrderTicketInputs['instrumentDigitsRef'];
  bridgeStores: BridgeSessionStores;
};

interface LiveSpread {
  quote: StagedOrderQuote | undefined;
  currentPrice: number | undefined;
}

function isPositivePrice(price: number): boolean {
  return Number.isFinite(price) && price > 0;
}

function liveSpreadOf(bridgeStores: BridgeSessionStores): LiveSpread {
  const { quote } = bridgeStores.quote.getState();
  const bid = quote ? Number(quote.bid) : NaN;
  const ask = quote ? Number(quote.ask) : NaN;
  // resolveStagedDragOrderKind validates the spread's two prices itself, so no second check is repeated here.
  const spreadQuote = quote ? { bid, ask } : undefined;
  const { latestCandle, snapshot } = bridgeStores.market.getState();
  const last = quote ? Number(quote.last) : NaN;
  const candleClose = Number(latestCandle?.close ?? snapshot.candles[snapshot.candles.length - 1]?.close);
  const closePrice = isPositivePrice(last) ? last : candleClose;
  return { quote: spreadQuote, currentPrice: isPositivePrice(closePrice) ? closePrice : undefined };
}

function applyFlippedExits(setters: OrderTicketStores['setters']['draft'], flipped: FlippedExits): void {
  setters.setStopLoss(flipped.stopLoss);
  setters.setTakeProfit(flipped.takeProfit);
  setters.setSlOn(flipped.stopLoss !== '');
  setters.setTpOn(flipped.takeProfit !== '');
}

/** Buy/Sell from the quote: stages the draft, or flips an existing one to the other side keeping its exit distances. */
export function useOrderTicketSideFlip(
  inputs: SideFlipInputs,
  stores: OrderTicketStores,
  staging: {
    resetOrderDraft: () => void;
    stageOrderDraft: (side: RiskSide, fresh?: boolean) => void;
    quoteEntryFor: (side: RiskSide) => number;
  },
) {
  const { instrumentDigitsRef, bridgeStores } = inputs;
  const { resetOrderDraft, stageOrderDraft, quoteEntryFor } = staging;
  const setters = stores.setters.draft;

  // Symbol-info may not have arrived yet, so the quote text carries the precision;
  // the entry and exits must share it or the market-follow effect sees a nonzero delta.
  const ticketDigits = useCallback(() => {
    const { instrument } = bridgeStores.market.getState();
    const { quote } = bridgeStores.quote.getState();
    return instrument?.digits ?? (quote ? quoteDigits(quote.bid, quote.ask) : instrumentDigitsRef.current);
  }, [bridgeStores, instrumentDigitsRef]);

  return useCallback(
    (side: RiskSide) => {
      const draft = stores.draft.getState();
      const switched = draft.riskSide !== side;
      setters.setPriceReference(sideReference(side));
      if (!switched) {
        stageOrderDraft(side, false);
        return;
      }
      // A pending entry the user dragged keeps its price; only the kind follows the new side's spread.
      const keptEntry = Number(draft.entry);
      const keepPendingEntry = draft.riskSide !== '' && draft.orderKind !== 'market' && isPositivePrice(keptEntry);
      if (keepPendingEntry) {
        const { quote: liveQuote, currentPrice } = liveSpreadOf(bridgeStores);
        const nextKind =
          draft.orderKind === 'stop_limit'
            ? 'stop_limit'
            : resolveStagedDragOrderKind(keptEntry, side, liveQuote, currentPrice);
        if (nextKind !== undefined) {
          setters.setOrderKind(nextKind);
        }
        const targetEntry = nextKind === 'market' ? quoteEntryFor(side) : keptEntry;
        setters.setRiskSide(side);
        const targetTickSize = positiveTickSize(bridgeStores.market.getState().instrument?.tickSize);
        if (nextKind === 'market') {
          setters.setEntry(ticketPrice(targetEntry, ticketDigits(), targetTickSize));
        }
        if (draft.slOn || draft.tpOn) {
          const carried = flipExits(draft, targetEntry, ticketDigits(), targetTickSize);
          if (carried) {
            applyFlippedExits(setters, carried);
          } else {
            setters.setSlOn(false);
            setters.setTpOn(false);
            setters.setStopLoss('');
            setters.setTakeProfit('');
          }
        }
        stageOrderDraft(side, false);
        return;
      }
      const newEntry = quoteEntryFor(side);
      const newEntryTickSize = positiveTickSize(bridgeStores.market.getState().instrument?.tickSize);
      const flipped = draft.riskSide === '' ? undefined : flipExits(draft, newEntry, ticketDigits(), newEntryTickSize);
      setters.setRiskSide(side);
      if (!flipped) {
        resetOrderDraft();
        stageOrderDraft(side, true);
        return;
      }
      // The levels keep their distance on the other side; the entry is the new side's quote.
      setters.setEntry(ticketPrice(newEntry, ticketDigits(), newEntryTickSize));
      applyFlippedExits(setters, flipped);
      stageOrderDraft(side, false);
    },
    [stores.draft, bridgeStores, resetOrderDraft, stageOrderDraft, setters, quoteEntryFor, ticketDigits],
  );
}
