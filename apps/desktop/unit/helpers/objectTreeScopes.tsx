import type { ReactNode } from 'react';
import { BridgeSessionScope } from '../../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../../src/features/bridge/bridgeSession';
import { ChartWorkspaceScope } from '../../src/features/chart/ChartWorkspaceProvider';
import { ChartSettingsScope } from '../../src/features/chart/chartSettings/ChartSettingsProvider';
import type { ChartSettingsRecord } from '../../src/features/chart/chartSettings/chartSettingsRecord';
import type { ChartWorkspace } from '../../src/features/chart/workspace/chartWorkspace';
import { LockContext, type LockSettingsStore } from '../../src/features/tools/lock/lockSettings';
import { ErrorNotificationsProvider } from '../../src/shared/ui/notification/ErrorNotifications';

/** The stores the object tree reads while it stands: one chart, its settings, its bridge session and its lock. */
export interface ObjectTreeScopesProps {
  readonly workspace: ChartWorkspace;
  readonly session: BridgeSession;
  readonly settingsRecord: ChartSettingsRecord;
  readonly lockStore: LockSettingsStore;
  readonly children: ReactNode;
}

/**
 * The scopes the object tree stands under in the app, outermost first: the error notifications, the chart
 * workspace, the bridge session, the chart's settings and the lock of its tools. The tree's own providers go
 * inside, around the children they wrap.
 */
export function ObjectTreeScopes({ workspace, session, settingsRecord, lockStore, children }: ObjectTreeScopesProps) {
  return (
    <ErrorNotificationsProvider>
      <ChartWorkspaceScope workspace={workspace}>
        <BridgeSessionScope session={session}>
          <ChartSettingsScope record={settingsRecord}>
            <LockContext value={lockStore}>{children}</LockContext>
          </ChartSettingsScope>
        </BridgeSessionScope>
      </ChartWorkspaceScope>
    </ErrorNotificationsProvider>
  );
}
