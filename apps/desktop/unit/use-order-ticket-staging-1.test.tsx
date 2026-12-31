// @vitest-environment jsdom
import { act, cleanup, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeSessionFixture, createOrderTicketFixture } from './helpers/stagingFixtures';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketStaging } from '../src/features/order-ticket/stagedOrder/useOrderTicketStaging';
import type { BrokerSymbol, Candle, QuoteSnapshot } from '../src/shared/bridge/types';
import { ErrorNotifications, ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { brokerSymbolOf, candleOf, marketSnapshotOf, quoteOf } from './helpers/tradingData';

/** The wording the ticket shows when no stop loss fits the chart the user sees. */
const NO_STOP_FITS = 'No valid stop loss fits in the visible chart range. Zoom out or set SL manually.';

/** The callbacks the ticket holds of the staging hook. */
const STAGING_CALLBACKS = [
  'clearStagedWidget',
  'enableRiskStopLoss',
  'quoteEntryFor',
  'stageOrderDraft',
  'unstageOrderDraft',
] as const;

/** The bars and symbol metadata one case publishes on the chart's market store. */
interface MarketState {
  readonly instrument?: BrokerSymbol;
  readonly candles?: Candle[];
  readonly latestCandle?: Candle;
}

/** What a case swaps while the hook stays mounted: the ticket's draft stores and the session the chart reads. */
interface StagingSetup {
  readonly stores?: OrderTicketStores;
  readonly bridgeStores?: BridgeSessionStores;
}

interface StagingRig {
  readonly stores: OrderTicketStores;
  readonly bridgeStores: BridgeSessionStores;
  /** The staging callbacks of the render that committed last. */
  staging(): ReturnType<typeof useOrderTicketStaging>;
  rerender(next: StagingSetup): void;
}

/** A five-digit chart whose draft already carried a stop loss, and the stop loss the ticket kept. */
interface CarriedStopLossStaging {
  readonly rig: StagingRig;
  readonly keptStopLoss: string | undefined;
}

/** A broker symbol of a five-digit pair's sizes; a case names only the sizes it varies, and carries no tick values. */
function brokerSymbol(overrides: Partial<BrokerSymbol> = {}): BrokerSymbol {
  return brokerSymbolOf({
    volumeMax: '100',
    tickValueProfit: undefined,
    tickValueLoss: undefined,
    tickValueCurrency: undefined,
    ...overrides,
  });
}

/** The usual five-digit symbol: its stop distance rule asks for 20 ticks of margin, 0.0002 in price. */
const FIVE_DIGIT_SYMBOL = brokerSymbol();

/** A two-digit symbol whose required stop distance is 0.20 in price. */
const TWO_DIGIT_SYMBOL = brokerSymbol({ digits: 2, tickSize: '0.01', pointSize: '0.01' });

/** A symbol whose required stop distance (0.0003) is wider than the entry the warning case stages. */
const WIDE_STOP_SYMBOL = brokerSymbol({ stopsLevel: 30 });

function candle(close: string): Candle {
  return candleOf({ open: close, high: close, low: close, close, tickVolume: 12, spread: 1, realVolume: 0 });
}

function liveQuote(bid: string, ask: string): QuoteSnapshot {
  return quoteOf('EURUSD', bid, ask, { last: ask, volume: 3, volumeReal: '3', flags: 6 });
}

/** The session stores as a case publishes them: the market's symbol, bars and live bar, and the quote. */
function sessionStores(market: MarketState, quote?: QuoteSnapshot): BridgeSessionStores {
  const stores = createBridgeSessionFixture();
  stores.market.setState({
    instrument: market.instrument,
    snapshot: marketSnapshotOf({ symbol: undefined, timeframe: undefined, candles: market.candles ?? [] }),
    latestCandle: market.latestCandle,
  });
  stores.quote.setState({ quote });
  return stores;
}

/** A five-digit chart holding one bar and a live quote: the market a staged draft starts from. */
function quotedChart(): BridgeSessionStores {
  const market = { instrument: FIVE_DIGIT_SYMBOL, candles: [candle('1.05000')] };
  return sessionStores(market, liveQuote('1.09990', '1.10000'));
}

/** The one thing the hook needs of its ticket; staging hands the draft back only when the ticket unstages. */
const resetOrderDraft = (): void => undefined;

const wrapper = ({ children }: { children: ReactNode }) => (
  <ErrorNotificationsProvider>
    {children}
    <ErrorNotifications />
  </ErrorNotificationsProvider>
);

/** Runs one staging call the way the ticket does, inside act, and answers what it returned. */
function staged<T>(callback: () => T): T | undefined {
  let answer: T | undefined;
  act(() => {
    answer = callback();
  });
  return answer;
}

/**
 * Mounts the staging hook on a chart with no controller, so the stop prices come from the symbol and the
 * entry alone, and renders the notifications the hook raises beside the hook.
 */
function renderStaging(setup: StagingSetup = {}): StagingRig {
  const stores = setup.stores ?? createOrderTicketFixture();
  const bridgeStores = setup.bridgeStores ?? sessionStores({});
  const chart: { current: null } = { current: null };
  const stagedOrderState = { current: { order: null, digits: 5, hit: {} } };
  const instrumentDigitsRef: { current: number | undefined } = { current: undefined };
  const stagedActiveRef = { current: false };
  const hook = renderHook(
    (current: StagingSetup) =>
      useOrderTicketStaging(
        {
          chart,
          stagedOrderState,
          instrumentDigitsRef,
          stagedActiveRef,
          bridgeStores: current.bridgeStores ?? bridgeStores,
        },
        current.stores ?? stores,
        resetOrderDraft,
      ),
    { wrapper, initialProps: setup },
  );
  return {
    stores,
    bridgeStores,
    staging: () => hook.result.current,
    rerender: (next) => hook.rerender({ ...setup, ...next }),
  };
}

/** Mounts the staging hook on a chart of the given symbol, with the draft the case starts from. */
function renderOnInstrument(instrument: BrokerSymbol, draft: Partial<OrderTicketDraftStore>): StagingRig {
  const rig = renderStaging({ bridgeStores: sessionStores({ instrument }) });
  rig.stores.draft.setState(draft);
  return rig;
}

/** Sets the draft a case arranges, then stages its buy side the way the ticket's stage button does. */
function stageBuy(rig: StagingRig, draft: Partial<OrderTicketDraftStore>): void {
  rig.stores.draft.setState(draft);
  staged(() => rig.staging().stageOrderDraft('buy'));
}

/**
 * Mounts a five-digit chart whose draft already carries a stop loss of 1.08000, then switches the
 * ticket's stop loss on at 1.085 the way the ticket's SL button does, and answers the rig and the
 * stop loss the draft kept.
 */
function enableStopLossOnCarriedDraft(): CarriedStopLossStaging {
  const rig = renderOnInstrument(FIVE_DIGIT_SYMBOL, { stopLoss: '1.08000', slOn: false });
  const keptStopLoss = staged(() => rig.staging().enableRiskStopLoss('buy', 1.085));
  return { rig, keptStopLoss };
}

/** Expects the staging run to have left the draft off the chart and its entry as the case wrote it. */
function expectNotStaged(rig: StagingRig, entry: string): void {
  expect(rig.stores.draft.getState().stagedOnChart).toBe(false);
  expect(rig.stores.draft.getState().entry).toBe(entry);
}

afterEach(cleanup);

test('the staging hook hands back every callback the ticket calls', () => {
  const staging = renderStaging().staging();

  expect(Object.keys(staging).sort()).toEqual([...STAGING_CALLBACKS]);
  for (const name of STAGING_CALLBACKS) {
    expect(typeof staging[name], name).toBe('function');
  }
});

test('the draft keeps the stop loss it already carries and switches the SL on', () => {
  const { rig, keptStopLoss } = enableStopLossOnCarriedDraft();

  expect(keptStopLoss).toBe('1.08000');
  expect(rig.stores.draft.getState().stopLoss).toBe('1.08000');
  expect(rig.stores.draft.getState().slOn).toBe(true);
});

test('a stop loss of only spaces is no stop loss the draft carries', () => {
  const rig = renderOnInstrument(FIVE_DIGIT_SYMBOL, { stopLoss: '   ', slOn: false });

  // The five-digit symbol prices the minimum distance 0.0002 below 1.085.
  const computed = staged(() => rig.staging().enableRiskStopLoss('buy', 1.085));

  expect(computed).toBe('1.08478');
  expect(rig.stores.draft.getState().stopLoss).toBe('1.08478');
});

test('an explicit overwrite replaces the stop loss the draft carries', () => {
  const rig = renderOnInstrument(FIVE_DIGIT_SYMBOL, { stopLoss: '1.08000', slOn: false });

  const replaced = staged(() => rig.staging().enableRiskStopLoss('buy', 1.085, true));

  expect(replaced).toBe('1.08478');
  expect(rig.stores.draft.getState().stopLoss).toBe('1.08478');
  expect(rig.stores.draft.getState().slOn).toBe(true);
});

test('no stop fits the visible range: the ticket warns and leaves the exits alone', () => {
  const rig = renderOnInstrument(WIDE_STOP_SYMBOL, { stopLoss: '', slOn: false });

  // Every candidate lies below zero, so no stop loss the symbol would accept exists for this entry.
  const missing = staged(() => rig.staging().enableRiskStopLoss('buy', 0.0001));

  expect(missing).toBeUndefined();
  expect(rig.stores.draft.getState().slOn).toBe(false);
  expect(rig.stores.draft.getState().stopLoss).toBe('');
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(screen.getByText(NO_STOP_FITS)).toBeDefined();
});

test('the ticket callback sizes the stop loss from the draft the store holds', () => {
  const { rig, keptStopLoss } = enableStopLossOnCarriedDraft();

  expect(keptStopLoss).toBe('1.08000');
  expect(rig.stores.draft.getState().slOn).toBe(true);

  rig.stores.draft.setState({ stopLoss: '1.07000' });
  const reread = staged(() => rig.staging().enableRiskStopLoss('buy', 1.085));
  expect(reread).toBe('1.07000');
});

test('the stop loss callback sizes from the stores the render that committed last handed it', () => {
  const rig = renderStaging({ bridgeStores: sessionStores({ instrument: FIVE_DIGIT_SYMBOL }) });
  const firstCallback = rig.staging().enableRiskStopLoss;
  const nextStores = createOrderTicketFixture();
  const nextBridgeStores = sessionStores({ instrument: TWO_DIGIT_SYMBOL });

  rig.rerender({ stores: nextStores, bridgeStores: nextBridgeStores });

  // The ticket holds one stable callback and reads the stores of the render that committed last.
  const secondCallback = rig.staging().enableRiskStopLoss;
  expect(secondCallback).toBe(firstCallback);

  // The two-digit symbol prices the minimum distance 0.20 below 100.
  const computed = staged(() => secondCallback('buy', 100));

  expect(computed).toBe('99.78');
  expect(nextStores.draft.getState().stopLoss).toBe('99.78');
  expect(nextStores.draft.getState().slOn).toBe(true);
  expect(rig.stores.draft.getState().stopLoss).toBe('');
  expect(rig.stores.draft.getState().slOn).toBe(false);
});

test('the entry a draft starts from is the quote side of its own side', () => {
  const market = { candles: [candle('1.05000')], latestCandle: candle('1.06000') };
  const rig = renderStaging({ bridgeStores: sessionStores(market, liveQuote('1.09990', '1.10000')) });

  expect(rig.staging().quoteEntryFor('buy')).toBe(1.1);
  expect(rig.staging().quoteEntryFor('sell')).toBe(1.0999);
});

test('without a quote the entry falls back to the last candle close', () => {
  const rig = renderStaging({ bridgeStores: sessionStores({ candles: [candle('1.04000'), candle('1.05000')] }) });

  expect(rig.staging().quoteEntryFor('buy')).toBe(1.05);
});

test('the live bar close wins over the last candle of the snapshot', () => {
  const market = { candles: [candle('1.05000')], latestCandle: candle('1.06000') };
  const rig = renderStaging({ bridgeStores: sessionStores(market) });

  expect(rig.staging().quoteEntryFor('buy')).toBe(1.06);
});

test('a chart with neither bars nor a quote has no entry price', () => {
  const rig = renderStaging();

  expect(rig.staging().quoteEntryFor('buy')).toBeNaN();
});

test('the entry reader is rebuilt when the session stores it reads change', () => {
  const rig = renderStaging({ bridgeStores: sessionStores({ candles: [candle('1.05000')] }) });
  const firstReader = rig.staging().quoteEntryFor;

  rig.rerender({ bridgeStores: sessionStores({}, liveQuote('1.09990', '1.10000')) });

  const secondReader = rig.staging().quoteEntryFor;
  expect(secondReader).not.toBe(firstReader);
  expect(secondReader('buy')).toBe(1.1);
});

test('staging a draft with a usable entry keeps it and puts the draft on the chart', () => {
  const rig = renderStaging({ bridgeStores: quotedChart() });
  rig.stores.draft.setState({ entry: '1.08500', orderVolume: '0.10', unitsMode: 'units' });
  rig.stores.coordination.submitSwapPendingRef.current = true;

  staged(() => rig.staging().stageOrderDraft('buy'));

  expect(rig.stores.draft.getState().entry).toBe('1.08500');
  expect(rig.stores.draft.getState().orderVolume).toBe('0.10');
  expect(rig.stores.draft.getState().stagedOnChart).toBe(true);
  expect(rig.stores.coordination.submitSwapPendingRef.current).toBe(false);
});

/** The two entries that fall back to the side quote: a blank one and a zero one. */
const SIDE_QUOTE_ENTRY_CASES: readonly { title: string; entry: string }[] = [
  { title: 'staging without an entry takes the side quote and tickets it', entry: '' },
  { title: 'an entry of zero is replaced by the side quote', entry: '0' },
];

for (const sideQuoteCase of SIDE_QUOTE_ENTRY_CASES) {
  test(sideQuoteCase.title, () => {
    const rig = renderStaging({ bridgeStores: quotedChart() });
    stageBuy(rig, { entry: sideQuoteCase.entry, orderVolume: '0.10', unitsMode: 'units' });

    expect(rig.stores.draft.getState().entry).toBe('1.1');
    expect(rig.stores.draft.getState().stagedOnChart).toBe(true);
  });
}

test('a live bar alone stages the draft from its close', () => {
  const market = { instrument: FIVE_DIGIT_SYMBOL, latestCandle: candle('1.06000') };
  const rig = renderStaging({ bridgeStores: sessionStores(market) });
  stageBuy(rig, { entry: '', orderVolume: '0.10', unitsMode: 'units' });

  expect(rig.stores.draft.getState().entry).toBe('1.06');
  expect(rig.stores.draft.getState().stagedOnChart).toBe(true);
});

test('staging without symbol metadata sizes the entry and the volume from the defaults', () => {
  const rig = renderStaging({ bridgeStores: sessionStores({ candles: [candle('1.05000')] }) });
  stageBuy(rig, { entry: '', orderVolume: '   ', unitsMode: 'units' });

  expect(rig.stores.draft.getState().entry).toBe('1.05');
  expect(rig.stores.draft.getState().orderVolume).toBe('1');
  expect(rig.stores.draft.getState().stagedOnChart).toBe(true);
});

test('a chart with no bars at all stages nothing', () => {
  const rig = renderStaging({ bridgeStores: sessionStores({}, liveQuote('1.09990', '1.10000')) });
  stageBuy(rig, { entry: '1.08500', orderVolume: '0.10', unitsMode: 'units' });

  expectNotStaged(rig, '1.08500');
});

test('a quote that is not a price stages nothing', () => {
  const session = sessionStores({ candles: [candle('1.05000')] }, liveQuote('1.09990', 'not-a-price'));
  const rig = renderStaging({ bridgeStores: session });
  stageBuy(rig, { entry: '', orderVolume: '0.10', unitsMode: 'units' });

  expectNotStaged(rig, '');
});

test('a fallback entry of zero stages nothing', () => {
  const rig = renderStaging({ bridgeStores: sessionStores({ candles: [candle('')] }) });
  stageBuy(rig, { entry: '', orderVolume: '0.10', unitsMode: 'units' });

  expectNotStaged(rig, '');
});
