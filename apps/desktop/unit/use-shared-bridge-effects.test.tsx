// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import {
  expectRiskPreviewAnswered,
  mountSharedBridgeEffects,
  trackStartupSettlement,
  type SharedEffectRig,
} from './helpers/sharedBridgeEffectsRig';
import type {
  AccountSnapshot,
  BridgeStatus,
  OrderCheckError,
  PortfolioSnapshot,
  RiskPreviewError,
} from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { accountOf, connectedStatusOf, orderCheckOf, portfolioOf, riskPreviewOf } from './helpers/tradingData';

/** One event payload as the host delivers it: the listeners the effect registers read only the payload. */
type BridgeListener = (event: { payload: unknown }) => void;

/** One host answer the case still holds, so it can act while the startup read is in flight. */
interface Gate<Answer> {
  readonly promise: Promise<Answer>;
  answer(value: Answer): void;
  refuse(reason: Error): void;
}

function createGate<Answer>(): Gate<Answer> {
  let answer!: (value: Answer) => void;
  let refuse!: (reason: Error) => void;
  const promise = new Promise<Answer>((resolve, reject) => {
    answer = resolve;
    refuse = reject;
  });
  return { promise, answer, refuse };
}

/**
 * The desktop host's event registry, faked so a case can refuse one registration and decide when a payload
 * reaches the listeners the effect registered.
 */
interface BridgeEventBus {
  listen(event: string, handler: BridgeListener): Promise<() => void>;
  emit(event: string, payload?: unknown): Promise<void>;
  /** How many listeners of that event name the app still holds. */
  listenerCount(event: string): number;
  /** How many listens the app asked for, granted or refused. */
  listens(): number;
  /** Names the event whose next listen the host refuses; the refusal lands when the case calls `refuse`. */
  breakListen(event: string): void;
  /** Delivers the refusal of the broken listen, so the registration that awaited it rejects. */
  refuse(): void;
  /** Forgets every listener and refusal, so the next case starts on an empty bus. */
  reset(): void;
}

function createBridgeEventBus(): BridgeEventBus {
  const listeners = new Map<string, Set<BridgeListener>>();
  let refusedEvent: string | undefined;
  let refusal: Gate<() => void> | undefined;
  let listenCount = 0;

  return {
    listen(event, handler) {
      listenCount += 1;
      if (refusedEvent === event) {
        refusedEvent = undefined;
        refusal = createGate<() => void>();
        return refusal.promise;
      }
      const ofEvent = listeners.get(event) ?? new Set<BridgeListener>();
      ofEvent.add(handler);
      listeners.set(event, ofEvent);
      return Promise.resolve(() => {
        ofEvent.delete(handler);
      });
    },
    async emit(event, payload) {
      for (const handle of [...(listeners.get(event) ?? [])]) {
        handle({ payload });
      }
    },
    listenerCount(event) {
      return listeners.get(event)?.size ?? 0;
    },
    listens: () => listenCount,
    breakListen(event) {
      refusedEvent = event;
    },
    refuse() {
      const refusedListen = refusal;
      refusal = undefined;
      refusedListen?.refuse(new Error('the desktop host refused the listener.'));
    },
    reset() {
      listeners.clear();
      refusedEvent = undefined;
      refusal = undefined;
      listenCount = 0;
    },
  };
}

/** The event bus every case in this file runs against. */
const bridgeEvents = vi.hoisted(() => createBridgeEventBus());

// The host's event registry is faked: a listener registration has to be refusable, and a held event has to
// reach the app at a moment the case chooses. The IPC commands still answer from the simulated host.
vi.mock('@tauri-apps/api/event', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tauri-apps/api/event')>();
  return {
    ...actual,
    listen: bridgeEvents.listen as unknown as typeof actual.listen,
    emit: bridgeEvents.emit as unknown as typeof actual.emit,
  };
});

/** The connection store's state, which the untouched start and both failures are asserted against. */
type ConnectionState = ReturnType<SharedBridgeStores['connection']['getState']>;

/** The connection the stores start from: nothing heard yet, the desktop runtime assumed present. */
const UNSETTLED_CONNECTION: ConnectionState = {
  status: { state: 'disconnected', message: 'Waiting for the local bridge to start.' },
  tauriAvailable: true,
};

/** The connection the stores show when the host never answered the startup read. */
const UNAVAILABLE_CONNECTION: ConnectionState = {
  status: {
    state: 'disconnected',
    message: 'Tauri runtime unavailable. Run this screen through the desktop shell to connect.',
  },
  tauriAvailable: false,
};

/** The connection the stores show when the host refused the event listeners. */
const LISTENER_FAILURE_CONNECTION: ConnectionState = {
  status: { state: 'disconnected', message: 'Bridge event listeners could not be initialized.' },
  tauriAvailable: true,
};

