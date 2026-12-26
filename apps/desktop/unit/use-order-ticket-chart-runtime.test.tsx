// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { ChartTicketOverlayState } from '../src/features/chart/workspace/useChartWorkspaceMirrorEffects';
import { useOrderTicketActions, useOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketContext';
import type { OrderTicketInputs } from '../src/features/order-ticket/draft/orderTicketInputs';
import type {
  OrderTicketBrokerStore,
  OrderTicketDraftStore,
  OrderTicketStores,
} from '../src/features/order-ticket/draft/orderTicketStores';
import {
  useOrderTicketChartActions,
  useOrderTicketChartControls,
  useOrderTicketChartRuntime,
} from '../src/features/order-ticket/stagedOrder/useOrderTicketChartRuntime';
import type { StopLossBand } from '../src/features/order-ticket/stagedOrder/stopLossBand';
import type {
  AccountSnapshot,
  BrokerSymbol,
  MarketSnapshot,
  QuoteSnapshot,
  RiskPreview,
} from '../src/shared/bridge/types';
import {
  accountOf,
  brokerSymbolOf,
  filledDraftOf,
  marketSnapshotOf,
  quoteOf,
  riskPreviewOf,
} from './helpers/tradingData';
import { createTicketTree } from './helpers/ticketTree';

afterEach(cleanup);

type ChartRuntimeInputs = Pick<OrderTicketInputs, 'instrument' | 'account' | 'snapshot' | 'quote'>;

/** Exact binary sizes so every band edge and money projection below is exact arithmetic. */
const INSTRUMENT: BrokerSymbol = brokerSymbolOf({
  symbol: 'XAUUSD',
  description: 'Gold vs US Dollar',
  digits: 2,
  tickSize: '0.5',
  pointSize: '0.5',
  contractSize: '100',
  volumeMin: '0.5',
  volumeMax: '40',
  volumeStep: '0.5',
  stopsLevel: 2,
  orderMode: 1,
  tradeExecution: 1,
});

const ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  equity: '200',
  marginMode: 0,
});

const SNAPSHOT: MarketSnapshot = marketSnapshotOf({ symbol: 'XAUUSD', timeframe: 'M15' });

const QUOTE: QuoteSnapshot = quoteOf('XAUUSD', '199.50', '200.50', { last: '200.00', volume: 10, volumeReal: '10' });

const BASE_INPUTS: ChartRuntimeInputs = { instrument: INSTRUMENT, account: ACCOUNT, snapshot: SNAPSHOT, quote: QUOTE };

/** The draft a limit ticket carries once it is staged on the chart. */
const STAGED_DRAFT: OrderTicketDraftStore = filledDraftOf({
  dragSlMoney: undefined,
  entry: '200.00',
  equityAllocationPercent: '100',
  limitPrice: '',
  priceMode: 'absolute',
  priceOffset: '0',
  priceReference: 'ask',
  riskAmount: '100',
  slUnit: 'ticks',
  stagedDragging: false,
  stopLoss: '190.00',
  stopLossEditing: false,
  takeProfit: '220.00',
  ticketStage: 'edit',
  timeInForce: 'gtc',
  tpUnit: 'ticks',
});

/** The sizing preview of the staged draft: risk 30, reward 60 at a distance of 10 and 20 prices. */
const CURRENT_PREVIEW: RiskPreview = riskPreviewOf({
  symbol: 'XAUUSD',
  entry: '200.00',
  stopLoss: '190.00',
  takeProfit: '220.00',
  estimatedRisk: '30.00',
  estimatedReward: '60.00',
});

/** The same preview for a draft version the ticket has left. */
const STALE_PREVIEW: RiskPreview = { ...CURRENT_PREVIEW, draftVersion: 1 };

/** What the last displayed preview ref holds: different money, so reading the wrong preview shows. */
const OTHER_PREVIEW: RiskPreview = {
  ...CURRENT_PREVIEW,
  draftVersion: 4,
  estimatedRisk: '45.00',
  estimatedReward: '90.00',
};

