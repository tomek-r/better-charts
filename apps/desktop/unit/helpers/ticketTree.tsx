import { act, render } from '@testing-library/react';
import { useEffect, type ComponentType, type ReactNode } from 'react';
import { createBridgeSession, type BridgeSession } from '../../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../../src/features/bridge/bridgeStartup';
import { createChartWorkspace, type ChartWorkspace } from '../../src/features/chart/workspace/chartWorkspace';
import { OrderTicketProvider } from '../../src/features/order-ticket/OrderTicketProvider';
import { useOrderTicketStores } from '../../src/features/order-ticket/draft/orderTicketContext';
import type { OrderTicketStores } from '../../src/features/order-ticket/draft/orderTicketStores';
import { ErrorNotifications } from '../../src/shared/ui/notification/ErrorNotifications';
import { ExecutionSurfaceScopes } from './executionScopes';

export interface TicketTreeOptions {
  readonly onStores?: (stores: OrderTicketStores) => void;
}

export interface TicketTree {
  readonly workspace: ChartWorkspace;
  readonly session: BridgeSession;
  readonly stores: OrderTicketStores;
  readonly Providers: ComponentType<{ readonly children: ReactNode }>;
  write(change: () => void): void;
}

function TicketStoresProbe({ onStores }: { readonly onStores: (stores: OrderTicketStores) => void }) {
  const stores = useOrderTicketStores();
  useEffect(() => onStores(stores), [onStores, stores]);
  return null;
}

export function createTicketTree(options: TicketTreeOptions = {}): TicketTree {
  const shared = { stores: createSharedBridgeStores(), startup: createBridgeStartup() };
  const workspace = createChartWorkspace();
  const session = createBridgeSession({ shared, workspace });
  let capturedStores: OrderTicketStores | undefined;
  const captureStores = (stores: OrderTicketStores): void => {
    capturedStores = stores;
    options.onStores?.(stores);
  };
  function Providers({ children }: { readonly children: ReactNode }) {
    return (
      <ExecutionSurfaceScopes workspace={workspace} session={session}>
        <OrderTicketProvider>
          <TicketStoresProbe onStores={captureStores} />
          {children}
        </OrderTicketProvider>
      </ExecutionSurfaceScopes>
    );
  }
  return {
    workspace,
    session,
    get stores(): OrderTicketStores {
      if (capturedStores === undefined) {
        throw new Error('Mount the ticket tree before reading its stores.');
      }
      return capturedStores;
    },
    Providers,
    write(change: () => void): void {
      act(change);
    },
  };
}

/**
 * Mounts ticket UI with the shared error notices inside the ticket providers, the way the app mounts
 * both, and hands back the page it rendered into.
 */
export function renderTicketWithNotices(tree: TicketTree, ticketUi: ReactNode): HTMLElement {
  const { container } = render(
    <>
      {ticketUi}
      <ErrorNotifications />
    </>,
    { wrapper: tree.Providers },
  );
  return container;
}
