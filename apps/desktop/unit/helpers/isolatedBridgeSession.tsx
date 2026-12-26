import type { ComponentType, ReactNode } from 'react';
import { BridgeSessionScope } from '../../src/features/bridge/BridgeSessionProvider';
import { createBridgeSession, type BridgeSession } from '../../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../../src/features/bridge/bridgeStartup';
import { createChartWorkspace } from '../../src/features/chart/workspace/chartWorkspace';

/** The options createBridgeSession takes besides its shared stores, which every case gets fresh. */
type IsolatedBridgeSessionOptions = Partial<Omit<Parameters<typeof createBridgeSession>[0], 'shared'>>;

/**
 * A bridge session of its own, over the chart workspace and selection storage the case passes, or a fresh workspace
 * and the default storage. Each case publishes its own connection, market and account state into it, and no state is
 * shared with another case.
 */
export function createIsolatedBridgeSession(options: IsolatedBridgeSessionOptions = {}): BridgeSession {
  return createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup: createBridgeStartup() },
    workspace: options.workspace ?? createChartWorkspace(),
    selectionStorage: options.selectionStorage,
  });
}

/** The wrapper a hook is rendered inside, so the hook reads the stores of the given session. */
export function bridgeSessionWrapperOf(session: BridgeSession): ComponentType<{ readonly children: ReactNode }> {
  return function BridgeSessionWrapper({ children }: { readonly children: ReactNode }) {
    return <BridgeSessionScope session={session}>{children}</BridgeSessionScope>;
  };
}
