// @vitest-environment jsdom
import { act, cleanup, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import { createBridgeSessionStores, createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { createOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketStaging } from '../src/features/order-ticket/stagedOrder/useOrderTicketStaging';
import type { BrokerSymbol, Candle, QuoteSnapshot } from '../src/shared/bridge/types';
import { ErrorNotifications, ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';

afterEach(cleanup);

type StagingInputs = Parameters<typeof useOrderTicketStaging>[0];
type TicketStores = ReturnType<typeof createOrderTicketStores>;
type DraftState = ReturnType<TicketStores['draft']['getState']>;
type StagingActions = ReturnType<typeof useOrderTicketStaging>;
type RiskSide = Parameters<StagingActions['enableRiskStopLoss']>[0];
type OrderKind = DraftState['orderKind'];
type Bridge = StagingInputs['bridgeStores'];

/** What the ticket tells the user when no stop loss of the draft fits the visible chart range. */
const NO_STOP_LOSS_FITS = 'No valid stop loss fits in the visible chart range. Zoom out or set SL manually.';

/** Gold: two digits on a 0.01 tick, no broker stop level, so the 20-tick margin is the whole stop distance. */
const GOLD: BrokerSymbol = {
  symbol: 'XAUUSD',
  description: 'Gold vs US Dollar',
  digits: 2,
  tickSize: '0.01',
  pointSize: '0.01',
  contractSize: '100',
  volumeMin: '0.01',
  volumeMax: '50',
  volumeStep: '0.01',
  stopsLevel: 0,
  freezeLevel: 0,
  fillingMode: 0,
  orderMode: 0,
  expirationMode: 0,
  tradeExecution: 2,
  tradeMode: 0,
};

/** The closed bar the chart drew last, enough for the market to offer a stage. */
const BAR: Candle = {
  timeMs: 1_700_000_000_000,
  open: '2050.10',
  high: '2050.90',
  low: '2049.80',
  close: '2050.60',
  tickVolume: 240,
  spread: 30,
  realVolume: 180,
};

/** Gold's live two-sided quote: a Buy reads the ask (2050.70), a Sell the bid (2050.40). */
const QUOTE: QuoteSnapshot = {
  symbol: 'XAUUSD',
  timeMs: 1_700_000_300_000,
  bid: '2050.40',
  ask: '2050.70',
  last: '2050.60',
  volume: 12,
  volumeReal: '0',
  flags: 0,
};

/** The entry every stop-loss case measures its default from. */
const ENTRY = 2050;

/** One bridge session holding the gold instrument, one closed bar and the quote the case names. */
function goldBridge(quote: QuoteSnapshot): Bridge {
  const bridge = createBridgeSessionStores(createSharedBridgeStores());
  bridge.market.setState({
    snapshot: { complete: true, candles: [BAR] },
    latestCandle: BAR,
    instrument: GOLD,
  });
  bridge.quote.setState({ quote });
  return bridge;
}

/** The notification area the ticket renders its runtime errors in. */
function NotificationArea({ children }: { children: ReactNode }) {
  return (
    <ErrorNotificationsProvider>
      <ErrorNotifications />
      {children}
    </ErrorNotificationsProvider>
  );
}

/** One mounted ticket: the hook on its stores, the reset counter and the bridge session it renders on. */
interface MountedTicket {
  /** The hook's latest committed result, so a case reads the actions of the render that committed. */
  readonly staging: { readonly current: StagingActions };
  readonly stores: TicketStores;
  /** How many times the staging hook asked for the draft to be reset; none of these cases unstage. */
  readonly resets: { readonly count: number };
  /** Re-renders the ticket on another bridge session, as a new quote or symbol publishes. */
  rerender(bridge: Bridge): void;
}

/** Mounts the staging hook on a ticket whose draft starts at `draft`, with no chart on screen. */
function mountTicket(draft: Partial<DraftState>, bridge: Bridge = goldBridge(QUOTE)): MountedTicket {
  const stores = createOrderTicketStores();
  stores.draft.setState(draft);
  const resets = { count: 0 };
  const inputs: StagingInputs = {
    chart: { current: null },
    stagedOrderState: { current: { order: null, digits: 2, hit: {} } },
    instrumentDigitsRef: { current: 2 },
    stagedActiveRef: { current: false },
    bridgeStores: bridge,
  };
  const hook = renderHook(
    ({ world }: { world: StagingInputs }) =>
      useOrderTicketStaging(world, stores, () => {
        resets.count += 1;
      }),
    { wrapper: NotificationArea, initialProps: { world: inputs } },
  );
  return {
    staging: hook.result,
    stores,
    resets,
    rerender: (next: Bridge) => {
      hook.rerender({ world: { ...inputs, bridgeStores: next } });
    },
  };
}

/** A boolean argument a case hands a hook action: left out of the call entirely, or given its value. */
type OptionalFlag = { readonly kind: 'omitted' } | { readonly kind: 'given'; readonly value: boolean };

/** Calls enableRiskStopLoss for a Sell at the case entry, with the overwrite argument as the case names it. */
function callRiskStopLoss(
  enableRiskStopLoss: StagingActions['enableRiskStopLoss'],
  overwrite: OptionalFlag,
): string | undefined {
  if (overwrite.kind === 'omitted') {
    return enableRiskStopLoss('sell', ENTRY);
  }
  return enableRiskStopLoss('sell', ENTRY, overwrite.value);
}

/** Stages the draft on the chart, with the fresh argument left out or given as the case names it. */
function callStageOrderDraft(stageOrderDraft: StagingActions['stageOrderDraft'], fresh: OptionalFlag): void {
  if (fresh.kind === 'omitted') {
    stageOrderDraft('sell');
    return;
  }
  stageOrderDraft('sell', fresh.value);
}

/** One enableRiskStopLoss outcome: the draft's stop loss, the overwrite argument and where it must end. */
interface StopLossCase {
  readonly name: string;
  readonly overwrite: OptionalFlag;
  readonly stopLoss: string;
  readonly expected: string;
}

/**
 * The guard that keeps a stop loss the draft already carries and the default gold earns when it stages one:
 * 20 ticks of margin (0.20) plus two ticks (0.02) above a Sell limit entry of 2050, so 2050.22.
 */
const STOP_LOSS_CASES: readonly StopLossCase[] = [
  {
    name: 'keeps the stop loss the draft already carries when no overwrite is given',
    overwrite: { kind: 'omitted' },
    stopLoss: '2049.00',
    expected: '2049.00',
  },
  {
    name: 'keeps a padded stop loss exactly as it was typed',
    overwrite: { kind: 'omitted' },
    stopLoss: '  2049.00 ',
    expected: '  2049.00 ',
  },
  {
    name: 'keeps the draft stop loss on an explicit false overwrite',
    overwrite: { kind: 'given', value: false },
    stopLoss: '2049.00',
    expected: '2049.00',
  },
  {
    name: 'replaces the draft stop loss when told to overwrite',
    overwrite: { kind: 'given', value: true },
    stopLoss: '2049.00',
    expected: '2050.22',
  },
  {
    name: 'replaces a padded stop loss when told to overwrite',
    overwrite: { kind: 'given', value: true },
    stopLoss: '  2049.00 ',
    expected: '2050.22',
  },
  {
    name: 'stages the default stop loss for a draft that has none',
    overwrite: { kind: 'omitted' },
    stopLoss: '',
    expected: '2050.22',
  },
  {
    name: 'stages the default stop loss for a blank one on an explicit false overwrite',
    overwrite: { kind: 'given', value: false },
    stopLoss: '   ',
    expected: '2050.22',
  },
  {
    name: 'stages the default stop loss when told to overwrite a draft without one',
    overwrite: { kind: 'given', value: true },
    stopLoss: '',
    expected: '2050.22',
  },
];

for (const stopLossCase of STOP_LOSS_CASES) {
  test(`enableRiskStopLoss ${stopLossCase.name}`, () => {
    const ticket = mountTicket({ entry: '2050.00', orderKind: 'limit', stopLoss: stopLossCase.stopLoss });
    let returned: string | undefined;
    act(() => {
      returned = callRiskStopLoss(ticket.staging.current.enableRiskStopLoss, stopLossCase.overwrite);
    });

    const draft = ticket.stores.draft.getState();
    expect(returned).toBe(stopLossCase.expected);
    expect(draft.stopLoss).toBe(stopLossCase.expected);
    expect(draft.slOn).toBe(true);
    expect(draft.stagedOnChart).toBe(false);
    expect(ticket.resets.count).toBe(0);
    expect(screen.queryByText(NO_STOP_LOSS_FITS)).toBeNull();
  });
}

/** Which side and order kind the default stop loss measures from, and the level it lands on. */
const DEFAULT_STOP_LOSS_CASES: readonly {
  readonly name: string;
  readonly side: RiskSide;
  readonly orderKind: OrderKind;
  readonly expected: string;
}[] = [
  { name: 'a sell limit above the entry', side: 'sell', orderKind: 'limit', expected: '2050.22' },
  { name: 'a buy limit below the entry', side: 'buy', orderKind: 'limit', expected: '2049.78' },
  { name: 'a buy market order from the bid', side: 'buy', orderKind: 'market', expected: '2050.18' },
  { name: 'a sell market order from the ask', side: 'sell', orderKind: 'market', expected: '2050.92' },
];

for (const defaultCase of DEFAULT_STOP_LOSS_CASES) {
  test(`enableRiskStopLoss stages the default stop loss of ${defaultCase.name}`, () => {
    const ticket = mountTicket({ entry: '2050.00', orderKind: defaultCase.orderKind, stopLoss: '' });
    let returned: string | undefined;
    act(() => {
      returned = ticket.staging.current.enableRiskStopLoss(defaultCase.side, ENTRY);
    });

    const draft = ticket.stores.draft.getState();
    expect(returned).toBe(defaultCase.expected);
    expect(draft.stopLoss).toBe(defaultCase.expected);
    expect(draft.slOn).toBe(true);
    expect(draft.stagedOnChart).toBe(false);
    expect(screen.queryByText(NO_STOP_LOSS_FITS)).toBeNull();
  });
}

/** Entries no stop loss can be measured from: the positive-finite guard turns each of them away. */
const IMPOSSIBLE_ENTRIES: readonly { readonly name: string; readonly entryPrice: number }[] = [
  { name: 'zero', entryPrice: 0 },
  { name: 'negative', entryPrice: -ENTRY },
  { name: 'not a number', entryPrice: Number.NaN },
];

for (const impossible of IMPOSSIBLE_ENTRIES) {
  test(`enableRiskStopLoss reports the range and keeps the draft when the entry is ${impossible.name}`, () => {
    const ticket = mountTicket({ entry: '2050.00', orderKind: 'limit', stopLoss: '' });
    let returned: string | undefined;
    act(() => {
      returned = ticket.staging.current.enableRiskStopLoss('sell', impossible.entryPrice);
    });

    expect(returned).toBeUndefined();
    expect(ticket.stores.draft.getState().stopLoss).toBe('');
    expect(ticket.stores.draft.getState().slOn).toBe(false);
    expect(screen.getAllByText(NO_STOP_LOSS_FITS)).toHaveLength(1);
  });
}

/**
 * The drafts a stage runs on: risk sized (so the stop loss arms), on gold, with a 2049.00 stop loss of its own
 * and a typed volume. A stage that is not fresh keeps that stop loss; a fresh one re-enters and stages the
 * default from the bid entry it takes (2050.4), which lands 0.22 above it at 2050.62.
 */
const STAGE_CASES: readonly {
  readonly name: string;
  readonly fresh: OptionalFlag;
  readonly expectedEntry: string;
  readonly expectedStopLoss: string;
}[] = [
  {
    name: 'keeps the draft stop loss when the stage is not fresh',
    fresh: { kind: 'given', value: false },
    expectedEntry: '2050.00',
    expectedStopLoss: '2049.00',
  },
  {
    name: 'treats a stage whose fresh flag is left out as not fresh',
    fresh: { kind: 'omitted' },
    expectedEntry: '2050.00',
    expectedStopLoss: '2049.00',
  },
  {
    name: 'arms the default stop loss of the bid entry on a fresh stage',
    fresh: { kind: 'given', value: true },
    expectedEntry: '2050.4',
    expectedStopLoss: '2050.62',
  },
];

for (const stageCase of STAGE_CASES) {
  test(`stageOrderDraft ${stageCase.name}`, () => {
    const ticket = mountTicket({
      entry: '2050.00',
      orderKind: 'limit',
      stopLoss: '2049.00',
      unitsMode: 'money',
      riskAmount: '100',
      stagedOnChart: false,
      orderVolume: '0.5',
    });

    act(() => {
      callStageOrderDraft(ticket.staging.current.stageOrderDraft, stageCase.fresh);
    });

    const draft = ticket.stores.draft.getState();
    expect(draft.entry).toBe(stageCase.expectedEntry);
    expect(draft.stopLoss).toBe(stageCase.expectedStopLoss);
    expect(draft.slOn).toBe(true);
    expect(draft.stagedOnChart).toBe(true);
    expect(draft.orderVolume).toBe('0.5');
    expect(ticket.resets.count).toBe(0);
    expect(screen.queryByText(NO_STOP_LOSS_FITS)).toBeNull();
  });
}

test('enableRiskStopLoss measures with the quote of the latest render and keeps its identity', () => {
  const ticket = mountTicket({ entry: '2050.00', orderKind: 'market', stopLoss: '' });
  const committed = ticket.staging.current.enableRiskStopLoss;

  ticket.rerender(goldBridge({ ...QUOTE, bid: '2051.00', ask: '2051.30' }));
  const latest = ticket.staging.current.enableRiskStopLoss;

  let returned: string | undefined;
  act(() => {
    returned = committed('buy', ENTRY);
  });

  expect(latest).toBe(committed);
  // The Buy market stop measures from the bid of the render that committed: 2051.00 - 0.22.
  expect(returned).toBe('2050.78');
  expect(ticket.stores.draft.getState().stopLoss).toBe('2050.78');
  expect(ticket.stores.draft.getState().slOn).toBe(true);
});