/** The status the host reports at startup: one connected session on the account below. */
const STARTUP_STATUS = connectedStatusOf({
  marketSession: undefined,
  terminal: 'MetaTrader 5',
  account: '50123456',
  server: 'Broker-Demo',
  supportedTimeframes: ['M15'],
});

/** The status the bridge later reports on the same session. */
const HEARTBEAT_STATUS = connectedStatusOf({
  marketSession: undefined,
  state: 'connecting',
  message: 'Waiting for the EA.',
});

/** The account the host already holds at startup, so the shared stores show it before any event lands. */
const STARTUP_ACCOUNT = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  currencyDigits: undefined,
});

/** The account the bridge publishes once a session is up: another login on the same server. */
const NEXT_ACCOUNT: AccountSnapshot = { ...STARTUP_ACCOUNT, accountLogin: '50234567', balance: '12500.00' };

/** The portfolio the host already holds at startup. */
const STARTUP_PORTFOLIO = portfolioOf({
  accountLogin: STARTUP_ACCOUNT.accountLogin,
  brokerServer: STARTUP_ACCOUNT.brokerServer,
});

/** The portfolio the bridge publishes for the next account. */
const NEXT_PORTFOLIO: PortfolioSnapshot = {
  ...STARTUP_PORTFOLIO,
  accountLogin: NEXT_ACCOUNT.accountLogin,
  capturedAtMs: 1_700_000_600_000,
};

/** The draft version and symbol the ticket asked its preview and its check for. */
const DRAFT_VERSION = 4;
const TICKET_SYMBOL = 'EURUSD';

/** The sizing preview the bridge answers the draft on screen with. */
const RISK_PREVIEW = riskPreviewOf({
  draftVersion: DRAFT_VERSION,
  estimatedMargin: '50.00',
});

/** The failure the bridge answers that draft with. */
const RISK_PREVIEW_ERROR: RiskPreviewError = { draftVersion: DRAFT_VERSION, message: 'Risk preview failed.' };

/** The accepted check the bridge answers the ticket's pending check with. */
const ORDER_CHECK = orderCheckOf({
  draftVersion: DRAFT_VERSION,
  draftId: 'draft-4',
  accountLogin: STARTUP_ACCOUNT.accountLogin,
  brokerServer: STARTUP_ACCOUNT.brokerServer,
  orderKind: 'market',
  margin: '50.00',
  freeMargin: '9950.00',
  marginLevel: '20000.00',
});

/** The failure the bridge answers that pending check with. */
const ORDER_CHECK_ERROR: OrderCheckError = {
  draftVersion: DRAFT_VERSION,
  draftId: ORDER_CHECK.draftId,
  code: 'CHECK_FAILED',
  message: 'Order check failed.',
};

/** The check the ticket still awaits when the bridge answers it. */
const PENDING_CHECK = {
  generation: 2,
  draftVersion: DRAFT_VERSION,
  symbol: TICKET_SYMBOL,
  accountLogin: STARTUP_ACCOUNT.accountLogin,
  brokerServer: STARTUP_ACCOUNT.brokerServer,
};

/** The host each case talks to; nothing answers until the case scripts it. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  cleanup();
  host.restore();
  bridgeEvents.reset();
});

/** Scripts the three reads the shared startup sends, answering with the state the host already holds. */
function answerStartupReads(): void {
  host.replies.get_bridge_status = () => STARTUP_STATUS;
  host.replies.get_account_snapshot = () => STARTUP_ACCOUNT;
  host.replies.get_portfolio_snapshot = () => STARTUP_PORTFOLIO;
}

/** How many times the app sent that command to the host. */
function callsOf(command: string): number {
  return host.calls.filter((call) => call.command === command).length;
}

/** Lets every pending await of the mounted effect run, short of a gate the case still holds closed. */
async function flushEffect(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(() => resolve(), 0);
    });
  });
}

/** Mounts the shared effect over real stores, with the account refs the session binds it to. */
function mountSharedEffects(stores?: SharedBridgeStores): SharedEffectRig {
  return mountSharedBridgeEffects({
    accountLogin: STARTUP_ACCOUNT.accountLogin,
    brokerServer: STARTUP_ACCOUNT.brokerServer,
    currentSymbol: TICKET_SYMBOL,
    stores,
  });
}

/** Mounts the effect once the host answers its startup reads, and lets the startup state land in the stores. */
async function mountStartedEffects(): Promise<SharedEffectRig> {
  answerStartupReads();
  const rig = mountSharedEffects();
  await flushEffect();
  return rig;
}

