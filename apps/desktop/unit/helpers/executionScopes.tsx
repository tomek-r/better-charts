import type { ReactElement, ReactNode } from 'react';
import { BridgeSessionScope } from '../../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../../src/features/bridge/bridgeSession';
import { ChartWorkspaceScope } from '../../src/features/chart/ChartWorkspaceProvider';
import type { ChartWorkspace } from '../../src/features/chart/workspace/chartWorkspace';
import { ExecutionProvider } from '../../src/features/execution/ExecutionProvider';
import { ErrorNotificationsProvider } from '../../src/shared/ui/notification/ErrorNotifications';

/**
 * The wrapper the execution surface mounts under, outermost first: notifications, chart workspace, bridge session,
 * execution. `beside` renders inside the execution scope, after the case's own children.
 */
export function executionScopesOf(
  workspace: ChartWorkspace,
  session: BridgeSession,
  beside?: ReactNode,
): ({ children }: { readonly children: ReactNode }) => ReactElement {
  return function ExecutionScopes({ children }: { readonly children: ReactNode }) {
    return (
      <ErrorNotificationsProvider>
        <ChartWorkspaceScope workspace={workspace}>
          <BridgeSessionScope session={session}>
            <ExecutionProvider>
              {children}
              {beside}
            </ExecutionProvider>
          </BridgeSessionScope>
        </ChartWorkspaceScope>
      </ErrorNotificationsProvider>
    );
  };
}
