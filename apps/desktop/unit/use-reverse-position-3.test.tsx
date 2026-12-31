// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import type { ExecutionStoreState } from '../src/features/execution/useExecutionCommands';
import type {
  AccountSnapshot,
  BridgeStatus,
  CommandError,
  CommandUpdate,
  ExecutionQueueView,
  MarketSessionStatus,
  OpenPosition,
  OrderCheckError,
  OrderCheckResult,
  QuoteSnapshot,
} from '../src/shared/bridge/types';
import type { FieldStore } from '../src/shared/store/fieldStore';
import { createTauriHost, type TauriCall, type TauriHost } from './helpers/tauriHost';
import {
  accountOf,
  connectedStatusOf,
  marketSnapshotOf,
  orderCheckOf,
  positionOf,
  quoteOf,
} from './helpers/tradingData';
import { IDLE_QUEUE, mountReverseHook } from './helpers/reverseRig';

type OppositeSide = 'buy' | 'sell';

/** One position a whole reverse runs for, with the side and the entry price the quote gives its opposite leg. */
interface SideCase {
  readonly name: string;
  readonly position: OpenPosition;
  readonly oppositeSide: OppositeSide;
  /** The quote price the opposite side enters at: the bid for a sell, the ask for a buy. */
  readonly entry: string;
}

/** The account of the eligible session: the login and server every close and every ticket carries. */
const ACCOUNT = accountOf({ currencyDigits: undefined });

/** The live quote the preflight accepts: both sides of the spread are positive prices. */
const QUOTE = quoteOf('TEST', '100.00', '100.20', { last: '100.10', volume: 1, volumeReal: '1' });

/** The chart's own open TEST session. */
const OPEN_SESSION: MarketSessionStatus = {
  symbol: 'TEST',
  isOpen: true,
  tradeMode: 1,
  serverTimeMs: 1_700_000_000_000,
};

/** The command id the host acknowledges the close with. */
const CLOSE_ID = 'close-1';
/** How long the close leg waits for a terminal answer before it gives up. */
const CLOSE_WAIT_MS = 30_000;
/** How long the opposite leg's OrderCheck waits for its answer before it gives up. */
const ORDER_CHECK_WAIT_MS = 15_000;
/** The reason an opposite leg with no usable entry price reports. */
const NO_ENTRY_REASON = 'no live quote for it';

/** A position whose ticket differs from its id, so a fallback to the ticket shows. */
const BUY_POSITION = positionOf({
  ticket: '9001',
  symbol: 'TEST',
  volume: '0.10',
  priceOpen: '100.00',
  priceCurrent: '100.10',
  profit: '1.00',
  volumeMin: undefined,
  volumeStep: undefined,
});

const SELL_POSITION: OpenPosition = { ...BUY_POSITION, side: 'sell' };

/** The OrderCheck answer the open leg accepts for a sell order. */
const ACCEPTED_CHECK = orderCheckOf({
  draftVersion: 0,
  draftId: 'draft-7',
  symbol: 'TEST',
  side: 'sell',
  orderKind: 'market',
  volume: '0.10',
  requestedEntry: '100.00',
  checkPrice: '100.00',
  stopLoss: null,
  takeProfit: null,
});

/** The host one test talks to. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  cleanup();
  host.restore();
  vi.useRealTimers();
});

function accountWith(overrides: Partial<AccountSnapshot>): AccountSnapshot {
  return { ...ACCOUNT, ...overrides };
}

function quoteWith(overrides: Partial<QuoteSnapshot>): QuoteSnapshot {
  return { ...QUOTE, ...overrides };
}

function queueView(overrides: Partial<ExecutionQueueView>): ExecutionQueueView {
  return { ...IDLE_QUEUE, ...overrides };
}

function orderCheckResult(overrides: Partial<OrderCheckResult> = {}): OrderCheckResult {
  return { ...ACCEPTED_CHECK, ...overrides };
}

function orderCheckError(message: string): OrderCheckError {
  return { draftVersion: 0, draftId: '', code: 'CHECK_FAILED', message };
}

function closeUpdate(commandId: string, status: string, message: string | null = null): CommandUpdate {
  return { commandId, status, message, updatedAtMs: 1_700_000_001_000, atUpdate: 1 };
}

function closeError(commandId: string, message: string): CommandError {
  return { commandId, code: 'CLOSE_FAILED', message };
}

/** A connected bridge; `null` leaves the status without the market session an older peer omits. */
function connectedStatus(marketSession: MarketSessionStatus | null = OPEN_SESSION): BridgeStatus {
  return connectedStatusOf({ marketSession: marketSession ?? undefined });
}

