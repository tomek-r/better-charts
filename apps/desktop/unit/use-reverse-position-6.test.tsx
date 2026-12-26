// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { CloseCancelStatus, ExecutionStoreState } from '../src/features/execution/useExecutionCommands';
import type { CommandUpdate, OrderCheckResult } from '../src/shared/bridge/types';
import type { FieldStore } from '../src/shared/store/fieldStore';
import { createTauriHost, type TauriCall, type TauriHost } from './helpers/tauriHost';
import { IDLE_QUEUE, mountReverseHook } from './helpers/reverseRig';
import { accountOf, connectedStatusOf, orderCheckOf, positionOf, quoteOf } from './helpers/tradingData';

const SYMBOL = 'EURUSD';

/** How long the close may take to report `filled` before the reverse gives up on the fill. */
const CLOSE_SETTLEMENT_TIMEOUT_MS = 30_000;

interface FakeEvent {
  readonly event: string;
  readonly id: number;
  readonly payload: unknown;
}

/**
 * The host's event boundary, held here so a case can see the listeners the app still holds: `emit`
 * hands an event to them before it returns, the way the host hands one over to the app.
 */
const tauriEvents = vi.hoisted(() => {
  const listeners = new Map<number, { event: string; handler: (event: FakeEvent) => void }>();
  let nextListenerId = 1;
  return {
    /** How many listeners the app holds now: a leg that settled holds none. */
    liveListeners(): number {
      return listeners.size;
    },
    listen(event: string, handler: (event: FakeEvent) => void): Promise<() => void> {
      const id = nextListenerId;
      nextListenerId += 1;
      listeners.set(id, { event, handler });
      return Promise.resolve(() => {
        listeners.delete(id);
      });
    },
    async emit(event: string, payload?: unknown): Promise<void> {
      for (const [id, listener] of [...listeners]) {
        if (listener.event === event) {
          listener.handler({ event, id, payload });
        }
      }
    },
  };
});

vi.mock('@tauri-apps/api/event', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tauri-apps/api/event')>();
  return { ...actual, listen: tauriEvents.listen, emit: tauriEvents.emit };
});

/** The account every command of the reverse is addressed to. */
const ACCOUNT = accountOf({ accountLogin: '50123456', brokerServer: 'Broker-Demo', currencyDigits: undefined });

/** The connected bridge, its market session open for the chart's symbol. */
const CONNECTED = connectedStatusOf({
  marketSession: { symbol: SYMBOL, isOpen: true, tradeMode: 4, serverTimeMs: 1_700_000_000_000 },
});

/** The live two-sided quote the opposite side prices its entry from. */
const QUOTE = quoteOf(SYMBOL, '1.08540', '1.08560', { last: '1.08550', volume: 12, volumeReal: '12.00', flags: 6 });

/** The open Buy position the reverse closes before it sells the same volume. */
const BUY_POSITION = positionOf({
  ticket: '555',
  positionId: '9001',
  volume: '0.10',
  priceOpen: '1.08000',
  priceCurrent: '1.08550',
  profit: '5.50',
  volumeMin: undefined,
  volumeStep: undefined,
});

const CLOSE_COMMAND_ID = 'cmd-close-7';
const DRAFT_ID = 'draft-9';

/** The acknowledgement of a command whose answer is the event it publishes next. */
const COMMAND_ACK = true;

/** The close command's own filled report: the only report that lets the reverse open the other side. */
const FILLED_UPDATE: CommandUpdate = {
  commandId: CLOSE_COMMAND_ID,
  status: 'filled',
  retcode: 10009,
  filledVolume: '0.10',
  updatedAtMs: 1_700_000_001_000,
  atUpdate: 1_700_000_001_000,
};

/** The check's answer for the Sell the reverse opens: passed, and naming the draft it may submit. */
const PASSED_CHECK = orderCheckOf({
  draftVersion: 0,
  draftId: DRAFT_ID,
  accountLogin: ACCOUNT.accountLogin,
  brokerServer: ACCOUNT.brokerServer,
  side: 'sell',
  orderKind: 'market',
  volume: BUY_POSITION.volume,
  requestedEntry: QUOTE.bid,
  checkPrice: QUOTE.bid,
  stopLoss: null,
  takeProfit: null,
  timeInForce: null,
  limitPrice: null,
  checkedAtMs: 1_700_000_001_000,
});

/** The whole-position close the reverse sends on the account the snapshot names. */
const CLOSE_PAYLOAD = {
  accountLogin: ACCOUNT.accountLogin,
  brokerServer: ACCOUNT.brokerServer,
  positionId: BUY_POSITION.positionId,
  volume: null,
};

/** The opposite Sell's ticket fields, entered at the bid a sell is priced from. */
const OPPOSITE_TICKET = {
  accountLogin: ACCOUNT.accountLogin,
  brokerServer: ACCOUNT.brokerServer,
  symbol: SYMBOL,
  side: 'sell',
  orderKind: 'market',
  volume: BUY_POSITION.volume,
  entry: QUOTE.bid,
  stopLoss: null,
  takeProfit: null,
  timeInForce: null,
  limitPrice: null,
};

/** The two commands of a reverse that stops after its check: the close, then the check itself. */
const CLOSE_AND_CHECK_CALLS: readonly TauriCall[] = [
  { command: 'close_position', payload: CLOSE_PAYLOAD },
  { command: 'request_order_check', payload: { ...OPPOSITE_TICKET, draftVersion: 0 } },
];

