// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { PositionOverlayState } from '../src/features/chart/engine/trading/positionOverlayTypes';
import {
  closeTargetKey,
  type CloseCancelSource,
  type ExecutionCommandActions,
  type ExecutionStoreState,
} from '../src/features/execution/useExecutionCommands';
import type { AccountSnapshot, PendingModification } from '../src/shared/bridge/types';
import type { FieldStore } from '../src/shared/store/fieldStore';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { executionAccountOf } from './helpers/executionFixtures';
import { mountExecutionCommandsRig } from './helpers/executionCommandsRig';

/** The account snapshot every command is addressed to. */
const ACCOUNT: AccountSnapshot = executionAccountOf();

/** The SL drag draft a command acts on. */
const DRAFT: PendingModification = {
  kind: 'positionModify',
  summary: 'position 1001 stop loss → 1.0840',
  targetId: '1001',
  stopLoss: '1.0840',
};

/** The same draft after a dropped or rejected command marked it NOT SENT. */
const DRAFT_NOT_SENT: PendingModification = { ...DRAFT, sendFailed: true };

/** The target key of another command already in flight. */
const IN_FLIGHT_KEY = 'Close:position:9';

/** The overlay of a chart holding no live drag, so a rejected command repaints nothing. */
const OVERLAY: PositionOverlayState = { positions: [], orders: [], digits: 5, drag: null, hit: {} };

interface PendingState {
  pendingModification: PendingModification | undefined;
}

interface CommandsRig {
  readonly store: FieldStore<ExecutionStoreState>;
  readonly pending: FieldStore<PendingState>;
  readonly commands: ExecutionCommandActions;
}

/** The host each case talks to; it accepts every close, cancel and modify it is sent. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost({
    close_position: () => undefined,
    cancel_order: () => undefined,
    modify_order: () => undefined,
  });
});

afterEach(() => {
  cleanup();
  host.restore();
});

/** Mounts the command actions on real stores for one account snapshot and one pending draft. */
function renderCommands(account: AccountSnapshot | undefined, draft: PendingModification | undefined): CommandsRig {
  return mountExecutionCommandsRig({ account, draft, overlay: { current: { ...OVERLAY } }, chart: { current: null } });
}
/** Asserts the outcome line the store holds: the error with the exact text and the surface it renders on. */
function expectErrorStatus(rig: CommandsRig, text: string, source: CloseCancelSource): void {
  expect(rig.store.getState().closeCancelStatus).toStrictEqual({ kind: 'error', text, source });
}

/** One command turned away while `IN_FLIGHT_KEY` is busy, with the verb its refusal line names. */
interface TurnedAwayCase {
  readonly verb: string;
  readonly source: CloseCancelSource;
  readonly run: (commands: ExecutionCommandActions) => Promise<void>;
}

const TURNED_AWAY_CASES: readonly TurnedAwayCase[] = [
  { verb: 'Close', source: 'draft', run: (commands) => commands.requestClosePosition('draft', '1001', DRAFT) },
  { verb: 'Cancel', source: 'portfolio', run: (commands) => commands.requestCancelOrder('portfolio', 'ORD-7', DRAFT) },
  {
    verb: 'Modify',
    source: 'draft',
    run: (commands) => {
      commands.requestModifyDraft(DRAFT);
      return Promise.resolve();
    },
  },
];

/** One account snapshot that cannot address MT5, so no command may be sent. */
interface UnavailableAccount {
  readonly name: string;
  readonly account: AccountSnapshot | undefined;
}

const UNAVAILABLE_ACCOUNTS: readonly UnavailableAccount[] = [
  { name: 'no snapshot at all', account: undefined },
  { name: 'a snapshot without a login', account: { ...ACCOUNT, accountLogin: '' } },
  { name: 'a snapshot without a server', account: { ...ACCOUNT, brokerServer: '' } },
];

test('a close target key names the position it closes', () => {
  expect(closeTargetKey('1001')).toBe('Close:position:1001');
});

test('a close addressed to the account snapshot sends that identity and clears the last outcome', async () => {
  const rig = renderCommands(ACCOUNT, undefined);
  rig.store.setField('closeCancelStatus', { kind: 'error', text: 'Earlier failure.', source: 'portfolio' });

  await rig.commands.requestClosePosition('portfolio', '1001');

  expect(host.calls).toStrictEqual([
    {
      command: 'close_position',
      payload: {
        accountLogin: '50123456',
        brokerServer: 'Broker-Demo',
        positionId: '1001',
        volume: null,
      },
    },
  ]);
  expect(rig.store.getState().closeCancelStatus).toBeUndefined();
  expect(rig.store.getState().closingTarget).toBeUndefined();
});

