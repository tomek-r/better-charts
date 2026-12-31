// @vitest-environment jsdom
import { act, renderHook, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { DispatchStatus } from '../src/features/execution/dispatchStatus';
import { useExecutionRuntime } from '../src/features/execution/ExecutionProvider';
import type { OrderTicketDraftStore } from '../src/features/order-ticket/draft/orderTicketStores';
import {
  useOrderTicketBrokerActions,
  useOrderTicketBrokerNotices,
} from '../src/features/order-ticket/submit/useOrderTicketBrokerActions';
import type { ExecutionQueueView } from '../src/shared/bridge/types';
import { accountOf, connectedStatusOf, orderCheckOf, quoteOf, testSymbolOf } from './helpers/tradingData';
import {
  brokerActionsWrapper,
  createBrokerActionsWorld,
  seedBridgeMarket,
  settleAction,
  type BrokerActionsWorld,
} from './helpers/brokerActionsWorld';
import { installTauriHostPerTest } from './helpers/tauriHostPerTest';

const SYMBOL = 'TEST';

const COMMAND_IN_FLIGHT_TEXT = 'Order not sent — another command is already in flight.';
const DISPATCH_DISABLED_TEXT = 'Order dispatch is disabled. Check trading permissions and reconciliation.';
const MARKET_CLOSED_TEXT = 'Market is closed for this symbol — trading resumes when the session opens.';
const STOP_ENTRY_ERROR = 'stop entry must be below the current ask';
const STOP_ENTRY_NOTICE = 'Stop entry must be below the current ask';

/** The default account; its currency digits are left unset, which this file never reads. */
const ACCOUNT = accountOf({ currencyDigits: undefined });
const INSTRUMENT = testSymbolOf();

const ACCEPTED_CHECK = orderCheckOf({
  draftVersion: 3,
  draftId: 'draft-1',
  symbol: SYMBOL,
  orderKind: 'market',
  volume: '0.10',
  requestedEntry: '100.00',
  checkPrice: '100.00',
  stopLoss: null,
  takeProfit: null,
  timeInForce: 'gtc',
  limitPrice: null,
  margin: '0.00',
  freeMargin: '10000.00',
  marginLevel: '0.00',
  checkedAtMs: 1,
});

const ELIGIBLE_DRAFT: Partial<OrderTicketDraftStore> = {
  draftVersion: 3,
  riskSide: 'buy',
  entry: '100',
  stopLoss: '',
  takeProfit: '',
  slOn: false,
  tpOn: false,
  orderKind: 'market',
  limitPrice: '',
  timeInForce: 'gtc',
  unitsMode: 'units',
  equityAllocationPercent: '100',
  orderVolume: '0.10',
  stagedOnChart: true,
};

const CONNECTED_STATUS = connectedStatusOf({
  marketSession: { symbol: SYMBOL, isOpen: true, tradeMode: 4, serverTimeMs: 1 },
});

const CLOSED_STATUS = connectedStatusOf({
  marketSession: { symbol: SYMBOL, isOpen: false, tradeMode: 4, serverTimeMs: 1 },
});

const IDLE_QUEUE: ExecutionQueueView = { pending: 0, inFlight: null, dispatchEnabled: true };

const EXISTING_STATUS: DispatchStatus = { kind: 'error', text: 'Existing failure.' };
const IN_FLIGHT_STATUS: DispatchStatus = { kind: 'error', text: COMMAND_IN_FLIGHT_TEXT };
const DISPATCH_DISABLED_STATUS: DispatchStatus = { kind: 'error', text: DISPATCH_DISABLED_TEXT };

const QUOTE = quoteOf(SYMBOL, '100.40', '100.50', { timeMs: 1, last: '100.45', volume: 10 });

const SUBMIT_PAYLOAD = {
  draftId: 'draft-1',
  accountLogin: ACCOUNT.accountLogin,
  brokerServer: ACCOUNT.brokerServer,
  symbol: SYMBOL,
  side: 'buy',
  orderKind: 'market',
  volume: '0.10',
  entry: '100',
  stopLoss: null,
  takeProfit: null,
  timeInForce: 'gtc',
  limitPrice: null,
};

/** The host every case runs against; the blocked-click cases assert it sent nothing. */
const currentHost = installTauriHostPerTest(() => ({ request_order_check: () => null, submit_order: () => null }));

function seedEligibleTicket(world: BrokerActionsWorld): void {
  seedBridgeMarket(world.session.stores, CONNECTED_STATUS, ACCOUNT, INSTRUMENT);
  world.stores.draft.setState(ELIGIBLE_DRAFT);
  world.stores.broker.setState({ orderCheck: ACCEPTED_CHECK });
}

type TicketActionsRig = {
  readonly world: BrokerActionsWorld;
  readonly actions: ReturnType<typeof useOrderTicketBrokerActions>;
  readonly setExecutionQueue: (queue: ExecutionQueueView | undefined) => void;
};

function renderTicketActions(prepare: (world: BrokerActionsWorld) => void = () => undefined): TicketActionsRig {
  const world = createBrokerActionsWorld();
  seedEligibleTicket(world);
  prepare(world);
  const hook = renderHook(
    () => ({
      actions: useOrderTicketBrokerActions(world.session.stores, world.stores, world.resetTicketToDefaults),
      execution: useExecutionRuntime(),
    }),
    { wrapper: brokerActionsWrapper(world, { withNotices: true }) },
  );
  return {
    world,
    actions: hook.result.current.actions,
    setExecutionQueue: (queue: ExecutionQueueView | undefined): void => {
      act(() => {
        hook.result.current.execution.setExecutionQueue(queue);
      });
    },
  };
}

function renderNotices(prepare: (world: BrokerActionsWorld) => void = () => undefined): void {
  const world = createBrokerActionsWorld();
  seedEligibleTicket(world);
  prepare(world);
  renderHook(() => useOrderTicketBrokerNotices(world.stores), {
    wrapper: brokerActionsWrapper(world, { withNotices: true }),
  });
}

/** Mounts the ticket holding the existing status, then applies the blocked state the case names. */
function renderBlockedTicket(blocked: { readonly prepare: (world: BrokerActionsWorld) => void }): TicketActionsRig {
  return renderTicketActions((world) => {
    world.stores.broker.setState({ submitStatus: EXISTING_STATUS });
    blocked.prepare(world);
  });
}

/** A blocked click leaves the existing status in place and sends no command. */
function expectBlockedClickUntouched(rig: TicketActionsRig): void {
  expect(rig.world.stores.broker.getState().submitStatus).toEqual(EXISTING_STATUS);
  expect(currentHost().calls).toEqual([]);
}

/** An accepted click cleared the old submit status and sent exactly one request for the order check. */
function expectOrderCheckRequestedWithStatusCleared(rig: TicketActionsRig): void {
  expect(rig.world.stores.broker.getState().submitStatus).toBeUndefined();
  expect(currentHost().calls.map((call) => call.command)).toEqual(['request_order_check']);
}

const CHECK_BLOCKED_CASES: readonly { name: string; prepare: (world: BrokerActionsWorld) => void }[] = [
  {
    name: 'the ticket cannot be checked',
    prepare: (world) => {
      world.stores.draft.setState({ stagedOnChart: false });
    },
  },
  {
    name: 'a check is already loading',
    prepare: (world) => {
      world.stores.broker.setState({ orderCheckLoading: true });
    },
  },
];

const ONE_CLICK_BLOCKED_CASES = [
  ...CHECK_BLOCKED_CASES,
  {
    name: 'a submit is already running',
    prepare: (world: BrokerActionsWorld) => {
      world.stores.broker.setState({ submittingSide: 'buy' });
    },
  },
];

const ONE_CLICK_REJECTION_CASES: readonly {
  name: string;
  queue: ExecutionQueueView;
  expected: DispatchStatus;
}[] = [
  {
    name: 'another command is in flight',
    queue: { pending: 0, inFlight: 'command-1', dispatchEnabled: true },
    expected: IN_FLIGHT_STATUS,
  },
  {
    name: 'dispatch is disabled',
    queue: { pending: 0, inFlight: null, dispatchEnabled: false },
    expected: DISPATCH_DISABLED_STATUS,
  },
];

const SUBMIT_BLOCKED_CASES: readonly {
  name: string;
  prepare: (world: BrokerActionsWorld) => void;
  text: string;
}[] = [
  {
    name: 'the market is closed',
    prepare: (world) => {
      world.session.stores.connection.setState({ status: CLOSED_STATUS });
    },
    text: MARKET_CLOSED_TEXT,
  },
  {
    name: 'a required risk preview is stale',
    prepare: (world) => {
      world.stores.draft.setState({
        slOn: true,
        stopLoss: '99',
        unitsMode: 'money',
        equityAllocationPercent: '25',
      });
      world.stores.broker.setState({ orderCheck: { ...ACCEPTED_CHECK, stopLoss: '99' } });
    },
    text: '',
  },
];

const STOP_LOSS_SUPPRESSED_CASES: readonly { name: string; message: string }[] = [
  { name: 'the bare preflight reason', message: 'stop_loss too close: distance 5 pts' },
  {
    name: 'the request-failed preflight reason',
    message: 'OrderCheck could not be requested: stop_loss too close: distance 5 pts',
  },
];

const PASSED_STOP_CASES: readonly { name: string; entry: string; notice: string | undefined }[] = [
  { name: 'the quote is beyond the stop entry', entry: '100', notice: undefined },
  { name: 'the quote is short of the stop entry', entry: '101', notice: STOP_ENTRY_NOTICE },
];

for (const blocked of CHECK_BLOCKED_CASES) {
  test(`startOrderReview ignores the request when ${blocked.name}`, async () => {
    const rig = renderBlockedTicket(blocked);
    await settleAction(() => rig.actions.startOrderReview());

    expect(rig.world.stores.draft.getState().ticketStage).toBe('edit');
    expectBlockedClickUntouched(rig);
  });
}

test('startOrderReview clears the old status, opens review and requests the check', async () => {
  const rig = renderTicketActions((world) => {
    world.stores.broker.setState({ submitStatus: EXISTING_STATUS });
  });
  await settleAction(() => rig.actions.startOrderReview());

  expect(rig.world.stores.draft.getState().ticketStage).toBe('review');
  expectOrderCheckRequestedWithStatusCleared(rig);
});

for (const blocked of ONE_CLICK_BLOCKED_CASES) {
  test(`startOneClickOrder ignores the click when ${blocked.name}`, async () => {
    const rig = renderBlockedTicket(blocked);
    rig.setExecutionQueue(IDLE_QUEUE);

    await settleAction(() => rig.actions.startOneClickOrder());

    expect(rig.world.stores.coordination.oneClickAutoSubmitRef.current).toBeUndefined();
    expectBlockedClickUntouched(rig);
  });
}

test('startOneClickOrder arms the next check, clears the status and requests it', async () => {
  const rig = renderTicketActions((world) => {
    world.stores.broker.setState({ submitStatus: EXISTING_STATUS });
    world.stores.coordination.orderCheckGeneration.current = 2;
  });
  rig.setExecutionQueue(IDLE_QUEUE);

  await settleAction(() => rig.actions.startOneClickOrder());

  expect(rig.world.stores.coordination.oneClickAutoSubmitRef.current).toEqual({
    generation: 3,
    side: 'buy',
  });
  expectOrderCheckRequestedWithStatusCleared(rig);
});

for (const rejection of ONE_CLICK_REJECTION_CASES) {
  test(`startOneClickOrder reports why it sent nothing when ${rejection.name}`, async () => {
    const rig = renderTicketActions((world) => {
      world.stores.broker.setState({ submitStatus: EXISTING_STATUS });
    });
    rig.setExecutionQueue(rejection.queue);
    await settleAction(() => rig.actions.startOneClickOrder());

    expect(rig.world.stores.broker.getState().submitStatus).toEqual(rejection.expected);
    expect(rig.world.stores.coordination.oneClickAutoSubmitRef.current).toBeUndefined();
    expect(currentHost().calls).toEqual([]);
  });
}

test('submitOneClickOrder reports a command already in flight and sends nothing', async () => {
  const rig = renderTicketActions();
  rig.setExecutionQueue({ pending: 1, inFlight: null, dispatchEnabled: true });

  await settleAction(() => rig.actions.submitOneClickOrder('buy'));

  expect(rig.world.stores.broker.getState().submitStatus).toEqual(IN_FLIGHT_STATUS);
  expect(rig.world.stores.broker.getState().submittingSide).toBeUndefined();
  expect(rig.world.resetTicketToDefaults).not.toHaveBeenCalled();
  expect(currentHost().calls).toEqual([]);
});

for (const blocked of SUBMIT_BLOCKED_CASES) {
  test(`submitOneClickOrder reports the blocked ticket when ${blocked.name}`, async () => {
    const rig = renderTicketActions(blocked.prepare);
    rig.setExecutionQueue(IDLE_QUEUE);

    await settleAction(() => rig.actions.submitOneClickOrder('buy'));

    expect(rig.world.stores.broker.getState().submitStatus).toEqual({
      kind: 'error',
      text: blocked.text,
    });
    expect(rig.world.stores.broker.getState().submittingSide).toBeUndefined();
    expect(currentHost().calls).toEqual([]);
  });
}

test('submitOneClickOrder submits the accepted check and resets the ticket on success', async () => {
  const rig = renderTicketActions();
  rig.setExecutionQueue(IDLE_QUEUE);

  await settleAction(() => rig.actions.submitOneClickOrder('buy'));

  expect(currentHost().calls).toEqual([{ command: 'submit_order', payload: SUBMIT_PAYLOAD }]);
  expect(rig.world.stores.draft.getState().stagedOnChart).toBe(false);
  expect(rig.world.stores.coordination.submitSwapPendingRef.current).toBe(true);
  expect(rig.world.stores.broker.getState().submittingSide).toBeUndefined();
  expect(rig.world.resetTicketToDefaults).toHaveBeenCalledTimes(1);
});

test('the broker actions hook returns all five actions', () => {
  const rig = renderTicketActions();
  expect(Object.keys(rig.actions).sort()).toEqual([
    'requestOrderCheck',
    'startOneClickOrder',
    'startOrderReview',
    'submitOneClickOrder',
    'submitOrder',
  ]);
  for (const action of Object.values(rig.actions)) {
    expect(typeof action).toBe('function');
  }
});

test('the broker notices render a risk failure with no submit status yet', () => {
  renderNotices((world) => {
    world.stores.broker.setState({ riskError: 'Risk preview failed.' });
  });
  expect(screen.getByText('Risk preview failed.')).toBeTruthy();
  expect(screen.queryAllByRole('alert')).toHaveLength(1);
});

test('the broker notices show the risk, check and submit texts', () => {
  renderNotices((world) => {
    world.stores.broker.setState({
      riskError: 'Risk preview failed.',
      orderCheckError: 'OrderCheck was rejected.',
      submitStatus: { kind: 'error', text: 'Order not sent.' },
    });
  });
  expect(screen.getByText('Risk preview failed.')).toBeTruthy();
  expect(screen.getByText('OrderCheck was rejected.')).toBeTruthy();
  expect(screen.getByText('Order not sent.')).toBeTruthy();
  expect(screen.queryAllByRole('alert')).toHaveLength(3);
});

for (const suppressed of STOP_LOSS_SUPPRESSED_CASES) {
  test(`a risk error with ${suppressed.name} raises no notice`, () => {
    renderNotices((world) => {
      world.stores.broker.setState({ riskError: suppressed.message });
    });
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
  });
}

test('a risk error that only resembles the preflight wording still raises a notice', () => {
  renderNotices((world) => {
    world.stores.broker.setState({ riskError: 'stop_loss too close' });
  });
  expect(screen.getByText('Stop_loss too close')).toBeTruthy();
});

for (const passed of PASSED_STOP_CASES) {
  test(`a stop check rejection follows the live entry when ${passed.name}`, () => {
    renderNotices((world) => {
      world.stores.draft.setState({ orderKind: 'stop', entry: passed.entry });
      world.stores.broker.setState({ orderCheckError: STOP_ENTRY_ERROR });
      world.session.stores.quote.setState({ quote: QUOTE });
    });
    if (passed.notice === undefined) {
      expect(screen.queryAllByRole('alert')).toHaveLength(0);
    } else {
      expect(screen.getByText(passed.notice)).toBeTruthy();
    }
  });
}