/** The three commands of a reverse that carries its checked draft through to the submit. */
const SUBMITTED_CALLS: readonly TauriCall[] = [
  ...CLOSE_AND_CHECK_CALLS,
  { command: 'submit_order', payload: { ...OPPOSITE_TICKET, draftId: DRAFT_ID } },
];

/** The outcome line a reverse shows once the position closed and the opposite leg then failed. */
function oppositeFailed(reason: string): CloseCancelStatus {
  return {
    kind: 'error',
    text: `Position closed, but opening the opposite sell failed: ${reason}. No retry was sent.`,
    source: 'portfolio',
  };
}

interface CheckAnswer {
  /** The sentence the test case reads as its name. */
  readonly name: string;
  readonly check: OrderCheckResult;
  /** The outcome line the reverse must leave, and `undefined` while it must leave none. */
  readonly status: CloseCancelStatus | undefined;
  readonly calls: readonly TauriCall[];
}

const CHECK_ANSWERS: readonly CheckAnswer[] = [
  {
    name: 'the reverse submits the opposite sell with the draft a passed check named',
    check: PASSED_CHECK,
    status: undefined,
    calls: SUBMITTED_CALLS,
  },
  {
    name: 'the reverse fails before any submit when a passed check named no draft',
    check: { ...PASSED_CHECK, draftId: '' },
    status: oppositeFailed('the order check returned no draft id'),
    calls: CLOSE_AND_CHECK_CALLS,
  },
];

interface ReverseRig {
  readonly store: FieldStore<ExecutionStoreState>;
  /** Calls the reverse the hook hands out for the open Buy position. */
  run(): Promise<void>;
}

let host: TauriHost;

beforeEach(() => {
  vi.useFakeTimers();
  host = createTauriHost({
    close_position: () => CLOSE_COMMAND_ID,
    request_order_check: () => COMMAND_ACK,
    submit_order: () => COMMAND_ACK,
  });
});

afterEach(() => {
  cleanup();
  host.restore();
  vi.useRealTimers();
});

/** Mounts the reverse on the bridge and execution stores a connected account leaves it. */
function createReverseRig(): ReverseRig {
  const { store, reverse } = mountReverseHook({
    status: CONNECTED,
    account: ACCOUNT,
    snapshot: { complete: false, timeframe: undefined },
    quote: QUOTE,
  });
  return { store, run: () => reverse()(BUY_POSITION) };
}

/** Lets the running reverse reach its wait: its listeners registered, its command sent, the answer awaited. */
async function reachWait(): Promise<void> {
  for (let turn = 0; turn < 64; turn += 1) {
    await Promise.resolve();
  }
}

interface StartedReverse {
  readonly rig: ReverseRig;
  /** The timer count before the reverse ran: it must leave the count where it found it. */
  readonly pendingTimers: number;
  readonly run: Promise<void>;
}

/** Mounts the reverse and lets it reach the wait for its first answer. */
async function startReverse(): Promise<StartedReverse> {
  const rig = createReverseRig();
  const pendingTimers = vi.getTimerCount();
  const run = rig.run();
  await reachWait();
  return { rig, pendingTimers, run };
}

interface SettledExpectation {
  readonly calls: readonly TauriCall[];
  /** The outcome line the reverse leaves, `undefined` while it leaves none. */
  readonly status: CloseCancelStatus | undefined;
  /** The timer count the reverse started from: it must leave the count where it found it. */
  readonly pendingTimers: number;
}

/** Asserts a settled reverse sent the commands its case expects and left nothing of its own behind. */
function expectSettled(rig: ReverseRig, expected: SettledExpectation): void {
  expect(host.calls).toStrictEqual(expected.calls);
  expect(rig.store.getState()).toStrictEqual({
    executionQueue: IDLE_QUEUE,
    closingTarget: undefined,
    closeCancelStatus: expected.status,
  });
  expect(vi.getTimerCount(), 'no settlement timer outlives the leg that set it').toBe(expected.pendingTimers);
  expect(tauriEvents.liveListeners(), 'no listener outlives the leg that registered it').toBe(0);
}

for (const answer of CHECK_ANSWERS) {
  test(answer.name, async () => {
    const { rig, pendingTimers, run } = await startReverse();

    expect(vi.getTimerCount(), 'the close leg waits on its settlement timer').toBe(pendingTimers + 1);
    await host.emit('execution-command-update', FILLED_UPDATE);
    await reachWait();
    expect(vi.getTimerCount(), 'the order check leg waits on its own timer').toBe(pendingTimers + 1);
    await host.emit('order-check-result', answer.check);
    await run;

    expectSettled(rig, { calls: answer.calls, status: answer.status, pendingTimers });
  });
}

test('an answer that lands before its command id is known settles its leg without a timer', async () => {
  host.replies.close_position = () => {
    void host.emit('execution-command-update', FILLED_UPDATE);
    return CLOSE_COMMAND_ID;
  };
  host.replies.request_order_check = () => {
    void host.emit('order-check-result', PASSED_CHECK);
    return COMMAND_ACK;
  };
  const { rig, pendingTimers, run } = await startReverse();

  expect(vi.getTimerCount(), 'both answers were in hand, so neither leg armed a timer').toBe(pendingTimers);
  await vi.advanceTimersByTimeAsync(CLOSE_SETTLEMENT_TIMEOUT_MS);
  await run;

  expectSettled(rig, { calls: SUBMITTED_CALLS, status: undefined, pendingTimers });
});