test('a command turned away while another is in flight stays silent when it acts on no draft', async () => {
  const rig = renderCommands(ACCOUNT, undefined);
  rig.store.setField('closingTarget', IN_FLIGHT_KEY);

  await rig.commands.requestClosePosition('portfolio', '1001');

  expect(host.calls).toStrictEqual([]);
  expect(rig.store.getState()).toStrictEqual({
    executionQueue: undefined,
    closingTarget: IN_FLIGHT_KEY,
    closeCancelStatus: undefined,
  });
});

for (const turnedAway of TURNED_AWAY_CASES) {
  test(`a ${turnedAway.verb} turned away in flight reports it was not sent`, async () => {
    const rig = renderCommands(ACCOUNT, DRAFT);
    rig.store.setField('closingTarget', IN_FLIGHT_KEY);

    await turnedAway.run(rig.commands);

    const text = `${turnedAway.verb} not sent — another command was in flight. Try again.`;
    expectErrorStatus(rig, text, turnedAway.source);
    expect(rig.pending.getState().pendingModification).toStrictEqual(DRAFT_NOT_SENT);
    expect(host.calls).toStrictEqual([]);
  });
}

test('a command turned away while another is in flight leaves a newer draft alone', async () => {
  const newer: PendingModification = { ...DRAFT, stopLoss: '1.0855' };
  const rig = renderCommands(ACCOUNT, newer);
  rig.store.setField('closingTarget', IN_FLIGHT_KEY);

  await rig.commands.requestClosePosition('draft', '1001', DRAFT);

  expect(rig.pending.getState().pendingModification).toBe(newer);
});

for (const unavailable of UNAVAILABLE_ACCOUNTS) {
  test(`a command with ${unavailable.name} reports no account and marks its draft`, async () => {
    const rig = renderCommands(unavailable.account, DRAFT);

    await rig.commands.requestClosePosition('draft', '1001', DRAFT);

    expectErrorStatus(rig, 'Account snapshot unavailable.', 'draft');
    expect(rig.pending.getState().pendingModification).toStrictEqual(DRAFT_NOT_SENT);
    expect(rig.store.getState().closingTarget).toBeUndefined();
    expect(host.calls).toStrictEqual([]);
  });
}

test('an unavailable account leaves the pending state alone when the command acted on no draft', async () => {
  const rig = renderCommands(undefined, undefined);

  await rig.commands.requestClosePosition('portfolio', '1001');

  expectErrorStatus(rig, 'Account snapshot unavailable.', 'portfolio');
  expect(rig.pending.getState().pendingModification).toBeUndefined();
});

test('a command holds its target key while in flight and releases it when the send settles', async () => {
  const rig = renderCommands(ACCOUNT, undefined);
  let finish: () => void = () => undefined;
  const flight = rig.commands.runCloseCancel(
    'portfolio',
    'Close:position:1001',
    'Close',
    () =>
      new Promise<void>((resolve) => {
        finish = () => {
          resolve(undefined);
        };
      }),
  );

  expect(rig.store.getState().closingTarget).toBe('Close:position:1001');
  finish();
  await flight;
  expect(rig.store.getState().closingTarget).toBeUndefined();
});

test('an accepted draft command clears the draft it acted on', async () => {
  const rig = renderCommands(ACCOUNT, DRAFT);

  await rig.commands.requestClosePosition('draft', '1001', DRAFT);

  expect(rig.pending.getState().pendingModification).toBeUndefined();
});

test('an accepted draft command that keeps its draft marks the kept draft sent', async () => {
  const rig = renderCommands(ACCOUNT, DRAFT_NOT_SENT);

  await rig.commands.runCloseCancel(
    'draft',
    'Modify:position:1001',
    'Modify',
    () => Promise.resolve(),
    DRAFT_NOT_SENT,
    true,
  );

  expect(rig.pending.getState().pendingModification).toStrictEqual({ ...DRAFT, sendFailed: false, sent: true });
});

test('an accepted portfolio command leaves the pending draft alone', async () => {
  const rig = renderCommands(ACCOUNT, DRAFT);

  await rig.commands.requestClosePosition('portfolio', '1001', DRAFT);

  expect(rig.pending.getState().pendingModification).toBe(DRAFT);
});