/** The hook under test, mounted on one session's real stores. */
interface ReverseRig {
  readonly bridgeStores: BridgeSessionStores;
  readonly store: FieldStore<ExecutionStoreState>;
  /** Runs the reverse the mounted hook holds and returns the promise that settles with it. */
  start(position: OpenPosition): Promise<void>;
}

function renderReverse(): ReverseRig {
  const { bridgeStores, store, reverse } = mountReverseHook({
    status: connectedStatus(),
    account: ACCOUNT,
    snapshot: marketSnapshotOf({ complete: true, candles: [], symbol: 'TEST', timeframe: undefined }),
    quote: QUOTE,
  });
  return {
    bridgeStores,
    store,
    start: (position) => {
      let reversal: Promise<void> = Promise.resolve();
      act(() => {
        reversal = reverse()(position);
      });
      return reversal;
    },
  };
}

/** Lets the reverse's promise chain advance: every mocked listen and invoke settles on a microtask. */
async function settle(turns = 30): Promise<void> {
  let hops: Promise<void> = Promise.resolve();
  for (let turn = 0; turn < turns; turn += 1) {
    hops = hops.then(() => undefined);
  }
  await act(async () => {
    await hops;
  });
}

/** Mounts the reverse and lets it reach its first wait: the close command sent, its answer awaited. */
async function startReversal(
  position: OpenPosition = BUY_POSITION,
): Promise<{ readonly rig: ReverseRig; readonly reversal: Promise<void> }> {
  const rig = renderReverse();
  const reversal = rig.start(position);
  await settle();
  return { rig, reversal };
}

/** Publishes one backend event to the running leg and lets its promise chain advance. */
async function publish(event: string, payload: unknown): Promise<void> {
  await act(async () => {
    await host.emit(event, payload);
  });
  await settle();
}

/** The app's own commands in order; the mocked event plugin's listen, emit and unlisten never show here. */
function appCommands(): string[] {
  return host.calls.map((call) => call.command).filter((command) => !command.startsWith('plugin:'));
}

/** The payload of the one app command a name was sent with. */
function payloadOf(command: string): Record<string, unknown> {
  const sent: TauriCall | undefined = host.calls.find((call) => call.command === command);
  expect(sent, command).toBeDefined();
  return sent?.payload ?? {};
}

/** Answers the three commands a whole reverse sends: the close id, then both open-leg acknowledgements. */
function scriptReverse(): void {
  host.replies.close_position = () => CLOSE_ID;
  host.replies.request_order_check = () => null;
  host.replies.submit_order = () => null;
}

/** Scripts those standard replies and starts the reverse: it now waits for the answer to its close command. */
async function startScriptedReversal(
  position: OpenPosition = BUY_POSITION,
): Promise<{ readonly rig: ReverseRig; readonly reversal: Promise<void> }> {
  scriptReverse();
  return startReversal(position);
}

/** The ticket fields `request_order_check` and `submit_order` carry for one opposite side. */
function ticketFields(sideCase: SideCase): Record<string, unknown> {
  return {
    accountLogin: ACCOUNT.accountLogin,
    brokerServer: ACCOUNT.brokerServer,
    symbol: 'TEST',
    side: sideCase.oppositeSide,
    orderKind: 'market',
    volume: BUY_POSITION.volume,
    entry: sideCase.entry,
    stopLoss: null,
    takeProfit: null,
    timeInForce: null,
    limitPrice: null,
  };
}

/** Asserts the outcome line a failed close leaves: its reason as the portfolio's error, the slot released. */
function expectCloseFailure(rig: ReverseRig, text: string): void {
  expect(rig.store.getState().closeCancelStatus).toEqual({ kind: 'error', text, source: 'portfolio' });
  expect(rig.store.getState().closingTarget).toBeUndefined();
}

/** Asserts the outcome line a filled close leaves when its opposite leg failed afterwards. */
function expectOpenFailure(rig: ReverseRig, reason: string): void {
  expect(rig.store.getState().closeCancelStatus).toEqual({
    kind: 'error',
    text: `Position closed, but opening the opposite sell failed: ${reason}. No retry was sent.`,
    source: 'portfolio',
  });
  expect(rig.store.getState().closingTarget).toBeUndefined();
}

