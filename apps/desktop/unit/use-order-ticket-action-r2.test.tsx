// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import {
  OrderTicketStoresContext,
  useOrderTicketActions,
  useOrderTicketStores,
  type TicketActions,
} from '../src/features/order-ticket/draft/orderTicketContext';
import type { OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketAction } from '../src/features/order-ticket/submit/useOrderTicketAction';
import type { AccountSnapshot, BrokerSymbol, RiskSide } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { createTicketTree } from './helpers/ticketTree';
import { accountOf, connectedStatusOf, marketSnapshotOf, testSymbolOf } from './helpers/tradingData';

/** The props a ticket button takes from the hook. */
type TicketAction = ReturnType<typeof useOrderTicketAction>;

/** The four snapshot values the hook hands out beside its two actions. */
type ActionSnapshot = {
  canCheckOrder: boolean;
  orderCheckLoading: boolean;
  side: RiskSide;
  submitting: boolean;
};

/** The symbol the ticket's chart shows. */
const CHART_SYMBOL = 'TEST';

/** The broker symbol the chart holds: two digits in 0.01 steps, one contract per lot. */
const TICKET_INSTRUMENT: BrokerSymbol = testSymbolOf();

/** The account the bridge publishes, so the ticket's account gate is satisfied. */
const TICKET_ACCOUNT: AccountSnapshot = accountOf({ currencyDigits: undefined });

/** The host the mounted ticket runs against; the action hook must never talk to it. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  host.restore();
});

interface ActionRig {
  /** The ticket stores the mounted provider created. */
  readonly stores: OrderTicketStores;
  /** The ticket actions the provider hands the ticket components. */
  readonly actions: TicketActions;
  /** The bridge stores the chart's session holds. */
  readonly bridge: BridgeSessionStores;
  /** The session a server render reads the ticket in. */
  readonly session: BridgeSession;
  /** The ticket context the mounted provider injected: its own stores and actions. */
  readonly injection: { stores: OrderTicketStores; actions: TicketActions };
  /** The props the hook returned in the render that committed last. */
  action(): TicketAction;
  unmount(): void;
}

/** Mounts the hook inside the ticket and bridge providers the app mounts it in. */
function mountAction(): ActionRig {
  const tree = createTicketTree();
  const hook = renderHook(
    () => ({
      action: useOrderTicketAction(),
      stores: useOrderTicketStores(),
      actions: useOrderTicketActions(),
    }),
    { wrapper: tree.Providers },
  );
  const injection = { stores: hook.result.current.stores, actions: hook.result.current.actions };
  return {
    stores: injection.stores,
    actions: injection.actions,
    bridge: tree.session.stores,
    session: tree.session,
    injection,
    action: () => hook.result.current.action,
    unmount: () => hook.unmount(),
  };
}

/** Makes the ticket checkable: a staged market buy on a connected bridge with an account and a volume. */
function stageEligibleTicket(rig: Pick<ActionRig, 'stores' | 'bridge'>): void {
  rig.stores.draft.setState({ stagedOnChart: true, riskSide: 'buy', entry: '100', orderVolume: '0.10' });
  rig.bridge.market.setState({
    snapshot: marketSnapshotOf({ symbol: CHART_SYMBOL, complete: false, timeframe: undefined }),
    instrument: TICKET_INSTRUMENT,
  });
  rig.bridge.connection.setState({
    status: connectedStatusOf({
      marketSession: { symbol: CHART_SYMBOL, isOpen: true, tradeMode: 4, serverTimeMs: 1 },
    }),
  });
  rig.bridge.account.setState({ account: TICKET_ACCOUNT });
}

/** The mounted ticket of an order the gate lets through, already staged. */
function mountEligibleAction(): ActionRig {
  const rig = mountAction();
  act(() => stageEligibleTicket(rig));
  return rig;
}

/** The four values the hook hands the ticket buttons, apart from its two actions. */
function snapshotOf(action: TicketAction): ActionSnapshot {
  return {
    canCheckOrder: action.canCheckOrder,
    orderCheckLoading: action.orderCheckLoading,
    side: action.side,
    submitting: action.submitting,
  };
}

function expectSnapshot(rig: ActionRig, expected: ActionSnapshot): void {
  expect(snapshotOf(rig.action())).toEqual(expected);
}

/** Reports the hook's four snapshot values as attributes, so a server render can be read back. */
function ActionProbe() {
  const action = useOrderTicketAction();
  return (
    <p
      data-can-check={String(action.canCheckOrder)}
      data-check-loading={String(action.orderCheckLoading)}
      data-side={String(action.side)}
      data-submitting={String(action.submitting)}
    />
  );
}

interface GateCase {
  /** What the case does to the already eligible ticket. */
  readonly name: string;
  readonly change: (rig: ActionRig) => void;
  /** What the gate reads after the change: `true` only while every check still holds. */
  readonly canCheckOrder: boolean;
}

