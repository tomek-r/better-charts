import type { ReactElement, ReactNode } from 'react';
import { BridgeSessionScope } from '../../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../../src/features/bridge/bridgeSession';
import { ChartWorkspaceScope } from '../../src/features/chart/ChartWorkspaceProvider';
import type { ChartWorkspace } from '../../src/features/chart/workspace/chartWorkspace';
import { ExecutionProvider } from '../../src/features/execution/ExecutionProvider';
import { ErrorNotificationsProvider } from '../../src/shared/ui/notification/ErrorNotifications';

export interface ExecutionSurfaceScopesProps {
  readonly workspace: ChartWorkspace;
  readonly session: BridgeSession;
  readonly children: ReactNode;
  readonly beside?: ReactNode;
}

/**
 * The providers the execution surface mounts under, outermost first: notifications, chart workspace, bridge session,
 * execution. `beside` renders inside the execution scope, after `children`.
 */
export function ExecutionSurfaceScopes({
  workspace,
  session,
  children,
  beside,
}: ExecutionSurfaceScopesProps): ReactElement {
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
}

/** Builds the wrapper the execution surface mounts under, rendering `beside` inside the execution scope. */
export function executionScopesOf(
  workspace: ChartWorkspace,
  session: BridgeSession,
  beside?: ReactNode,
): ({ children }: { readonly children: ReactNode }) => ReactElement {
  return function ExecutionScopes({ children }: { readonly children: ReactNode }) {
    return (
      <ExecutionSurfaceScopes workspace={workspace} session={session} beside={beside}>
        {children}
      </ExecutionSurfaceScopes>
    );
  };
}