interface RefusalCase {
  readonly name: string;
  /** The exact outcome line the refusal leaves, which clears nothing and sends nothing. */
  readonly text: string;
  /** Breaks the eligible session so only its own check refuses the reverse. */
  readonly breakSession: (rig: ReverseRig) => void;
}

const BUSY_QUEUE_TEXT = 'The execution queue is busy; try again once it is idle.';
const NO_QUOTE_TEXT = 'No live bid and ask quote for TEST yet.';
const CLOSED_SESSION_TEXT = 'The TEST market session is closed.';

const REFUSAL_CASES: readonly RefusalCase[] = [
  {
    name: 'another command holds the slot',
    text: 'Another close or reverse is still in progress.',
    breakSession: ({ store }) => store.setField('closingTarget', 'Close:position:1001'),
  },
  {
    name: 'no execution queue has landed',
    text: BUSY_QUEUE_TEXT,
    breakSession: ({ store }) => store.setField('executionQueue', undefined),
  },
  {
    name: 'another command is in flight',
    text: BUSY_QUEUE_TEXT,
    breakSession: ({ store }) => store.setField('executionQueue', queueView({ inFlight: 'cmd-1' })),
  },
  {
    name: 'another command is pending',
    text: BUSY_QUEUE_TEXT,
    breakSession: ({ store }) => store.setField('executionQueue', queueView({ pending: 1 })),
  },
  {
    name: 'dispatch is disabled',
    text: 'Order dispatch is disabled, so nothing was sent. Owner approval required.',
    breakSession: ({ store }) => store.setField('executionQueue', queueView({ dispatchEnabled: false })),
  },
  {
    name: 'no account snapshot has landed',
    text: 'Account snapshot unavailable.',
    breakSession: ({ bridgeStores }) => bridgeStores.account.setField('account', undefined),
  },
  {
    name: 'the account login is blank',
    text: 'Account snapshot unavailable.',
    breakSession: ({ bridgeStores }) => bridgeStores.account.setField('account', accountWith({ accountLogin: '' })),
  },
  {
    name: 'the account broker server is blank',
    text: 'Account snapshot unavailable.',
    breakSession: ({ bridgeStores }) => bridgeStores.account.setField('account', accountWith({ brokerServer: '' })),
  },
  {
    name: 'the bridge is disconnected',
    text: 'The bridge is not connected, so nothing was sent.',
    breakSession: ({ bridgeStores }) =>
      bridgeStores.connection.setField(
        'status',
        connectedStatusOf({ state: 'disconnected', marketSession: undefined }),
      ),
  },
  {
    name: 'the chart shows another symbol',
    text: 'Switch the chart to TEST before reversing this position.',
    breakSession: ({ bridgeStores }) =>
      bridgeStores.market.setField('snapshot', marketSnapshotOf({ symbol: 'OTHER', timeframe: undefined })),
  },
  {
    name: 'the status carries no market session',
    text: CLOSED_SESSION_TEXT,
    breakSession: ({ bridgeStores }) => bridgeStores.connection.setField('status', connectedStatus(null)),
  },
  {
    name: 'the market session belongs to another symbol',
    text: CLOSED_SESSION_TEXT,
    breakSession: ({ bridgeStores }) =>
      bridgeStores.connection.setField('status', connectedStatus({ ...OPEN_SESSION, symbol: 'OTHER' })),
  },
  {
    name: 'the market session is closed',
    text: CLOSED_SESSION_TEXT,
    breakSession: ({ bridgeStores }) =>
      bridgeStores.connection.setField('status', connectedStatus({ ...OPEN_SESSION, isOpen: false })),
  },
  {
    name: 'no quote has landed',
    text: NO_QUOTE_TEXT,
    breakSession: ({ bridgeStores }) => bridgeStores.quote.setField('quote', undefined),
  },
  {
    name: 'the bid is zero',
    text: NO_QUOTE_TEXT,
    breakSession: ({ bridgeStores }) => bridgeStores.quote.setField('quote', quoteWith({ bid: '0' })),
  },
  {
    name: 'the bid is blank',
    text: NO_QUOTE_TEXT,
    breakSession: ({ bridgeStores }) => bridgeStores.quote.setField('quote', quoteWith({ bid: '' })),
  },
  {
    name: 'the bid is negative',
    text: NO_QUOTE_TEXT,
    breakSession: ({ bridgeStores }) => bridgeStores.quote.setField('quote', quoteWith({ bid: '-1' })),
  },
  {
    name: 'the bid is infinite',
    text: NO_QUOTE_TEXT,
    breakSession: ({ bridgeStores }) => bridgeStores.quote.setField('quote', quoteWith({ bid: 'Infinity' })),
  },
  {
    name: 'the bid is not a number',
    text: NO_QUOTE_TEXT,
    breakSession: ({ bridgeStores }) => bridgeStores.quote.setField('quote', quoteWith({ bid: 'abc' })),
  },
  {
    name: 'the ask is zero',
    text: NO_QUOTE_TEXT,
    breakSession: ({ bridgeStores }) => bridgeStores.quote.setField('quote', quoteWith({ ask: '0' })),
  },
  {
    name: 'the ask is infinite',
    text: NO_QUOTE_TEXT,
    breakSession: ({ bridgeStores }) => bridgeStores.quote.setField('quote', quoteWith({ ask: 'Infinity' })),
  },
];

