// Owns the bridge listener lifetime every chart shares: the connection, the account and the portfolio
// in the shared stores, plus the order ticket's answers. A chart waits for `startup` before it reads them.
import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { SubscriptionScope } from '../../shared/bridge/subscriptionScope';
import type {
  AccountSnapshot,
  BridgeStatus,
  OrderCheckError,
  OrderCheckResult,
  PortfolioSnapshot,
  RiskPreview,
  RiskPreviewError,
} from '../../shared/bridge/types';
import { applySharedBridgeState } from './applyInitialBridgeState';
import type { AccountRefs } from './bridgeEventTypes';
import type { SharedBridgeStores } from './bridgeSessionStores';
import type { BridgeStartup } from './bridgeStartup';
import { createBridgeTicketResponseHandlers, type BridgeTicketResponsePort } from './bridgeTicketResponseHandlers';
import { fetchSharedBridgeState } from './fetchInitialBridgeState';
import { createHeldEvents } from './heldEvents';
import { createSharedBridgeHandlers, type SharedBridgeRun } from './sharedBridgeHandlers';

type SharedBridgeEffectDependencies = AccountRefs & {
  stores: SharedBridgeStores;
  startup: BridgeStartup;
  ticket: BridgeTicketResponsePort;
  currentSymbol: { current: string | undefined };
};

export function useSharedBridgeEffects({
  stores,
  startup,
  accountLoginRef,
  brokerServerRef,
  ticket,
  currentSymbol,
}: SharedBridgeEffectDependencies): void {
  useEffect(() => {
    // The run starts on the status the connection store holds; nothing reads it before the first state applies.
    const run: SharedBridgeRun = { disposed: false, bridgeState: stores.connection.getState().status.state };
    const subscriptions = new SubscriptionScope();
    const heldEvents = createHeldEvents();
    const { setStatus, setTauriAvailable } = stores.connection.setters;
    const accountRefs = { accountLoginRef, brokerServerRef };
    const handlers = createSharedBridgeHandlers({ run, stores, accountRefs });
    const ticketHandlers = createBridgeTicketResponseHandlers(run, currentSymbol, ticket, accountRefs);
    let runtimeAvailable = false;
    const start = async () => {
      try {
        // The EA sends an unchanged account snapshot only once, so the listeners are ready before the state is read.
        const registration = subscriptions.register([
          listen<BridgeStatus>('bridge-status', heldEvents.hold(handlers.onBridgeStatus)),
          listen<AccountSnapshot>('account-snapshot', heldEvents.hold(handlers.onAccountSnapshot)),
          listen<PortfolioSnapshot>('portfolio-snapshot', heldEvents.hold(handlers.onPortfolioSnapshot)),
          listen<RiskPreview>('risk-preview', heldEvents.hold(ticketHandlers.onRiskPreview)),
          listen<RiskPreviewError>('risk-preview-error', heldEvents.hold(ticketHandlers.onRiskPreviewError)),
          listen<OrderCheckResult>('order-check-result', heldEvents.hold(ticketHandlers.onOrderCheckResult)),
          listen<OrderCheckError>('order-check-error', heldEvents.hold(ticketHandlers.onOrderCheckError)),
        ]);
        const [registrationResult] = await Promise.allSettled([registration]);
        const initial = await fetchSharedBridgeState();
        // Each chart reads its own state before it can read the shared stores, so the shared part waits for them.
        await startup.joinedReads();
        // A disposed run settles nothing: the first settle decides, and the next run reads the state again.
        if (run.disposed) {
          return;
        }
        runtimeAvailable = true;
        applySharedBridgeState({ run, stores, rememberBridgeIdentity: handlers.rememberBridgeIdentity }, initial);
        // Held events may still change the shared stores, so they land before any chart reads them.
        if (registrationResult.status === 'fulfilled') {
          heldEvents.release();
        }
        // No await stands between the shared writes and the charts' writes: see BridgeStartup.
        startup.settle(true);
        // A failed registration still throws here, after the state is applied, so its message stays the same.
        await registration;
      } catch {
        if (!run.disposed) {
          setTauriAvailable(runtimeAvailable);
          setStatus({
            state: 'disconnected',
            message: runtimeAvailable
              ? 'Bridge event listeners could not be initialized.'
              : 'Tauri runtime unavailable. Run this screen through the desktop shell to connect.',
          });
          startup.settle(runtimeAvailable);
        }
      }
    };
    void start();
    return () => {
      run.disposed = true;
      subscriptions.dispose();
    };
    // The shared listeners are the sole source of the bridge's connection, account and portfolio.
  }, [stores, startup, ticket, accountLoginRef, brokerServerRef, currentSymbol]);
}
