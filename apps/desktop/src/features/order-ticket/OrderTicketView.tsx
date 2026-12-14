import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useBridgeAccountSelector, useBridgeMarketSelector } from '../bridge/bridgeSelectors';
import { useOrderTicketActions, useOrderTicketStores } from './draft/orderTicketContext';
import { OrderTicketExits } from './exits/OrderTicketExits';
import { OrderTicketExtraSettings } from './exits/OrderTicketExtraSettings';
import { OrderTicketPricing } from './pricing/OrderTicketPricing';
import { usePassedStopEntry } from './pricing/usePassedStopEntry';
import { OrderTicketQuotes } from './quotes/OrderTicketQuotes';
import { OrderTicketReview } from './review/OrderTicketReview';
import { OrderTicketReviewAction } from './review/OrderTicketReviewAction';
import { OrderTicketSizing } from './sizing/OrderTicketSizing';
import { OrderTicketTickValue } from './sizing/OrderTicketTickValue';
import { useTicketGateProjection } from './submit/useTicketGateProjection';

function OrderTicketReviewBody() {
  const stores = useOrderTicketStores();
  const actions = useOrderTicketActions();
  const gate = useTicketGateProjection();
  const { currency, currencyDigits, marginCallLevel, stopOutLevel, marginLevelsUnit } = useBridgeAccountSelector(
    useShallow((account) => ({
      currency: account?.currency,
      currencyDigits: account?.currencyDigits,
      marginCallLevel: account?.marginCallLevel,
      stopOutLevel: account?.stopOutLevel,
      marginLevelsUnit: account?.marginLevelsUnit,
    })),
  );
  const orderCheck = useStore(stores.broker, (state) => state.orderCheck);
  const orderCheckError = useStore(stores.broker, (state) => state.orderCheckError);
  const orderCheckLoading = useStore(stores.broker, (state) => state.orderCheckLoading);
  const submitStatus = useStore(stores.broker, (state) => state.submitStatus);
  const submittingSide = useStore(stores.broker, (state) => state.submittingSide);
  const riskSide = useStore(stores.draft, (state) => state.riskSide);
  const passedStopEntry = usePassedStopEntry(stores);
  return (
    <OrderTicketReview
      account={
        currency === undefined
          ? undefined
          : { currency, currencyDigits, marginCallLevel, stopOutLevel, marginLevelsUnit }
      }
      canSubmitOrder={gate.canSubmitOrder}
      effectiveVolume={gate.effectiveVolume}
      orderCheck={orderCheck}
      orderCheckError={orderCheckError}
      orderCheckLoading={orderCheckLoading}
      localFigures={{
        entry: gate.orderCheckEntry,
        stopLoss: gate.orderCheckStopLoss,
        takeProfit: gate.orderCheckTakeProfit,
        volume: gate.effectiveVolume,
      }}
      orderKindDisplay={gate.orderKindDisplay}
      passedStopEntry={passedStopEntry}
      ticketBlockedReason={gate.ticketBlockedReason}
      riskSide={riskSide}
      setTicketStage={stores.setters.draft.setTicketStage}
      submitOrder={actions.submitOrder}
      submitStatus={submitStatus}
      submittingSide={submittingSide}
    />
  );
}

function OrderTicketEditor() {
  return (
    <>
      <OrderTicketQuotes />
      <OrderTicketPricing />
      <OrderTicketSizing />
      <OrderTicketTickValue />
      <OrderTicketExits />
      <OrderTicketExtraSettings />
      <OrderTicketReviewAction />
    </>
  );
}

function OrderTicketBody() {
  const { draft } = useOrderTicketStores();
  const stage = useStore(draft, (state) => state.ticketStage);
  return stage === 'review' ? <OrderTicketReviewBody /> : <OrderTicketEditor />;
}

export function OrderTicketView() {
  const symbol = useBridgeMarketSelector((market) => market.snapshot.symbol);

  return (
    <section className="order-ticket" aria-label="Order ticket">
      <div className="ticket-header">
        <div className="ticket-title">
          <strong>{symbol ?? '—'}</strong>
        </div>
      </div>
      <OrderTicketBody />
    </section>
  );
}
