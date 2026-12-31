import { act, renderHook } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { vi, type Mock } from 'vitest';
import { BridgeSessionScope } from '../../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../../src/features/bridge/bridgeSession';
import type { BridgeSessionStores } from '../../src/features/bridge/bridgeSessionStores';
import { ChartWorkspaceScope } from '../../src/features/chart/ChartWorkspaceProvider';
import { createChartWorkspace, type ChartWorkspace } from '../../src/features/chart/workspace/chartWorkspace';
import { ExecutionProvider, useExecutionActions } from '../../src/features/execution/ExecutionProvider';
import {
  createOrderTicketStores,
  type OrderTicketDraftStore,
  type OrderTicketStores,
} from '../../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketBrokerActions } from '../../src/features/order-ticket/submit/useOrderTicketBrokerActions';
import type {
  AccountSnapshot,
  BridgeStatus,
  BrokerSymbol,
  ExecutionQueueView,
  RiskSide,
} from '../../src/shared/bridge/types';
import { ErrorNotifications, ErrorNotificationsProvider } from '../../src/shared/ui/notification/ErrorNotifications';
import { createIsolatedBridgeSession } from './isolatedBridgeSession';
import { accountOf, connectedStatusOf, marketSnapshotOf, orderCheckOf, testSymbolOf } from './tradingData';

/** The stores and bridge one broker-actions case mounts its hook against. */
export interface BrokerActionsWorld {
  readonly workspace: ChartWorkspace;
  readonly session: BridgeSession;
  readonly stores: OrderTicketStores;
  /** The ticket reset a successful submit runs; a case that does not watch it gets a no-op. */
  readonly resetTicketToDefaults: Mock<() => void>;
}

export function createBrokerActionsWorld(): BrokerActionsWorld {
  const workspace = createChartWorkspace();
  return {
    workspace,
    session: createIsolatedBridgeSession({ workspace }),
    stores: createOrderTicketStores(),
    resetTicketToDefaults: vi.fn<() => void>(),
  };
}

export interface BrokerActionsWrapperOptions {
  /** Mounts the error notices inside the execution provider, where the ticket's notices read them. */
  readonly withNotices?: boolean;
}

/** The provider tree the ticket hands its broker actions: error notices, chart workspace, bridge session, execution. */
export function brokerActionsWrapper(
  world: BrokerActionsWorld,
  options: BrokerActionsWrapperOptions = {},
): ComponentType<{ readonly children: ReactNode }> {
  function BrokerActionsProviders({ children }: { readonly children: ReactNode }) {
    return (
      <ErrorNotificationsProvider>
        <ChartWorkspaceScope workspace={world.workspace}>
          <BridgeSessionScope session={world.session}>
            <ExecutionProvider>
              {children}
              {options.withNotices === true ? <ErrorNotifications /> : null}
            </ExecutionProvider>
          </BridgeSessionScope>
        </ChartWorkspaceScope>
      </ErrorNotificationsProvider>
    );
  }
  return BrokerActionsProviders;
}

/** Mounts the broker actions and the execution actions they read their queue through, inside the ticket's providers. */
export function renderBrokerActionsHook(world: BrokerActionsWorld) {
  return renderHook(
    () => ({
      actions: useOrderTicketBrokerActions(world.session.stores, world.stores, world.resetTicketToDefaults),
      execution: useExecutionActions(),
    }),
    { wrapper: brokerActionsWrapper(world) },
  );
}

/** The handle a broker-actions case drives: the stores and bridge it mounts against, and each action run on the mounted render. */
export interface BrokerActionsRig {
  readonly stores: OrderTicketStores;
  readonly bridge: BridgeSessionStores;
  readonly session: BridgeSession;
  queue(view: ExecutionQueueView): void;
  requestOrderCheck(): Promise<void>;
  submitOrder(side: RiskSide): Promise<void>;
  startOneClickOrder(): void;
  submitOneClickOrder(side: RiskSide): void;
}