/** Mounts the effect over a startup whose bridge status the host still owes, so the read stays in flight. */
async function mountAwaitingStatus(): Promise<{ gate: Gate<BridgeStatus>; rig: SharedEffectRig }> {
  const gate = createGate<BridgeStatus>();
  answerStartupReads();
  host.replies.get_bridge_status = () => gate.promise;
  const rig = mountSharedEffects();
  await vi.waitFor(() => expect(callsOf('get_bridge_status')).toBe(1));
  return { gate, rig };
}

test('the startup state lands in the shared stores and settles startup available', async () => {
  answerStartupReads();
  const rig = mountSharedEffects();
  const settlement = trackStartupSettlement(rig.startup);

  await flushEffect();

  expect(settlement.settledAs).toBe(true);
  expect(rig.stores.connection.getState()).toStrictEqual({ status: STARTUP_STATUS, tauriAvailable: true });
  expect(rig.stores.account.getState().account).toMatchObject({
    accountLogin: STARTUP_ACCOUNT.accountLogin,
    balance: STARTUP_ACCOUNT.balance,
  });
  expect(rig.stores.portfolio.getState().portfolio).toMatchObject({
    accountLogin: STARTUP_PORTFOLIO.accountLogin,
    capturedAtMs: STARTUP_PORTFOLIO.capturedAtMs,
  });
  expect(host.calls.map((call) => call.command)).toStrictEqual([
    'get_bridge_status',
    'get_account_snapshot',
    'get_portfolio_snapshot',
  ]);
});

test('the shared listeners write the status, the account and the portfolio into the stores', async () => {
  const rig = await mountStartedEffects();
  expect(rig.stores.connection.getState().status).toStrictEqual(STARTUP_STATUS);

  await host.emit('account-snapshot', NEXT_ACCOUNT);
  expect(rig.accountLoginRef.current).toBe(NEXT_ACCOUNT.accountLogin);
  expect(rig.brokerServerRef.current).toBe(NEXT_ACCOUNT.brokerServer);
  expect(rig.stores.account.getState().account).toMatchObject({
    accountLogin: NEXT_ACCOUNT.accountLogin,
    balance: NEXT_ACCOUNT.balance,
  });

  await host.emit('portfolio-snapshot', NEXT_PORTFOLIO);
  expect(rig.stores.portfolio.getState().portfolio).toMatchObject({
    accountLogin: NEXT_PORTFOLIO.accountLogin,
    capturedAtMs: NEXT_PORTFOLIO.capturedAtMs,
  });

  await host.emit('bridge-status', HEARTBEAT_STATUS);
  expect(rig.stores.connection.getState().status).toStrictEqual(HEARTBEAT_STATUS);
});

test('a risk preview and its failure answer the ticket for the draft on screen', async () => {
  answerStartupReads();
  const rig = mountSharedEffects();
  const { coordination, setters } = rig.ticket;
  coordination.riskVersion.current = DRAFT_VERSION;
  await flushEffect();

  setters.broker.setRiskLoading(true);
  setters.broker.setRiskError('Stale preview failure.');
  await host.emit('risk-preview', RISK_PREVIEW);
  expectRiskPreviewAnswered(rig.ticket, RISK_PREVIEW, DRAFT_VERSION);

  setters.broker.setRiskLoading(true);
  await host.emit('risk-preview-error', RISK_PREVIEW_ERROR);
  expect(rig.ticket.broker.getState().riskError).toBe(RISK_PREVIEW_ERROR.message);
  expect(rig.ticket.broker.getState().riskLoading).toBe(false);
});

test('an order check answer settles the pending check of the account on screen', async () => {
  answerStartupReads();
  const rig = mountSharedEffects();
  const { coordination, setters } = rig.ticket;
  coordination.riskVersion.current = DRAFT_VERSION;
  coordination.orderCheckGeneration.current = PENDING_CHECK.generation;
  coordination.orderCheckPending.current = PENDING_CHECK;
  await flushEffect();

  setters.broker.setOrderCheckLoading(true);
  setters.broker.setOrderCheckError('Stale check failure.');
  await host.emit('order-check-result', ORDER_CHECK);
  expect(rig.ticket.broker.getState().orderCheck).toStrictEqual(ORDER_CHECK);
  expect(rig.ticket.broker.getState().orderCheckLoading).toBe(false);
  expect(rig.ticket.broker.getState().orderCheckError).toBeUndefined();
  expect(coordination.orderCheckPending.current).toBeUndefined();

  coordination.orderCheckPending.current = PENDING_CHECK;
  setters.broker.setOrderCheckLoading(true);
  setters.broker.setOrderCheck(ORDER_CHECK);
  await host.emit('order-check-error', ORDER_CHECK_ERROR);
  expect(rig.ticket.broker.getState().orderCheck).toBeUndefined();
  expect(rig.ticket.broker.getState().orderCheckError).toBe(ORDER_CHECK_ERROR.message);
  expect(rig.ticket.broker.getState().orderCheckLoading).toBe(false);
  expect(coordination.orderCheckPending.current).toBeUndefined();
});

