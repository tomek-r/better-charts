import { useStore } from 'zustand';
import { useBridgeMarketSelector } from '../../bridge/bridgeSelectors';
import { useBridgeQuotePresentation } from '../../bridge/useBridgeQuotePresentation';
import { useOrderTicketActions, useOrderTicketStores } from '../draft/orderTicketContext';

export function OrderTicketQuotes() {
  const stores = useOrderTicketStores();
  const actions = useOrderTicketActions();
  const pointSize = useBridgeMarketSelector((market) => market.instrument?.pointSize);
  const riskSide = useStore(stores.draft, (state) => state.riskSide);
  const { bidText, askText, spreadText, spreadPoints } = useBridgeQuotePresentation(pointSize);
  const stageFromQuote = actions.stageFromQuote;
  return (
    <>
      <div className="ticket-quote" role="group" aria-label="Order side">
        <button
          className={`ticket-quote-side sell${riskSide === 'sell' ? ' active' : ''}`}
          aria-pressed={riskSide === 'sell'}
          onClick={() => stageFromQuote('sell')}
        >
          <small>Sell</small>
          <b>{bidText}</b>
        </button>
        <span
          className="ticket-spread"
          title={
            spreadPoints !== null
              ? `${spreadPoints} pts, ${spreadText} price units`
              : 'Instrument point size unknown — raw price spread'
          }
        >
          {spreadText}
        </span>
        <button
          className={`ticket-quote-side buy${riskSide === 'buy' ? ' active' : ''}`}
          aria-pressed={riskSide === 'buy'}
          onClick={() => stageFromQuote('buy')}
        >
          <small>Buy</small>
          <b>{askText}</b>
        </button>
      </div>
    </>
  );
}
