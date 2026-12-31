import { emit as emitTauriEvent } from '@tauri-apps/api/event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';

/** One command the app sent, as the simulated host received it: its name and the arguments it carried. */
export interface TauriCall {
  readonly command: string;
  /** The arguments of the call; the empty record when the app sent the command without any. */
  readonly payload: Record<string, unknown>;
}

/** What one test's simulated host answers: command name → the reply that command's payload earns. */
export type TauriReplies = Record<string, (payload: Record<string, unknown>) => unknown>;

/** The host a unit test talks to: its audit trail, its answers, event delivery and its teardown. */
export interface TauriHost {
  /** Every command sent so far, oldest first. */
  readonly calls: TauriCall[];
  /** The answers in force; a test may add or replace one while the host is live. */
  readonly replies: TauriReplies;
  /** Publishes one event to the app's listeners, the way the backend host does. */
  emit(event: string, payload?: unknown): Promise<void>;
  /** Takes the simulated host down, so the next test starts on the real module state again. */
  restore(): void;
}

/** The arguments of one call: the payload object a command was sent with, else the empty record. */
function payloadOf(payload: unknown): Record<string, unknown> {
  if (typeof payload === 'object' && payload !== null) {
    return payload as Record<string, unknown>;
  }
  return {};
}

/**
 * Simulates the Tauri host of one unit test. Commands answer from `replies`, which the test may still
 * change, and every command lands in `calls`; a command no reply names rejects, so a test sees the IPC
 * it did not script. Events are mocked too, so `listen` and `emit` work in memory.
 */
export function createTauriHost(
  replies: Record<string, (payload: Record<string, unknown>) => unknown> = {},
): TauriHost {
  const calls: TauriCall[] = [];
  mockIPC(
    (command, payload) => {
      const args = payloadOf(payload);
      calls.push({ command, payload: args });
      const reply = replies[command];
      if (reply === undefined) {
        throw new Error(`unexpected command: ${command}`);
      }
      return reply(args);
    },
    { shouldMockEvents: true },
  );
  return {
    calls,
    replies,
    async emit(event, payload) {
      await emitTauriEvent(event, payload);
    },
    restore(): void {
      clearMocks();
    },
  };
}

/**
 * Registers the simulated host every case runs against: a fresh host before each case, and the host
 * with the rendered trees cleaned up after it, so no case sees another's commands or replies.
 * `handOver` receives the new host, for the cases that script or read it.
 */
export function registerPerCaseTauriHost(handOver: (host: TauriHost) => void = () => undefined): void {
  let liveHost: TauriHost | undefined;
  beforeEach(() => {
    liveHost = createTauriHost();
    handOver(liveHost);
  });
  afterEach(() => {
    cleanup();
    liveHost?.restore();
  });
}
