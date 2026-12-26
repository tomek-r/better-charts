// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { expect, test } from 'vitest';
import {
  useOrderTicketActions,
  useOrderTicketStores,
  type TicketActions,
} from '../src/features/order-ticket/draft/orderTicketContext';
import type { OrderTicketInputs } from '../src/features/order-ticket/draft/orderTicketInputs';
import type {
  OrderTicketBrokerStore,
  OrderTicketDraftGeometry,
  OrderTicketDraftStore,
  OrderTicketStores,
} from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketCheckRuntime } from '../src/features/order-ticket/orderCheck/useOrderTicketCheckRuntime';
import type {
  AccountSnapshot,
  BridgeStatus,
  MarketSnapshot,
  OrderCheckResult,
  RiskPreview,
} from '../src/shared/bridge/types';
import { TicketAppProviders } from './helpers/ticketAppProviders';
import { installTauriHostPerTest } from './helpers/tauriHostPerTest';
import {
  accountOf,
  connectedStatusOf,
  filledDraftOf,
  marketSnapshotOf,
  orderCheckOf,
  riskPreviewOf,
} from './helpers/tradingData';

/** The inputs the runtime is handed: the chart's market snapshot, the bridge status and the session's account. */
type CheckRuntimeInputs = Pick<OrderTicketInputs, 'snapshot' | 'status' | 'account'>;

/**
 * What one call of the runtime hands the order-check effects: the inputs, the slices and the store handles, plus
 * the staged flag the shared draft geometry selector spreads onto the ticket beside them.
 */
type CheckRuntimeTicket = ReturnType<typeof useOrderTicketCheckRuntime> &
  Pick<OrderTicketDraftGeometry, 'stagedOnChart'>;

/** The status of the connected session the ticket is armed against. */
const STATUS: BridgeStatus = connectedStatusOf({
  marketSession: undefined,
  tradingEnabled: true,
  protocolVersion: '1.4.0',
});

/** The market snapshot of the open EURUSD chart the ticket prices from. */
const SNAPSHOT: MarketSnapshot = marketSnapshotOf({ timeframe: 'M15' });

/** The account the ticket's bridge session belongs to. */
const ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  equity: '10125.50',
  margin: '360.00',
  freeMargin: '9765.50',
  marginLevel: '2812.64',
  currencyDigits: undefined,
});

/** The order check the broker accepted for the ticket the runtime reads. */
const ACCEPTED_CHECK: OrderCheckResult = orderCheckOf({
  draftVersion: 4,
  draftId: 'draft-4',
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  side: 'sell',
  volume: '0.35',
  requestedEntry: '1.09150',
  checkPrice: '1.09120',
  stopLoss: '1.09500',
  takeProfit: '1.08400',
  equity: '10125.50',
  profit: '125.50',
  margin: '360.00',
  freeMargin: '9765.50',
  marginLevel: '2812.64',
  checkedAtMs: 1_700_000_600_000,
});

/** The sizing preview the draft carried beside that check. */
const RISK_PREVIEW: RiskPreview = riskPreviewOf({
  side: 'sell',
  draftVersion: 4,
  entry: '1.09150',
  stopLoss: '1.09500',
  takeProfit: '1.08400',
  riskBudget: '250.00',
  volume: '0.35',
  estimatedRisk: '122.50',
  estimatedReward: '262.50',
  estimatedMargin: '360.00',
  rr: '2.14',
  quotedAtMs: 1_700_000_600_000,
});

/** The inputs every case hands the runtime, until a case hands it others. */
const INPUTS: CheckRuntimeInputs = { snapshot: SNAPSHOT, status: STATUS, account: ACCOUNT };

/** A ticket whose every selected draft field differs from the defaults a new ticket starts with. */
const DRAFT_IN_USE: OrderTicketDraftStore = filledDraftOf({
  draftVersion: 4,
  riskSide: 'sell',
  entry: '1.09150',
  stopLoss: '1.09500',
  takeProfit: '1.08400',
  equityAllocationPercent: '30',
  riskAmount: '250.00',
  limitPrice: '1.09100',
  priceMode: 'absolute',
  priceReference: 'ask',
  priceOffset: '0',
  dragSlMoney: '-$12.50',
  stopLossEditing: false,
  orderVolume: '0.35',
});

