import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useCallback } from 'react';
import { SubscriptionScope } from '../../shared/bridge/subscriptionScope';
import type {
  BridgeStatus,
  CommandError,
  CommandUpdate,
  OpenPosition,
  OrderCheckError,
  OrderCheckResult,
  QuoteSnapshot,
} from '../../shared/bridge/types';
import { errorText } from '../../shared/errorText';
import type { FieldStore } from '../../shared/store/fieldStore';
import type { BridgeSessionStores } from '../bridge/bridgeSessionStores';
import type { ExecutionStoreState } from './useExecutionCommands';

type OrderSide = 'buy' | 'sell';

/** How long a confirmed close may take to report `filled` before the reverse gives up. */
const CLOSE_SETTLEMENT_TIMEOUT_MS = 30_000;
/** How long the opposite side's OrderCheck may take to answer. */
const ORDER_CHECK_TIMEOUT_MS = 15_000;
const PORTFOLIO_SOURCE = 'portfolio';

/** Key held in `closingTarget` while a reverse owns the command slot. */
export function reverseTargetKey(positionId: string): string {
  return `Reverse:position:${positionId}`;
}

export interface ReversePositionDependencies {
  bridgeStores: BridgeSessionStores;
  store: FieldStore<ExecutionStoreState>;
}

/**
 * Reverses a position in two sequential legs: the position closes first, and only a confirmed
 * (`filled`) close opens the opposite side through the OrderCheck it needs. Nothing is retried.
 */
export function useReversePosition({
  bridgeStores,
  store,
}: ReversePositionDependencies): (position: OpenPosition) => Promise<void> {
  return useCallback(
    async (position: OpenPosition): Promise<void> => {
      const refusal = preflightRefusal(bridgeStores, store, position);
      if (refusal) {
        setPortfolioStatus(store, refusal);
        return;
      }
      store.setters.setClosingTarget(reverseTargetKey(positionIdOf(position)));
      setPortfolioStatus(store, undefined);
      try {
        await runReverseSequence(position, bridgeStores, store);
      } finally {
        store.setters.setClosingTarget(undefined);
      }
    },
    [bridgeStores, store],
  );
}

async function runReverseSequence(
  position: OpenPosition,
  bridgeStores: BridgeSessionStores,
  store: FieldStore<ExecutionStoreState>,
): Promise<void> {
  const oppositeSide = oppositeSideOf(position.side);
  const closeOutcome = await closeAndAwaitFill(position, bridgeStores);
  if (!closeOutcome.ok) {
    setPortfolioStatus(store, closeOutcome.reason);
    return;
  }
  const openFailure = await openOppositeSide(position, oppositeSide, bridgeStores);
  if (openFailure) {
    setPortfolioStatus(store, oppositeOpenFailure(oppositeSide, openFailure));
  }
}

/** Shows one portfolio outcome line, or clears the line when there is nothing to report. */
function setPortfolioStatus(store: FieldStore<ExecutionStoreState>, text: string | undefined): void {
  if (text === undefined) {
    store.setters.setCloseCancelStatus(undefined);
    return;
  }
  store.setters.setCloseCancelStatus({ kind: 'error', text, source: PORTFOLIO_SOURCE });
}

/** The reason the reverse may not start, or `undefined` while the session allows it. */
function preflightRefusal(
  bridgeStores: BridgeSessionStores,
  store: FieldStore<ExecutionStoreState>,
  position: OpenPosition,
): string | undefined {
  const execution = store.getState();
  if (execution.closingTarget) {
    return 'Another close or reverse is still in progress.';
  }
  const queue = execution.executionQueue;
  if (queue === undefined || queue.inFlight !== null || queue.pending > 0) {
    return 'The execution queue is busy; try again once it is idle.';
  }
  if (!queue.dispatchEnabled) {
    return 'Order dispatch is disabled, so nothing was sent. Owner approval required.';
  }
  const { account, connection, market, quote } = bridgeStores;
  const accountSnapshot = account.getState().account;
  if (!accountSnapshot?.accountLogin || !accountSnapshot.brokerServer) {
    return 'Account snapshot unavailable.';
  }
  const status = connection.getState().status;
  if (status.state !== 'connected') {
    return 'The bridge is not connected, so nothing was sent.';
  }
  if (market.getState().snapshot.symbol !== position.symbol) {
    return `Switch the chart to ${position.symbol} before reversing this position.`;
  }
  const marketSession = status.marketSession;
  if (!marketSession || marketSession.symbol !== position.symbol || !marketSession.isOpen) {
    return `The ${position.symbol} market session is closed.`;
  }
  if (!hasLiveQuote(quote.getState().quote)) {
    return `No live bid and ask quote for ${position.symbol} yet.`;
  }
  return undefined;
}

