// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import { useMt5VersionCheckPending } from '../src/features/settings/setup/useMt5VersionCheckPending';
import {
  forgetMt5VersionsVerified,
  rememberMt5VersionsVerified,
  requiredMt5VersionsVerified,
} from '../src/features/settings/setup/verifiedMt5Versions';
import type { BridgeStatus } from '../src/shared/bridge/types';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';

const CONNECTED: BridgeStatus = { state: 'connected' };
const CONNECTING: BridgeStatus = { state: 'connecting' };

interface CheckOptions {
  readonly tauriAvailable?: boolean;
  readonly verified?: boolean;
}

interface CheckCase {
  readonly name: string;
  readonly status: BridgeStatus;
  readonly tauriAvailable?: boolean;
  readonly verifiedBefore?: boolean;
  readonly pending: boolean;
  readonly verifiedAfter: boolean;
}

const CHECK_CASES: readonly CheckCase[] = [
  {
    name: 'an unverified device waits while the bridge connects',
    status: CONNECTING,
    pending: true,
    verifiedAfter: false,
  },
  {
    name: 'a verified device does not wait while the bridge connects',
    status: CONNECTING,
    verifiedBefore: true,
    pending: false,
    verifiedAfter: true,
  },
  {
    name: 'an unverified device without Tauri does not wait',
    status: CONNECTING,
    tauriAvailable: false,
    pending: false,
    verifiedAfter: false,
  },
  {
    name: 'a connected bridge ends the wait and remembers the accepted versions',
    status: CONNECTED,
    pending: false,
    verifiedAfter: true,
  },
  {
    name: 'a connected bridge with an unbound history reader keeps waiting and remembers nothing',
    status: { state: 'connected', historyReaderConnected: false },
    pending: true,
    verifiedAfter: false,
  },
  {
    name: 'a connecting bridge with a bound history reader keeps waiting',
    status: { state: 'connecting', historyReaderConnected: true },
    pending: true,
    verifiedAfter: false,
  },
  {
    name: 'a connected bridge with an outdated component keeps waiting and remembers nothing',
    status: { state: 'connected', componentOutdated: true },
    pending: true,
    verifiedAfter: false,
  },
  {
    name: 'a token mismatch ends the wait without remembering the versions',
    status: { state: 'protocol_error', tokenMismatch: true },
    pending: false,
    verifiedAfter: false,
  },
  {
    name: 'another protocol error ends the wait without remembering the versions',
    status: { state: 'protocol_error' },
    pending: false,
    verifiedAfter: false,
  },
];

/** Renders the hook against a fresh session whose connection is in the given state. */
function mountCheck(status: BridgeStatus, { tauriAvailable = true, verified = false }: CheckOptions = {}) {
  if (verified) {
    rememberMt5VersionsVerified();
  } else {
    forgetMt5VersionsVerified();
  }
  const session = createIsolatedBridgeSession();
  session.stores.connection.setField('tauriAvailable', tauriAvailable);
  session.stores.connection.setField('status', status);
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <BridgeSessionScope session={session}>{children}</BridgeSessionScope>
  );
  const view = renderHook(() => useMt5VersionCheckPending(), { wrapper });
  return { session, view };
}

/** Moves the mounted session's connection to another status inside act. */
function setConnectionStatus(rig: ReturnType<typeof mountCheck>, status: BridgeStatus): void {
  act(() => {
    rig.session.stores.connection.setField('status', status);
  });
}

function advanceTimers(byMilliseconds: number): void {
  act(() => {
    vi.advanceTimersByTime(byMilliseconds);
  });
}

/** Asserts the wait state together with the remembered versions. */
function expectWaitState(rig: ReturnType<typeof mountCheck>, waiting: boolean, remembered: boolean): void {
  expect(rig.view.result.current).toBe(waiting);
  expect(requiredMt5VersionsVerified()).toBe(remembered);
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

for (const checkCase of CHECK_CASES) {
  test(checkCase.name, () => {
    const rig = mountCheck(checkCase.status, {
      tauriAvailable: checkCase.tauriAvailable ?? true,
      verified: checkCase.verifiedBefore ?? false,
    });

    expectWaitState(rig, checkCase.pending, checkCase.verifiedAfter);
  });
}

test('a connected bridge waits for its history reader to bind, then remembers the versions', () => {
  const rig = mountCheck({ state: 'connected', historyReaderConnected: false });
  expectWaitState(rig, true, false);

  setConnectionStatus(rig, CONNECTED);

  expectWaitState(rig, false, true);
});

test('a verified device that turns outdated is forgotten', () => {
  const rig = mountCheck(CONNECTING, { verified: true });
  expectWaitState(rig, false, true);

  setConnectionStatus(rig, { state: 'protocol_error', componentOutdated: true });

  expectWaitState(rig, false, false);
});

test('connecting after a token mismatch keeps the wait ended', () => {
  const rig = mountCheck({ state: 'protocol_error', tokenMismatch: true });
  expect(rig.view.result.current).toBe(false);

  setConnectionStatus(rig, CONNECTING);

  expectWaitState(rig, false, false);
});

test('the wait ends at the limit and a later connecting status keeps it ended', () => {
  vi.useFakeTimers();
  const rig = mountCheck(CONNECTING);
  expect(rig.view.result.current).toBe(true);

  advanceTimers(14_999);
  expect(rig.view.result.current).toBe(true);

  advanceTimers(1);
  expect(rig.view.result.current).toBe(false);

  setConnectionStatus(rig, { state: 'disconnected' });
  setConnectionStatus(rig, CONNECTING);

  expectWaitState(rig, false, false);
});

test('an accepted connection after the limit is still remembered', () => {
  vi.useFakeTimers();
  const rig = mountCheck(CONNECTING);

  advanceTimers(15_000);
  expect(rig.view.result.current).toBe(false);

  setConnectionStatus(rig, CONNECTED);

  expectWaitState(rig, false, true);
});