type DisplayMoney = ChartTicketOverlayState['display'];

const NO_MONEY_DISPLAY: DisplayMoney = { slMoney: undefined, tpMoney: undefined, riskRewardLabel: '2.00' };

/** 0.5 lots, 10 prices of loss at 1 per tick of 0.5 and 20 of gain; the label reads risk 10 : reward 20. */
const DERIVED_DISPLAY: DisplayMoney = { slMoney: '−10.00 USD', tpMoney: '+20.00 USD', riskRewardLabel: '2.00' };

const PREVIEW_DISPLAY: DisplayMoney = { slMoney: '−30.00 USD', tpMoney: '+60.00 USD', riskRewardLabel: '2.00' };

const REF_PREVIEW_DISPLAY: DisplayMoney = { slMoney: '−45.00 USD', tpMoney: '+90.00 USD', riskRewardLabel: '2.00' };

const EMPTY_DISPLAY: DisplayMoney = { slMoney: undefined, tpMoney: undefined, riskRewardLabel: undefined };

const BAND_HINT = 'Risk is too low for 0.5 units at any allowed SL distance';

/** Risk budget 100: near = 20 ticks plus one (10.5), far = the whole budget at 1 per price (100). */
const STOP_BAND_100: StopLossBand = { nearPrice: 189.5, farPrice: 100, empty: false, emptyHint: BAND_HINT };

/** Risk budget 50: the same near edge, and the minimum lot spends it in 50 prices. */
const STOP_BAND_50: StopLossBand = { nearPrice: 189.5, farPrice: 150, empty: false, emptyHint: BAND_HINT };

interface RuntimeRig {
  readonly stores: OrderTicketStores;
  /** The chart runtime state of the render that committed last. */
  state(): ChartTicketOverlayState;
  /** Writes draft fields, then hands back the runtime state they produce. */
  withDraft(patch: Partial<OrderTicketDraftStore>): ChartTicketOverlayState;
}

function renderRuntime(inputs: ChartRuntimeInputs = BASE_INPUTS): RuntimeRig {
  const hook = renderHook(
    ({ ticket }: { ticket: ChartRuntimeInputs }) => ({
      runtime: useOrderTicketChartRuntime(ticket),
      stores: useOrderTicketStores(),
    }),
    { wrapper: createTicketTree().Providers, initialProps: { ticket: inputs } },
  );
  const stores = hook.result.current.stores;
  return {
    stores,
    state: () => hook.result.current.runtime,
    withDraft(patch) {
      act(() => {
        stores.draft.setState(patch);
      });
      return hook.result.current.runtime;
    },
  };
}

interface StagedOptions {
  inputs?: ChartRuntimeInputs;
  lastDisplayedPreview?: RiskPreview;
}

/** Mounts the ticket, then writes its staged draft, broker answers and last displayed preview ref. */
function stagedRuntime(
  draft: Partial<OrderTicketDraftStore>,
  broker: Partial<OrderTicketBrokerStore> = {},
  { inputs, lastDisplayedPreview }: StagedOptions = {},
): RuntimeRig {
  const rig = renderRuntime(inputs);
  act(() => {
    rig.stores.coordination.riskPreviewDisplayRef.current = lastDisplayedPreview;
    rig.stores.draft.setState({ ...STAGED_DRAFT, ...draft });
    rig.stores.broker.setState(broker);
  });
  return rig;
}

const MIRRORED_FIELDS = [
  'stagedOnChart',
  'entry',
  'stopLoss',
  'takeProfit',
  'slOn',
  'tpOn',
  'riskSide',
  'orderKind',
  'effectiveVolume',
] as const;

type MirroredField = (typeof MIRRORED_FIELDS)[number];

type MirroredValues = Pick<ChartTicketOverlayState, MirroredField>;

function expectMirrored(state: ChartTicketOverlayState, expected: MirroredValues): void {
  for (const field of MIRRORED_FIELDS) {
    expect(state[field], field).toStrictEqual(expected[field]);
  }
}

