// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import type { Dispatch, SetStateAction } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import {
  useExecutionCommandEffects,
  useExecutionCommands,
  type ExecutionCommandActions,
  type ExecutionStoreState,
} from '../src/features/execution/useExecutionCommands';
import { SubscriptionScope } from '../src/shared/bridge/subscriptionScope';
import type {
  AccountSnapshot,
  CommandError,
  CommandUpdate,
  ExecutionQueueView,
  PendingModification,
} from '../src/shared/bridge/types';
import { createFieldStore, type FieldStore } from '../src/shared/store/fieldStore';
import { ErrorNotifications, ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';

/** The open account every MT5 command is addressed to. */
const ACCOUNT_SNAPSHOT: AccountSnapshot = {
  accountLogin: '77001234',
  brokerServer: 'Demo-London',
  currency: 'EUR',
  balance: '25000.00',
  equity: '24900.50',
  margin: '500.00',
  freeMargin: '24400.50',
  marginLevel: '4980.10',
  leverage: 200,
  marginMode: 1,
  tradeAllowed: true,
  expertAllowed: true,
};

/** The queue view the backend answers `get_execution_queue_status` with. */
const QUEUE_VIEW: ExecutionQueueView = { pending: 2, inFlight: 'Modify:position:1001', dispatchEnabled: true };

const UPDATE_EVENT = 'execution-command-update';
const ERROR_EVENT = 'execution-command-error';

/** A broker-rejected update whose retcode carries an actionable hint. */
const REJECTED_UPDATE: CommandUpdate = {
  commandId: 'cmd-1',
  status: 'rejected',
  retcode: 10019,
  message: 'Not enough money',
  updatedAtMs: 1,
  atUpdate: 0,
};

/** The same update with a status the app must stay silent about. */
const FILLED_UPDATE: CommandUpdate = { ...REJECTED_UPDATE, commandId: 'cmd-0', status: 'filled' };

const COMMAND_ERROR: CommandError = {
  commandId: 'cmd-2',
  code: 'bridge',
  message: 'Bridge dropped the command.',
};

interface SilencedEvent {
  readonly name: string;
  readonly event: string;
  readonly payload: CommandUpdate | CommandError;
}

/** The events a disposed command-effects listener must stop reading, each of which publishes a notice. */
const SILENCED_EVENTS: readonly SilencedEvent[] = [
  { name: 'a rejected command update', event: UPDATE_EVENT, payload: REJECTED_UPDATE },
  { name: 'a command error', event: ERROR_EVENT, payload: COMMAND_ERROR },
];

/** `describeRejection` of the rejected update: its own message plus the 10019 hint. */
const REJECTION_TEXT = 'Not enough money Not enough free margin.';

/** The position SL draft the chart auto-dispatches. */
const POSITION_MODIFY: PendingModification = {
  kind: 'positionModify',
  summary: 'position 1001 stop loss → 1.0840',
  targetId: '1001',
  stopLoss: '1.0840',
};

/** The pending-order price draft the chart auto-dispatches. */
const ORDER_MODIFY: PendingModification = {
  kind: 'orderModify',
  summary: 'order 5005 price → 1.08000',
  targetId: '5005',
  takeProfit: '1.0900',
  price: '1.0800',
};

interface ModifyCase {
  readonly name: string;
  readonly draft: PendingModification;
  /** The in-flight target key while `modify_order` is being answered. */
  readonly key: string;
  readonly payload: Record<string, unknown>;
}

/** The two draft kinds, each carrying the levels the other omits, so every null and omitted field travels. */
const MODIFY_CASES: readonly ModifyCase[] = [
  {
    name: 'position stop-loss modification',
    draft: POSITION_MODIFY,
    key: 'Modify:position:1001',
    payload: {
      accountLogin: ACCOUNT_SNAPSHOT.accountLogin,
      brokerServer: ACCOUNT_SNAPSHOT.brokerServer,
      targetKind: 'position',
      targetId: '1001',
      stopLoss: '1.0840',
      takeProfit: null,
      price: null,
    },
  },
  {
    name: 'pending-order price modification',
    draft: ORDER_MODIFY,
    key: 'Modify:order:5005',
    payload: {
      accountLogin: ACCOUNT_SNAPSHOT.accountLogin,
      brokerServer: ACCOUNT_SNAPSHOT.brokerServer,
      targetKind: 'pending_order',
      targetId: '5005',
      stopLoss: null,
      takeProfit: '1.0900',
      price: '1.0800',
    },
  },
];

/** The setter `useExecutionCommandEffects` reads the queue through. */
type QueueSetter = ExecutionCommandActions['setExecutionQueue'];

let host: TauriHost;

beforeEach(() => {
  host = createTauriHost({ get_execution_queue_status: () => QUEUE_VIEW });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  host.restore();
});

/** A macrotask, which runs only after every microtask the code queued before it. */
function nextTask(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** Runs the body inside React's act and lets every promise it started settle. */
async function settle(run: () => unknown = () => undefined): Promise<void> {
  await act(async () => {
    await Promise.resolve(run());
    await nextTask();
  });
}

interface PromiseGate<T> {
  readonly promise: Promise<T>;
  release(value: T): void;
}

/** A promise the test settles by hand, for a reply that lands after the caller is gone. */
function promiseGate<T>(): PromiseGate<T> {
  let release: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release: (value) => release(value) };
}

interface QueueState {
  executionQueue: ExecutionQueueView | undefined;
}

interface QueueProbe {
  readonly store: FieldStore<QueueState>;
  readonly setExecutionQueue: QueueSetter;
}

/** A queue store the hook writes through a settable callback, the way ExecutionProvider wires it. */
function createQueueProbe(): QueueProbe {
  const store = createFieldStore<QueueState>({ executionQueue: undefined });
  return { store, setExecutionQueue: (action) => store.setField('executionQueue', action) };
}

function EffectsProbe({ setExecutionQueue }: { setExecutionQueue: QueueSetter }) {
  useExecutionCommandEffects({ setExecutionQueue });
  return null;
}

/** The command effects mounted under the real notifications provider, whose alerts the test reads. */
function effectsTree(probe: QueueProbe, active: boolean) {
  return (
    <ErrorNotificationsProvider>
      {active ? <EffectsProbe setExecutionQueue={probe.setExecutionQueue} /> : null}
      <ErrorNotifications />
    </ErrorNotificationsProvider>
  );
}

interface PendingState {
  pendingModification: PendingModification | undefined;
}

interface CommandsRig {
  readonly actions: ExecutionCommandActions;
  readonly execution: FieldStore<ExecutionStoreState>;
  readonly pending: FieldStore<PendingState>;
}

/** `useExecutionCommands` over real stores: the account the commands read and the draft they act on. */
function renderModifyCommands(): CommandsRig {
  const execution = createFieldStore<ExecutionStoreState>({
    executionQueue: undefined,
    closingTarget: undefined,
    closeCancelStatus: undefined,
  });
  const pending = createFieldStore<PendingState>({ pendingModification: undefined });
  const accountStore = createSharedBridgeStores().account;
  accountStore.setField('account', ACCOUNT_SNAPSHOT);
  const setPendingModification: Dispatch<SetStateAction<PendingModification | undefined>> = (action) =>
    pending.setField('pendingModification', action);
  const props = {
    accountStore,
    setPendingModification,
    positionOverlayState: { current: { positions: [], orders: [], digits: 5, drag: null, hit: {} } },
    chart: { current: null },
    store: execution,
  };
  const hook = renderHook(() => useExecutionCommands(props));
  return { actions: hook.result.current, execution, pending };
}

test('mounting reads the queue status and publishes the view', async () => {
  const probe = createQueueProbe();

  render(effectsTree(probe, true));
  await settle();

  expect(probe.store.getState().executionQueue).toStrictEqual(QUEUE_VIEW);
});

test('a rejected update publishes the translated rejection', async () => {
  render(effectsTree(createQueueProbe(), true));
  await settle();

  await settle(() => host.emit(UPDATE_EVENT, REJECTED_UPDATE));

  expect(screen.getByText(REJECTION_TEXT)).toBeTruthy();
});

test('an update that is not rejected publishes nothing', async () => {
  render(effectsTree(createQueueProbe(), true));
  await settle();

  await settle(() => host.emit(UPDATE_EVENT, FILLED_UPDATE));

  expect(screen.queryByRole('alert')).toBeNull();
});

test('a command error publishes its message', async () => {
  render(effectsTree(createQueueProbe(), true));
  await settle();

  await settle(() => host.emit(ERROR_EVENT, COMMAND_ERROR));

  expect(screen.getByText(COMMAND_ERROR.message)).toBeTruthy();
});

test('disposing the effect disposes its subscriptions and silences later events', async () => {
  const dispose = vi.spyOn(SubscriptionScope.prototype, 'dispose');
  const probe = createQueueProbe();
  const mounted = render(effectsTree(probe, true));
  await settle();

  // A rerender queued inside a running act commits only when that act ends, so the unmount gets its own.
  mounted.rerender(effectsTree(probe, false));
  await settle();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('alert')).toBeNull();

  for (const silenced of SILENCED_EVENTS) {
    await settle(() => host.emit(silenced.event, silenced.payload));

    expect(screen.queryByRole('alert'), silenced.name).toBeNull();
  }
});