interface CloseOutcome {
  readonly ok: boolean;
  readonly reason?: string;
}

/** Sends the close and waits for its fill: only a `filled` close may open the opposite side. */
async function closeAndAwaitFill(position: OpenPosition, bridgeStores: BridgeSessionStores): Promise<CloseOutcome> {
  try {
    const signal = await runSignalLeg<CloseSignal>({
      listeners: closeListeners,
      exchange: async (waiter) => {
        const commandId = await invoke<string>('close_position', closePayload(position, bridgeStores));
        return waiter.next(closeMatcher(commandId), CLOSE_SETTLEMENT_TIMEOUT_MS);
      },
    });
    return closeOutcomeOf(signal);
  } catch (error) {
    return { ok: false, reason: errorText(error) };
  }
}

function closePayload(position: OpenPosition, bridgeStores: BridgeSessionStores): Record<string, unknown> {
  const account = bridgeStores.account.getState().account;
  return {
    accountLogin: account?.accountLogin,
    brokerServer: account?.brokerServer,
    positionId: positionIdOf(position),
    volume: null,
  };
}

function closeListeners(waiter: EventWaiter<CloseSignal>): Array<Promise<() => void>> {
  return [
    listen<CommandUpdate>('execution-command-update', (event) => waiter.push(closeUpdateSignal(event.payload))),
    listen<CommandError>('execution-command-error', (event) => waiter.push(closeErrorSignal(event.payload))),
    listen<BridgeStatus>('bridge-status', (event) => waiter.push(disconnectSignal(event.payload))),
  ];
}

/** Re-reads the quote and the account, then opens the opposite side through OrderCheck and submit. */
async function openOppositeSide(
  position: OpenPosition,
  oppositeSide: OrderSide,
  bridgeStores: BridgeSessionStores,
): Promise<string | undefined> {
  const order = oppositeOrder(position, oppositeSide, bridgeStores);
  if (!order) {
    return 'no live quote for it';
  }
  const check = await requestOppositeCheck(order);
  if (!check.ok) {
    return check.reason;
  }
  try {
    await invoke('submit_order', { ...orderTicketFields(order), draftId: check.draftId });
  } catch (error) {
    return errorText(error);
  }
  return undefined;
}

async function requestOppositeCheck(order: OppositeOrder): Promise<OrderCheckOutcome> {
  try {
    const signal = await runSignalLeg<OrderCheckSignal>({
      listeners: (waiter) => orderCheckListeners(waiter, order),
      exchange: async (waiter) => {
        await invoke('request_order_check', { ...orderTicketFields(order), draftVersion: 0 });
        return waiter.next(() => true, ORDER_CHECK_TIMEOUT_MS);
      },
    });
    return orderCheckOutcomeOf(signal);
  } catch (error) {
    return { ok: false, reason: errorText(error) };
  }
}

function orderCheckListeners(waiter: EventWaiter<OrderCheckSignal>, order: OppositeOrder): Array<Promise<() => void>> {
  return [
    listen<OrderCheckResult>('order-check-result', (event) => {
      waiter.push(orderCheckResultSignal(event.payload, order));
    }),
    listen<OrderCheckError>('order-check-error', (event) => waiter.push(orderCheckErrorSignal(event.payload))),
  ];
}