const UNSTAGED_MIRROR: MirroredValues = {
  stagedOnChart: false,
  entry: '',
  stopLoss: '',
  takeProfit: '',
  slOn: false,
  tpOn: false,
  riskSide: '',
  orderKind: 'market',
  effectiveVolume: '1',
};

const STAGED_MIRROR: MirroredValues = {
  stagedOnChart: true,
  entry: '200.00',
  stopLoss: '190.00',
  takeProfit: '220.00',
  slOn: true,
  tpOn: true,
  riskSide: 'buy',
  orderKind: 'limit',
  effectiveVolume: '0.50',
};

test('an unstaged ticket mirrors the draft and shows the stable empty display', () => {
  const rig = renderRuntime();
  const state = rig.state();

  expect(state.submitSwapPendingRef).toBe(rig.stores.coordination.submitSwapPendingRef);
  expect(state.stagedPrevPriceRef).toBe(rig.stores.coordination.stagedPrevPriceRef);
  expectMirrored(state, UNSTAGED_MIRROR);
  expect(state.slBand).toBeUndefined();
  expect(state.display).toStrictEqual(EMPTY_DISPLAY);
  expect(Object.keys(state.display)).toEqual(['slMoney', 'tpMoney', 'riskRewardLabel']);
});

test('a staged ticket derives the stop band, the money and the trimmed volume', () => {
  const rig = stagedRuntime({ orderVolume: ' 0.50 ' });
  const state = rig.state();

  expectMirrored(state, STAGED_MIRROR);
  expect(state.slBand).toStrictEqual(STOP_BAND_100);
  expect(state.display).toStrictEqual(DERIVED_DISPLAY);
});

test('an equity-mode ticket sizes its band from the risk percent of the account equity', () => {
  const rig = stagedRuntime({ unitsMode: 'equity', riskAmount: '50' });
  const state = rig.state();

  expect(state.slBand).toStrictEqual(STOP_BAND_100);
});

test('a staged ticket without an account keeps its price ratio and derives no band', () => {
  const rig = stagedRuntime({}, {}, { inputs: { ...BASE_INPUTS, account: undefined } });
  const state = rig.state();

  expect(state.slBand).toBeUndefined();
  expect(state.display).toStrictEqual(NO_MONEY_DISPLAY);
});

test('the stop band keeps its identity between equal bands and follows a changed budget', () => {
  const rig = renderRuntime();
  const staged = rig.withDraft(STAGED_DRAFT);

  expect(staged.slBand).toStrictEqual(STOP_BAND_100);
  expect(rig.withDraft({ takeProfit: '230.00' }).slBand).toBe(staged.slBand);
  expect(rig.withDraft({ riskAmount: '50' }).slBand).toStrictEqual(STOP_BAND_50);
});

test('a sizing failure withholds the money a matching preview would project', () => {
  const rig = stagedRuntime(
    { volumeManual: false },
    { riskError: 'Risk preview failed.', riskPreview: CURRENT_PREVIEW },
  );

  expect(rig.state().display).toStrictEqual(NO_MONEY_DISPLAY);
});

test('a trusted preview prices the staged levels in the account currency', () => {
  const rig = stagedRuntime({ volumeManual: false }, { riskPreview: CURRENT_PREVIEW });

  expect(rig.state().display).toStrictEqual(PREVIEW_DISPLAY);
});

test('the risk projection of the current draft version outranks the last displayed preview', () => {
  const rig = stagedRuntime(
    { volumeManual: false },
    { riskProjection: CURRENT_PREVIEW },
    { lastDisplayedPreview: OTHER_PREVIEW },
  );

  expect(rig.state().display).toStrictEqual(PREVIEW_DISPLAY);
});

test('a risk projection of another draft version falls back to the last displayed preview', () => {
  const rig = stagedRuntime(
    { volumeManual: false },
    { riskProjection: STALE_PREVIEW },
    { lastDisplayedPreview: OTHER_PREVIEW },
  );

  expect(rig.state().display).toStrictEqual(REF_PREVIEW_DISPLAY);
});

