// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ExecutionStoreState } from '../src/features/execution/useExecutionCommands';
import type { CommandUpdate, OpenPosition } from '../src/shared/bridge/types';
import type { FieldStore } from '../src/shared/store/fieldStore';
import { createTauriHost, type TauriHost, type TauriReplies } from './helpers/tauriHost';
import { mountReverseHook } from './helpers/reverseRig';
import { accountOf, connectedStatusOf, orderCheckOf, positionOf, quoteOf } from './helpers/tradingData';

const CLOSE_COMMAND_ID = 'cmd-1';
const CLOSE_TIMEOUT_MS = 30_000;
const ORDER_CHECK_TIMEOUT_MS = 15_000;

const ACCOUNT = accountOf({ currencyDigits: undefined });

const QUOTE = quoteOf('EURUSD', '1.1000', '1.1002', { timeMs: 1, last: '1.1001' });

const POSITION = positionOf({
  ticket: '1001',
  timeMs: 1,
  volume: '0.10',
  priceOpen: '1.1000',
  priceCurrent: '1.1000',
  profit: '0.00',
  volumeMin: undefined,
  volumeStep: undefined,
});

const STATUS = connectedStatusOf({
  marketSession: { symbol: POSITION.symbol, isOpen: true, tradeMode: 4, serverTimeMs: 1 },
});

const CHECK = orderCheckOf({
  draftVersion: 0,
  draftId: 'draft-1',
  side: 'sell',
  orderKind: 'market',
  volume: POSITION.volume,
  requestedEntry: QUOTE.bid,
  checkPrice: QUOTE.bid,
  stopLoss: null,
  takeProfit: null,
  checkedAtMs: 1,
});

/** The wire fields both opposite-leg commands carry, in order, before their own extra field. */
const ORDER_FIELDS = {
  accountLogin: ACCOUNT.accountLogin,
  brokerServer: ACCOUNT.brokerServer,
  symbol: POSITION.symbol,
  side: 'sell',
  orderKind: 'market',
  volume: POSITION.volume,
  entry: QUOTE.bid,
  stopLoss: null,
  takeProfit: null,
  timeInForce: null,
  limitPrice: null,
};

const REPLIES: TauriReplies = {
  close_position: () => CLOSE_COMMAND_ID,
  request_order_check: () => undefined,
  submit_order: () => undefined,
};

interface ReverseRig {
  readonly host: TauriHost;
  readonly store: FieldStore<ExecutionStoreState>;
  start(position?: OpenPosition): Promise<void>;
}

let activeHost: TauriHost | undefined;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  activeHost?.restore();
  activeHost = undefined;
  vi.useRealTimers();
});

function mountReverse(): ReverseRig {
  const host = createTauriHost(REPLIES);
  activeHost = host;
  const { store, reverse } = mountReverseHook({
    status: STATUS,
    account: ACCOUNT,
    snapshot: { timeframe: undefined },
    quote: QUOTE,
  });
  return { host, store, start: (position = POSITION) => reverse()(position) };
}

/** Lets the mocked IPC, event registrations and React microtasks run without firing the leg timers. */
async function flushHost(): Promise<void> {
  for (let round = 0; round < 20; round += 1) {
    await vi.advanceTimersByTimeAsync(0);
  }
}

/** Mounts the reverse and lets it reach its close command, so a case can answer it. */
async function startMountedReverse(): Promise<{ rig: ReverseRig; done: Promise<void> }> {
  const rig = mountReverse();
  const done = rig.start();
  await flushHost();
  return { rig, done };
}

function updatePayload(commandId: string, status: string, message?: string): CommandUpdate {
  return { commandId, status, message, updatedAtMs: 1, atUpdate: 1 };
}

function commandNames(host: TauriHost): string[] {
  return host.calls.map((call) => call.command);
}

/** Asserts a leg that stopped left its outcome line, released the command slot and sent exactly the commands named. */
function expectFailedLeg(rig: ReverseRig, text: string, commands: string[]): void {
  expect(rig.store.getState().closeCancelStatus).toEqual({ kind: 'error', text, source: 'portfolio' });
  expect(rig.store.getState().closingTarget).toBeUndefined();
  expect(commandNames(rig.host)).toEqual(commands);
}

async function fillClose(host: TauriHost): Promise<void> {
  await host.emit('execution-command-update', updatePayload(CLOSE_COMMAND_ID, 'filled'));
  await flushHost();
}

interface CloseFailureCase {
  readonly name: string;
  readonly respond: (host: TauriHost) => Promise<void>;
  readonly expected: string;
}

