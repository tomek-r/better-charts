// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import {
  createBridgeSessionStores,
  createSharedBridgeStores,
  type BridgeSessionStores,
} from '../src/features/bridge/bridgeSessionStores';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { StagedOrderQuote } from '../src/features/chart/engine/trading/stagedOrderKind';
import type { StagedOrderLevels, StagedOrderState } from '../src/features/chart/engine/trading/stagedOrderOverlay';
import {
  createOrderTicketStores,
  type OrderTicketDraftStore,
  type OrderTicketStores,
} from '../src/features/order-ticket/draft/orderTicketStores';
import type { UnitsMode } from '../src/features/order-ticket/sizing/unitsMode';
import {
  useOrderTicketStaging,
  type StagingInputs,
} from '../src/features/order-ticket/stagedOrder/useOrderTicketStaging';
import type { BrokerSymbol, Candle, QuoteSnapshot } from '../src/shared/bridge/types';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { brokerSymbolOf, candleOf, marketSnapshotOf, quoteOf } from './helpers/tradingData';

afterEach(cleanup);

/** One closed candle, so the market snapshot holds bars the ticket can stage against. */
const CANDLE: Candle = candleOf({
  high: '1.08560',
  low: '1.08480',
  close: '1.08520',
  tickVolume: 120,
  realVolume: 120,
});

/** The live EURUSD quote: a Buy enters at the ask and a Sell at the bid. */
const QUOTE: QuoteSnapshot = quoteOf('EURUSD', '1.08500', '1.08540', {
  last: '1.08520',
  timeMs: 1_700_000_300_000,
  volume: 10,
});

/** EURUSD metadata: five digits, a 0.00001 tick, no stops level and a 0.25 minimum lot. */
function eurusdInstrument(): BrokerSymbol {
  return brokerSymbolOf({
    volumeMin: '0.25',
    volumeMax: '100',
    volumeStep: '0.25',
    fillingMode: 0,
    orderMode: 0,
    tradeExecution: 0,
    tradeMode: 0,
    tickValueProfit: undefined,
    tickValueLoss: undefined,
    tickValueCurrency: undefined,
  });
}

/** The staged Buy limit the chart widget carried before the hook clears it. */
const STAGED_ORDER: StagedOrderLevels = {
  side: 'buy',
  entry: 1.085,
  stopLoss: 1.08,
  takeProfit: 1.09,
  volume: '0.5',
  orderKindLabel: 'Limit',
};

/** The quote the chart widget carried beside the staged order. */
const STAGED_QUOTE: StagedOrderQuote = { bid: 1.085, ask: 1.0854 };

/**
 * The stop loss a Buy draft of 1.085 earns while no chart range is visible: the broker's 20-tick margin
 * (0.0002) plus two ticks, measured from the bid of 1.085.
 */
const DEFAULT_STOP_LOSS = '1.08478';

/** A chart controller whose one observed work is the overlay repaint the staging hook asks for. */
function chartControllerFor(repaints: { count: number }): ChartController {
  const refreshOverlays = () => {
    repaints.count += 1;
  };
  return { refreshOverlays } as unknown as ChartController;
}

/** A bridge session holding one candle, the EURUSD instrument and the quote the case names. */
function bridgeSession(quote: QuoteSnapshot = QUOTE): BridgeSessionStores {
  const bridge = createBridgeSessionStores(createSharedBridgeStores());
  bridge.market.setState({
    snapshot: marketSnapshotOf({ symbol: undefined, timeframe: undefined, candles: [CANDLE] }),
    latestCandle: CANDLE,
    instrument: eurusdInstrument(),
  });
  bridge.quote.setState({ quote });
  return bridge;
}

/** The chart widget fields the clearing hook reads before it drops them. */
type WidgetFields = Pick<StagedOrderState, 'order' | 'currentPrice' | 'quote' | 'barCloseAt'>;

/** A staged widget carrying only the fields a case names. */
function widgetState(fields: Partial<WidgetFields>): StagedOrderState {
  const state: StagedOrderState = { order: null, digits: 5, hit: {} };
  if (fields.order !== undefined) {
    state.order = fields.order;
  }
  if (fields.currentPrice !== undefined) {
    state.currentPrice = fields.currentPrice;
  }
  if (fields.quote !== undefined) {
    state.quote = fields.quote;
  }
  if (fields.barCloseAt !== undefined) {
    state.barCloseAt = fields.barCloseAt;
  }
  return state;
}