test('a queue reply that lands after unmount is dropped', async () => {
  const queueReply = promiseGate<ExecutionQueueView>();
  host.replies.get_execution_queue_status = () => queueReply.promise;
  const probe = createQueueProbe();
  const mounted = render(effectsTree(probe, true));
  await settle();

  mounted.unmount();
  queueReply.release(QUEUE_VIEW);
  await settle();

  expect(probe.store.getState().executionQueue).toBeUndefined();
});

test('a new setExecutionQueue runs the effect again and re-reads the queue', async () => {
  const first = createQueueProbe();
  const second = createQueueProbe();
  const mounted = render(effectsTree(first, true));
  await settle();

  mounted.rerender(effectsTree(second, true));
  await settle();

  expect(first.store.getState().executionQueue).toStrictEqual(QUEUE_VIEW);
  expect(second.store.getState().executionQueue).toStrictEqual(QUEUE_VIEW);
  expect(host.calls.filter((call) => call.command === 'get_execution_queue_status')).toHaveLength(2);
});

for (const modify of MODIFY_CASES) {
  test(`requestModifyDraft sends the ${modify.name} and clears its draft on success`, async () => {
    const rig = renderModifyCommands();
    const inFlight: { key: string | undefined } = { key: undefined };
    host.replies.modify_order = () => {
      inFlight.key = rig.execution.getState().closingTarget;
      return undefined;
    };

    await settle(() => {
      rig.pending.setField('pendingModification', modify.draft);
      rig.actions.requestModifyDraft(modify.draft);
    });

    expect(inFlight.key).toBe(modify.key);
    expect(host.calls).toStrictEqual([{ command: 'modify_order', payload: modify.payload }]);
    expect(rig.pending.getState().pendingModification).toBeUndefined();
  });
}

test('requestModifyDraft reports Modify not sent while another command is in flight', () => {
  const rig = renderModifyCommands();
  rig.execution.setField('closingTarget', 'Close:position:1001');

  rig.actions.requestModifyDraft(POSITION_MODIFY);

  expect(rig.execution.getState().closeCancelStatus).toStrictEqual({
    kind: 'error',
    text: 'Modify not sent — another command was in flight. Try again.',
    source: 'draft',
  });
  expect(host.calls).toEqual([]);
});
