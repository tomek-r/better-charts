// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import type { ExecutionStoreState } from '../src/features/execution/useExecutionCommands';
import type {
  CommandError,
  CommandUpdate,
  MarketSessionStatus,
  OpenPosition,
  OrderCheckResult,
} from '../src/shared/bridge/types';
import type { FieldStore } from '../src/shared/store/fieldStore';
import { createTauriHost, type TauriHost, type TauriReplies } from './helpers/tauriHost';
import { mountReverseHook } from './helpers/reverseRig';
import {
  accountOf,
  connectedStatusOf,
  marketSnapshotOf,
  orderCheckOf,
  positionOf,
  quoteOf,
} from './helpers/tradingData';

type OrderSide = 'buy' | 'sell';

const SYMBOL = 'EURUSD';
const POSITION_ID = '900001';
const DRAFT_ID = 'draft-7';
const CLOSE_COMMAND_ID = 'command-close-1';

const ACCOUNT = accountOf({ accountLogin: '50123456', brokerServer: 'Broker-Demo', currencyDigits: undefined });

const QUOTE = quoteOf(SYMBOL, '1.08490', '1.08510', {
  timeMs: 1_700_000_000_500,
  last: '1.08500',
  volume: 12,
  volumeReal: '3.00',
  flags: 6,
});

const OPEN_SESSION: MarketSessionStatus = {
  symbol: SYMBOL,
  isOpen: true,
  tradeMode: 4,
  serverTimeMs: 1_700_000_000_000,
};

const CONNECTED_STATUS = connectedStatusOf({ marketSession: OPEN_SESSION });

const FILLED_CLOSE: CommandUpdate = {
  commandId: CLOSE_COMMAND_ID,
  status: 'filled',
  updatedAtMs: 1_700_000_001_000,
  atUpdate: 1,
};

const CLOSE_REFUSED: CommandError = {
  commandId: CLOSE_COMMAND_ID,
  code: 'E_CLOSE_REFUSED',
  message: 'Close refused by broker',
};

const BRIDGE_DROPPED = connectedStatusOf({
  state: 'disconnected',
  message: 'The bridge stopped.',
  marketSession: undefined,
});

/** The `close_position` payload the ready account and position earn. */
const CLOSE_PAYLOAD: Record<string, unknown> = {
  accountLogin: ACCOUNT.accountLogin,
  brokerServer: ACCOUNT.brokerServer,
  positionId: POSITION_ID,
  volume: null,
};

function openPosition(side: string): OpenPosition {
  return positionOf({
    ticket: POSITION_ID,
    positionId: POSITION_ID,
    side,
    volume: '0.50',
    priceOpen: '1.08000',
    priceCurrent: '1.08500',
    profit: '2.50',
    volumeMin: undefined,
    volumeStep: undefined,
  });
}

const POSITION = openPosition('buy');

/** The host each case runs against. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
  // Only the two timer calls the reverse reads are faked, so React keeps its own scheduling.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  cleanup();
  host.restore();
  vi.clearAllTimers();
  vi.useRealTimers();
});

/** Lets the reverse's promise chains and any zero-delay host work run, without moving the clock. */
async function settleHost(): Promise<void> {
  for (let turn = 0; turn < 40; turn += 1) {
    await Promise.resolve();
    vi.advanceTimersByTime(0);
  }
}

/** Publishes one backend event to the app and lets the reverse answer it. */
async function sendEvent(event: string, payload: unknown): Promise<void> {
  await host.emit(event, payload);
  await settleHost();
}

/** Scripts the simulated host with the three answers a reverse needs, plus per-case overrides. */
function answerReverseCommands(overrides: TauriReplies = {}): void {
  const replies: TauriReplies = {
    close_position: () => CLOSE_COMMAND_ID,
    request_order_check: () => null,
    submit_order: () => null,
  };
  Object.assign(host.replies, replies, overrides);
}

/** The portfolio line the store holds for one refused or failed reverse. */
function expectPortfolioError(rig: ReverseRig, text: string): void {
  expect(rig.store.getState().closeCancelStatus).toStrictEqual({ kind: 'error', text, source: 'portfolio' });
}

interface ReverseRig {
  readonly bridgeStores: BridgeSessionStores;
  readonly store: FieldStore<ExecutionStoreState>;
  /** Runs the mounted hook's reverse for one position and hands back its promise. */
  reverse(position?: OpenPosition): Promise<void>;
}

