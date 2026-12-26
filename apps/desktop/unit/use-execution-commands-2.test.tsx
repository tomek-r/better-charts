// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { PositionDrag, PositionOverlayState } from '../src/features/chart/engine/trading/positionOverlayTypes';
import {
  type CloseCancelSource,
  type CloseCancelStatus,
  type ExecutionCommandActions,
  type ExecutionStoreState,
} from '../src/features/execution/useExecutionCommands';
import type { PendingModification } from '../src/shared/bridge/types';
import type { FieldStore } from '../src/shared/store/fieldStore';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { executionAccountOf } from './helpers/executionFixtures';
import { mountExecutionCommandsRig } from './helpers/executionCommandsRig';

/** The account every command is addressed to while it runs. */
const ACCOUNT = executionAccountOf({
  margin: '500.00',
  freeMargin: '9500.00',
  marginLevel: '2000.00',
  marginMode: 0,
});

/** The position SL drag the chart auto-dispatched as a draft. */
const POSITION_DRAFT: PendingModification = {
  kind: 'positionModify',
  summary: 'position 1001 stop loss → 1.0840',
  targetId: '1001',
  stopLoss: '1.0840',
};

/** The same drag after an earlier rejection marked it NOT SENT. */
const FAILED_DRAFT: PendingModification = { ...POSITION_DRAFT, sendFailed: true };

/** The pending-order price drag the chart staged instead. */
const ORDER_DRAFT: PendingModification = {
  kind: 'orderModify',
  summary: 'order 77 price → 1.0850',
  targetId: '77',
  price: '1.0850',
};

/** A draft whose target the chart could not name, so no command can address it. */
const UNTARGETED_DRAFT: PendingModification = {
  kind: 'positionModify',
  summary: 'position without an id',
  stopLoss: '1.0840',
};

/** The SL drag the overlay held in flight, which a rejected command must drop. */
const LIVE_DRAG: PositionDrag = { kind: 'sl', id: '1001', price: 1.084, money: '-$10.00' };

/** The command state of a store no command touched. */
const IDLE_STATE: ExecutionStoreState = {
  executionQueue: undefined,
  closingTarget: undefined,
  closeCancelStatus: undefined,
};

/** The staged draft the hook's pending setter writes. */
interface PendingStoreState {
  pendingModification: PendingModification | undefined;
}

/** The host the rig of the current test created, taken down after the test. */
let activeHost: TauriHost | undefined;

afterEach(() => {
  cleanup();
  activeHost?.restore();
  activeHost = undefined;
});

/** A chart controller whose one recorded work is the overlay repaint a command asks for. */
function countingChart(repaints: { count: number }): ChartController {
  return {
    refreshOverlays: () => {
      repaints.count += 1;
    },
  } as unknown as ChartController;
}

/** The overlay state of a chart that holds no positions, no orders and no live drag. */
function emptyOverlay(): PositionOverlayState {
  return { positions: [], orders: [], digits: 5, drag: null, hit: {} };
}

/** The stores and host one case runs against, the mounted commands and what they left behind. */
interface ExecutionRig {
  /** The simulated host the commands reach. */
  readonly host: TauriHost;
  /** The command state store the hook writes. */
  readonly store: FieldStore<ExecutionStoreState>;
  /** The staged draft the hook's pending setter writes. */
  readonly pending: FieldStore<PendingStoreState>;
  /** The overlay state the chart draws its drag from. */
  readonly overlay: { current: PositionOverlayState };
  /** The chart the commands repaint; a case may close it by setting the ref to null. */
  readonly chart: { current: ChartController | null };
  /** How many times the chart repainted its overlays. */
  readonly repaints: { count: number };
  /** The in-flight target the command state held as each command reached the host. */
  readonly inFlight: (string | undefined)[];
  /** The actions of the mounted hook. */
  readonly commands: ExecutionCommandActions;
}

/** Mounts the commands on real stores, an open chart and a host that accepts every command. */
function renderExecutionRig(): ExecutionRig {
  const overlay = { current: emptyOverlay() };
  const repaints = { count: 0 };
  const chart: { current: ChartController | null } = { current: countingChart(repaints) };
  const { store, pending, commands } = mountExecutionCommandsRig({
    account: ACCOUNT,
    draft: undefined,
    overlay,
    chart,
  });
  const inFlight: (string | undefined)[] = [];
  const reply = (): undefined => {
    inFlight.push(store.getState().closingTarget);
    return undefined;
  };
  const host = createTauriHost({ close_position: reply, cancel_order: reply, modify_order: reply });
  activeHost = host;
  return { host, store, pending, overlay, chart, repaints, inFlight, commands };
}

