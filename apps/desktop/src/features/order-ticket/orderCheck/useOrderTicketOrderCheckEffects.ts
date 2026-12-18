import { useEffect, useLayoutEffect } from 'react';
import { useEventCallback } from '../../../shared/identity/useEventCallback';
import type { OrderCheckResult, RiskSide } from '../../../shared/bridge/types';
import type { OrderTicketInputs } from '../draft/orderTicketInputs';
import type {
  OrderTicketBrokerStore,
  OrderTicketCoordination,
  OrderTicketDraftStore,
  OrderTicketStores,
} from '../draft/orderTicketStores';

/** How long a review waits for the OrderCheck result before it is discarded as timed out. */
const ORDER_CHECK_TIMEOUT_MS = 15_000;

// The OrderCheck reset [layout] and the volume auto-fill [passive] register
// together, after the account-login sync and before the favorites/recent
// persistence effects, so effect registration order stays fixed.
export type OrderTicketOrderCheckEffectsInput = Pick<OrderTicketInputs, 'snapshot' | 'status' | 'account'> &
  Pick<
    OrderTicketDraftStore,
    | 'ticketStage'
    | 'riskSide'
    | 'entry'
    | 'stopLoss'
    | 'takeProfit'
    | 'equityAllocationPercent'
    | 'riskAmount'
    | 'orderKind'
    | 'slOn'
    | 'tpOn'
    | 'limitPrice'
    | 'timeInForce'
    | 'unitsMode'
    | 'volumeManual'
    | 'stagedDragging'
  > &
  Pick<OrderTicketBrokerStore, 'orderCheck' | 'orderCheckError' | 'orderCheckLoading' | 'riskPreview'> &
  Pick<
    OrderTicketCoordination,
    'oneClickAutoSubmitRef' | 'orderCheckGeneration' | 'orderCheckPending' | 'riskVersion'
  > & {
    submitOneClickOrder: (side: RiskSide) => void;
    setOrderCheck: OrderTicketStores['setters']['broker']['setOrderCheck'];
    setOrderCheckError: OrderTicketStores['setters']['broker']['setOrderCheckError'];
    setOrderCheckLoading: OrderTicketStores['setters']['broker']['setOrderCheckLoading'];
    setSubmitStatus: OrderTicketStores['setters']['broker']['setSubmitStatus'];
    setTicketStage: OrderTicketStores['setters']['draft']['setTicketStage'];
    setOrderVolume: OrderTicketStores['setters']['draft']['setOrderVolume'];
    setStopLoss: OrderTicketStores['setters']['draft']['setStopLoss'];
  };

/** The one-click rejection line: the broker's own comment when it gave one, else the bare retcode. */
function oneClickCheckErrorText(orderCheck: OrderCheckResult): string {
  const comment = orderCheck.comment.trim();
  if (comment === '') {
    return `OrderCheck failed (retcode ${orderCheck.retcode}).`;
  }
  return `${comment} (code ${orderCheck.retcode}).`;
}

