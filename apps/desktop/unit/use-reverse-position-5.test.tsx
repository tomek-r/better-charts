// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { CloseCancelStatus, ExecutionStoreState } from '../src/features/execution/useExecutionCommands';
import type { OrderCheckError, OrderCheckResult } from '../src/shared/bridge/types';
import type { FieldStore } from '../src/shared/store/fieldStore';
import { createTauriHost, type TauriCall, type TauriHost } from './helpers/tauriHost';
import { marketTicketOf, mountReverseHook } from './helpers/reverseRig';
import { accountOf, connectedStatusOf, orderCheckOf, positionOf, quoteOf } from './helpers/tradingData';

/** The symbol the chart, the open market session and the position all name. */
const SYMBOL = 'EURUSD';
/** The account snapshot every command of the reverse is addressed to. */
const ACCOUNT = accountOf({ accountLogin: '50123456', brokerServer: 'Broker-Demo', currencyDigits: undefined });
/** The open buy position the reverse closes before it opens the opposite sell side. */
const POSITION = positionOf({
  ticket: '9001',
  positionId: '9001',
  volume: '0.50',
  priceOpen: '1.08000',
  priceCurrent: '1.08500',
  profit: '250.00',
  volumeMin: undefined,
  volumeStep: undefined,
});
/** The quote re-read after the close filled: the opposite sell side enters at its bid. */
const QUOTE = quoteOf(SYMBOL, '1.08490', '1.08510', { timeMs: 1_700_000_001_000 });
/** The connection the reverse needs: connected, with the chart's market session open. */
const CONNECTION = connectedStatusOf({
  marketSession: { symbol: SYMBOL, isOpen: true, tradeMode: 0, serverTimeMs: 1_700_000_001_000 },
});
/** The id the close command answers its updates under. */
const CLOSE_COMMAND_ID = 'close-1';
/** How long the opposite side's OrderCheck may take before the reverse gives up on it. */
const ORDER_CHECK_TIMEOUT_MS = 15_000;
/** The OrderCheck answer that belongs to this reverse's opposite sell order. */
const ACCEPTED_CHECK = orderCheckOf({
  draftVersion: 0,
  draftId: 'draft-9',
  accountLogin: ACCOUNT.accountLogin,
  brokerServer: ACCOUNT.brokerServer,
  side: 'sell',
  orderKind: 'market',
  requestedEntry: QUOTE.bid,
  checkPrice: QUOTE.bid,
  stopLoss: null,
  takeProfit: null,
  checkedAtMs: 1_700_000_001_000,
});
/** The arguments the close of this position is sent with. */
const CLOSE_PAYLOAD = {
  accountLogin: ACCOUNT.accountLogin,
  brokerServer: ACCOUNT.brokerServer,
  positionId: POSITION.positionId,
  volume: null,
};
/** The opposite sell's ticket fields, as both its OrderCheck and its submit carry them. */
const OPPOSITE_TICKET = marketTicketOf('sell', ACCOUNT, SYMBOL, POSITION.volume, QUOTE.bid);
/** The calls the reverse makes before the opposite side's OrderCheck answers: the close, then the check request. */
const CLOSE_THEN_ORDER_CHECK_CALLS: readonly TauriCall[] = [
  { command: 'close_position', payload: CLOSE_PAYLOAD },
  { command: 'request_order_check', payload: { ...OPPOSITE_TICKET, draftVersion: 0 } },
];

/** The status line the reverse leaves when the close filled but the opposite side never opened. */
function oppositeOpenFailure(reason: string): string {
  return `Position closed, but opening the opposite sell failed: ${reason}. No retry was sent.`;
}

/** One answer the host publishes to the opposite side's OrderCheck: the event and the payload it carries. */
type CheckAnswer =
  | { readonly event: 'order-check-result'; readonly payload: OrderCheckResult }
  | { readonly event: 'order-check-error'; readonly payload: OrderCheckError };

/** The simulated hosts cases created, so teardown takes every one of them down. */
const hosts: TauriHost[] = [];

afterEach(() => {
  cleanup();
  for (const created of hosts.splice(0)) {
    created.restore();
  }
  vi.useRealTimers();
});

interface ReverseRun {
  /** The host the reverse talked to. */
  readonly host: TauriHost;
  /** The execution store the reverse wrote its outcome line to. */
  readonly store: FieldStore<ExecutionStoreState>;
}

