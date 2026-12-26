// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { useMemo, type ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import { createBridgeSession, type BridgeSession } from '../src/features/bridge/bridgeSession';
import { createSharedBridgeStores, type BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { ChartWorkspaceScope } from '../src/features/chart/ChartWorkspaceProvider';
import { createChartWorkspace, type ChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { ExecutionProvider } from '../src/features/execution/ExecutionProvider';
import { OrderTicketProvider } from '../src/features/order-ticket/OrderTicketProvider';
import { OrderTicketStoresContext, useOrderTicketActions } from '../src/features/order-ticket/draft/orderTicketContext';
import {
  createOrderTicketStores,
  type OrderTicketDraftStore,
  type OrderTicketStores,
} from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketAction } from '../src/features/order-ticket/submit/useOrderTicketAction';
import type { AccountSnapshot, BridgeStatus, BrokerSymbol, QuoteSnapshot } from '../src/shared/bridge/types';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { accountOf, brokerSymbolOf, connectedStatusOf, marketSnapshotOf, quoteOf } from './helpers/tradingData';

const SYMBOL = 'EURUSD';
const ACCOUNT_LOGIN = '50123456';
const BROKER_SERVER = 'Broker-Demo';

/** The status a bridge reports once it reached the local terminal. */
const CONNECTED: BridgeStatus = connectedStatusOf({
  marketSession: undefined,
  message: 'Connected to the local bridge.',
});

/**
 * The symbol metadata that judges a ticket twice: its lot range refuses volumes the draft may carry, and its
 * stop-distance rule measures a level against the live bid and ask.
 */
const EURUSD: BrokerSymbol = brokerSymbolOf({
  volumeMax: '100.00',
  tickValueProfit: undefined,
  tickValueLoss: undefined,
  tickValueCurrency: undefined,
});

/** The account the bridge published; the ticket needs both its login and its server to check an order. */
const ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: ACCOUNT_LOGIN,
  brokerServer: BROKER_SERVER,
  marginMode: 0,
  currencyDigits: undefined,
});

/** A live quote whose bid sits below the staged stop loss, so a buy's stop is no distance above it at all. */
const LOW_BID_QUOTE: QuoteSnapshot = quoteOf(SYMBOL, '1.08420', '1.08430', {
  last: '1.08425',
  volume: 12,
  volumeReal: '12',
});

/** The draft of a ticket staged on the chart: one market buy, sized by hand in units, no exit yet. */
const STAGED_DRAFT: Partial<OrderTicketDraftStore> = {
  stagedOnChart: true,
  riskSide: 'buy',
  orderKind: 'market',
  entry: '1.08500',
  orderVolume: '0.50',
  unitsMode: 'units',
  slOn: false,
  tpOn: false,
  draftVersion: 1,
};

/** The account with the one field a case publishes: an empty login or an empty server fails the gate. */
function accountWith(fields: Partial<Pick<AccountSnapshot, 'accountLogin' | 'brokerServer'>>): AccountSnapshot {
  return { ...ACCOUNT, ...fields };
}

/** One broken half of the account gate: the bridge published the account without the field the ticket reads. */
const ACCOUNT_GATE_CASES: readonly { name: string; published: AccountSnapshot }[] = [
  { name: 'the account login', published: accountWith({ accountLogin: '' }) },
  { name: 'the broker server', published: accountWith({ brokerServer: '' }) },
];

type TicketAction = ReturnType<typeof useOrderTicketAction>;
type TicketActions = ReturnType<typeof useOrderTicketActions>;

/** How many subscriptions the tallied stores hold right now. */
interface SubscriptionTally {
  readonly active: number;
}

/** A store whose subscribers a test can count. */
interface Subscribable {
  subscribe: (listener: () => void) => () => void;
}

/** Wraps each store's subscribe so every listener taken and released is counted, and nothing else changes. */
function tallySubscriptions(stores: readonly Subscribable[]): SubscriptionTally {
  const counts = { active: 0 };
  for (const store of stores) {
    const subscribe = store.subscribe.bind(store);
    store.subscribe = (listener) => {
      counts.active += 1;
      const unsubscribe = subscribe(listener);
      return () => {
        counts.active -= 1;
        unsubscribe();
      };
    };
  }
  return {
    get active(): number {
      return counts.active;
    },
  };
}