for (const refusal of REFUSAL_CASES) {
  test(`the preflight refuses when ${refusal.name} and sends nothing`, async () => {
    const rig = renderReverse();
    refusal.breakSession(rig);
    const slotBefore = rig.store.getState().closingTarget;

    await rig.start(BUY_POSITION);

    expect(rig.store.getState().closeCancelStatus).toEqual({
      kind: 'error',
      text: refusal.text,
      source: 'portfolio',
    });
    expect(rig.store.getState().closingTarget).toBe(slotBefore);
    expect(appCommands()).toEqual([]);
  });
}

const SIDE_CASES: readonly SideCase[] = [
  {
    name: 'a buy position opens the sell side at the bid',
    position: BUY_POSITION,
    oppositeSide: 'sell',
    entry: '100.00',
  },
  {
    name: 'a sell position opens the buy side at the ask',
    position: SELL_POSITION,
    oppositeSide: 'buy',
    entry: '100.20',
  },
];

for (const sideCase of SIDE_CASES) {
  test(`a filled close and an accepted check reverse when ${sideCase.name}`, async () => {
    const { rig, reversal } = await startScriptedReversal(sideCase.position);
    expect(appCommands()).toEqual(['close_position']);
    expect(rig.store.getState().closingTarget).toBe('Reverse:position:1001');
    expect(rig.store.getState().closeCancelStatus).toBeUndefined();

    // The close leg ignores another command's fill, a non-terminal status of its own and a still-connected status.
    await publish('execution-command-update', closeUpdate('other-close', 'filled'));
    await publish('execution-command-update', closeUpdate(CLOSE_ID, 'accepted'));
    await publish('bridge-status', connectedStatus());
    expect(appCommands()).toEqual(['close_position']);

    await publish('execution-command-update', closeUpdate(CLOSE_ID, 'filled'));
    expect(appCommands()).toEqual(['close_position', 'request_order_check']);

    const otherSide: OppositeSide = sideCase.oppositeSide === 'sell' ? 'buy' : 'sell';
    await publish('order-check-result', orderCheckResult({ side: otherSide }));
    expect(appCommands()).toEqual(['close_position', 'request_order_check']);

    await publish('order-check-result', orderCheckResult({ side: sideCase.oppositeSide }));
    await reversal;

    const sentCommands = ['close_position', 'request_order_check', 'submit_order'];
    expect(appCommands()).toEqual(sentCommands);
    expect(payloadOf('close_position')).toEqual({
      accountLogin: ACCOUNT.accountLogin,
      brokerServer: ACCOUNT.brokerServer,
      positionId: BUY_POSITION.positionId,
      volume: null,
    });
    expect(payloadOf('request_order_check')).toEqual({ ...ticketFields(sideCase), draftVersion: 0 });
    expect(payloadOf('submit_order')).toEqual({ ...ticketFields(sideCase), draftId: ACCEPTED_CHECK.draftId });
    expect(rig.store.getState().closeCancelStatus).toBeUndefined();
    expect(rig.store.getState().closingTarget).toBeUndefined();

    // The leg disposed its listeners and closed its waiter, so a late answer neither submits nor reopens it.
    await publish('order-check-result', orderCheckResult({ side: sideCase.oppositeSide }));
    expect(appCommands()).toEqual(sentCommands);
    expect(rig.store.getState().closeCancelStatus).toBeUndefined();
  });
}