/** Mounts the actions in the bridge, execution and notification providers the ticket hands them. */
export function renderBrokerActionsRig(): BrokerActionsRig {
  const world = createBrokerActionsWorld();
  const hook = renderBrokerActionsHook(world);
  return {
    stores: world.stores,
    bridge: world.session.stores,
    session: world.session,
    queue: (view) => {
      act(() => {
        hook.result.current.execution.setExecutionQueue(view);
      });
    },
    requestOrderCheck: () => hook.result.current.actions.requestOrderCheck(),
    submitOrder: (side) => hook.result.current.actions.submitOrder(side),
    startOneClickOrder: () => hook.result.current.actions.startOneClickOrder(),
    submitOneClickOrder: (side) => hook.result.current.actions.submitOneClickOrder(side),
  };
}

/** Runs one action inside act and lets the microtasks of the command it starts land, so the host records each call. */
export async function settleAction(run: () => unknown, microtasks = 2): Promise<void> {
  await act(async () => {
    await run();
    for (let tick = 0; tick < microtasks; tick += 1) {
      await Promise.resolve();
    }
  });
}

/** Puts a bridge in one state: its connection status, its account, and the market of one instrument with no timeframe. */
export function seedBridgeMarket(
  bridge: BridgeSessionStores,
  status: BridgeStatus,
  account: AccountSnapshot,
  instrument: BrokerSymbol,
): void {
  bridge.connection.setState({ status });
  bridge.account.setState({ account });
  bridge.market.setState({
    snapshot: marketSnapshotOf({ symbol: instrument.symbol, timeframe: undefined }),
    instrument,
  });
}

/** Connects the bridge to an open TEST market with the default account, the state every broker-actions case starts from. */
export function seedOpenTestMarket(bridge: BridgeSessionStores, status: BridgeStatus = connectedStatusOf()): void {
  bridge.connection.setState({ status });
  bridge.account.setState({ account: accountOf() });
  bridge.market.setState({ snapshot: marketSnapshotOf({ symbol: 'TEST' }), instrument: testSymbolOf() });
}

/** Makes the queued sizing of a check clear its pending record before it resolves, the race a late sizing answer creates. */
export function clearPendingRecordWhileSizing(stores: OrderTicketStores): void {
  act(() => {
    stores.coordination.pendingRiskRequestRef.current = () => {
      stores.coordination.orderCheckPending.current = undefined;
      return Promise.resolve();
    };
  });
}

const STAGED_MARKET_BUY_DRAFT: Partial<OrderTicketDraftStore> = {
  draftVersion: 3,
  riskSide: 'buy',
  entry: '100',
  orderVolume: '0.10',
  stagedOnChart: true,
};

/** The approved market check of the staged draft: its echo matches that draft field for field. */
export const ACCEPTED_MARKET_CHECK = orderCheckOf({
  draftVersion: 3,
  orderKind: 'market',
  requestedEntry: '100',
  symbol: 'TEST',
  volume: '0.10',
  stopLoss: null,
  takeProfit: null,
});

/** The order an accepted market buy submits, without the draft id and version each case states itself. */
export const ACCEPTED_MARKET_ORDER_FIELDS = {
  accountLogin: '123456',
  brokerServer: 'Demo-Server',
  symbol: 'TEST',
  side: 'buy',
  orderKind: 'market',
  volume: '0.10',
  entry: '100',
  stopLoss: null,
  takeProfit: null,
  timeInForce: 'gtc',
  limitPrice: null,
};

/** The execution queue view of an idle broker: no work pending and the owner's dispatch gate open. */
export const IDLE_OPEN_QUEUE_VIEW: ExecutionQueueView = { pending: 0, inFlight: null, dispatchEnabled: true };

/** The same idle queue with the owner's dispatch gate switched off. */
export const IDLE_LOCKED_QUEUE_VIEW: ExecutionQueueView = { pending: 0, inFlight: null, dispatchEnabled: false };

/** Leaves the ticket as the accepted draft of a connected, open market: checkable and submittable. */
export function seedAcceptedMarketTicket(bridge: BridgeSessionStores, stores: OrderTicketStores): void {
  act(() => {
    seedOpenTestMarket(bridge);
    stores.draft.setState(STAGED_MARKET_BUY_DRAFT);
    stores.broker.setState({ orderCheck: ACCEPTED_MARKET_CHECK });
    stores.coordination.riskVersion.current = 3;
  });
}