/** Mounts the reverse on a ready session and an idle, dispatching execution queue. */
function renderReverseRig(): ReverseRig {
  const { bridgeStores, store, reverse } = mountReverseHook({
    status: CONNECTED_STATUS,
    account: ACCOUNT,
    snapshot: marketSnapshotOf({ timeframe: undefined }),
    quote: QUOTE,
  });
  return {
    bridgeStores,
    store,
    reverse: (position = POSITION) => reverse()(position),
  };
}

interface StartedReverse {
  readonly rig: ReverseRig;
  readonly running: Promise<void>;
}

/** Mounts a ready session, starts the reverse and lets its close command reach the host. */
async function startReverse(position: OpenPosition = POSITION): Promise<StartedReverse> {
  const rig = renderReverseRig();
  const running = rig.reverse(position);
  await settleHost();
  return { rig, running };
}

/** The wire fields `request_order_check` and `submit_order` carry for one case's opposite order. */
function ticketPayload(reverseCase: ReverseCase): Record<string, unknown> {
  return {
    accountLogin: ACCOUNT.accountLogin,
    brokerServer: ACCOUNT.brokerServer,
    symbol: SYMBOL,
    side: reverseCase.oppositeSide,
    orderKind: 'market',
    volume: reverseCase.position.volume,
    entry: reverseCase.entry,
    stopLoss: null,
    takeProfit: null,
    timeInForce: null,
    limitPrice: null,
  };
}

/** The OrderCheck answer the bridge sends for the opposite leg's market order, unless the case overrides a field. */
function passedCheck(side: OrderSide, overrides: Partial<OrderCheckResult> = {}): OrderCheckResult {
  return orderCheckOf({
    draftVersion: 0,
    draftId: DRAFT_ID,
    accountLogin: ACCOUNT.accountLogin,
    brokerServer: ACCOUNT.brokerServer,
    side,
    orderKind: 'market',
    requestedEntry: '1.08490',
    checkPrice: '1.08490',
    stopLoss: null,
    takeProfit: null,
    checkedAtMs: 1_700_000_001_500,
    ...overrides,
  });
}

interface ReverseCase {
  readonly name: string;
  readonly position: OpenPosition;
  readonly oppositeSide: OrderSide;
  /** The quote price the opposite order enters at: the bid it sells into, the ask it buys at. */
  readonly entry: string;
}

const REVERSE_CASES: readonly ReverseCase[] = [
  {
    name: 'a buy position reverses into a sell at the bid',
    position: openPosition('buy'),
    oppositeSide: 'sell',
    entry: QUOTE.bid,
  },
  {
    name: 'a sell position reverses into a buy at the ask',
    position: openPosition('sell'),
    oppositeSide: 'buy',
    entry: QUOTE.ask,
  },
];

interface RefusalCase {
  readonly name: string;
  /** Breaks the one precondition the refusal is about, on an otherwise ready session. */
  readonly arrange: (rig: ReverseRig) => void;
  readonly text: string;
  /** The command slot the case already holds, so a refusal leaves it exactly as it was. */
  readonly heldTarget?: string;
}