test('without a risk projection the last displayed preview still prices the levels', () => {
  const rig = stagedRuntime({ volumeManual: false }, {}, { lastDisplayedPreview: OTHER_PREVIEW });

  expect(rig.state().display).toStrictEqual(REF_PREVIEW_DISPLAY);
});

interface DragCase {
  readonly name: string;
  readonly draft: Partial<OrderTicketDraftStore>;
  readonly display: DisplayMoney;
  readonly slBand: StopLossBand | undefined;
}

/** Both sides of the drag-money rule: money mode only, dragged only, never a units ticket, staged only. */
const DRAG_CASES: readonly DragCase[] = [
  {
    name: 'a dragged money-mode stop shows the live drag amount',
    draft: { stagedDragging: true, dragSlMoney: '-$10.00' },
    display: { slMoney: '-$10.00', tpMoney: '+20.00 USD', riskRewardLabel: '2.00' },
    slBand: STOP_BAND_100,
  },
  {
    name: 'a drag with no live amount keeps the derived stop money',
    draft: { stagedDragging: true, dragSlMoney: undefined },
    display: DERIVED_DISPLAY,
    slBand: STOP_BAND_100,
  },
  {
    name: 'a stop that is not being dragged ignores the last drag amount',
    draft: { stagedDragging: false, dragSlMoney: '-$10.00' },
    display: DERIVED_DISPLAY,
    slBand: STOP_BAND_100,
  },
  {
    name: 'a units ticket keeps the derived stop money while dragged',
    draft: { unitsMode: 'units', stagedDragging: true, dragSlMoney: '-$10.00' },
    display: DERIVED_DISPLAY,
    slBand: undefined,
  },
  {
    name: 'an unstaged ticket ignores the drag amount',
    draft: { stagedOnChart: false, stagedDragging: true, dragSlMoney: '-$10.00' },
    display: EMPTY_DISPLAY,
    slBand: undefined,
  },
];

for (const dragCase of DRAG_CASES) {
  test(`the staged display of ${dragCase.name}`, () => {
    const rig = stagedRuntime(dragCase.draft);
    const state = rig.state();

    expect(state.display).toStrictEqual(dragCase.display);
    expect(state.slBand).toStrictEqual(dragCase.slBand);
  });
}

const CONTROL_NAMES = [
  'setEntry',
  'setSlOn',
  'setStopLoss',
  'setTpOn',
  'setTakeProfit',
  'setStagedDragging',
  'setDragSlMoney',
  'setOrderKind',
] as const;

test('the chart controls hand out every draft setter the overlay calls', () => {
  const hook = renderHook(() => ({ controls: useOrderTicketChartControls(), stores: useOrderTicketStores() }), {
    wrapper: createTicketTree().Providers,
  });
  const { controls, stores } = hook.result.current;

  expect(Object.keys(controls).sort()).toEqual([...CONTROL_NAMES].sort());
  for (const name of CONTROL_NAMES) {
    expect(controls[name], name).toBe(stores.setters.draft[name]);
  }
  act(() => {
    controls.setEntry('205.50');
  });
  expect(stores.draft.getState().entry).toBe('205.50');
});

test('the chart actions hand out the three ticket actions the provider injected', () => {
  const hook = renderHook(() => ({ chart: useOrderTicketChartActions(), actions: useOrderTicketActions() }), {
    wrapper: createTicketTree().Providers,
  });
  const { chart, actions } = hook.result.current;

  expect(Object.keys(chart).sort()).toEqual(['clearStagedWidget', 'toggleExit', 'unstageOrderDraft']);
  expect(chart.clearStagedWidget).toBe(actions.clearStagedWidget);
  expect(chart.unstageOrderDraft).toBe(actions.unstageOrderDraft);
  expect(chart.toggleExit).toBe(actions.toggleExit);
});