/** A broker store whose every selected field differs from the defaults a new session starts with. */
const BROKER_IN_USE: OrderTicketBrokerStore = {
  riskPreview: RISK_PREVIEW,
  riskProjection: RISK_PREVIEW,
  riskLoading: true,
  riskError: 'Risk preview failed.',
  orderCheck: ACCEPTED_CHECK,
  orderCheckError: 'OrderCheck failed.',
  orderCheckLoading: true,
  submittingSide: 'sell',
  submitStatus: { kind: 'error', text: 'Order not sent.' },
};

/** The host the mounted ticket talks to; the runtime under test must never send it a command. */
const currentHost = installTauriHostPerTest();

/** What one mounted runtime hands back, with the stores it read and how often it ran. */
interface CheckRuntimeRig {
  /** The ticket the last committed render returned. */
  ticket(): CheckRuntimeTicket;
  /** The ticket stores the mounted provider created. */
  readonly stores: OrderTicketStores;
  /** The actions the mounted provider produced. */
  readonly actions: TicketActions;
  /** How many times the hook under test has run. */
  readonly renders: { count: number };
  /** Re-renders the hook with fresh inputs. */
  rerender(inputs: CheckRuntimeInputs): void;
}

/** Mounts the runtime inside the ticket the app mounts it in. */
function renderCheckRuntime(inputs: CheckRuntimeInputs = INPUTS): CheckRuntimeRig {
  const renders = { count: 0 };
  const hook = renderHook(
    (props: CheckRuntimeInputs) => {
      renders.count += 1;
      return {
        ticket: useOrderTicketCheckRuntime(props),
        stores: useOrderTicketStores(),
        actions: useOrderTicketActions(),
      };
    },
    { wrapper: TicketAppProviders, initialProps: inputs },
  );
  return {
    // The selector spreads the shared draft geometry, so the staged flag is on the ticket the effects input omits.
    ticket: () => hook.result.current.ticket as CheckRuntimeTicket,
    stores: hook.result.current.stores,
    actions: hook.result.current.actions,
    renders,
    rerender: (next) => hook.rerender(next),
  };
}

/** A write to the ticket's stores and the value the ticket must then read back under the field's own name. */
interface SelectedCase {
  readonly name: keyof CheckRuntimeTicket;
  readonly write: (stores: OrderTicketStores) => void;
  readonly expected: unknown;
}

/** A write to a field the runtime does not select: it must reach neither the ticket nor a render. */
interface IgnoredCase {
  readonly name: string;
  readonly write: (stores: OrderTicketStores) => void;
}

/** Every draft field the runtime selects, each set to a value the ticket's defaults never hold. */
const SELECTED_DRAFT_CASES: readonly SelectedCase[] = [
  { name: 'riskSide', write: (stores) => stores.setters.draft.setRiskSide('buy'), expected: 'buy' },
  { name: 'entry', write: (stores) => stores.setters.draft.setEntry('1.09200'), expected: '1.09200' },
  { name: 'orderKind', write: (stores) => stores.setters.draft.setOrderKind('limit'), expected: 'limit' },
  { name: 'stopLoss', write: (stores) => stores.setters.draft.setStopLoss('1.09600'), expected: '1.09600' },
  { name: 'takeProfit', write: (stores) => stores.setters.draft.setTakeProfit('1.08300'), expected: '1.08300' },
  { name: 'stagedOnChart', write: (stores) => stores.setters.draft.setStagedOnChart(true), expected: true },
  { name: 'ticketStage', write: (stores) => stores.setters.draft.setTicketStage('review'), expected: 'review' },
  {
    name: 'equityAllocationPercent',
    write: (stores) => stores.setters.draft.setEquityAllocationPercent('30'),
    expected: '30',
  },
  { name: 'riskAmount', write: (stores) => stores.setters.draft.setRiskAmount('250.50'), expected: '250.50' },
  { name: 'slOn', write: (stores) => stores.setters.draft.setSlOn(true), expected: true },
  { name: 'tpOn', write: (stores) => stores.setters.draft.setTpOn(true), expected: true },
  { name: 'limitPrice', write: (stores) => stores.setters.draft.setLimitPrice('1.09100'), expected: '1.09100' },
  { name: 'timeInForce', write: (stores) => stores.setters.draft.setTimeInForce('day'), expected: 'day' },
  { name: 'unitsMode', write: (stores) => stores.setters.draft.setUnitsMode('money'), expected: 'money' },
  { name: 'volumeManual', write: (stores) => stores.setters.draft.setVolumeManual(true), expected: true },
  { name: 'stagedDragging', write: (stores) => stores.setters.draft.setStagedDragging(true), expected: true },
];