const REFUSAL_CASES: readonly RefusalCase[] = [
  {
    name: 'another reverse holds the command slot',
    arrange: (rig) => rig.store.setters.setClosingTarget('Reverse:position:700007'),
    text: 'Another close or reverse is still in progress.',
    heldTarget: 'Reverse:position:700007',
  },
  {
    name: 'no execution queue was ever read',
    arrange: (rig) => rig.store.setters.setExecutionQueue(undefined),
    text: 'The execution queue is busy; try again once it is idle.',
  },
  {
    name: 'another execution command is in flight',
    arrange: (rig) => rig.store.setters.setExecutionQueue({ pending: 0, inFlight: 'command-1', dispatchEnabled: true }),
    text: 'The execution queue is busy; try again once it is idle.',
  },
  {
    name: 'one more execution command is already queued',
    arrange: (rig) => rig.store.setters.setExecutionQueue({ pending: 1, inFlight: null, dispatchEnabled: true }),
    text: 'The execution queue is busy; try again once it is idle.',
  },
  {
    name: 'order dispatch is disabled',
    arrange: (rig) => rig.store.setters.setExecutionQueue({ pending: 0, inFlight: null, dispatchEnabled: false }),
    text: 'Order dispatch is disabled, so nothing was sent. Owner approval required.',
  },
  {
    name: 'no account snapshot has arrived',
    arrange: (rig) => rig.bridgeStores.account.setters.setAccount(undefined),
    text: 'Account snapshot unavailable.',
  },
  {
    name: 'the account snapshot names no login',
    arrange: (rig) => rig.bridgeStores.account.setters.setAccount({ ...ACCOUNT, accountLogin: '' }),
    text: 'Account snapshot unavailable.',
  },
  {
    name: 'the account snapshot names no broker server',
    arrange: (rig) => rig.bridgeStores.account.setters.setAccount({ ...ACCOUNT, brokerServer: '' }),
    text: 'Account snapshot unavailable.',
  },
  {
    name: 'the bridge is not connected',
    arrange: (rig) =>
      rig.bridgeStores.connection.setters.setStatus(
        connectedStatusOf({ state: 'connecting', message: 'Connecting.', marketSession: undefined }),
      ),
    text: 'The bridge is not connected, so nothing was sent.',
  },
  {
    name: 'the chart shows another symbol',
    arrange: (rig) =>
      rig.bridgeStores.market.setters.setSnapshot(marketSnapshotOf({ symbol: 'GBPUSD', timeframe: undefined })),
    text: 'Switch the chart to EURUSD before reversing this position.',
  },
  {
    name: 'the chart has no symbol yet',
    arrange: (rig) =>
      rig.bridgeStores.market.setters.setSnapshot(
        marketSnapshotOf({ complete: false, symbol: undefined, timeframe: undefined }),
      ),
    text: 'Switch the chart to EURUSD before reversing this position.',
  },
  {
    name: 'the market session is closed',
    arrange: (rig) =>
      rig.bridgeStores.connection.setters.setStatus(
        connectedStatusOf({ marketSession: { ...OPEN_SESSION, isOpen: false } }),
      ),
    text: 'The EURUSD market session is closed.',
  },
  {
    name: 'no market session was observed yet',
    arrange: (rig) => rig.bridgeStores.connection.setters.setStatus(connectedStatusOf({ marketSession: undefined })),
    text: 'The EURUSD market session is closed.',
  },
  {
    name: 'the market session belongs to another symbol',
    arrange: (rig) =>
      rig.bridgeStores.connection.setters.setStatus(
        connectedStatusOf({ marketSession: { ...OPEN_SESSION, symbol: 'GBPUSD' } }),
      ),
    text: 'The EURUSD market session is closed.',
  },
  {
    name: 'no live quote has arrived yet',
    arrange: (rig) => rig.bridgeStores.quote.setters.setQuote(undefined),
    text: 'No live bid and ask quote for EURUSD yet.',
  },
  {
    name: 'the quote carries no bid',
    arrange: (rig) => rig.bridgeStores.quote.setters.setQuote({ ...QUOTE, bid: '0' }),
    text: 'No live bid and ask quote for EURUSD yet.',
  },
  {
    name: 'the quote carries no ask',
    arrange: (rig) => rig.bridgeStores.quote.setters.setQuote({ ...QUOTE, ask: '' }),
    text: 'No live bid and ask quote for EURUSD yet.',
  },
];

for (const refusal of REFUSAL_CASES) {
  test(`the reverse refuses when ${refusal.name}`, async () => {
    const rig = renderReverseRig();
    refusal.arrange(rig);

    const running = rig.reverse();
    await settleHost();
    await running;

    expect(host.calls).toStrictEqual([]);
    expectPortfolioError(rig, refusal.text);
    expect(rig.store.getState().closingTarget).toBe(refusal.heldTarget);
  });
}

/** Answers the close with a fill and the OrderCheck with a pass, then waits for the reverse to end. */
async function finishReverse(running: Promise<void>, oppositeSide: OrderSide): Promise<void> {
  await sendEvent('execution-command-update', FILLED_CLOSE);
  await sendEvent('order-check-result', passedCheck(oppositeSide));
  await running;
}

for (const reverseCase of REVERSE_CASES) {
  test(`${reverseCase.name}, after the close fills and the OrderCheck passes`, async () => {
    answerReverseCommands();
    const { rig, running } = await startReverse(reverseCase.position);

    expect(host.calls).toStrictEqual([{ command: 'close_position', payload: CLOSE_PAYLOAD }]);
    expect(rig.store.getState().closingTarget).toBe('Reverse:position:900001');

    await sendEvent('execution-command-update', FILLED_CLOSE);
    expect(host.calls[1]).toStrictEqual({
      command: 'request_order_check',
      payload: { ...ticketPayload(reverseCase), draftVersion: 0 },
    });

    await sendEvent('order-check-result', passedCheck(reverseCase.oppositeSide));
    expect(host.calls[2]).toStrictEqual({
      command: 'submit_order',
      payload: { ...ticketPayload(reverseCase), draftId: DRAFT_ID },
    });

    await running;
    expect(host.calls).toHaveLength(3);
    expect(rig.store.getState()).toStrictEqual({
      executionQueue: { pending: 0, inFlight: null, dispatchEnabled: true },
      closingTarget: undefined,
      closeCancelStatus: undefined,
    });
  });
}