/** Waits for the promise chain a fire-and-forget command starts: the host reply, then its outcome. */
function settled(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

test('requestClosePosition sends close_position with the account, the position and the volume', async () => {
  const rig = renderExecutionRig();
  rig.store.setField('closeCancelStatus', { kind: 'error', text: 'Previous failure.', source: 'portfolio' });

  await rig.commands.requestClosePosition('portfolio', '1001', undefined, '0.25');

  const payload = {
    accountLogin: ACCOUNT.accountLogin,
    brokerServer: ACCOUNT.brokerServer,
    positionId: '1001',
    volume: '0.25',
  };
  expect(rig.host.calls).toEqual([{ command: 'close_position', payload }]);
  expect(rig.inFlight).toEqual(['Close:position:1001']);
  expect(rig.store.getState().closingTarget).toBeUndefined();
  expect(rig.store.getState().closeCancelStatus).toBeUndefined();
});

test('requestCancelOrder sends cancel_order with the account and the order', async () => {
  const rig = renderExecutionRig();

  await rig.commands.requestCancelOrder('portfolio', '77');

  const payload = { accountLogin: ACCOUNT.accountLogin, brokerServer: ACCOUNT.brokerServer, orderId: '77' };
  expect(rig.host.calls).toEqual([{ command: 'cancel_order', payload }]);
  expect(rig.inFlight).toEqual(['Cancel:order:77']);
  expect(rig.store.getState().closingTarget).toBeUndefined();
});

interface ModifyCase {
  readonly name: string;
  readonly draft: PendingModification;
  readonly key: string;
  readonly payload: Record<string, unknown>;
}

/** What one staged drag asks the backend to modify, and the target it holds while it runs. */
const MODIFY_CASES: readonly ModifyCase[] = [
  {
    name: 'a position SL drag is sent as a position modify carrying its levels',
    draft: POSITION_DRAFT,
    key: 'Modify:position:1001',
    payload: {
      accountLogin: ACCOUNT.accountLogin,
      brokerServer: ACCOUNT.brokerServer,
      targetKind: 'position',
      targetId: '1001',
      stopLoss: '1.0840',
      takeProfit: null,
      price: null,
    },
  },
  {
    name: 'a pending-order price drag is sent as a pending_order modify carrying its price',
    draft: ORDER_DRAFT,
    key: 'Modify:order:77',
    payload: {
      accountLogin: ACCOUNT.accountLogin,
      brokerServer: ACCOUNT.brokerServer,
      targetKind: 'pending_order',
      targetId: '77',
      stopLoss: null,
      takeProfit: null,
      price: '1.0850',
    },
  },
];

for (const modify of MODIFY_CASES) {
  test(modify.name, async () => {
    const rig = renderExecutionRig();
    rig.pending.setField('pendingModification', modify.draft);

    rig.commands.requestModifyDraft(modify.draft);
    await settled();

    expect(rig.host.calls).toEqual([{ command: 'modify_order', payload: modify.payload }]);
    expect(rig.inFlight).toEqual([modify.key]);
    expect(rig.store.getState().closingTarget).toBeUndefined();
  });
}

test('a draft with no target id is never sent', () => {
  const rig = renderExecutionRig();

  rig.commands.requestModifyDraft(UNTARGETED_DRAFT);

  expect(rig.host.calls).toEqual([]);
  expect(rig.store.getState()).toStrictEqual(IDLE_STATE);
});

interface BusyCase {
  readonly verb: 'Close' | 'Cancel';
  readonly run: (commands: ExecutionCommandActions) => Promise<void>;
}

/** The two commands a trader can ask for while another one is still in flight. */
const BUSY_CASES: readonly BusyCase[] = [
  { verb: 'Close', run: (commands) => commands.requestClosePosition('draft', '1001', POSITION_DRAFT) },
  { verb: 'Cancel', run: (commands) => commands.requestCancelOrder('draft', '77', ORDER_DRAFT) },
];

for (const busy of BUSY_CASES) {
  test(`a ${busy.verb} asked while another command is in flight reports it and sends nothing`, async () => {
    const rig = renderExecutionRig();
    rig.store.setField('closingTarget', 'Close:position:1001');

    await busy.run(rig.commands);

    expect(rig.store.getState().closeCancelStatus).toStrictEqual({
      kind: 'error',
      text: `${busy.verb} not sent — another command was in flight. Try again.`,
      source: 'draft',
    });
    expect(rig.store.getState().closingTarget).toBe('Close:position:1001');
    expect(rig.host.calls).toEqual([]);
  });
}

test('a kept draft is marked sent and cleared of failure once its command is accepted', async () => {
  const rig = renderExecutionRig();
  rig.pending.setField('pendingModification', FAILED_DRAFT);

  rig.commands.requestModifyDraft(FAILED_DRAFT, true);
  await settled();

  expect(rig.pending.getState().pendingModification).toStrictEqual({
    ...FAILED_DRAFT,
    sent: true,
    sendFailed: false,
  });
});

test('a kept draft leaves the newer draft a later drag staged untouched', async () => {
  const rig = renderExecutionRig();
  rig.pending.setField('pendingModification', ORDER_DRAFT);

  rig.commands.requestModifyDraft(POSITION_DRAFT, true);
  await settled();

  expect(rig.pending.getState().pendingModification).toBe(ORDER_DRAFT);
});

test('an accepted confirmed draft is cleared from the pending state', async () => {
  const rig = renderExecutionRig();
  rig.pending.setField('pendingModification', POSITION_DRAFT);

  rig.commands.requestModifyDraft(POSITION_DRAFT);
  await settled();

  expect(rig.pending.getState().pendingModification).toBeUndefined();
});

test('a confirmed draft success leaves the newer draft the chart staged in place', async () => {
  const rig = renderExecutionRig();
  rig.pending.setField('pendingModification', ORDER_DRAFT);

  await rig.commands.runCloseCancel(
    'draft',
    'Modify:position:1001',
    'Modify',
    () => Promise.resolve(undefined),
    POSITION_DRAFT,
  );

  expect(rig.pending.getState().pendingModification).toBe(ORDER_DRAFT);
});

test('a draft-source success with no acted draft clears the pending draft', async () => {
  const rig = renderExecutionRig();
  rig.pending.setField('pendingModification', ORDER_DRAFT);

  await rig.commands.requestClosePosition('draft', '1001');

  expect(rig.pending.getState().pendingModification).toBeUndefined();
});

interface FailureCase {
  readonly name: string;
  readonly source: CloseCancelSource;
  readonly rejection: unknown;
  readonly status: CloseCancelStatus;
  readonly pending: PendingModification;
}

/** What a rejected command leaves on the status line and on the draft it acted on. */
const FAILURE_CASES: readonly FailureCase[] = [
  {
    name: 'a portfolio rejection reports its own error and leaves the draft alone',
    source: 'portfolio',
    rejection: 'No connection to MT5.',
    status: { kind: 'error', text: 'No connection to MT5.', source: 'portfolio' },
    pending: POSITION_DRAFT,
  },
  {
    name: 'a draft rejection of a locked dispatch reports locked and marks the draft NOT SENT',
    source: 'draft',
    rejection: new Error('Dispatch is disabled by the owner.'),
    status: {
      kind: 'locked',
      text: 'Dispatch locked — nothing was sent to MT5. Owner approval required.',
      source: 'draft',
    },
    pending: FAILED_DRAFT,
  },
];

for (const failure of FAILURE_CASES) {
  test(failure.name, async () => {
    const rig = renderExecutionRig();
    rig.pending.setField('pendingModification', POSITION_DRAFT);
    rig.host.replies.close_position = () => Promise.reject(failure.rejection);

    await rig.commands.requestClosePosition(failure.source, '1001', POSITION_DRAFT);

    expect(rig.store.getState().closeCancelStatus).toStrictEqual(failure.status);
    expect(rig.pending.getState().pendingModification).toStrictEqual(failure.pending);
  });
}

interface OverlayCase {
  readonly name: string;
  readonly drag: PositionDrag | null;
  readonly repaints: number;
}

/** What a rejected command leaves of the drag preview the overlay holds. */
const OVERLAY_CASES: readonly OverlayCase[] = [
  {
    name: 'a rejected command drops the kept drag preview and repaints the chart',
    drag: LIVE_DRAG,
    repaints: 1,
  },
  {
    name: 'a rejected command repaints nothing when no drag preview was kept',
    drag: null,
    repaints: 0,
  },
];

for (const overlayCase of OVERLAY_CASES) {
  test(overlayCase.name, async () => {
    const rig = renderExecutionRig();
    rig.overlay.current.drag = overlayCase.drag;
    rig.host.replies.close_position = () => Promise.reject('No connection to MT5.');

    await rig.commands.requestClosePosition('portfolio', '1001');

    expect(rig.overlay.current.drag).toBeNull();
    expect(rig.repaints.count).toBe(overlayCase.repaints);
  });
}

test('a rejected command clears the drag even when no chart is open to repaint', async () => {
  const rig = renderExecutionRig();
  rig.chart.current = null;
  rig.overlay.current.drag = LIVE_DRAG;
  rig.host.replies.close_position = () => Promise.reject('No connection to MT5.');

  await expect(rig.commands.requestClosePosition('portfolio', '1001')).resolves.toBeUndefined();

  expect(rig.overlay.current.drag).toBeNull();
  expect(rig.repaints.count).toBe(0);
});
