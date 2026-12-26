import { invoke } from '@tauri-apps/api/core';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { errorText } from '../../../shared/errorText';
import { useEventCallback } from '../../../shared/identity/useEventCallback';
import type { AccountSnapshot, ExecutionQueueView, RiskSide } from '../../../shared/bridge/types';
import type { BridgeSessionStores } from '../../bridge/bridgeSessionStores';
import type { OrderTicketStores } from '../draft/orderTicketStores';
import { dispatchStatusFromError } from '../../execution/dispatchStatus';
import { useExecutionStoreReader } from '../../execution/ExecutionProvider';
import type { ExecutionStoreState } from '../../execution/useExecutionCommands';
import {
  buildTicketDerivationInput,
  selectTicketDerivationBroker,
  selectTicketDerivationDraft,
  type TicketDerivationBroker,
  type TicketDerivationDraft,
} from '../derivation/ticketDerivation';
import type { TicketDerivation } from '../derivation/deriveOrderTicket';
import { usePassedStopEntry } from '../pricing/usePassedStopEntry';
import { useErrorNotification } from '../../../shared/ui/notification/ErrorNotifications';

/** Leads the error shown when the OrderCheck request itself is rejected; the rejection reason may follow after ": ". */
const ORDER_CHECK_REQUEST_FAILED = 'OrderCheck could not be requested';

const STOP_LOSS_TOO_CLOSE = 'stop_loss too close:';

/**
 * The EA/Rust preflight's stop-distance rejection; the ticket shows it inline, so it raises no toast, whether it
 * arrives bare (check result) or behind the request-failed prefix (rejected command).
 */
function withoutStopLossTooClose(message: string | undefined): string | undefined {
  const isStopLossTooClose =
    message?.startsWith(STOP_LOSS_TOO_CLOSE) ||
    message?.startsWith(`${ORDER_CHECK_REQUEST_FAILED}: ${STOP_LOSS_TOO_CLOSE}`);
  return isStopLossTooClose ? undefined : message;
}

/** One-click dispatch still obeys the queue's single-flight rule and its dispatch gate. */
const COMMAND_IN_FLIGHT_TEXT = 'Order not sent — another command is already in flight.';
const DISPATCH_DISABLED_TEXT = 'Order dispatch is disabled. Check trading permissions and reconciliation.';

/**
 * The reported queue while the broker is free for a one-click order: no close/cancel target is held, the
 * queue reports no work, and it has reported at all (an unknown queue is not an idle one). Undefined
 * therefore means an execution command may already be in flight.
 */
function idleExecutionQueue({ closingTarget, executionQueue }: ExecutionStoreState): ExecutionQueueView | undefined {
  if (closingTarget !== undefined || executionQueue === undefined) {
    return undefined;
  }
  return executionQueue.inFlight !== null || executionQueue.pending > 0 ? undefined : executionQueue;
}

/** Everything one broker command needs, snapshotted from the stores at the moment the command runs. */
type TicketCommand = {
  symbol: string | undefined;
  account: AccountSnapshot | undefined;
  draft: TicketDerivationDraft;
  broker: TicketDerivationBroker;
  derived: TicketDerivation;
};

/** Read a fresh ticket command: these actions hold no subscriptions, so each invocation takes its own snapshot. */
function readTicketCommand(stores: OrderTicketStores, bridgeStores: BridgeSessionStores): TicketCommand {
  const draft = selectTicketDerivationDraft(stores.draft.getState());
  const broker = selectTicketDerivationBroker(stores.broker.getState());
  const { instrument, snapshot } = bridgeStores.market.getState();
  const { account } = bridgeStores.account.getState();
  const { quote } = bridgeStores.quote.getState();
  const { status } = bridgeStores.connection.getState();
  const derived = stores.deriveTicket(
    buildTicketDerivationInput(
      {
        symbol: snapshot.symbol,
        bridgeState: status.state,
        account,
        instrument,
        quote,
        marketOpen: status.marketSession?.isOpen,
      },
      draft,
      broker,
    ),
  );
  return { symbol: snapshot.symbol, account, draft, broker, derived };
}

// Fields the check and the submit command both carry, in wire order.
function orderWireFields({ symbol, draft, derived }: TicketCommand, side: RiskSide) {
  return {
    symbol,
    side,
    orderKind: draft.orderKind,
    volume: derived.effectiveVolume,
    entry: derived.orderCheckEntry,
    stopLoss: draft.slOn ? derived.orderCheckStopLoss : null,
    takeProfit: draft.tpOn ? derived.orderCheckTakeProfit : null,
    timeInForce: draft.timeInForce,
    limitPrice: derived.normalizedLimitPrice,
  };
}

