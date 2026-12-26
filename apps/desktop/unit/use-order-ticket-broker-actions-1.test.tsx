// @vitest-environment jsdom
import { expect, test } from 'vitest';
import type { DispatchStatus } from '../src/features/execution/dispatchStatus';
import type { useExecutionActions } from '../src/features/execution/ExecutionProvider';
import type { OrderTicketDraftStore } from '../src/features/order-ticket/draft/orderTicketStores';
import type { useOrderTicketBrokerActions } from '../src/features/order-ticket/submit/useOrderTicketBrokerActions';
import type { ExecutionQueueView } from '../src/shared/bridge/types';
import { accountOf, connectedStatusOf, testSymbolOf } from './helpers/tradingData';
import {
  createBrokerActionsWorld,
  renderBrokerActionsHook,
  seedBridgeMarket,
  settleAction,
  type BrokerActionsWorld,
} from './helpers/brokerActionsWorld';
import { installTauriHostPerTest } from './helpers/tauriHostPerTest';

const SYMBOL = 'TEST';
const ACCOUNT_LOGIN = '50123456';
const BROKER_SERVER = 'Broker-Demo';
const REQUEST_ORDER_CHECK = 'request_order_check';

const ACCOUNT = accountOf({ accountLogin: ACCOUNT_LOGIN, brokerServer: BROKER_SERVER, currencyDigits: undefined });
const INSTRUMENT = testSymbolOf();

/** A ticket eligible to be checked: staged, priced, and sized in the symbol's own volume units. */
const ELIGIBLE_DRAFT: Partial<OrderTicketDraftStore> = {
  riskSide: 'buy',
  entry: '100',
  orderKind: 'market',
  limitPrice: '',
  timeInForce: 'gtc',
  unitsMode: 'units',
  orderVolume: '0.10',
  slOn: false,
  tpOn: false,
  stagedOnChart: true,
};

/** The bridge is connected and reports no market session until its first heartbeat. */
const NO_SESSION_STATUS = connectedStatusOf({ marketSession: undefined });

const IDLE_QUEUE: ExecutionQueueView = { pending: 0, inFlight: null, dispatchEnabled: true };

const IN_FLIGHT_STATUS: DispatchStatus = {
  kind: 'error',
  text: 'Order not sent — another command is already in flight.',
};

type TicketRig = {
  readonly world: BrokerActionsWorld;
  readonly actions: ReturnType<typeof useOrderTicketBrokerActions>;
  readonly execution: ReturnType<typeof useExecutionActions>;
};

/** How many microtasks the simulated host's round trip takes before a sent command is recorded. */
const HOST_TICKS = 6;

const currentHost = installTauriHostPerTest(() => ({ request_order_check: () => null, close_position: () => null }));

function seedEligibleTicket(world: BrokerActionsWorld): void {
  seedBridgeMarket(world.session.stores, NO_SESSION_STATUS, ACCOUNT, INSTRUMENT);
  world.stores.draft.setState(ELIGIBLE_DRAFT);
}

function renderTicketActions(prepare: (world: BrokerActionsWorld) => void = () => undefined): TicketRig {
  const world = createBrokerActionsWorld();
  seedEligibleTicket(world);
  prepare(world);
  const hook = renderBrokerActionsHook(world);
  return { world, actions: hook.result.current.actions, execution: hook.result.current.execution };
}

/** Runs the action and lets the microtasks of its command land, so the host records every call. */
function settle(run: () => unknown): Promise<void> {
  return settleAction(run, HOST_TICKS);
}

type QueueCase = {
  readonly title: string;
  readonly queue: ExecutionQueueView | undefined;
  readonly holdClose: boolean;
  readonly arms: boolean;
};

const QUEUE_CASES: readonly QueueCase[] = [
  { title: 'startOneClickOrder arms the check on an idle queue', queue: IDLE_QUEUE, holdClose: false, arms: true },
  { title: 'startOneClickOrder refuses an unreported queue', queue: undefined, holdClose: false, arms: false },
  { title: 'startOneClickOrder refuses a held close target', queue: IDLE_QUEUE, holdClose: true, arms: false },
];

for (const queueCase of QUEUE_CASES) {
  test(queueCase.title, async () => {
    const rig = renderTicketActions((world) => {
      world.stores.coordination.orderCheckGeneration.current = 2;
    });

    await settle(() => {
      rig.execution.setExecutionQueue(queueCase.queue);
      if (queueCase.holdClose) {
        // The close is still awaiting its reply while the one-click runs in the same tick.
        void rig.execution.requestClosePosition('portfolio', '1001');
      }
      return rig.actions.startOneClickOrder();
    });

    const expectedStatus = queueCase.arms ? undefined : IN_FLIGHT_STATUS;
    const expectedArmed = queueCase.arms ? { generation: 3, side: 'buy' } : undefined;
    const commands = currentHost().calls.map((call) => call.command);
    expect(rig.world.stores.broker.getState().submitStatus).toEqual(expectedStatus);
    expect(rig.world.stores.coordination.oneClickAutoSubmitRef.current).toEqual(expectedArmed);
    expect(rig.world.stores.coordination.orderCheckGeneration.current).toBe(queueCase.arms ? 3 : 2);
    if (queueCase.arms) {
      expect(commands).toEqual([REQUEST_ORDER_CHECK]);
    } else {
      expect(commands).not.toContain(REQUEST_ORDER_CHECK);
    }
  });
}

test('requestOrderCheck sends the ticket while the bridge reports no market session', async () => {
  const rig = renderTicketActions((world) => {
    world.stores.coordination.riskVersion.current = 7;
  });

  await settle(() => rig.actions.requestOrderCheck());

  const pending = rig.world.stores.coordination.orderCheckPending.current;
  expect(currentHost().calls.map((call) => call.command)).toEqual([REQUEST_ORDER_CHECK]);
  expect(currentHost().calls[0].payload).toEqual({
    accountLogin: ACCOUNT_LOGIN,
    brokerServer: BROKER_SERVER,
    symbol: SYMBOL,
    side: 'buy',
    orderKind: 'market',
    volume: '0.10',
    entry: '100',
    stopLoss: null,
    takeProfit: null,
    timeInForce: 'gtc',
    limitPrice: null,
    draftVersion: 7,
  });
  expect(pending).toEqual({
    generation: 1,
    draftVersion: 7,
    symbol: SYMBOL,
    accountLogin: ACCOUNT_LOGIN,
    brokerServer: BROKER_SERVER,
  });
  expect(rig.world.stores.coordination.orderCheckGeneration.current).toBe(1);
  expect(rig.world.stores.broker.getState().orderCheckLoading).toBe(true);
});

test('requestOrderCheck sends nothing while the ticket cannot be checked', async () => {
  const rig = renderTicketActions((world) => {
    world.stores.draft.setState({ stagedOnChart: false });
  });

  await settle(() => rig.actions.requestOrderCheck());

  expect(currentHost().calls).toEqual([]);
  expect(rig.world.stores.broker.getState().orderCheckLoading).toBe(false);
  expect(rig.world.stores.coordination.orderCheckPending.current).toBeUndefined();
  expect(rig.world.stores.coordination.orderCheckGeneration.current).toBe(0);
});
