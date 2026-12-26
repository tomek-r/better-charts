import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { BridgeSessionScope } from '../../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../../src/features/bridge/bridgeSession';
import type { BridgeConnection } from '../../src/features/bridge/bridgeSelectors';
import type { BridgeStatus } from '../../src/shared/bridge/types';
import { createFieldStore } from '../../src/shared/store/fieldStore';

/**
 * A bridge session whose only store is the connection, carrying the given status with Tauri present. The hooks
 * that read it take no other store, so the fake carries no other.
 */
export function connectionSessionOf(status: BridgeStatus): BridgeSession {
  const connection = createFieldStore<BridgeConnection>({ status, tauriAvailable: true });
  return { stores: { connection } } as unknown as BridgeSession;
}

/** Renders a hook inside the real bridge scope of the session, and returns what the hook answers. */
export function readInBridgeSession<T>(session: BridgeSession, readHookValue: () => T): T {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BridgeSessionScope session={session}>{children}</BridgeSessionScope>
  );
  const { result } = renderHook(readHookValue, { wrapper });
  return result.current;
}