/** The opposite leg's order, priced from the quote as it stands after the close filled. */
function oppositeOrder(
  position: OpenPosition,
  oppositeSide: OrderSide,
  bridgeStores: BridgeSessionStores,
): OppositeOrder | undefined {
  const account = bridgeStores.account.getState().account;
  const entry = liveEntryPrice(bridgeStores.quote.getState().quote, oppositeSide);
  if (!account?.accountLogin || !account.brokerServer || !entry) {
    return undefined;
  }
  return {
    accountLogin: account.accountLogin,
    brokerServer: account.brokerServer,
    symbol: position.symbol,
    side: oppositeSide,
    volume: position.volume,
    entry,
  };
}

/** The fields `request_order_check` and `submit_order` share, in the wire order. */
function orderTicketFields(order: OppositeOrder): Record<string, unknown> {
  return {
    accountLogin: order.accountLogin,
    brokerServer: order.brokerServer,
    symbol: order.symbol,
    side: order.side,
    orderKind: 'market',
    volume: order.volume,
    entry: order.entry,
    stopLoss: null,
    takeProfit: null,
    timeInForce: null,
    limitPrice: null,
  };
}

function oppositeOpenFailure(oppositeSide: OrderSide, reason: string): string {
  return `Position closed, but opening the opposite ${oppositeSide} failed: ${reason}. No retry was sent.`;
}

function positionIdOf(position: OpenPosition): string {
  return position.positionId || position.ticket;
}

function oppositeSideOf(side: string): OrderSide {
  return side.toLowerCase() === 'buy' ? 'sell' : 'buy';
}

function hasLiveQuote(quote: QuoteSnapshot | undefined): boolean {
  return quote !== undefined && positivePrice(quote.bid) !== undefined && positivePrice(quote.ask) !== undefined;
}

/** The quote price the side enters at, while it is a usable positive number. */
function liveEntryPrice(quote: QuoteSnapshot | undefined, side: OrderSide): string | undefined {
  if (!quote) {
    return undefined;
  }
  const price = side === 'buy' ? quote.ask : quote.bid;
  return positivePrice(price) === undefined ? undefined : price;
}

function positivePrice(raw: string): number | undefined {
  const price = Number(raw);
  return Number.isFinite(price) && price > 0 ? price : undefined;
}

interface OppositeOrder {
  accountLogin: string;
  brokerServer: string;
  symbol: string;
  side: OrderSide;
  volume: string;
  entry: string;
}

type CloseSignal =
  | { kind: 'update'; commandId: string; status: string; message?: string | null }
  | { kind: 'error'; commandId: string; message: string }
  | { kind: 'disconnect' };

type OrderCheckSignal =
  { kind: 'result'; passed: boolean; draftId: string; message?: string | null } | { kind: 'error'; message: string };

type OrderCheckOutcome =
  { readonly ok: true; readonly draftId: string } | { readonly ok: false; readonly reason: string };

function closeUpdateSignal(update: CommandUpdate): CloseSignal {
  return { kind: 'update', commandId: update.commandId, status: update.status, message: update.message };
}

function closeErrorSignal(error: CommandError): CloseSignal {
  return { kind: 'error', commandId: error.commandId, message: error.message };
}

/** A status that still says `connected` leaves the running close alone. */
function disconnectSignal(status: BridgeStatus): CloseSignal | undefined {
  return status.state === 'connected' ? undefined : { kind: 'disconnect' };
}

/** Settles on this close's own terminal answer, its command error, or a disconnect. */
function closeMatcher(commandId: string): (signal: CloseSignal) => boolean {
  return (signal) => {
    if (signal.kind === 'disconnect') {
      return true;
    }
    if (signal.commandId !== commandId) {
      return false;
    }
    if (signal.kind === 'error') {
      return true;
    }
    return signal.status === 'filled' || signal.status === 'rejected' || signal.status === 'unknown';
  };
}

function closeOutcomeOf(signal: CloseSignal | undefined): CloseOutcome {
  if (!signal) {
    return { ok: false, reason: 'the close command reported no result in time' };
  }
  if (signal.kind === 'disconnect') {
    return { ok: false, reason: 'the bridge disconnected while closing the position' };
  }
  if (signal.kind === 'error') {
    return { ok: false, reason: signal.message };
  }
  if (signal.status === 'filled') {
    return { ok: true };
  }
  return { ok: false, reason: signal.message || `the close command was ${signal.status}` };
}