/** Everything one render of the hook under test is handed. */
interface StagingProps {
  readonly inputs: StagingInputs;
  readonly stores: OrderTicketStores;
  readonly resetOrderDraft: () => void;
}

/** What a case starts its ticket and chart from; whatever it leaves out is the plain EURUSD world. */
interface WorldOptions {
  readonly draft?: Partial<OrderTicketDraftStore>;
  readonly quote?: QuoteSnapshot;
  readonly staged?: Partial<WidgetFields>;
  readonly digits?: number;
  readonly stagedActive?: boolean;
  readonly chartOpen?: boolean;
}

/** One ticket and chart the staging hook works on, with the counts its chart requests land in. */
interface StagingWorld {
  readonly props: StagingProps;
  readonly stores: OrderTicketStores;
  readonly stagedOrderState: { current: StagedOrderState };
  readonly repaints: { count: number };
  readonly resets: { count: number };
}

function createWorld(options: WorldOptions = {}): StagingWorld {
  const stores = createOrderTicketStores();
  stores.draft.setState({ entry: '1.08500', orderVolume: '0.5', unitsMode: 'units' });
  if (options.draft !== undefined) {
    stores.draft.setState(options.draft);
  }
  const repaints = { count: 0 };
  const resets = { count: 0 };
  const stagedOrderState = { current: widgetState(options.staged ?? {}) };
  const inputs: StagingInputs = {
    chart: { current: options.chartOpen ? chartControllerFor(repaints) : null },
    stagedOrderState,
    instrumentDigitsRef: { current: options.digits ?? 5 },
    stagedActiveRef: { current: options.stagedActive ?? false },
    bridgeStores: bridgeSession(options.quote),
  };
  const props: StagingProps = {
    inputs,
    stores,
    resetOrderDraft: () => {
      resets.count += 1;
    },
  };
  return { props, stores, stagedOrderState, repaints, resets };
}

function NotificationsWrapper({ children }: { children: ReactNode }) {
  return <ErrorNotificationsProvider>{children}</ErrorNotificationsProvider>;
}

/** Mounts the staging hook inside the notifications provider the ticket mounts it in. */
function renderStaging(props: StagingProps) {
  return renderHook(
    ({ inputs, stores, resetOrderDraft }: StagingProps) => useOrderTicketStaging(inputs, stores, resetOrderDraft),
    { wrapper: NotificationsWrapper, initialProps: props },
  );
}

/** Stages the buy side of the ticket inside act, the way the ticket's stage button does. */
function stageTicket(hook: ReturnType<typeof renderStaging>): void {
  act(() => {
    hook.result.current.stageOrderDraft('buy');
  });
}

/** Runs the ticket's clear of the staged widget inside act and answers whether a widget was there to drop. */
function clearWidget(hook: ReturnType<typeof renderStaging>): boolean {
  let had = false;
  act(() => {
    had = hook.result.current.clearStagedWidget();
  });
  return had;
}

/** Runs the ticket's unstage inside act, the way the unstage button does. */
function unstageTicket(hook: ReturnType<typeof renderStaging>): void {
  act(() => {
    hook.result.current.unstageOrderDraft();
  });
}

/** The staged widget is gone: no order, no price, no quote, no bar time and no previous-price reference. */
function expectWidgetCleared(world: StagingWorld): void {
  const staged = world.stagedOrderState.current;
  expect(staged.order).toBeNull();
  expect(staged.currentPrice).toBeUndefined();
  expect(staged.quote).toBeUndefined();
  expect(staged.barCloseAt).toBeUndefined();
  expect(world.stores.coordination.stagedPrevPriceRef.current).toBeUndefined();
}

test('staging takes the entry from the ask and marks the draft staged on the chart', () => {
  const world = createWorld({ draft: { entry: '' } });
  const hook = renderStaging(world.props);

  stageTicket(hook);

  const draft = world.stores.draft.getState();
  // The ask of 1.08540 fills the empty entry at the instrument's five digits.
  expect(draft.entry).toBe('1.0854');
  expect(draft.stagedOnChart).toBe(true);
  expect(draft.slOn).toBe(false);
});

