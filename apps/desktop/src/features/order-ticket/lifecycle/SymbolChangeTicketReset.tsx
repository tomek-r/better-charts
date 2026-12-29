import { useEffect, useRef } from 'react';
import { useBridgeMarketSelector } from '../../bridge/bridgeSelectors';
import { useOptionalShownTabId } from '../../open-charts/OpenChartsProvider';
import { useResetOrderTicket } from './useResetOrderTicket';

/**
 * Resets the ticket when the chart switches to a different symbol or a different tab. A timeframe
 * change or a reconnect to the same symbol on the same tab keeps the draft.
 * The first symbol and first tab the app shows are not changes.
 */
export function SymbolChangeTicketReset() {
  const symbol = useBridgeMarketSelector((market) => market.snapshot.symbol);
  const shownTabId = useOptionalShownTabId();
  const resetTradingTicket = useResetOrderTicket();
  const previousSymbol = useRef(symbol);
  const previousTabId = useRef(shownTabId);
  useEffect(() => {
    const symbolChanged = previousSymbol.current !== '' && previousSymbol.current !== symbol;
    const tabChanged = previousTabId.current !== undefined && previousTabId.current !== shownTabId;
    previousSymbol.current = symbol;
    previousTabId.current = shownTabId;
    if (symbolChanged || tabChanged) {
      resetTradingTicket();
    }
  }, [symbol, shownTabId, resetTradingTicket]);
  return null;
}