test('an event held at startup lands after the startup state and before the charts read it', async () => {
  const { gate, rig } = await mountAwaitingStatus();

  await host.emit('account-snapshot', NEXT_ACCOUNT);
  expect(rig.stores.account.getState().account).toBeUndefined();
  const accountsAtHandOver: Array<string | undefined> = [];
  rig.startup.join(Promise.resolve('chart-state'), () => {
    accountsAtHandOver.push(rig.stores.account.getState().account?.accountLogin);
  });

  gate.answer(STARTUP_STATUS);
  await flushEffect();

  expect(rig.stores.connection.getState().status).toStrictEqual(STARTUP_STATUS);
  expect(rig.stores.account.getState().account).toMatchObject({ accountLogin: NEXT_ACCOUNT.accountLogin });
  // The chart that joined hears its state only once the held event has landed in the shared stores.
  expect(accountsAtHandOver).toStrictEqual([NEXT_ACCOUNT.accountLogin]);
});

test('a refused registration still applies the startup state and reports the listener failure', async () => {
  answerStartupReads();
  bridgeEvents.breakListen('order-check-error');
  const rig = mountSharedEffects();
  const settlement = trackStartupSettlement(rig.startup);
  await host.emit('account-snapshot', NEXT_ACCOUNT);
  expect(rig.stores.account.getState().account).toBeUndefined();

  bridgeEvents.refuse();
  await vi.waitFor(() => expect(rig.stores.connection.getState()).toStrictEqual(LISTENER_FAILURE_CONNECTION));
  await flushEffect();

  expect(settlement.settledAs).toBe(true);
  expect(rig.stores.account.getState().account).toMatchObject({ accountLogin: STARTUP_ACCOUNT.accountLogin });
  expect(bridgeEvents.listenerCount('bridge-status')).toBe(0);
});

test('a startup read the host cannot answer reports the missing desktop runtime', async () => {
  host.replies.get_bridge_status = () => STARTUP_STATUS;
  host.replies.get_portfolio_snapshot = () => STARTUP_PORTFOLIO;
  const rig = mountSharedEffects();
  const settlement = trackStartupSettlement(rig.startup);

  await vi.waitFor(() => expect(rig.stores.connection.getState()).toStrictEqual(UNAVAILABLE_CONNECTION));
  await flushEffect();

  expect(settlement.settledAs).toBe(false);
});

test('unmounting while the startup read is in flight drops the listeners and settles nothing', async () => {
  const { gate, rig } = await mountAwaitingStatus();
  const settlement = trackStartupSettlement(rig.startup);

  expect(bridgeEvents.listenerCount('bridge-status')).toBe(1);
  rig.unmount();
  expect(bridgeEvents.listenerCount('bridge-status')).toBe(0);
  gate.answer(STARTUP_STATUS);
  await flushEffect();

  expect(rig.stores.connection.getState()).toStrictEqual(UNSETTLED_CONNECTION);
  expect(rig.stores.account.getState().account).toBeUndefined();
  expect(settlement.settledAs).toBeUndefined();
});

test('a startup read that fails after unmount reports nothing', async () => {
  const { gate, rig } = await mountAwaitingStatus();
  const settlement = trackStartupSettlement(rig.startup);

  rig.unmount();
  gate.refuse(new Error('the desktop host is gone.'));
  await flushEffect();

  expect(rig.stores.connection.getState()).toStrictEqual(UNSETTLED_CONNECTION);
  expect(settlement.settledAs).toBeUndefined();
});

test('the effect subscribes again when its dependencies change', async () => {
  const rig = await mountStartedEffects();
  expect(rig.stores.connection.getState().status).toStrictEqual(STARTUP_STATUS);

  const nextStores = rig.rerenderWithFreshStores();

  await vi.waitFor(() => expect(nextStores.connection.getState().status).toStrictEqual(STARTUP_STATUS));
  expect(bridgeEvents.listens()).toBe(14);
  expect(bridgeEvents.listenerCount('bridge-status')).toBe(1);
  expect(callsOf('get_bridge_status')).toBe(2);

  await host.emit('account-snapshot', NEXT_ACCOUNT);
  expect(nextStores.account.getState().account).toMatchObject({ accountLogin: NEXT_ACCOUNT.accountLogin });
  expect(rig.stores.account.getState().account).toMatchObject({ accountLogin: STARTUP_ACCOUNT.accountLogin });
});