test('a close the bridge answers as rejected keeps the opposite side closed and shows its message', async () => {
  answerReverseCommands();
  const { rig, running } = await startReverse();

  await sendEvent('execution-command-update', { ...FILLED_CLOSE, status: 'rejected', message: 'Not enough margin' });

  expect(host.calls).toHaveLength(1);
  expectPortfolioError(rig, 'Not enough margin');
  expect(rig.store.getState().closingTarget).toBeUndefined();
  await running;
});

test('a command error event ends the close and shows its message', async () => {
  answerReverseCommands();
  const { rig, running } = await startReverse();

  await sendEvent('execution-command-error', CLOSE_REFUSED);

  expect(host.calls).toHaveLength(1);
  expectPortfolioError(rig, 'Close refused by broker');
  expect(rig.store.getState().closingTarget).toBeUndefined();
  await running;
});

test('a bridge disconnect while the close is out ends the reverse there', async () => {
  answerReverseCommands();
  const { rig, running } = await startReverse();

  await sendEvent('bridge-status', BRIDGE_DROPPED);

  expect(host.calls).toHaveLength(1);
  expectPortfolioError(rig, 'the bridge disconnected while closing the position');
  expect(rig.store.getState().closingTarget).toBeUndefined();
  await running;
});

test('a bridge status that still says connected leaves the running close waiting', async () => {
  answerReverseCommands();
  const { rig, running } = await startReverse();

  await sendEvent('bridge-status', CONNECTED_STATUS);

  expect(host.calls).toHaveLength(1);
  expect(rig.store.getState().closingTarget).toBe('Reverse:position:900001');
  expect(rig.store.getState().closeCancelStatus).toBeUndefined();

  await finishReverse(running, 'sell');
  expect(rig.store.getState().closeCancelStatus).toBeUndefined();
});

test('a close the bridge refuses to send shows its error and sends nothing else', async () => {
  answerReverseCommands({
    close_position: () => {
      throw new Error('bridge offline');
    },
  });
  const { rig, running } = await startReverse();

  expect(host.calls).toStrictEqual([{ command: 'close_position', payload: CLOSE_PAYLOAD }]);
  expectPortfolioError(rig, 'bridge offline');
  expect(rig.store.getState().closingTarget).toBeUndefined();
  await running;
});

test('the close carries the account it reads when sent, and the opposite side needs one to open', async () => {
  answerReverseCommands();
  const rig = renderReverseRig();
  const running = rig.reverse();
  // The account snapshot drops between the preflight and the close command itself.
  rig.bridgeStores.account.setters.setAccount(undefined);
  await settleHost();

  expect(host.calls).toStrictEqual([
    { command: 'close_position', payload: { ...CLOSE_PAYLOAD, accountLogin: undefined, brokerServer: undefined } },
  ]);

  await sendEvent('execution-command-update', FILLED_CLOSE);

  expect(host.calls).toHaveLength(1);
  expectPortfolioError(
    rig,
    'Position closed, but opening the opposite sell failed: no live quote for it. No retry was sent.',
  );
  await running;
});

test('an OrderCheck that fails keeps the opposite order from being submitted', async () => {
  answerReverseCommands();
  const { rig, running } = await startReverse();
  await sendEvent('execution-command-update', FILLED_CLOSE);

  await sendEvent(
    'order-check-result',
    passedCheck('sell', { checkPassed: false, comment: 'Volume above the maximum' }),
  );

  expect(host.calls.map((call) => call.command)).toStrictEqual(['close_position', 'request_order_check']);
  expectPortfolioError(
    rig,
    'Position closed, but opening the opposite sell failed: Volume above the maximum. No retry was sent.',
  );
  await running;
});

test('a submit the bridge rejects shows its error on the portfolio line', async () => {
  answerReverseCommands({
    submit_order: () => {
      throw new Error('broker rejected the order');
    },
  });
  const { rig, running } = await startReverse();
  await sendEvent('execution-command-update', FILLED_CLOSE);
  await sendEvent('order-check-result', passedCheck('sell'));

  expect(host.calls.map((call) => call.command)).toStrictEqual([
    'close_position',
    'request_order_check',
    'submit_order',
  ]);
  expectPortfolioError(
    rig,
    'Position closed, but opening the opposite sell failed: broker rejected the order. No retry was sent.',
  );
  await running;
});