export function useOrderTicketOrderCheckEffects(ticket: OrderTicketOrderCheckEffectsInput): void {
  const {
    snapshot,
    status,
    account,
    orderCheck,
    orderCheckError,
    orderCheckGeneration,
    orderCheckPending,
    oneClickAutoSubmitRef,
    setOrderCheck,
    setOrderCheckError,
    setOrderCheckLoading,
    orderCheckLoading,
    ticketStage,
    setSubmitStatus,
    setTicketStage,
    riskSide,
    entry,
    stopLoss,
    takeProfit,
    equityAllocationPercent,
    riskAmount,
    orderKind,
    slOn,
    tpOn,
    limitPrice,
    timeInForce,
    unitsMode,
    volumeManual,
    stagedDragging,
    riskPreview,
    setOrderVolume,
    riskVersion,
    setStopLoss,
    submitOneClickOrder,
  } = ticket;
  // Ref-named aliases for the layout effect below: react-hooks/immutability only accepts `.current` writes there
  // through a `*Ref` name.
  const orderCheckGenerationRef = orderCheckGeneration;
  const orderCheckPendingRef = orderCheckPending;
  useEffect(() => {
    if (!orderCheckLoading) {
      return;
    }
    // A one-click send keeps the editor open: only its armed check is still waiting on the answer.
    if (ticketStage !== 'review' && oneClickAutoSubmitRef.current === undefined) {
      orderCheckGeneration.current += 1;
      orderCheckPending.current = undefined;
      setOrderCheckLoading(false);
      return;
    }
    const pending = orderCheckPending.current;
    const timer = window.setTimeout(() => {
      if (!pending || orderCheckPending.current !== pending) {
        return;
      }
      // A timeout is not an accepted check. Discard late replies and require
      // a new explicit review before submission can become available.
      orderCheckGeneration.current += 1;
      orderCheckPending.current = undefined;
      oneClickAutoSubmitRef.current = undefined;
      setOrderCheck(undefined);
      setOrderCheckLoading(false);
      setOrderCheckError('OrderCheck timed out. Check the MT5 connection and start the review again.');
    }, ORDER_CHECK_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [
    orderCheckLoading,
    ticketStage,
    oneClickAutoSubmitRef,
    orderCheckGeneration,
    orderCheckPending,
    setOrderCheck,
    setOrderCheckLoading,
    setOrderCheckError,
  ]);
  useLayoutEffect(() => {
    orderCheckGenerationRef.current += 1;
    orderCheckPendingRef.current = undefined;
    oneClickAutoSubmitRef.current = undefined;
    setOrderCheck(undefined);
    setOrderCheckError(undefined);
    setOrderCheckLoading(false);
    setSubmitStatus(undefined);
    setTicketStage('edit');
  }, [
    snapshot.symbol,
    snapshot.timeframe,
    account?.accountLogin,
    account?.brokerServer,
    account?.currency,
    account?.currencyDigits,
    status.state,
    // The backend invalidates the check on a permission change that keeps the session.
    status.tradingEnabled,
    riskSide,
    entry,
    stopLoss,
    takeProfit,
    riskAmount,
    equityAllocationPercent,
    orderKind,
    slOn,
    tpOn,
    limitPrice,
    timeInForce,
    unitsMode,
    oneClickAutoSubmitRef,
    orderCheckGenerationRef,
    orderCheckPendingRef,
    setOrderCheck,
    setOrderCheckError,
    setOrderCheckLoading,
    setSubmitStatus,
    setTicketStage,
  ]);
  // Volume auto-sync: mirror each NEW risk-sizing volume while the user has not
  // overridden the field. Drag release also applies deferred SL normalization.
  // Re-running on volumeManual would refill a just-cleared field instead of letting the
  // user type a fresh volume (clearing is what returns the field to auto mode).
  // The callback reads the latest draft, but only preview and drag changes trigger this effect.
  const syncPreviewToDraft = useEventCallback(() => {
    const preview = riskPreview?.draftVersion === riskVersion.current ? riskPreview : undefined;
    if (
      preview &&
      preview.symbol === snapshot.symbol &&
      preview.side === riskSide &&
      slOn &&
      !stagedDragging &&
      preview.stopLoss !== stopLoss
    ) {
      // MT5 normalizes SL to the instrument's tick grid. Make that broker
      // value canonical so the ticket and chart do not alternate between the
      // typed level and the returned level.
      setStopLoss(preview.stopLoss);
    }
    if (!volumeManual && preview !== undefined) {
      setOrderVolume(preview.volume);
    }
  });
  useEffect(() => {
    syncPreviewToDraft();
  }, [riskPreview, stagedDragging, syncPreviewToDraft]);
  // One-click waits only for the fresh check: an accepted one sends the armed side, a rejected one says why.
  // The arming is consumed once, so a repeated or late answer can never send an order.
  useEffect(() => {
    const armed = oneClickAutoSubmitRef.current;
    if (orderCheckLoading || armed === undefined) {
      return;
    }
    oneClickAutoSubmitRef.current = undefined;
    if (orderCheckError !== undefined) {
      return;
    }
    if (orderCheck?.checkPassed === true) {
      submitOneClickOrder(armed.side);
      return;
    }
    if (orderCheck?.checkPassed === false) {
      setOrderCheckError(oneClickCheckErrorText(orderCheck));
    }
  }, [oneClickAutoSubmitRef, orderCheck, orderCheckError, orderCheckLoading, setOrderCheckError, submitOneClickOrder]);
}