export function useOrderTicketBrokerActions(
  bridgeStores: BridgeSessionStores,
  stores: OrderTicketStores,
  resetTicketToDefaults: () => void,
) {
  const readExecutionState = useExecutionStoreReader();
  const setters = stores.setters;
  const {
    riskVersion: riskVersionRef,
    pendingRiskRequestRef,
    orderCheckGeneration: orderCheckGenerationRef,
    orderCheckPending: orderCheckPendingRef,
    oneClickAutoSubmitRef,
    submitSwapPendingRef,
  } = stores.coordination;

  const requestOrderCheck = useEventCallback(async () => {
    const command = readTicketCommand(stores, bridgeStores);
    const { derived, account, symbol } = command;
    if (!derived.canCheckOrder || !symbol || !account) {
      return;
    }

    // The explicit draft can be newer than the last sizing response.
    const draftVersion = riskVersionRef.current;
    const generation = ++orderCheckGenerationRef.current;
    const pending = { generation, draftVersion, symbol, accountLogin: account.accountLogin };
    orderCheckPendingRef.current = { ...pending, brokerServer: account.brokerServer };
    setters.broker.setOrderCheck(undefined);
    setters.broker.setOrderCheckError(undefined);
    setters.broker.setOrderCheckLoading(true);
    // Only the request that still owns the pending record reports its failure.
    const reportRequestFailure = (error: unknown): void => {
      if (orderCheckPendingRef.current?.generation !== generation) {
        return;
      }
      orderCheckPendingRef.current = undefined;
      setters.broker.setOrderCheckLoading(false);
      const reason = errorText(error).trim();
      setters.broker.setOrderCheckError(
        reason ? `${ORDER_CHECK_REQUEST_FAILED}: ${reason}` : `${ORDER_CHECK_REQUEST_FAILED}.`,
      );
    };
    // Queue any debounced sizing first: a later sizing command would clear
    // the backend check. This also refreshes projections used after a drag.
    try {
      await pendingRiskRequestRef.current?.();
    } catch (error) {
      reportRequestFailure(error);
      return;
    }
    // The queued sizing, a later request or a reset may have taken the ticket over meanwhile.
    if (orderCheckPendingRef.current?.generation !== generation) {
      return;
    }
    try {
      await invoke('request_order_check', {
        accountLogin: account.accountLogin,
        brokerServer: account.brokerServer,
        ...orderWireFields(command, command.draft.riskSide),
        draftVersion,
      });
    } catch (error) {
      reportRequestFailure(error);
    }
  });

  // Submit only the accepted check's draft, then keep its chart widget frozen until fill sync.
  const submitOrder = useEventCallback(async (side: RiskSide) => {
    const command = readTicketCommand(stores, bridgeStores);
    const { derived, account, broker } = command;
    const { orderCheck } = broker;
    const draftId = orderCheck?.draftId;
    const { submittingSide } = stores.broker.getState();
    if (!derived.canSubmitOrder || !draftId || !account || submittingSide) {
      return;
    }
    setters.broker.setSubmittingSide(side);
    try {
      await invoke('submit_order', {
        draftId,
        accountLogin: account.accountLogin,
        brokerServer: account.brokerServer,
        ...orderWireFields(command, side),
      });
      submitSwapPendingRef.current = true;
      setters.draft.setStagedOnChart(false);
      resetTicketToDefaults();
    } catch (error) {
      setters.broker.setSubmitStatus(dispatchStatusFromError(errorText(error)));
    } finally {
      setters.broker.setSubmittingSide(undefined);
    }
  });

  const startOrderReview = useEventCallback(() => {
    const { derived } = readTicketCommand(stores, bridgeStores);
    const { orderCheckLoading } = stores.broker.getState();
    if (!derived.canCheckOrder || orderCheckLoading) {
      return;
    }
    setters.broker.setSubmitStatus(undefined);
    setters.draft.setTicketStage('review');
    void requestOrderCheck();
  });

  // One-click: run the fresh check without the review screen, and arm the accept so it submits itself.
  const startOneClickOrder = useEventCallback(() => {
    const command = readTicketCommand(stores, bridgeStores);
    const { orderCheckLoading, submittingSide } = stores.broker.getState();
    if (!command.derived.canCheckOrder || orderCheckLoading || submittingSide) {
      return;
    }
    const executionQueue = idleExecutionQueue(readExecutionState());
    if (executionQueue === undefined) {
      setters.broker.setSubmitStatus({ kind: 'error', text: COMMAND_IN_FLIGHT_TEXT });
      return;
    }
    // An unreported queue already counted as in flight, so the dispatch gate is only asked of a report.
    if (executionQueue.dispatchEnabled === false) {
      setters.broker.setSubmitStatus({ kind: 'error', text: DISPATCH_DISABLED_TEXT });
      return;
    }
    oneClickAutoSubmitRef.current = {
      generation: orderCheckGenerationRef.current + 1,
      side: command.draft.riskSide,
    };
    setters.broker.setSubmitStatus(undefined);
    void requestOrderCheck();
  });

  // The accepted check submits from here, so this re-reads what that check cannot see: a command that
  // started meanwhile, or a ticket that stopped being submittable while the check was in flight.
  const submitOneClickOrder = useEventCallback((side: RiskSide) => {
    if (idleExecutionQueue(readExecutionState()) === undefined) {
      setters.broker.setSubmitStatus({ kind: 'error', text: COMMAND_IN_FLIGHT_TEXT });
      return;
    }
    // A blocked ticket carries its own wording: only a submittable one has no reason to show.
    const { ticketBlockedReason } = readTicketCommand(stores, bridgeStores).derived;
    if (ticketBlockedReason !== undefined) {
      setters.broker.setSubmitStatus({ kind: 'error', text: ticketBlockedReason });
      return;
    }
    void submitOrder(side);
  });

  return { requestOrderCheck, submitOrder, startOrderReview, startOneClickOrder, submitOneClickOrder };
}

/**
 * The ticket's broker notices, kept in their own leaf so the actions above subscribe to nothing.
 * Only the three texts a user must see are selected, so any other broker write re-renders nothing.
 */
export function useOrderTicketBrokerNotices(stores: OrderTicketStores): void {
  const { riskError, orderCheckError, submitText } = useStore(
    stores.broker,
    useShallow((state) => ({
      riskError: state.riskError,
      orderCheckError: state.orderCheckError,
      submitText: state.submitStatus?.text,
    })),
  );
  useErrorNotification(withoutStopLossTooClose(riskError));
  // The review notification carries the specific "price moved past your stop entry" guidance.
  const passedStopEntry = usePassedStopEntry(stores);
  useErrorNotification(passedStopEntry ? undefined : withoutStopLossTooClose(orderCheckError));
  useErrorNotification(submitText);
}