/** The three volumes a draft can carry into staging: the two blanks and one the user typed. */
const VOLUME_CASES: readonly { name: string; orderVolume: string; expected: string }[] = [
  { name: 'an empty volume', orderVolume: '', expected: '0.25' },
  { name: 'a blank volume', orderVolume: '   ', expected: '0.25' },
  { name: 'a typed volume of 0.5', orderVolume: '0.5', expected: '0.5' },
];

for (const volumeCase of VOLUME_CASES) {
  test(`staging a draft with ${volumeCase.name} leaves ${volumeCase.expected} lots`, () => {
    const world = createWorld({ draft: { orderVolume: volumeCase.orderVolume } });
    const hook = renderStaging(world.props);

    stageTicket(hook);

    expect(world.stores.draft.getState().orderVolume).toBe(volumeCase.expected);
  });
}

/**
 * The draft shapes a stage decides the default stop loss on: the sizing mode, the risk amount, whether the
 * draft is already on the chart and whether it stages fresh, each with the outcome the hook's own rule gives.
 */
const RISK_CASES: readonly {
  name: string;
  unitsMode: UnitsMode;
  riskAmount: string;
  stagedOnChart: boolean;
  fresh: boolean;
  arms: boolean;
}[] = [
  {
    name: 'a money draft risking 10 off the chart',
    unitsMode: 'money',
    riskAmount: '10',
    stagedOnChart: false,
    fresh: false,
    arms: true,
  },
  {
    name: 'a money draft risking 10 already on the chart, staged fresh',
    unitsMode: 'money',
    riskAmount: '10',
    stagedOnChart: true,
    fresh: true,
    arms: true,
  },
  {
    name: 'a money draft risking 10 already on the chart',
    unitsMode: 'money',
    riskAmount: '10',
    stagedOnChart: true,
    fresh: false,
    arms: false,
  },
  {
    name: 'a units draft risking 10 off the chart',
    unitsMode: 'units',
    riskAmount: '10',
    stagedOnChart: false,
    fresh: false,
    arms: false,
  },
  {
    name: 'a money draft risking 0 off the chart',
    unitsMode: 'money',
    riskAmount: '0',
    stagedOnChart: false,
    fresh: false,
    arms: false,
  },
  {
    name: 'a units draft risking 0 off the chart',
    unitsMode: 'units',
    riskAmount: '0',
    stagedOnChart: false,
    fresh: false,
    arms: false,
  },
];

for (const riskCase of RISK_CASES) {
  test(`staging ${riskCase.name} ${riskCase.arms ? 'arms' : 'leaves off'} the default stop loss`, () => {
    const world = createWorld({
      draft: {
        unitsMode: riskCase.unitsMode,
        riskAmount: riskCase.riskAmount,
        stagedOnChart: riskCase.stagedOnChart,
        stopLoss: '',
      },
    });
    const hook = renderStaging(world.props);

    act(() => {
      hook.result.current.stageOrderDraft('buy', riskCase.fresh);
    });

    const draft = world.stores.draft.getState();
    expect(draft.slOn).toBe(riskCase.arms);
    expect(draft.stopLoss).toBe(riskCase.arms ? DEFAULT_STOP_LOSS : '');
    expect(draft.stagedOnChart).toBe(true);
  });
}

test('staging takes its fallback entry from the bridge session the latest render read', () => {
  const world = createWorld({ draft: { entry: '' } });
  const hook = renderStaging(world.props);

  hook.rerender({
    ...world.props,
    inputs: { ...world.props.inputs, bridgeStores: bridgeSession({ ...QUOTE, ask: '1.09000' }) },
  });
  stageTicket(hook);

  expect(world.stores.draft.getState().entry).toBe('1.09');
});

/** The four staged widget fields, alone and together: any one of them counts as a widget to drop. */
const WIDGET_CASES: readonly { name: string; staged: Partial<WidgetFields>; had: boolean }[] = [
  { name: 'nothing staged', staged: {}, had: false },
  { name: 'only a staged order', staged: { order: STAGED_ORDER }, had: true },
  { name: 'only a current price', staged: { currentPrice: 1.086 }, had: true },
  { name: 'only a quote', staged: { quote: STAGED_QUOTE }, had: true },
  { name: 'only a bar close time', staged: { barCloseAt: 1_700_000_300_000 }, had: true },
];

