// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ExecutionStoreState } from '../src/features/execution/useExecutionCommands';
import type { CommandError, CommandUpdate } from '../src/shared/bridge/types';
import type { FieldStore } from '../src/shared/store/fieldStore';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { mountReverseHook } from './helpers/reverseRig';
import { accountOf, connectedStatusOf, positionOf, quoteOf } from './helpers/tradingData';

/** The command id the simulated host answers the reverse's close command with. */
const CLOSE_COMMAND_ID = 'close-1';

/** The close settlement timeout the reverse waits out when nothing settles its close. */
const CLOSE_SETTLEMENT_WAIT_MS = 30_000;

/** The position the reverse is asked to close and reopen the other way. */
const POSITION = positionOf({
  ticket: '1001',
  volume: '0.50',
  priceCurrent: '1.08610',
  profit: '5.50',
  volumeMin: undefined,
  volumeStep: undefined,
});

/** The account the bridge published, which every command of the reverse addresses. */
const ACCOUNT = accountOf({
  accountLogin: '70012345',
  brokerServer: 'Local-Demo',
  currencyDigits: undefined,
  balance: '2000.00',
  equity: '2000.00',
  freeMargin: '2000.00',
  leverage: 30,
  marginMode: 0,
});

/** The open session of the position's symbol, without which the reverse refuses to start. */
const OPEN_SESSION_STATUS = connectedStatusOf({
  marketSession: { symbol: POSITION.symbol, isOpen: true, tradeMode: 4, serverTimeMs: 1_700_000_000_000 },
});

/** The live two-sided quote the position's symbol has while the reverse runs. */
const QUOTE = quoteOf(POSITION.symbol, '1.08590', '1.08610', {
  timeMs: 1_700_000_100_000,
  last: '1.08600',
  volume: 3,
  volumeReal: '3.00',
});

/** The close command error of a broker refusal that carries no explanation of its own. */
const SILENT_CLOSE_ERROR: CommandError = { commandId: CLOSE_COMMAND_ID, code: 'BROKER_REFUSED', message: '' };

interface ReverseRig {
  /** The execution store the reverse writes its outcome line into. */
  readonly store: FieldStore<ExecutionStoreState>;
  /** Starts the reverse on the rig's position; its promise settles once both legs are done. */
  start(): Promise<void>;
  /** The portfolio outcome line the reverse last reported, undefined while it has none. */
  outcomeLine(): string | undefined;
}

/** The host each case runs against: it answers the reverse's close command and nothing else. */
let host: TauriHost;

beforeEach(() => {
  vi.useFakeTimers();
  host = createTauriHost({ close_position: () => CLOSE_COMMAND_ID });
});

afterEach(() => {
  cleanup();
  host.restore();
  vi.useRealTimers();
});

/** Mounts the reverse on a connected session whose queue is idle and whose dispatch is enabled. */
function renderReverseRig(): ReverseRig {
  const { store, reverse } = mountReverseHook({
    status: OPEN_SESSION_STATUS,
    account: ACCOUNT,
    snapshot: { complete: true, candles: [], timeframe: undefined },
    quote: QUOTE,
  });
  return {
    store,
    start: () => reverse()(POSITION),
    outcomeLine: () => store.getState().closeCancelStatus?.text,
  };
}

/** Lets the awaits the reverse is suspended on run on for the given turns of the microtask queue. */
async function settle(turns = 40): Promise<void> {
  for (let turn = 0; turn < turns; turn += 1) {
    await Promise.resolve();
  }
}

interface StartedReverse {
  /** The promise that settles once both legs of the reverse are done. */
  readonly reverse: Promise<void>;
}

/**
 * Starts the reverse and waits until its close command reached the host, so a case can answer it.
 * The running promise travels on an object: an async helper returning it would adopt it and wait
 * for the whole reverse, which can only end once the case answers the close.
 */
async function startReverse(rig: ReverseRig): Promise<StartedReverse> {
  const reverse = rig.start();
  for (let turn = 0; turn < 64 && host.calls.length === 0; turn += 1) {
    await Promise.resolve();
  }
  expect(host.calls.map((call) => call.command)).toEqual(['close_position']);
  return { reverse };
}

/** One `execution-command-update` for the close, reporting the given status. */
function closeUpdateWith(status: string): CommandUpdate {
  return { commandId: CLOSE_COMMAND_ID, status, updatedAtMs: 1_700_000_200_000, atUpdate: 1 };
}

interface CloseStatusCase {
  /** The case's name, the status its close update reports. */
  readonly label: string;
  readonly status: string;
  /** The outcome line the update leaves before the settlement timeout, undefined while the close still waits. */
  readonly beforeTimeout: string | undefined;
  /** The outcome line the reverse shows once the settlement timeout has passed. */
  readonly afterTimeout: string;
}

/** Two close updates: the one that ends the close, and the one whose status answers nothing. */
const CLOSE_STATUS_CASES: readonly CloseStatusCase[] = [
  {
    label: 'the status unknown',
    status: 'unknown',
    beforeTimeout: 'the close command was unknown',
    afterTimeout: 'the close command was unknown',
  },
  {
    label: 'an empty status',
    status: '',
    beforeTimeout: undefined,
    afterTimeout: 'the close command reported no result in time',
  },
];

for (const closeCase of CLOSE_STATUS_CASES) {
  test(`a close update with ${closeCase.label} ends as "${closeCase.afterTimeout}"`, async () => {
    const rig = renderReverseRig();
    const { reverse } = await startReverse(rig);

    await host.emit('execution-command-update', closeUpdateWith(closeCase.status));
    await settle();
    expect(rig.outcomeLine()).toBe(closeCase.beforeTimeout);

    await vi.advanceTimersByTimeAsync(CLOSE_SETTLEMENT_WAIT_MS);
    await settle();
    expect(rig.outcomeLine()).toBe(closeCase.afterTimeout);
    await reverse;
  });
}

test('a close command error with no message leaves the outcome line empty', async () => {
  const rig = renderReverseRig();
  const { reverse } = await startReverse(rig);

  await host.emit('execution-command-error', SILENT_CLOSE_ERROR);
  await settle();

  expect(rig.store.getState().closeCancelStatus).toStrictEqual({ kind: 'error', text: '', source: 'portfolio' });
  await reverse;
});