const CLOSE_FAILURES: readonly CloseFailureCase[] = [
  {
    name: 'a command error',
    respond: (host) =>
      host.emit('execution-command-error', {
        commandId: CLOSE_COMMAND_ID,
        code: 'E_FAIL',
        message: 'close rejected',
      }),
    expected: 'close rejected',
  },
  {
    name: 'a disconnect',
    respond: (host) =>
      host.emit('bridge-status', connectedStatusOf({ state: 'disconnected', marketSession: undefined })),
    expected: 'the bridge disconnected while closing the position',
  },
  {
    name: 'a rejected update without a message',
    respond: (host) => host.emit('execution-command-update', updatePayload(CLOSE_COMMAND_ID, 'rejected', '')),
    expected: 'the close command was rejected',
  },
  {
    name: 'no answer in time',
    respond: async () => {
      await vi.advanceTimersByTimeAsync(CLOSE_TIMEOUT_MS);
    },
    expected: 'the close command reported no result in time',
  },
];

interface CheckFailureCase {
  readonly name: string;
  readonly respond: (host: TauriHost) => Promise<void>;
  readonly reason: string;
}

const CHECK_FAILURES: readonly CheckFailureCase[] = [
  {
    name: 'an error event',
    respond: (host) =>
      host.emit('order-check-error', {
        draftVersion: 0,
        draftId: CHECK.draftId,
        code: 'E_FAIL',
        message: 'check failed',
      }),
    reason: 'check failed',
  },
  {
    name: 'a rejected check',
    respond: (host) => host.emit('order-check-result', { ...CHECK, checkPassed: false, comment: '' }),
    reason: 'the order check rejected it',
  },
  {
    name: 'a check with no draft id',
    respond: (host) => host.emit('order-check-result', { ...CHECK, draftId: '', comment: '' }),
    reason: 'the order check returned no draft id',
  },
  {
    name: 'a check for another order',
    respond: async (host) => {
      await host.emit('order-check-result', { ...CHECK, side: 'buy' });
      await vi.advanceTimersByTimeAsync(ORDER_CHECK_TIMEOUT_MS);
    },
    reason: 'the order check did not answer in time',
  },
  {
    name: 'no answer in time',
    respond: async () => {
      await vi.advanceTimersByTimeAsync(ORDER_CHECK_TIMEOUT_MS);
    },
    reason: 'the order check did not answer in time',
  },
];

for (const scenario of CLOSE_FAILURES) {
  test(`a close that fails with ${scenario.name} reports it and stops`, async () => {
    const { rig, done } = await startMountedReverse();
    await scenario.respond(rig.host);
    await flushHost();
    await done;

    expectFailedLeg(rig, scenario.expected, ['close_position']);
  });
}

for (const scenario of CHECK_FAILURES) {
  test(`an order check that fails with ${scenario.name} reports the opposite leg and sends no order`, async () => {
    const { rig, done } = await startMountedReverse();
    await fillClose(rig.host);
    await scenario.respond(rig.host);
    await flushHost();
    await done;

    expectFailedLeg(
      rig,
      `Position closed, but opening the opposite sell failed: ${scenario.reason}. No retry was sent.`,
      ['close_position', 'request_order_check'],
    );
  });
}

test('a filled close opens, checks and submits the opposite side in order', async () => {
  const { rig, done } = await startMountedReverse();
  expect(rig.store.getState().closingTarget).toBe('Reverse:position:1001');

  await rig.host.emit('execution-command-update', updatePayload('cmd-other', 'filled'));
  await rig.host.emit('bridge-status', connectedStatusOf({ marketSession: undefined }));
  await flushHost();
  expect(commandNames(rig.host)).toEqual(['close_position']);

  await fillClose(rig.host);
  expect(commandNames(rig.host)).toEqual(['close_position', 'request_order_check']);

  await rig.host.emit('order-check-result', CHECK);
  await flushHost();
  await expect(done).resolves.toBeUndefined();

  expect(commandNames(rig.host)).toEqual(['close_position', 'request_order_check', 'submit_order']);
  expect(rig.host.calls.map((call) => call.payload)).toEqual([
    {
      accountLogin: ACCOUNT.accountLogin,
      brokerServer: ACCOUNT.brokerServer,
      positionId: POSITION.positionId,
      volume: null,
    },
    { ...ORDER_FIELDS, draftVersion: 0 },
    { ...ORDER_FIELDS, draftId: CHECK.draftId },
  ]);
  expect(rig.store.getState().closeCancelStatus).toBeUndefined();
  expect(rig.store.getState().closingTarget).toBeUndefined();
});