for (const widgetCase of WIDGET_CASES) {
  test(`clearing a widget with ${widgetCase.name} ${widgetCase.had ? 'repaints' : 'skips'} the chart`, () => {
    const world = createWorld({ staged: widgetCase.staged, draft: { stagedOnChart: true }, chartOpen: true });
    world.stores.coordination.stagedPrevPriceRef.current = 1.085;
    const hook = renderStaging(world.props);

    const had = clearWidget(hook);

    expect(had).toBe(widgetCase.had);
    expectWidgetCleared(world);
    expect(world.stores.draft.getState().stagedOnChart).toBe(false);
    expect(world.repaints.count).toBe(widgetCase.had ? 1 : 0);
  });
}

test('clearing a staged widget with no chart on screen drops it without asking for a repaint', () => {
  const world = createWorld({ staged: { order: STAGED_ORDER }, chartOpen: false });
  const hook = renderStaging(world.props);

  const had = clearWidget(hook);

  expect(had).toBe(true);
  expect(world.stagedOrderState.current.order).toBeNull();
  expect(world.repaints.count).toBe(0);
});

test('clearing the widget reads the staged state and the chart of the latest render', () => {
  const world = createWorld({ chartOpen: true });
  const hook = renderStaging(world.props);
  const laterStaged: { current: StagedOrderState } = { current: widgetState({ order: STAGED_ORDER }) };
  const laterRepaints = { count: 0 };
  const laterChart: { current: ChartController | null } = { current: chartControllerFor(laterRepaints) };

  hook.rerender({
    ...world.props,
    inputs: { ...world.props.inputs, stagedOrderState: laterStaged, chart: laterChart },
  });
  const had = clearWidget(hook);

  expect(had).toBe(true);
  expect(laterStaged.current.order).toBeNull();
  expect(laterRepaints.count).toBe(1);
  expect(world.repaints.count).toBe(0);
});

test('unstaging a staged ticket drops the widget, the swap flag and the draft together', () => {
  const world = createWorld({
    staged: { order: STAGED_ORDER, currentPrice: 1.086, quote: STAGED_QUOTE, barCloseAt: 1_700_000_300_000 },
    draft: { stagedOnChart: true },
    stagedActive: true,
    chartOpen: true,
  });
  world.stores.coordination.submitSwapPendingRef.current = true;
  world.stores.coordination.stagedPrevPriceRef.current = 1.085;
  const hook = renderStaging(world.props);

  unstageTicket(hook);

  expect(world.resets.count).toBe(1);
  expectWidgetCleared(world);
  expect(world.stores.coordination.submitSwapPendingRef.current).toBe(false);
  expect(world.stores.draft.getState().stagedOnChart).toBe(false);
  expect(world.repaints.count).toBe(1);
});

test('unstaging a ticket that is not on the chart keeps the draft as it is', () => {
  const world = createWorld({ stagedActive: false, draft: { stagedOnChart: true }, chartOpen: true });
  world.stores.coordination.submitSwapPendingRef.current = true;
  const hook = renderStaging(world.props);

  unstageTicket(hook);

  expect(world.resets.count).toBe(0);
  expect(world.stores.coordination.submitSwapPendingRef.current).toBe(false);
  expect(world.stores.draft.getState().stagedOnChart).toBe(false);
  expect(world.repaints.count).toBe(0);
});

test('unstaging resets the draft through the callback of the latest render', () => {
  const world = createWorld({ stagedActive: true });
  const laterResets = { count: 0 };
  const hook = renderStaging(world.props);

  hook.rerender({
    ...world.props,
    resetOrderDraft: () => {
      laterResets.count += 1;
    },
  });
  unstageTicket(hook);

  expect(laterResets.count).toBe(1);
  expect(world.resets.count).toBe(0);
});

test('the staging hook returns its five actions', () => {
  const world = createWorld();
  const hook = renderStaging(world.props);

  expect(Object.keys(hook.result.current).sort()).toEqual([
    'clearStagedWidget',
    'enableRiskStopLoss',
    'quoteEntryFor',
    'stageOrderDraft',
    'unstageOrderDraft',
  ]);
});