/** Lets an awaiting leg run its listens, its command and its waiter through to the next await. */
async function flush(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 5; turn += 1) {
      await vi.advanceTimersByTimeAsync(0);
    }
  });
}

/** Runs a reverse whose close fills, answers its OrderCheck as the case scripts and times the leg out. */
async function runAnsweredReverse(answer: CheckAnswer): Promise<ReverseRun> {
  vi.useFakeTimers();
  const host = createTauriHost({
    close_position: () => CLOSE_COMMAND_ID,
    request_order_check: () => null,
    submit_order: () => null,
  });
  hosts.push(host);
  const { store, reverse } = mountReverseHook({
    status: CONNECTION,
    account: ACCOUNT,
    snapshot: { complete: true, candles: [], timeframe: undefined },
    quote: QUOTE,
  });
  const reverseRun = reverse()(POSITION);
  await flush();
  await host.emit('execution-command-update', {
    commandId: CLOSE_COMMAND_ID,
    status: 'filled',
    updatedAtMs: 1_700_000_002_000,
    atUpdate: 1,
  });
  await flush();
  await host.emit(answer.event, answer.payload);
  await flush();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ORDER_CHECK_TIMEOUT_MS);
  });
  await reverseRun;
  return { host, store };
}

test('an OrderCheck that answers for this order submits the opposite sell once', async () => {
  const run = await runAnsweredReverse({ event: 'order-check-result', payload: ACCEPTED_CHECK });

  expect(run.host.calls).toStrictEqual([
    ...CLOSE_THEN_ORDER_CHECK_CALLS,
    { command: 'submit_order', payload: { ...OPPOSITE_TICKET, draftId: ACCEPTED_CHECK.draftId } },
  ]);
  expect(run.store.getState().closeCancelStatus).toBeUndefined();
});

/** One way an OrderCheck reply answers for a different order: the leg must ignore it and time out. */
const FOREIGN_REPLIES: readonly { readonly name: string; readonly reply: Partial<OrderCheckResult> }[] = [
  { name: 'another symbol', reply: { symbol: 'GBPUSD' } },
  { name: 'another account', reply: { accountLogin: '50999999' } },
  { name: 'another broker server', reply: { brokerServer: 'Broker-Live' } },
  { name: 'a limit order kind', reply: { orderKind: 'limit' } },
];

for (const foreign of FOREIGN_REPLIES) {
  test(`an OrderCheck reply for ${foreign.name} is ignored and the leg times out`, async () => {
    const run = await runAnsweredReverse({
      event: 'order-check-result',
      payload: { ...ACCEPTED_CHECK, ...foreign.reply },
    });

    expect(run.host.calls).toStrictEqual(CLOSE_THEN_ORDER_CHECK_CALLS);
    expect(run.store.getState().closeCancelStatus).toStrictEqual({
      kind: 'error',
      text: oppositeOpenFailure('the order check did not answer in time'),
      source: 'portfolio',
    });
  });
}

/** What an `order-check-error` event with a message and with an empty one leaves on the outcome line. */
const ERROR_REPLIES: readonly {
  readonly name: string;
  readonly message: string;
  readonly outcome: string;
  /** The outcome line the reverse leaves, and `undefined` while it leaves none. */
  readonly status: CloseCancelStatus | undefined;
}[] = [
  {
    name: 'with a message',
    message: 'Check refused',
    outcome: 'the message it carries on the outcome line',
    status: { kind: 'error', text: oppositeOpenFailure('Check refused'), source: 'portfolio' },
  },
  {
    name: 'with an empty message',
    message: '',
    outcome: 'no outcome line at all',
    status: undefined,
  },
];

for (const reply of ERROR_REPLIES) {
  test(`an OrderCheck error ${reply.name} leaves ${reply.outcome}`, async () => {
    const run = await runAnsweredReverse({
      event: 'order-check-error',
      payload: { draftVersion: 0, draftId: '', code: 'CHECK_FAILED', message: reply.message },
    });

    expect(run.host.calls.map((call) => call.command)).toStrictEqual(['close_position', 'request_order_check']);
    expect(run.store.getState().closeCancelStatus).toStrictEqual(reply.status);
  });
}
