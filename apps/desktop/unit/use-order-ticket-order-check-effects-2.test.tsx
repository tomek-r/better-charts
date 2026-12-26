// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import type { SetStateAction } from 'react';
import { afterEach, expect, test } from 'vitest';
import { createOrderTicketStores, type OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import {
  useOrderTicketOrderCheckEffects,
  type OrderTicketOrderCheckEffectsInput,
} from '../src/features/order-ticket/orderCheck/useOrderTicketOrderCheckEffects';
import type { OrderCheckResult, RiskSide } from '../src/shared/bridge/types';
import { orderCheckSettersOf } from './helpers/orderCheckSetters';
import { accountOf, connectedStatusOf, marketSnapshotOf, orderCheckOf, riskPreviewOf } from './helpers/tradingData';

/** The chart the ticket is editing: the sizing sync matches the preview's symbol against it. */
const MARKET = marketSnapshotOf();

const CONNECTED = connectedStatusOf({ marketSession: undefined, tradingEnabled: true });

const ACCOUNT = accountOf({
  accountLogin: '88012345',
  brokerServer: 'Broker-Live',
  balance: '25000.00',
  equity: '25150.00',
  freeMargin: '25150.00',
});

/** The stop loss the user typed, before MT5 normalizes it to the instrument's tick grid. */
const TYPED_STOP_LOSS = '1.08500';
/** The normalized stop loss the broker returned on the preview. */
const NORMALIZED_STOP_LOSS = '1.08520';

/** The preview the sizing runtime returns for the ticket's own draft, symbol and side. */
const RISK_PREVIEW = riskPreviewOf({
  entry: '1.08524',
  stopLoss: NORMALIZED_STOP_LOSS,
  volume: '0.37',
  estimatedReward: '180.00',
  estimatedMargin: '40.00',
  rr: '1.80',
});

/** The check the broker accepted for the armed buy side. */
const ACCEPTED_CHECK = orderCheckOf({
  draftId: 'check-2',
  accountLogin: '88012345',
  brokerServer: 'Broker-Live',
  side: 'buy',
  orderKind: 'market',
  volume: '0.37',
  checkPrice: '1.08512',
  stopLoss: NORMALIZED_STOP_LOSS,
  takeProfit: null,
  balance: '25000.00',
  equity: '25150.00',
  profit: '150.00',
  margin: '0.00',
  freeMargin: '25150.00',
  marginLevel: '0.00',
});

/** The broker's rejection carrying its own comment, which the ticket quotes back trimmed. */
const COMMENTED_REJECTION: OrderCheckResult = {
  ...ACCEPTED_CHECK,
  checkPassed: false,
  retcode: 10016,
  comment: ' Not enough money ',
};

/** The broker's rejection with only whitespace for a comment, so the ticket falls back to the retcode. */
const BARE_REJECTION: OrderCheckResult = { ...ACCEPTED_CHECK, checkPassed: false, retcode: 10019, comment: '   ' };

/** The line a timed-out review left behind; a late accepted check must never talk over it. */
const TIMEOUT_ERROR = 'OrderCheck timed out. Check the MT5 connection and start the review again.';

/** The ports the rig wires to its own stores, so a case names only the draft and broker values it is about. */
type RigPorts =
  | 'oneClickAutoSubmitRef'
  | 'orderCheckGeneration'
  | 'orderCheckPending'
  | 'riskVersion'
  | 'submitOneClickOrder'
  | 'setOrderCheck'
  | 'setOrderCheckError'
  | 'setOrderCheckLoading'
  | 'setSubmitStatus'
  | 'setTicketStage'
  | 'setOrderVolume'
  | 'setStopLoss';

type TicketFields = Omit<OrderTicketOrderCheckEffectsInput, RigPorts>;

/** The ticket of an idle, empty editor: every case starts here and overrides what it is about. */
const TICKET_FIELDS: TicketFields = {
  snapshot: MARKET,
  status: CONNECTED,
  account: ACCOUNT,
  ticketStage: 'edit',
  riskSide: '',
  entry: '',
  stopLoss: '',
  takeProfit: '',
  equityAllocationPercent: '100',
  riskAmount: '',
  orderKind: 'market',
  slOn: false,
  tpOn: false,
  limitPrice: '',
  timeInForce: 'gtc',
  unitsMode: 'units',
  volumeManual: false,
  stagedDragging: false,
  orderCheck: undefined,
  orderCheckError: undefined,
  orderCheckLoading: false,
  riskPreview: undefined,
};

interface EffectsRig {
  readonly stores: OrderTicketStores;
  /** The side of every one-click order the hook sent, oldest first. */
  readonly submittedSides: RiskSide[];
  /** Every stop loss the hook wrote to the draft, oldest first. */
  readonly stopLossWrites: string[];
  /** Re-renders the hook with these ticket fields over the ones the mount carried. */
  rerender(overrides: Partial<TicketFields>): void;
}

function stopLossValue(action: SetStateAction<string>, previous: string): string {
  return typeof action === 'function' ? action(previous) : action;
}

/** Mounts the effects hook on a ticket of its own stores, after `seed` leaves those stores as the case needs. */
function renderEffects(overrides: Partial<TicketFields> = {}, seed?: (stores: OrderTicketStores) => void): EffectsRig {
  const stores = createOrderTicketStores();
  seed?.(stores);
  const submittedSides: RiskSide[] = [];
  const stopLossWrites: string[] = [];
  const fields: TicketFields = { ...TICKET_FIELDS };
  Object.assign(fields, overrides);
  const ticket = (): OrderTicketOrderCheckEffectsInput => ({
    ...fields,
    oneClickAutoSubmitRef: stores.coordination.oneClickAutoSubmitRef,
    orderCheckGeneration: stores.coordination.orderCheckGeneration,
    orderCheckPending: stores.coordination.orderCheckPending,
    riskVersion: stores.coordination.riskVersion,
    submitOneClickOrder: (side) => {
      submittedSides.push(side);
    },
    ...orderCheckSettersOf(stores),
    setStopLoss: (action) => {
      stopLossWrites.push(stopLossValue(action, stores.draft.getState().stopLoss));
      stores.setters.draft.setStopLoss(action);
    },
  });
  const hook = renderHook(
    ({ input }: { input: OrderTicketOrderCheckEffectsInput }) => useOrderTicketOrderCheckEffects(input),
    { initialProps: { input: ticket() } },
  );
  return {
    stores,
    submittedSides,
    stopLossWrites,
    rerender: (next) => {
      Object.assign(fields, next);
      hook.rerender({ input: ticket() });
    },
  };
}

/** Leaves the stores as a ticket mid-review does: a pending request, a check answer and an armed side. */
function seedReview(stores: OrderTicketStores): void {
  stores.draft.setState({ ticketStage: 'review', riskSide: 'buy', stopLoss: TYPED_STOP_LOSS, slOn: true });
  stores.broker.setState({
    orderCheck: ACCEPTED_CHECK,
    orderCheckError: 'OrderCheck failed.',
    orderCheckLoading: true,
    submitStatus: { kind: 'error', text: 'Order not sent.' },
  });
  stores.coordination.orderCheckGeneration.current = 3;
  stores.coordination.orderCheckPending.current = {
    generation: 3,
    draftVersion: 2,
    symbol: 'EURUSD',
    accountLogin: '88012345',
    brokerServer: 'Broker-Live',
  };
  stores.coordination.oneClickAutoSubmitRef.current = { generation: 4, side: 'sell' };
}

/** Leaves the armed one-click side the way an armed buy does, after the mount's own reset ran. */
function armBuySide(stores: OrderTicketStores): void {
  stores.coordination.oneClickAutoSubmitRef.current = { generation: 1, side: 'buy' };
}

/** Leaves the draft sizing the preview was computed for: draft version 2, the buy side and a typed stop loss. */
function seedSizing(stores: OrderTicketStores, stopLoss: string): void {
  stores.coordination.riskVersion.current = 2;
  stores.draft.setState({ riskSide: 'buy', stopLoss, slOn: true });
}

/** The matching preview every sizing-sync case starts from; each case overrides one guard. */
const SYNC_MATCH: Partial<TicketFields> = {
  riskSide: 'buy',
  stopLoss: TYPED_STOP_LOSS,
  slOn: true,
  riskPreview: RISK_PREVIEW,
};

interface SyncCase {
  readonly name: string;
  /** The typed stop loss the ticket holds; the normalized level unless the case typed it. */
  readonly typedStopLoss?: string;
  readonly fields?: Partial<TicketFields>;
  /** The stop losses the sync wrote, oldest first. */
  readonly stopLossWrites: readonly string[];
  /** The volume the ticket holds after the sync. */
  readonly volume: string;
  /** The stop loss the ticket holds after the sync. */
  readonly stopLoss: string;
}

const SYNC_CASES: readonly SyncCase[] = [
  {
    name: 'a preview matching the symbol, side and draft',
    stopLossWrites: [NORMALIZED_STOP_LOSS],
    volume: '0.37',
    stopLoss: NORMALIZED_STOP_LOSS,
  },
  {
    name: 'a preview for another symbol',
    fields: { riskPreview: { ...RISK_PREVIEW, symbol: 'GBPUSD' } },
    stopLossWrites: [],
    volume: '0.37',
    stopLoss: TYPED_STOP_LOSS,
  },
  {
    name: 'a preview for the other side',
    fields: { riskPreview: { ...RISK_PREVIEW, side: 'sell' } },
    stopLossWrites: [],
    volume: '0.37',
    stopLoss: TYPED_STOP_LOSS,
  },
  {
    name: 'a preview whose stop loss is already the typed level',
    typedStopLoss: NORMALIZED_STOP_LOSS,
    stopLossWrites: [],
    volume: '0.37',
    stopLoss: NORMALIZED_STOP_LOSS,
  },
  {
    name: 'a ticket with the stop loss switched off',
    fields: { slOn: false },
    stopLossWrites: [],
    volume: '0.37',
    stopLoss: TYPED_STOP_LOSS,
  },
  {
    name: 'a ticket whose stop loss is being dragged on the chart',
    fields: { stagedDragging: true },
    stopLossWrites: [],
    volume: '0.37',
    stopLoss: TYPED_STOP_LOSS,
  },
  {
    name: 'a ticket whose volume the user typed',
    fields: { volumeManual: true },
    stopLossWrites: [NORMALIZED_STOP_LOSS],
    volume: '1',
    stopLoss: NORMALIZED_STOP_LOSS,
  },
  {
    name: 'a preview of an older draft',
    fields: { riskPreview: { ...RISK_PREVIEW, draftVersion: 1 } },
    stopLossWrites: [],
    volume: '1',
    stopLoss: TYPED_STOP_LOSS,
  },
  {
    name: 'no preview yet',
    fields: { riskPreview: undefined },
    stopLossWrites: [],
    volume: '1',
    stopLoss: TYPED_STOP_LOSS,
  },
];

afterEach(cleanup);

test('the mounted ticket drops the previous review, its arming and the check it was waiting on', () => {
  const rig = renderEffects(
    {
      ticketStage: 'review',
      riskSide: 'buy',
      stopLoss: TYPED_STOP_LOSS,
      slOn: true,
      orderCheck: ACCEPTED_CHECK,
      orderCheckError: 'OrderCheck failed.',
      orderCheckLoading: true,
    },
    seedReview,
  );

  expect(rig.stores.broker.getState().orderCheck).toBeUndefined();
  expect(rig.stores.broker.getState().orderCheckError).toBeUndefined();
  expect(rig.stores.broker.getState().orderCheckLoading).toBe(false);
  expect(rig.stores.broker.getState().submitStatus).toBeUndefined();
  expect(rig.stores.draft.getState().ticketStage).toBe('edit');
  expect(rig.stores.coordination.orderCheckGeneration.current).toBe(4);
  expect(rig.stores.coordination.orderCheckPending.current).toBeUndefined();
  expect(rig.stores.coordination.oneClickAutoSubmitRef.current).toBeUndefined();
  // The accepted check was discarded before the one-click effect ran, so nothing was sent.
  expect(rig.submittedSides).toEqual([]);
});

test('a trading permission change discards the review the open ticket was holding', () => {
  const rig = renderEffects();
  expect(rig.stores.coordination.orderCheckGeneration.current).toBe(1);

  rig.stores.draft.setState({ ticketStage: 'review' });
  rig.stores.broker.setState({ orderCheck: ACCEPTED_CHECK, orderCheckError: 'OrderCheck failed.' });

  rig.rerender({ status: { state: 'connected', tradingEnabled: false } });

  expect(rig.stores.coordination.orderCheckGeneration.current).toBe(2);
  expect(rig.stores.broker.getState().orderCheck).toBeUndefined();
  expect(rig.stores.broker.getState().orderCheckError).toBeUndefined();
  expect(rig.stores.draft.getState().ticketStage).toBe('edit');
});

test('a risk preview landing after the mount mirrors its volume and normalized stop loss', () => {
  const rig = renderEffects({ riskSide: 'buy', stopLoss: TYPED_STOP_LOSS, slOn: true }, (stores) => {
    seedSizing(stores, TYPED_STOP_LOSS);
  });
  expect(rig.stores.draft.getState().orderVolume).toBe('1');
  expect(rig.stores.draft.getState().stopLoss).toBe(TYPED_STOP_LOSS);

  rig.rerender({ riskPreview: RISK_PREVIEW });

  expect(rig.stores.draft.getState().orderVolume).toBe('0.37');
  expect(rig.stores.draft.getState().stopLoss).toBe(NORMALIZED_STOP_LOSS);
  expect(rig.stopLossWrites).toEqual([NORMALIZED_STOP_LOSS]);
});

test('releasing a staged drag applies the stop loss the broker normalized', () => {
  const rig = renderEffects(
    { riskSide: 'buy', stopLoss: TYPED_STOP_LOSS, slOn: true, stagedDragging: true, riskPreview: RISK_PREVIEW },
    (stores) => {
      seedSizing(stores, TYPED_STOP_LOSS);
    },
  );
  // While the drag is live the sizing volume still mirrors, but the stop loss waits for the release.
  expect(rig.stores.draft.getState().orderVolume).toBe('0.37');
  expect(rig.stores.draft.getState().stopLoss).toBe(TYPED_STOP_LOSS);
  expect(rig.stopLossWrites).toEqual([]);

  rig.rerender({ stagedDragging: false });

  expect(rig.stores.draft.getState().stopLoss).toBe(NORMALIZED_STOP_LOSS);
  expect(rig.stopLossWrites).toEqual([NORMALIZED_STOP_LOSS]);
});

for (const scenario of SYNC_CASES) {
  test(`the sizing sync handles ${scenario.name}`, () => {
    const typedStopLoss = scenario.typedStopLoss ?? TYPED_STOP_LOSS;
    const rig = renderEffects({ ...SYNC_MATCH, ...scenario.fields, stopLoss: typedStopLoss }, (stores) => {
      seedSizing(stores, typedStopLoss);
    });

    expect(rig.stopLossWrites).toEqual(scenario.stopLossWrites);
    expect(rig.stores.draft.getState().stopLoss).toBe(scenario.stopLoss);
    expect(rig.stores.draft.getState().orderVolume).toBe(scenario.volume);
  });
}

test('a fresh accepted check sends the armed side once and consumes the arming', () => {
  const rig = renderEffects();
  armBuySide(rig.stores);

  rig.rerender({ orderCheck: ACCEPTED_CHECK });

  expect(rig.submittedSides).toEqual(['buy']);
  expect(rig.stores.coordination.oneClickAutoSubmitRef.current).toBeUndefined();
  expect(rig.stores.broker.getState().orderCheckError).toBeUndefined();

  // A repeated answer of the same check finds no arming left to send.
  rig.rerender({ orderCheck: { ...ACCEPTED_CHECK, checkedAtMs: 2 } });

  expect(rig.submittedSides).toEqual(['buy']);
});

test('a fresh rejected check with a broker comment quotes the trimmed comment and the code', () => {
  const rig = renderEffects();
  armBuySide(rig.stores);

  rig.rerender({ orderCheck: COMMENTED_REJECTION });

  expect(rig.stores.broker.getState().orderCheckError).toBe('Not enough money (code 10016).');
  expect(rig.submittedSides).toEqual([]);
  expect(rig.stores.coordination.oneClickAutoSubmitRef.current).toBeUndefined();
});

test('a fresh rejected check with an empty broker comment quotes the bare retcode', () => {
  const rig = renderEffects();
  armBuySide(rig.stores);

  rig.rerender({ orderCheck: BARE_REJECTION });

  expect(rig.stores.broker.getState().orderCheckError).toBe('OrderCheck failed (retcode 10019).');
  expect(rig.submittedSides).toEqual([]);
  expect(rig.stores.coordination.oneClickAutoSubmitRef.current).toBeUndefined();
});

test('a fresh reply that carries no check leaves the one-click rejection silent', () => {
  const rig = renderEffects({ orderCheck: ACCEPTED_CHECK });
  // The accepted check that arrived with the mount had nothing armed to send.
  expect(rig.submittedSides).toEqual([]);
  armBuySide(rig.stores);

  rig.rerender({ orderCheck: undefined });

  expect(rig.stores.broker.getState().orderCheckError).toBeUndefined();
  expect(rig.submittedSides).toEqual([]);
  expect(rig.stores.coordination.oneClickAutoSubmitRef.current).toBeUndefined();
});

test('an existing check error keeps an accepted check from sending the armed side', () => {
  const rig = renderEffects();
  rig.stores.setters.broker.setOrderCheckError(TIMEOUT_ERROR);
  armBuySide(rig.stores);

  rig.rerender({ orderCheck: ACCEPTED_CHECK, orderCheckError: TIMEOUT_ERROR });

  expect(rig.submittedSides).toEqual([]);
  expect(rig.stores.broker.getState().orderCheckError).toBe(TIMEOUT_ERROR);
  expect(rig.stores.coordination.oneClickAutoSubmitRef.current).toBeUndefined();
});

test('a check still loading holds the arming until the answer lands', () => {
  const rig = renderEffects();
  armBuySide(rig.stores);

  rig.rerender({ orderCheckLoading: true, orderCheck: ACCEPTED_CHECK });

  expect(rig.submittedSides).toEqual([]);
  expect(rig.stores.broker.getState().orderCheckError).toBeUndefined();
  expect(rig.stores.coordination.oneClickAutoSubmitRef.current).toEqual({ generation: 1, side: 'buy' });

  rig.rerender({ orderCheckLoading: false });

  expect(rig.submittedSides).toEqual(['buy']);
  expect(rig.stores.coordination.oneClickAutoSubmitRef.current).toBeUndefined();
});