/** One change to an eligible ticket: the gate stays open only when the change leaves every check intact. */
const GATE_CASES: readonly GateCase[] = [
  { name: 'nothing changes', change: () => undefined, canCheckOrder: true },
  {
    name: 'the staged order is dropped',
    change: ({ stores }) => stores.draft.setState({ stagedOnChart: false }),
    canCheckOrder: false,
  },
  {
    name: 'the bridge drops the connection',
    change: ({ bridge }) =>
      bridge.connection.setState({ status: { state: 'disconnected', message: 'Bridge stopped.' } }),
    canCheckOrder: false,
  },
  {
    name: 'the chart loses its symbol',
    change: ({ bridge }) =>
      bridge.market.setState({
        snapshot: marketSnapshotOf({ complete: false, symbol: undefined, timeframe: undefined }),
      }),
    canCheckOrder: false,
  },
  {
    name: 'the account signs out',
    change: ({ bridge }) => bridge.account.setState({ account: undefined }),
    canCheckOrder: false,
  },
  {
    name: 'the volume sits under the instrument minimum',
    change: ({ stores }) => stores.draft.setState({ orderVolume: '0.001' }),
    canCheckOrder: false,
  },
  {
    name: 'the stop loss is switched on without a price',
    change: ({ stores }) => stores.draft.setState({ slOn: true }),
    canCheckOrder: false,
  },
  {
    name: 'the entry is cleared',
    change: ({ stores }) => stores.draft.setState({ entry: '' }),
    canCheckOrder: false,
  },
];

test('a new ticket cannot be checked and reports no side, loading or submit', () => {
  const rig = mountAction();

  expectSnapshot(rig, { canCheckOrder: false, orderCheckLoading: false, side: '', submitting: false });
  expect(host.calls).toEqual([]);
});

test('the hook reports a staged market buy as checkable on the buy side', () => {
  const rig = mountEligibleAction();

  expectSnapshot(rig, { canCheckOrder: true, orderCheckLoading: false, side: 'buy', submitting: false });
});

test('orderCheckLoading and side follow the broker and draft stores', () => {
  const rig = mountEligibleAction();

  act(() => rig.stores.broker.setState({ orderCheckLoading: true }));
  act(() => rig.stores.draft.setState({ riskSide: 'sell' }));
  expectSnapshot(rig, { canCheckOrder: true, orderCheckLoading: true, side: 'sell', submitting: false });

  act(() => rig.stores.broker.setState({ orderCheckLoading: false }));
  act(() => rig.stores.draft.setState({ riskSide: '' }));
  expectSnapshot(rig, { canCheckOrder: true, orderCheckLoading: false, side: '', submitting: false });
});

test('submitting is true for either side being submitted and false once none is', () => {
  const rig = mountEligibleAction();

  act(() => rig.stores.broker.setState({ submittingSide: 'buy' }));
  expect(snapshotOf(rig.action()).submitting).toBe(true);

  act(() => rig.stores.broker.setState({ submittingSide: 'sell' }));
  expect(snapshotOf(rig.action()).submitting).toBe(true);

  act(() => rig.stores.broker.setState({ submittingSide: undefined }));
  expect(snapshotOf(rig.action()).submitting).toBe(false);
});

for (const gateCase of GATE_CASES) {
  test(`canCheckOrder is ${gateCase.canCheckOrder} when ${gateCase.name}`, () => {
    const rig = mountEligibleAction();

    act(() => gateCase.change(rig));

    expect(snapshotOf(rig.action()).canCheckOrder).toBe(gateCase.canCheckOrder);
  });
}

test('the hook hands out the ticket actions beside the snapshot and nothing else', () => {
  const rig = mountEligibleAction();

  expect(rig.action().startOrderReview).toBe(rig.actions.startOrderReview);
  expect(rig.action().startOneClickOrder).toBe(rig.actions.startOneClickOrder);
  expect(Object.keys(rig.action()).sort()).toEqual([
    'canCheckOrder',
    'orderCheckLoading',
    'side',
    'startOneClickOrder',
    'startOrderReview',
    'submitting',
  ]);
});

test('a store change that leaves the snapshot alone hands back the same props', () => {
  const rig = mountEligibleAction();
  const first = rig.action();

  act(() => rig.stores.broker.setState({ riskError: 'Risk preview failed.' }));
  expect(rig.action()).toBe(first);

  act(() => rig.bridge.market.setState({ chartError: 'History unavailable.' }));
  expect(rig.action()).toBe(first);

  act(() => rig.stores.broker.setState({ orderCheckLoading: true }));
  expect(rig.action()).not.toBe(first);
});

test('the hook stops reading the ticket stores once it unmounts', () => {
  const rig = mountEligibleAction();
  const readDraft = vi.spyOn(rig.stores.draft, 'getState');
  act(() => rig.stores.draft.setState({ entry: '101' }));
  expect(readDraft).toHaveBeenCalled();

  readDraft.mockClear();
  rig.unmount();
  act(() => rig.stores.draft.setState({ entry: '102' }));
  expect(readDraft).not.toHaveBeenCalled();
});

test('a server render reports the initial snapshot rather than the live one', () => {
  const rig = mountEligibleAction();
  expect(snapshotOf(rig.action()).canCheckOrder).toBe(true);

  const html = renderToString(
    <BridgeSessionScope session={rig.session}>
      <OrderTicketStoresContext value={rig.injection}>
        <ActionProbe />
      </OrderTicketStoresContext>
    </BridgeSessionScope>,
  );

  expect(html).toContain(
    '<p data-can-check="false" data-check-loading="false" data-side="" data-submitting="false"></p>',
  );
});