interface ActionRig {
  /** The live subscriptions the ticket stores hold: only the selector store ever takes one. */
  readonly subscriptions: SubscriptionTally;
  /** What the hook returned in the render that committed last. */
  action(): TicketAction;
  /** The provider's own ticket actions, which the hook only forwards. */
  actions(): TicketActions;
  /** How many times the hook's component rendered, so a case sees a re-render it did not need. */
  renders(): number;
  /** Runs one write of the ticket or bridge stores inside act. */
  change(update: (inputs: { stores: OrderTicketStores; bridge: BridgeSessionStores }) => void): void;
  /** Builds a further bridge session over the same chart, for the hook to be re-pointed at. */
  createSession(): BridgeSession;
  /** Re-renders the mounted tree with another bridge session injected above the ticket. */
  swapSession(session: BridgeSession): void;
  /** Leaves the tree, the way the app leaves the ticket. */
  unmount(): void;
}

/** A bridge session over the chart, with shared stores and startup of its own. */
function sessionOn(workspace: ChartWorkspace): BridgeSession {
  return createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup: createBridgeStartup() },
    workspace,
  });
}

/** Hands the hook under test its own ticket stores while the real provider above keeps the app's own. */
function TicketStoresScope({ ticketStores, children }: { ticketStores: OrderTicketStores; children: ReactNode }) {
  const actions = useOrderTicketActions();
  const injection = useMemo(() => ({ stores: ticketStores, actions }), [ticketStores, actions]);
  return <OrderTicketStoresContext value={injection}>{children}</OrderTicketStoresContext>;
}

/** Mounts the hook inside the ticket and bridge the app mounts it in, on a chart workspace of its own. */
function renderActionRig(): ActionRig {
  const workspace = createChartWorkspace();
  const stores = createOrderTicketStores();
  const subscriptions = tallySubscriptions([stores.draft, stores.broker]);
  const sessionHolder = { current: sessionOn(workspace) };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ErrorNotificationsProvider>
      <ChartWorkspaceScope workspace={workspace}>
        <BridgeSessionScope session={sessionHolder.current}>
          <ExecutionProvider>
            <OrderTicketProvider>
              <TicketStoresScope ticketStores={stores}>{children}</TicketStoresScope>
            </OrderTicketProvider>
          </ExecutionProvider>
        </BridgeSessionScope>
      </ChartWorkspaceScope>
    </ErrorNotificationsProvider>
  );
  let renders = 0;
  const hook = renderHook(
    ({ revision }: { revision: number }) => {
      renders += 1;
      return { revision, action: useOrderTicketAction(), actions: useOrderTicketActions() };
    },
    { wrapper, initialProps: { revision: 0 } },
  );
  return {
    subscriptions,
    action: () => hook.result.current.action,
    actions: () => hook.result.current.actions,
    renders: () => renders,
    change: (update) => {
      act(() => {
        update({ stores, bridge: sessionHolder.current.stores });
      });
    },
    createSession: () => sessionOn(workspace),
    swapSession: (session) => {
      sessionHolder.current = session;
      act(() => {
        hook.rerender({ revision: 1 });
      });
    },
    unmount: () => {
      hook.unmount();
    },
  };
}

/** Publishes the symbol and the account a ready ticket reads from the bridge. */
function publishSymbolAndAccount(bridge: BridgeSessionStores, account: AccountSnapshot = ACCOUNT): void {
  bridge.market.setters.setSnapshot(marketSnapshotOf({ complete: false, symbol: SYMBOL, timeframe: undefined }));
  bridge.account.setters.setAccount(account);
}

/** Puts the ready draft on the chart and publishes the account, with the bridge still unconnected. */
function stageTicket(
  rig: ActionRig,
  { account = ACCOUNT, draft = {} }: { account?: AccountSnapshot; draft?: Partial<OrderTicketDraftStore> } = {},
): void {
  rig.change(({ stores, bridge }) => {
    stores.draft.setState({ ...STAGED_DRAFT, ...draft });
    publishSymbolAndAccount(bridge, account);
  });
}

/** Connects the bridge, the last gate the staged ticket waits for. */
function connectBridge(rig: ActionRig): void {
  rig.change(({ bridge }) => {
    bridge.connection.setters.setStatus(CONNECTED);
  });
}

/** A mounted hook over a ticket whose every gate is open. */
function readyRig(): ActionRig {
  const rig = renderActionRig();
  stageTicket(rig);
  connectBridge(rig);
  return rig;
}

/** Store writes that leave every gate the hook reports exactly as it was. */
const QUIET_WRITES: readonly { name: string; apply: (rig: ActionRig) => void }[] = [
  {
    name: 'a broker risk error',
    apply: (rig) => rig.change(({ stores }) => stores.broker.setters.setRiskError('Risk preview failed.')),
  },
  {
    name: 'a draft ticket stage',
    apply: (rig) => rig.change(({ stores }) => stores.draft.setters.setTicketStage('review')),
  },
];

