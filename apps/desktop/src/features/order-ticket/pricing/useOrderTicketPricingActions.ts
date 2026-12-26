import { useCallback, useEffect } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useEventCallback } from '../../../shared/identity/useEventCallback';
import { priceDigitsFor, ticketPrice } from '../../../shared/format';
import type { BridgeSessionStores } from '../../bridge/bridgeSessionStores';
import { useBridgeMarketSelector, useBridgeQuoteSelector } from '../../bridge/bridgeSelectors';
import { isPriceSwapDisabled, priceToTicks, tickSizeOf } from './priceTicks';
import { orderEntryPrice } from './orderEntryPrice';
import type { OrderTicketStores } from '../draft/orderTicketStores';

function marketSnapshotOf(bridgeStores: BridgeSessionStores) {
  const { instrument } = bridgeStores.market.getState();
  return { instrument, ...tickSizeOf(instrument) };
}

export function useOrderTicketPricingActions(bridgeStores: BridgeSessionStores, stores: OrderTicketStores) {
  const setters = stores.setters.draft;

  const togglePriceMode = useEventCallback(() => {
    const { orderKind, priceMode, entry, priceReference } = stores.draft.getState();
    const { tickSize, tickKnown } = marketSnapshotOf(bridgeStores);
    const { quote } = bridgeStores.quote.getState();
    if (isPriceSwapDisabled({ orderKind, priceMode, hasQuote: !!quote, tickKnown })) {
      return;
    }
    if (priceMode === 'absolute') {
      const reference = quote ? Number(quote[priceReference]) : NaN;
      setters.setPriceOffset(String(Math.round((Number(entry) - reference) / tickSize)));
    }
    setters.setPriceMode(priceMode === 'absolute' ? 'offset' : 'absolute');
  });
  const toTicks = useCallback(
    (price: string) => {
      const { orderKind, entry, limitPrice } = stores.draft.getState();
      const { tickSize, tickKnown } = marketSnapshotOf(bridgeStores);
      return priceToTicks(price, tickKnown, orderKind, entry, limitPrice, tickSize);
    },
    [bridgeStores, stores.draft],
  );
  const ticksToPrice = useCallback(
    (text: string, kind: 'sl' | 'tp'): string | null => {
      const { orderKind, entry, limitPrice, riskSide } = stores.draft.getState();
      const { instrument, tickSize, tickKnown } = marketSnapshotOf(bridgeStores);
      if (!tickKnown) {
        return null;
      }
      const base = Number(orderEntryPrice(orderKind, entry, limitPrice));
      const ticks = Number(text);
      if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(ticks) || ticks < 0) {
        return null;
      }
      let direction: number;
      if (kind === 'sl') {
        direction = riskSide === 'buy' ? -1 : 1;
      } else {
        direction = riskSide === 'buy' ? 1 : -1;
      }
      const price = base + direction * ticks * tickSize;
      if (!(price > 0)) {
        return null;
      }
      const digits = priceDigitsFor(instrument, bridgeStores.quote.getState().quote);
      return String(Number(price.toFixed(digits)));
    },
    [bridgeStores, stores.draft],
  );
  const applyExitTicks = useEventCallback((kind: 'sl' | 'tp', text: string) => {
    if (text.trim() === '') {
      if (kind === 'sl') {
        setters.setStopLoss('');
      } else {
        setters.setTakeProfit('');
      }
      return;
    }
    const price = ticksToPrice(text, kind);
    if (price === null) {
      return;
    }
    if (kind === 'sl') {
      setters.setStopLoss(price);
    } else {
      setters.setTakeProfit(price);
    }
  });
  const swapExitUnit = useCallback(
    (kind: 'sl' | 'tp') => {
      const { slUnit, tpUnit } = stores.draft.getState();
      const { tickKnown } = marketSnapshotOf(bridgeStores);
      if (!tickKnown) {
        return;
      }
      if (kind === 'sl') {
        setters.setSlUnit(slUnit === 'ticks' ? 'price' : 'ticks');
      } else {
        setters.setTpUnit(tpUnit === 'ticks' ? 'price' : 'ticks');
      }
    },
    [bridgeStores, stores.draft, setters],
  );
  const toggleExit = useCallback(
    (kind: 'sl' | 'tp', on: boolean) => {
      if (kind === 'sl') {
        setters.setSlOn(on);
      } else {
        setters.setTpOn(on);
      }
    },
    [setters],
  );

  return { togglePriceMode, priceToTicks: toTicks, ticksToPrice, applyExitTicks, swapExitUnit, toggleExit };
}

export function useOrderTicketOffsetPriceSync(stores: OrderTicketStores): void {
  const { orderKind, ticketStage, priceMode, priceReference, priceOffset } = useStore(
    stores.draft,
    useShallow((draft) => ({
      orderKind: draft.orderKind,
      ticketStage: draft.ticketStage,
      priceMode: draft.priceMode,
      priceReference: draft.priceReference,
      priceOffset: draft.priceOffset,
    })),
  );
  const instrument = useBridgeMarketSelector((market) => market.instrument);
  const quote = useBridgeQuoteSelector((live) =>
    orderKind !== 'market' && priceMode === 'offset' && ticketStage === 'edit' ? live : undefined,
  );
  const setters = stores.setters.draft;
  const { tickSize, tickKnown } = tickSizeOf(instrument);
  const reference = quote ? Number(quote[priceReference]) : NaN;
  const digits = priceDigitsFor(instrument, quote);

  useEffect(() => {
    if (orderKind === 'market' || priceMode !== 'offset' || ticketStage !== 'edit') {
      return;
    }
    const ticks = Number(priceOffset);
    const valid =
      tickKnown && reference > 0 && Number.isFinite(reference) && priceOffset.trim() !== '' && Number.isInteger(ticks);
    setters.setEntry(valid ? ticketPrice((Math.round(reference / tickSize) + ticks) * tickSize, digits) : '');
  }, [orderKind, ticketStage, priceMode, tickKnown, reference, priceOffset, tickSize, digits, setters]);
}