/** Every broker field the runtime selects, each set to a value the session's defaults never hold. */
const SELECTED_BROKER_CASES: readonly SelectedCase[] = [
  {
    name: 'orderCheck',
    write: (stores) => stores.setters.broker.setOrderCheck(ACCEPTED_CHECK),
    expected: ACCEPTED_CHECK,
  },
  {
    name: 'orderCheckError',
    write: (stores) => stores.setters.broker.setOrderCheckError('OrderCheck failed.'),
    expected: 'OrderCheck failed.',
  },
  {
    name: 'orderCheckLoading',
    write: (stores) => stores.setters.broker.setOrderCheckLoading(true),
    expected: true,
  },
  {
    name: 'riskPreview',
    write: (stores) => stores.setters.broker.setRiskPreview(RISK_PREVIEW),
    expected: RISK_PREVIEW,
  },
];

/** Every draft field the runtime leaves out: the ticket neither reports it nor renders on its change. */
const IGNORED_DRAFT_CASES: readonly IgnoredCase[] = [
  { name: 'draftVersion', write: (stores) => stores.setters.draft.setDraftVersion(7) },
  { name: 'priceMode', write: (stores) => stores.setters.draft.setPriceMode('offset') },
  { name: 'priceReference', write: (stores) => stores.setters.draft.setPriceReference('bid') },
  { name: 'priceOffset', write: (stores) => stores.setters.draft.setPriceOffset('25') },
  { name: 'slUnit', write: (stores) => stores.setters.draft.setSlUnit('price') },
  { name: 'tpUnit', write: (stores) => stores.setters.draft.setTpUnit('price') },
  { name: 'dragSlMoney', write: (stores) => stores.setters.draft.setDragSlMoney('-$12.50') },
  { name: 'stopLossEditing', write: (stores) => stores.setters.draft.setStopLossEditing(true) },
  { name: 'orderVolume', write: (stores) => stores.setters.draft.setOrderVolume('0.35') },
];

/** Every broker field the runtime leaves out: the ticket neither reports it nor renders on its change. */
const IGNORED_BROKER_CASES: readonly IgnoredCase[] = [
  { name: 'riskProjection', write: (stores) => stores.setters.broker.setRiskProjection(RISK_PREVIEW) },
  { name: 'riskLoading', write: (stores) => stores.setters.broker.setRiskLoading(true) },
  { name: 'riskError', write: (stores) => stores.setters.broker.setRiskError('Risk preview failed.') },
  { name: 'submittingSide', write: (stores) => stores.setters.broker.setSubmittingSide('sell') },
  {
    name: 'submitStatus',
    write: (stores) => stores.setters.broker.setSubmitStatus({ kind: 'error', text: 'Order not sent.' }),
  },
];

/** Mounts the runtime over a ticket whose selected draft and broker fields all hold values the defaults never do. */
function renderRuntimeInUse(): CheckRuntimeRig {
  const rig = renderCheckRuntime();
  act(() => {
    rig.stores.draft.setState(DRAFT_IN_USE);
    rig.stores.broker.setState(BROKER_IN_USE);
  });
  return rig;
}

/** Writes one selected field into a fresh runtime and checks the ticket reads it back under the field's name. */
function expectWriteReachesTicket(fieldCase: SelectedCase): void {
  const rig = renderCheckRuntime();
  act(() => {
    fieldCase.write(rig.stores);
  });
  expect(rig.ticket()[fieldCase.name], fieldCase.name).toEqual(fieldCase.expected);
  cleanup();
}

/** Writes one ignored field into a fresh runtime and checks it reaches neither the ticket nor a render. */
function expectWriteIgnored(fieldCase: IgnoredCase): void {
  const rig = renderCheckRuntime();
  const rendersBeforeWrite = rig.renders.count;
  act(() => {
    fieldCase.write(rig.stores);
  });
  expect(rig.renders.count, fieldCase.name).toBe(rendersBeforeWrite);
  expect(rig.ticket()).not.toHaveProperty(fieldCase.name);
  cleanup();
}