afterEach(cleanup);

test('an untouched ticket offers no check, no loading, no side and nothing submitting', () => {
  const rig = renderActionRig();

  expect(rig.action().canCheckOrder).toBe(false);
  expect(rig.action().orderCheckLoading).toBe(false);
  expect(rig.action().side).toBe('');
  expect(rig.action().submitting).toBe(false);
});

test('the hook forwards the review and one-click actions the provider holds', () => {
  const rig = renderActionRig();

  expect(rig.action().startOrderReview).toBe(rig.actions().startOrderReview);
  expect(rig.action().startOneClickOrder).toBe(rig.actions().startOneClickOrder);
});

test('the staged order becomes checkable once the bridge connects', () => {
  const rig = renderActionRig();
  stageTicket(rig);

  expect(rig.action().canCheckOrder).toBe(false);
  connectBridge(rig);
  expect(rig.action().canCheckOrder).toBe(true);
});

test('the draft side the user picks reaches the hook', () => {
  const rig = readyRig();
  expect(rig.action().side).toBe('buy');

  rig.change(({ stores }) => stores.draft.setters.setRiskSide('sell'));

  expect(rig.action().side).toBe('sell');
});

test('an order check in flight reaches the hook as loading', () => {
  const rig = readyRig();
  expect(rig.action().orderCheckLoading).toBe(false);

  rig.change(({ stores }) => stores.broker.setters.setOrderCheckLoading(true));

  expect(rig.action().orderCheckLoading).toBe(true);
});

test('a submitting side reads as submitting while the broker holds it, and only then', () => {
  const rig = readyRig();
  expect(rig.action().submitting).toBe(false);

  rig.change(({ stores }) => stores.broker.setters.setSubmittingSide('buy'));
  expect(rig.action().submitting).toBe(true);

  rig.change(({ stores }) => stores.broker.setters.setSubmittingSide(undefined));
  expect(rig.action().submitting).toBe(false);
});

for (const accountGate of ACCOUNT_GATE_CASES) {
  test(`without ${accountGate.name} the staged order is not checkable`, () => {
    const rig = renderActionRig();
    stageTicket(rig, { account: accountGate.published });
    connectBridge(rig);

    expect(rig.action().canCheckOrder).toBe(false);
    rig.change(({ bridge }) => bridge.account.setters.setAccount(ACCOUNT));
    expect(rig.action().canCheckOrder).toBe(true);
  });
}

test('symbol metadata that refuses the draft volume closes the check gate', () => {
  // Without metadata the volume rule knows no lot range, so this draft volume passes it.
  const rig = renderActionRig();
  stageTicket(rig, { draft: { orderVolume: '0.005' } });
  connectBridge(rig);
  expect(rig.action().canCheckOrder).toBe(true);

  rig.change(({ bridge }) => bridge.market.setters.setInstrument(EURUSD));

  expect(rig.action().canCheckOrder).toBe(false);
});

test('a live bid under the stop loss closes the check gate of a market buy', () => {
  const rig = renderActionRig();
  stageTicket(rig, { draft: { slOn: true, stopLoss: '1.08450' } });
  connectBridge(rig);
  rig.change(({ bridge }) => bridge.market.setters.setInstrument(EURUSD));
  // Measured from the entry the stop is 50 points away, past the 20-tick margin the symbol demands.
  expect(rig.action().canCheckOrder).toBe(true);

  rig.change(({ bridge }) => bridge.quote.setters.setQuote(LOW_BID_QUOTE));

  expect(rig.action().canCheckOrder).toBe(false);
});

for (const quiet of QUIET_WRITES) {
  test(`${quiet.name} changes no gate, so the hook re-renders nothing`, () => {
    const rig = readyRig();
    const settled = rig.renders();

    quiet.apply(rig);

    expect(rig.renders()).toBe(settled);
    expect(rig.action().canCheckOrder).toBe(true);
  });
}

test('a bridge session swapped in above the ticket brings its own gates to the hook', () => {
  const rig = renderActionRig();
  stageTicket(rig);
  expect(rig.action().canCheckOrder).toBe(false);

  const next = rig.createSession();
  publishSymbolAndAccount(next.stores);
  next.stores.connection.setters.setStatus(CONNECTED);
  rig.swapSession(next);

  expect(rig.action().canCheckOrder).toBe(true);
});

test('unmounting the hook releases the subscriptions it holds on the draft and broker stores', () => {
  const rig = renderActionRig();
  expect(rig.subscriptions.active, 'subscriptions while mounted').toBe(2);

  rig.unmount();

  expect(rig.subscriptions.active, 'subscriptions left after unmount').toBe(0);
});
