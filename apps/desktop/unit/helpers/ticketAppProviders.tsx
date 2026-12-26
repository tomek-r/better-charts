import type { ReactNode } from 'react';
import { BridgeSessionProvider } from '../../src/features/bridge/BridgeSessionProvider';
import { SharedBridgeProvider } from '../../src/features/bridge/SharedBridgeProvider';
import { ChartWorkspaceProvider } from '../../src/features/chart/ChartWorkspaceProvider';
import { ExecutionProvider } from '../../src/features/execution/ExecutionProvider';
import { OrderTicketProvider } from '../../src/features/order-ticket/OrderTicketProvider';
import { ErrorNotificationsProvider } from '../../src/shared/ui/notification/ErrorNotifications';

/**
 * The whole ticket the app mounts, through the app's own provider components, so a runtime under test reads
 * the stores and actions the app hands it. Each provider builds its own stores on every mount.
 */
export function TicketAppProviders({ children }: { readonly children: ReactNode }) {
  return (
    <ErrorNotificationsProvider>
      <SharedBridgeProvider>
        <ChartWorkspaceProvider>
          <BridgeSessionProvider>
            <ExecutionProvider>
              <OrderTicketProvider>{children}</OrderTicketProvider>
            </ExecutionProvider>
          </BridgeSessionProvider>
        </ChartWorkspaceProvider>
      </SharedBridgeProvider>
    </ErrorNotificationsProvider>
  );
}