test('a position with no id falls back to its ticket in the key and the close payload', async () => {
  const position: OpenPosition = { ...BUY_POSITION, positionId: '', ticket: '9001' };
  const { rig, reversal } = await startScriptedReversal(position);

  expect(rig.store.getState().closingTarget).toBe('Reverse:position:9001');
  expect(payloadOf('close_position')).toEqual({
    accountLogin: ACCOUNT.accountLogin,
    brokerServer: ACCOUNT.brokerServer,
    positionId: '9001',
    volume: null,
  });

  await publish('execution-command-update', closeUpdate(CLOSE_ID, 'filled'));
  await publish('order-check-result', orderCheckResult());
  await reversal;

  expect(appCommands()).toEqual(['close_position', 'request_order_check', 'submit_order']);
});

interface OpenLegBreak {
  readonly name: string;
  /** Breaks the session while the close is in flight, so the open leg re-reads the broken values. */
  readonly breakSession: (rig: ReverseRig) => void;
}

const OPEN_LEG_BREAKS: readonly OpenLegBreak[] = [
  {
    name: 'the quote store is emptied',
    breakSession: ({ bridgeStores }) => bridgeStores.quote.setField('quote', undefined),
  },
  {
    name: 'the bid is no longer a positive price',
    breakSession: ({ bridgeStores }) => bridgeStores.quote.setField('quote', quoteWith({ bid: '0' })),
  },
  {
    name: 'the account snapshot is cleared',
    breakSession: ({ bridgeStores }) => bridgeStores.account.setField('account', undefined),
  },
  {
    name: 'the account login turns blank',
    breakSession: ({ bridgeStores }) => bridgeStores.account.setField('account', accountWith({ accountLogin: '' })),
  },
  {
    name: 'the broker server turns blank',
    breakSession: ({ bridgeStores }) => bridgeStores.account.setField('account', accountWith({ brokerServer: '' })),
  },
];

for (const breakCase of OPEN_LEG_BREAKS) {
  test(`the opposite side is never opened when ${breakCase.name} while the close is in flight`, async () => {
    const { rig, reversal } = await startScriptedReversal();
    expect(appCommands()).toEqual(['close_position']);

    breakCase.breakSession(rig);
    await publish('execution-command-update', closeUpdate(CLOSE_ID, 'filled'));
    await reversal;

    expectOpenFailure(rig, NO_ENTRY_REASON);
    expect(appCommands()).toEqual(['close_position']);
  });
}

test('a check request that the host rejects reports its message and submits nothing', async () => {
  host.replies.close_position = () => CLOSE_ID;
  host.replies.request_order_check = () => {
    throw new Error('check request refused');
  };
  const { rig, reversal } = await startReversal(BUY_POSITION);

  await publish('execution-command-update', closeUpdate(CLOSE_ID, 'filled'));
  await reversal;

  expectOpenFailure(rig, 'check request refused');
  expect(appCommands()).toEqual(['close_position', 'request_order_check']);
});

const CHECK_REFUSALS: readonly { name: string; comment: string; reason: string }[] = [
  { name: 'the check gives a comment', comment: 'insufficient margin', reason: 'insufficient margin' },
  { name: 'the check gives no comment', comment: '', reason: 'the order check rejected it' },
];

for (const refused of CHECK_REFUSALS) {
  test(`a check that did not pass fails the opposite open when ${refused.name}`, async () => {
    const { rig, reversal } = await startScriptedReversal();

    await publish('execution-command-update', closeUpdate(CLOSE_ID, 'filled'));
    await publish('order-check-result', orderCheckResult({ checkPassed: false, comment: refused.comment }));
    await reversal;

    expectOpenFailure(rig, refused.reason);
    expect(appCommands()).toEqual(['close_position', 'request_order_check']);
  });
}

test('an order check error event fails the opposite open with its message and submits nothing', async () => {
  const { rig, reversal } = await startScriptedReversal();

  await publish('execution-command-update', closeUpdate(CLOSE_ID, 'filled'));
  expect(appCommands()).toEqual(['close_position', 'request_order_check']);
  await publish('order-check-error', orderCheckError('checker offline'));
  await reversal;

  expectOpenFailure(rig, 'checker offline');
  expect(appCommands()).toEqual(['close_position', 'request_order_check']);
});

