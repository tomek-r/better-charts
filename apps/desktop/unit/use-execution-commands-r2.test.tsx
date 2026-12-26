// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import {
  useExecutionCommandEffects,
  type ExecutionCommandActions,
  type ExecutionStoreState,
} from '../src/features/execution/useExecutionCommands';
import type { CommandError, ExecutionQueueView } from '../src/shared/bridge/types';
import { createFieldStore } from '../src/shared/store/fieldStore';
import { ErrorNotifications, ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';

/** What the effect reads from its argument: the queue setter it re-registers on. */
type CommandListeners = Pick<ExecutionCommandActions, 'setExecutionQueue'>;

/** The failure the backend publishes when a command dies on the bridge. */
const COMMAND_ERROR: CommandError = {
  commandId: 'cmd-9',
  code: 'bridge_lost',
  message: 'Bridge dropped the queued command.',
};

/** The queue the host reports, so the effect's mounting read has an answer. */
const QUEUE_VIEW: ExecutionQueueView = { pending: 0, inFlight: null, dispatchEnabled: true };

/** The host the current test talks to, taken down after it. */
let activeHost: TauriHost | undefined;

afterEach(() => {
  cleanup();
  activeHost?.restore();
  activeHost = undefined;
});

/** The mounted listeners, their host and the switch that unmounts them alone. */
interface EffectsRig {
  /** The simulated host the effect listens to. */
  readonly host: TauriHost;
  /** Unmounts the component that called the hook, leaving the notification layer mounted. */
  stopListening(): void;
}

/** The component under test: its two listeners live exactly as long as it is mounted. */
function CommandListenerHost({ listeners }: { listeners: CommandListeners }) {
  useExecutionCommandEffects(listeners);
  return null;
}

/** The notification layer that renders what the listeners report, beside the component under test. */
function EffectsHarness({ listeners, listening }: { listeners: CommandListeners; listening: boolean }) {
  return (
    <ErrorNotificationsProvider>
      {listening ? <CommandListenerHost listeners={listeners} /> : null}
      <ErrorNotifications />
    </ErrorNotificationsProvider>
  );
}

/** Mounts the listeners on a real command store and notification layer, on a host that answers the queue read. */
function renderEffectsRig(): EffectsRig {
  const store = createFieldStore<ExecutionStoreState>({
    executionQueue: undefined,
    closingTarget: undefined,
    closeCancelStatus: undefined,
  });
  const listeners: CommandListeners = { setExecutionQueue: store.setters.setExecutionQueue };
  const host = createTauriHost({ get_execution_queue_status: () => QUEUE_VIEW });
  activeHost = host;
  const rendered = render(<EffectsHarness listeners={listeners} listening />);
  return {
    host,
    stopListening: () => {
      rendered.rerender(<EffectsHarness listeners={listeners} listening={false} />);
    },
  };
}

test('an execution-command-error event notifies the user while the listeners are mounted', async () => {
  const rig = renderEffectsRig();

  await act(async () => {
    await rig.host.emit('execution-command-error', COMMAND_ERROR);
  });

  expect(screen.getByText(COMMAND_ERROR.message).textContent).toBe(COMMAND_ERROR.message);
});

test('an execution-command-error event published after unmount is dropped', async () => {
  const rig = renderEffectsRig();
  rig.stopListening();

  await act(async () => {
    await rig.host.emit('execution-command-error', COMMAND_ERROR);
  });

  expect(screen.queryByText(COMMAND_ERROR.message)).toBeNull();
});
