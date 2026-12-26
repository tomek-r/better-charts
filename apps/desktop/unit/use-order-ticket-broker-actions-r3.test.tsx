// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import type { DispatchStatus } from '../src/features/execution/dispatchStatus';
import type { useExecutionActions } from '../src/features/execution/ExecutionProvider';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import type { useOrderTicketBrokerActions } from '../src/features/order-ticket/submit/useOrderTicketBrokerActions';
import type { ExecutionQueueView, RiskSide } from '../src/shared/bridge/types';
import {
  createBrokerActionsWorld,
  renderBrokerActionsHook,
  seedOpenTestMarket,
  settleAction,
} from './helpers/brokerActionsWorld';
import { installTauriHostPerTest } from './helpers/tauriHostPerTest';

const REQUEST_ORDER_CHECK = 'request_order_check';

/** The staged market buy an eligible ticket sends: priced, sized in the symbol's own units. */
const ELIGIBLE_DRAFT: Partial<OrderTicketDraftStore> = {
  riskSide: 'buy',
  entry: '100',
  orderVolume: '0.10',
  stagedOnChart: true,
};

/** The queue view of an idle broker: no work pending and the owner's dispatch gate open. */
const OPEN_QUEUE: ExecutionQueueView = { pending: 0, inFlight: null, dispatchEnabled: true };

/** The same idle broker with the dispatch gate switched off. */
const LOCKED_QUEUE: ExecutionQueueView = { pending: 0, inFlight: null, dispatchEnabled: false };

const IN_FLIGHT_STATUS: DispatchStatus = {
  kind: 'error',
  text: 'Order not sent — another command is already in flight.',
};

const DISPATCH_DISABLED_STATUS: DispatchStatus = {
  kind: 'error',
  text: 'Order dispatch is disabled. Check trading permissions and reconciliation.',
};

/** Microtasks the simulated host's command round trip takes before a call lands in its audit trail. */
const ROUND_TRIP_TICKS = 8;

interface BrokerActionsRig {
  /** The ticket stores the mounted hook drives. */
  readonly stores: OrderTicketStores;
  /** The bridge stores the mounted hook snapshots its ticket context from. */
  readonly bridge: BridgeSessionStores;
  /** The execution actions the one-click dispatch gate reads its queue through. */
  readonly execution: ReturnType<typeof useExecutionActions>;
  /** The ticket's broker actions. */
  readonly actions: ReturnType<typeof useOrderTicketBrokerActions>;
}

/** The host every case runs against; a check this file did not send must leave it untouched. */
const currentHost = installTauriHostPerTest();

/** Mounts the broker actions inside the providers the ticket hands them. */
function mountBrokerActions(): BrokerActionsRig {
  const world = createBrokerActionsWorld();
  const hook = renderBrokerActionsHook(world);
  return {
    stores: world.stores,
    bridge: world.session.stores,
    execution: hook.result.current.execution,
    actions: hook.result.current.actions,
  };
}

/** Leaves the ticket eligible for a check: staged and priced on a connected bridge with an open market. */
function seedEligibleTicket(rig: BrokerActionsRig): void {
  act(() => {
    seedOpenTestMarket(rig.bridge);
    rig.stores.draft.setState(ELIGIBLE_DRAFT);
  });
}

test('a check whose queued sizing rejects reports the rejection and sends no OrderCheck', async () => {
  const rig = mountBrokerActions();
  seedEligibleTicket(rig);
  act(() => {
    rig.stores.coordination.pendingRiskRequestRef.current = () => Promise.reject(new Error('sizing is stale'));
  });

  await act(async () => {
    await expect(rig.actions.requestOrderCheck()).resolves.toBeUndefined();
  });

  expect(currentHost().calls).toEqual([]);
  expect(rig.stores.broker.getState().orderCheckError).toBe('OrderCheck could not be requested: sizing is stale');
  expect(rig.stores.broker.getState().orderCheckLoading).toBe(false);
  expect(rig.stores.coordination.orderCheckPending.current).toBeUndefined();
});

type GateCase = {
  readonly name: string;
  readonly queue: ExecutionQueueView | undefined;
  readonly trigger: (rig: BrokerActionsRig) => void;
  readonly status: DispatchStatus | undefined;
  readonly armed: { generation: number; side: RiskSide } | undefined;
  readonly commands: readonly string[];
};

/** The one-click dispatch gate: an unreported queue is busy, a reported one states its dispatch gate. */
const GATE_CASES: readonly GateCase[] = [
  {
    name: 'one-click start with an unreported queue reports the in-flight rule and arms nothing',
    queue: undefined,
    trigger: (rig) => rig.actions.startOneClickOrder(),
    status: IN_FLIGHT_STATUS,
    armed: undefined,
    commands: [],
  },
  {
    name: 'one-click start with dispatch switched off reports the dispatch gate and arms nothing',
    queue: LOCKED_QUEUE,
    trigger: (rig) => rig.actions.startOneClickOrder(),
    status: DISPATCH_DISABLED_STATUS,
    armed: undefined,
    commands: [],
  },
  {
    name: 'one-click start on an idle open queue arms the next generation and requests the check',
    queue: OPEN_QUEUE,
    trigger: (rig) => rig.actions.startOneClickOrder(),
    status: undefined,
    armed: { generation: 1, side: 'buy' },
    commands: [REQUEST_ORDER_CHECK],
  },
  {
    name: 'one-click submit with an unreported queue reports the in-flight rule and submits nothing',
    queue: undefined,
    trigger: (rig) => rig.actions.submitOneClickOrder('buy'),
    status: IN_FLIGHT_STATUS,
    armed: undefined,
    commands: [],
  },
];

for (const gateCase of GATE_CASES) {
  test(gateCase.name, async () => {
    const rig = mountBrokerActions();
    seedEligibleTicket(rig);
    currentHost().replies[REQUEST_ORDER_CHECK] = () => null;
    act(() => {
      rig.execution.setExecutionQueue(gateCase.queue);
    });

    await settleAction(() => gateCase.trigger(rig), ROUND_TRIP_TICKS);

    expect(rig.stores.broker.getState().submitStatus).toEqual(gateCase.status);
    expect(rig.stores.coordination.oneClickAutoSubmitRef.current).toEqual(gateCase.armed);
    expect(currentHost().calls.map((call) => call.command)).toEqual(gateCase.commands);
  });
}