test('a rejected opposite submission reports the host error after the close filled', async () => {
  host.replies.close_position = () => CLOSE_ID;
  host.replies.request_order_check = () => null;
  host.replies.submit_order = () => {
    throw new Error('market closed on server');
  };
  const { rig, reversal } = await startReversal(BUY_POSITION);

  await publish('execution-command-update', closeUpdate(CLOSE_ID, 'filled'));
  await publish('order-check-result', orderCheckResult());
  await reversal;

  expectOpenFailure(rig, 'market closed on server');
  expect(appCommands()).toEqual(['close_position', 'request_order_check', 'submit_order']);
});

test('a close command the host rejects reports its error and opens nothing', async () => {
  host.replies.close_position = () => {
    throw new Error('close refused');
  };
  const rig = renderReverse();

  await rig.start(BUY_POSITION);

  expectCloseFailure(rig, 'close refused');
  expect(appCommands()).toEqual(['close_position']);
});

const CLOSE_REFUSALS: readonly { name: string; message: string | null; text: string }[] = [
  { name: 'carries a message', message: 'not enough margin', text: 'not enough margin' },
  { name: 'carries no message', message: null, text: 'the close command was rejected' },
];

for (const refusal of CLOSE_REFUSALS) {
  test(`a rejected close update that ${refusal.name} reports it and opens nothing`, async () => {
    host.replies.close_position = () => CLOSE_ID;
    const { rig, reversal } = await startReversal(BUY_POSITION);

    await publish('execution-command-update', closeUpdate(CLOSE_ID, 'rejected', refusal.message));
    await reversal;

    expectCloseFailure(rig, refusal.text);
    expect(appCommands()).toEqual(['close_position']);
  });
}

test('a command error event for the close reports its message and opens nothing', async () => {
  host.replies.close_position = () => CLOSE_ID;
  const { rig, reversal } = await startReversal(BUY_POSITION);

  await publish('execution-command-error', closeError(CLOSE_ID, 'close channel lost'));
  await reversal;

  expectCloseFailure(rig, 'close channel lost');
  expect(appCommands()).toEqual(['close_position']);
});

test('a bridge disconnect while closing fails the close with its own reason', async () => {
  host.replies.close_position = () => CLOSE_ID;
  const { rig, reversal } = await startReversal(BUY_POSITION);

  await publish('bridge-status', connectedStatusOf({ state: 'disconnected', marketSession: undefined }));
  await reversal;

  expectCloseFailure(rig, 'the bridge disconnected while closing the position');
  expect(appCommands()).toEqual(['close_position']);
});

test('a close with no terminal answer gives up after the settlement timeout', async () => {
  let sendClose: () => void = () => undefined;
  host.replies.close_position = () =>
    new Promise<string>((resolve) => {
      sendClose = () => {
        resolve(CLOSE_ID);
      };
    });
  const { rig, reversal } = await startReversal(BUY_POSITION);
  expect(appCommands()).toEqual(['close_position']);

  vi.useFakeTimers();
  sendClose();
  await settle();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_MS - 1);
  });
  expect(rig.store.getState().closeCancelStatus).toBeUndefined();
  expect(rig.store.getState().closingTarget).toBe('Reverse:position:1001');

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  await reversal;

  expectCloseFailure(rig, 'the close command reported no result in time');
  expect(appCommands()).toEqual(['close_position']);
});

test('an order check that never answers gives up after the check timeout', async () => {
  let answerCheck: () => void = () => undefined;
  host.replies.close_position = () => CLOSE_ID;
  host.replies.request_order_check = () =>
    new Promise<null>((resolve) => {
      answerCheck = () => {
        resolve(null);
      };
    });
  const { rig, reversal } = await startReversal(BUY_POSITION);
  await publish('execution-command-update', closeUpdate(CLOSE_ID, 'filled'));
  expect(appCommands()).toEqual(['close_position', 'request_order_check']);

  vi.useFakeTimers();
  answerCheck();
  await settle();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(ORDER_CHECK_WAIT_MS - 1);
  });
  expect(rig.store.getState().closeCancelStatus).toBeUndefined();
  expect(appCommands()).toEqual(['close_position', 'request_order_check']);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  await reversal;

  expectOpenFailure(rig, 'the order check did not answer in time');
  expect(appCommands()).toEqual(['close_position', 'request_order_check']);
});