/** The check's own answer for this order, matched the way the ticket matches its checks. */
function orderCheckResultSignal(result: OrderCheckResult, order: OppositeOrder): OrderCheckSignal | undefined {
  const belongsToOrder =
    result.symbol === order.symbol &&
    result.accountLogin === order.accountLogin &&
    result.brokerServer === order.brokerServer &&
    result.side === order.side &&
    result.orderKind === 'market';
  if (!belongsToOrder) {
    return undefined;
  }
  return { kind: 'result', passed: result.checkPassed, draftId: result.draftId, message: result.comment };
}

function orderCheckErrorSignal(error: OrderCheckError): OrderCheckSignal {
  return { kind: 'error', message: error.message };
}

function orderCheckOutcomeOf(signal: OrderCheckSignal | undefined): OrderCheckOutcome {
  if (!signal) {
    return { ok: false, reason: 'the order check did not answer in time' };
  }
  if (signal.kind === 'error') {
    return { ok: false, reason: signal.message };
  }
  if (!signal.passed) {
    return { ok: false, reason: signal.message || 'the order check rejected it' };
  }
  if (!signal.draftId) {
    return { ok: false, reason: 'the order check returned no draft id' };
  }
  return { ok: true, draftId: signal.draftId };
}

interface SignalLeg<TSignal> {
  /** Listeners feeding this leg, registered before its command is sent. */
  readonly listeners: (waiter: EventWaiter<TSignal>) => Array<Promise<() => void>>;
  /** Sends the command and settles the leg on the first signal it lets through. */
  readonly exchange: (waiter: EventWaiter<TSignal>) => Promise<TSignal | undefined>;
}

/**
 * Runs one command against its own scoped listeners: they are registered before the command is
 * sent and disposed whatever happens, so no late event can settle a leg that already answered.
 */
async function runSignalLeg<TSignal>(leg: SignalLeg<TSignal>): Promise<TSignal | undefined> {
  const waiter = createEventWaiter<TSignal>();
  const scope = new SubscriptionScope();
  try {
    await scope.register(leg.listeners(waiter));
    return await leg.exchange(waiter);
  } finally {
    scope.dispose();
    waiter.close();
  }
}

interface EventWaiterEntry<T> {
  predicate: (item: T) => boolean;
  settle: (item: T | undefined) => void;
  timer?: ReturnType<typeof setTimeout>;
}

interface EventWaiter<T> {
  /** Takes an event, or nothing: an event this leg does not settle on is dropped. */
  push: (item: T | undefined) => void;
  next: (predicate: (item: T) => boolean, timeoutMs: number) => Promise<T | undefined>;
  close: () => void;
}

/**
 * Buffers the events a leg receives, so listeners registered before the command's own id is known
 * still settle on an answer that lands before the command returns.
 */
function createEventWaiter<T>(): EventWaiter<T> {
  const buffered: T[] = [];
  const entries: EventWaiterEntry<T>[] = [];
  let closed = false;

  const settleEntry = (entry: EventWaiterEntry<T>, item: T | undefined): void => {
    if (entry.timer !== undefined) {
      clearTimeout(entry.timer);
    }
    const index = entries.indexOf(entry);
    if (index >= 0) {
      entries.splice(index, 1);
    }
    entry.settle(item);
  };

  const next = (predicate: (item: T) => boolean, timeoutMs: number): Promise<T | undefined> => {
    const ready = buffered.find(predicate);
    if (ready !== undefined) {
      return Promise.resolve(ready);
    }
    return new Promise<T | undefined>((resolve) => {
      const entry: EventWaiterEntry<T> = { predicate, settle: resolve };
      entry.timer = setTimeout(() => settleEntry(entry, undefined), timeoutMs);
      entries.push(entry);
    });
  };

  const push = (item: T | undefined): void => {
    if (closed || item === undefined) {
      return;
    }
    buffered.push(item);
    for (const entry of [...entries]) {
      if (entry.predicate(item)) {
        settleEntry(entry, item);
      }
    }
  };

  const close = (): void => {
    closed = true;
    buffered.length = 0;
    entries.length = 0;
  };

  return { push, next, close };
}