test('the runtime hands back the inputs, the slices it selects and the ticket stores it read', () => {
  const rig = renderRuntimeInUse();

  expect(rig.ticket()).toStrictEqual({
    snapshot: SNAPSHOT,
    status: STATUS,
    account: ACCOUNT,
    riskSide: 'sell',
    entry: '1.09150',
    orderKind: 'limit',
    stopLoss: '1.09500',
    takeProfit: '1.08400',
    stagedOnChart: true,
    ticketStage: 'review',
    equityAllocationPercent: '30',
    riskAmount: '250.00',
    slOn: true,
    tpOn: true,
    limitPrice: '1.09100',
    timeInForce: 'day',
    unitsMode: 'money',
    volumeManual: true,
    stagedDragging: true,
    orderCheck: ACCEPTED_CHECK,
    orderCheckError: 'OrderCheck failed.',
    orderCheckLoading: true,
    riskPreview: RISK_PREVIEW,
    orderCheckGeneration: rig.stores.coordination.orderCheckGeneration,
    orderCheckPending: rig.stores.coordination.orderCheckPending,
    oneClickAutoSubmitRef: rig.stores.coordination.oneClickAutoSubmitRef,
    riskVersion: rig.stores.coordination.riskVersion,
    setOrderCheck: rig.stores.setters.broker.setOrderCheck,
    setOrderCheckError: rig.stores.setters.broker.setOrderCheckError,
    setOrderCheckLoading: rig.stores.setters.broker.setOrderCheckLoading,
    setSubmitStatus: rig.stores.setters.broker.setSubmitStatus,
    setTicketStage: rig.stores.setters.draft.setTicketStage,
    setOrderVolume: rig.stores.setters.draft.setOrderVolume,
    setStopLoss: rig.stores.setters.draft.setStopLoss,
    submitOneClickOrder: rig.actions.submitOneClickOrder,
  });
});

test('every draft field the runtime selects reaches the ticket it returns', () => {
  for (const fieldCase of SELECTED_DRAFT_CASES) {
    expectWriteReachesTicket(fieldCase);
  }
});

test('every broker field the runtime selects reaches the ticket it returns', () => {
  for (const fieldCase of SELECTED_BROKER_CASES) {
    expectWriteReachesTicket(fieldCase);
  }
});

test('a draft field the runtime does not select reaches neither the ticket nor a render', () => {
  for (const fieldCase of IGNORED_DRAFT_CASES) {
    expectWriteIgnored(fieldCase);
  }
});

test('a broker field the runtime does not select reaches neither the ticket nor a render', () => {
  for (const fieldCase of IGNORED_BROKER_CASES) {
    expectWriteIgnored(fieldCase);
  }
});

test('the setters the runtime hands out write the draft and broker stores it read', () => {
  const rig = renderCheckRuntime();

  act(() => {
    rig.ticket().setStopLoss('1.09600');
    rig.ticket().setTicketStage('review');
    rig.ticket().setOrderCheckError('OrderCheck failed.');
  });

  expect(rig.stores.draft.getState().stopLoss).toBe('1.09600');
  expect(rig.stores.draft.getState().ticketStage).toBe('review');
  expect(rig.stores.broker.getState().orderCheckError).toBe('OrderCheck failed.');
  expect(rig.ticket().stopLoss).toBe('1.09600');
  expect(rig.ticket().ticketStage).toBe('review');
  expect(rig.ticket().orderCheckError).toBe('OrderCheck failed.');
});

test('a new account, status or snapshot reaches the ticket, and a cleared account stays cleared', () => {
  const rig = renderCheckRuntime();
  const nextAccount: AccountSnapshot = { ...ACCOUNT, accountLogin: '77700012', brokerServer: 'Broker-Live' };
  const nextStatus: BridgeStatus = { state: 'disconnected' };
  const nextSnapshot: MarketSnapshot = marketSnapshotOf({ symbol: 'GBPUSD', timeframe: 'H1', complete: false });

  rig.rerender({ snapshot: nextSnapshot, status: nextStatus, account: nextAccount });
  expect(rig.ticket().snapshot).toBe(nextSnapshot);
  expect(rig.ticket().status).toBe(nextStatus);
  expect(rig.ticket().account).toBe(nextAccount);

  rig.rerender({ snapshot: nextSnapshot, status: nextStatus, account: undefined });
  expect(rig.ticket().account).toBeUndefined();
});

test('handing the runtime out reads the stores without sending the host a command', () => {
  renderRuntimeInUse();

  expect(currentHost().calls).toEqual([]);
});
