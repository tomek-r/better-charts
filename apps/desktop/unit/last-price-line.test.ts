// @vitest-environment jsdom
import { expect, test } from 'vitest';
import type { ISeriesApi } from 'lightweight-charts';
import type {
  PriceAxisTagsPrimitive,
  PriceAxisTagsState,
} from '../src/features/chart/engine/quotes/priceAxisTagsPrimitive';
import { PriceLineController } from '../src/features/chart/engine/quotes/priceLineController';
import type { ChartOverlayState } from '../src/features/chart/engine/surface/buildChartPlugins';
import type { LastPriceMode } from '../src/features/chart/engine/surface/chartScalesAppearance';

/** Three quote prices whose distances are exact in binary, so a shift lands them exactly where expected. */
const ASK = 11.25;
const BID = 11;
const LAST = 11.125;
/** The close the quote is moved onto: also exact in binary, so every shifted price is exact too. */
const DRAWN_CLOSE = 10.5;
const LAST_COLOR = '#3388ff';
/** The appearance the tests give the Bid and Ask labels while they hide them. */
const HIDDEN_PAIR_APPEARANCE = { mode: 'hidden', bid: '#dd4444', ask: '#22aa66' } as const;

/** The overlay state of a chart with no draft, no position and no quote yet. */
function emptyOverlayState(): ChartOverlayState {
  return {
    positions: { positions: [], orders: [], digits: 2, drag: null, hit: {} },
    staged: { order: null, digits: 2, hit: {} },
    priceLines: { digits: 2, hit: {} },
  } as unknown as ChartOverlayState;
}

/** A price-line controller on a fake chart, and what the fake recorded of the quotes it drew. */
interface QuoteRig {
  readonly lines: PriceLineController;
  /** Every state the axis tags were handed, the newest last. */
  readonly tagStates: PriceAxisTagsState[];
  /** How many times the overlay canvases were asked to repaint. */
  readonly paints: () => number;
}

/** A quote's three prices; the last price is missing while the broker has sent none. */
interface QuotePrices {
  readonly ask: number;
  readonly bid: number;
  readonly last?: number;
}

/** The quote the tests hand in unless a case of their own asks for another. */
const DEFAULT_QUOTE: QuotePrices = { ask: ASK, bid: BID, last: LAST };

/** What a test varies about the rig it starts from: the quote, the last price mode and the hidden labels. */
interface QuoteRigOptions {
  /** The quote the rig is handed on arrival. */
  quote?: QuotePrices;
  /** The last price mode; the appearance stays untouched, and so draws like MT5, when omitted. */
  lastMode?: LastPriceMode;
  /** Whether the Bid and Ask labels hide. */
  pairHidden?: boolean;
}

/** Builds the rig, applies the appearance the options ask for and hands the quote in, as a tick does. */
function quoteRig(options: QuoteRigOptions = {}): QuoteRig {
  const { quote = DEFAULT_QUOTE, lastMode, pairHidden = false } = options;
  const tagStates: PriceAxisTagsState[] = [];
  const record = (state: PriceAxisTagsState): void => {
    tagStates.push(state);
  };
  const priceTags = {
    update: record,
    updateForOverlay: record,
    applyOptions: () => undefined,
  } as unknown as PriceAxisTagsPrimitive;
  const candles = {
    createPriceLine: () => ({}),
    removePriceLine: () => undefined,
  } as unknown as ISeriesApi<'Candlestick'>;
  const lines = new PriceLineController(candles, emptyOverlayState(), priceTags);
  let paints = 0;
  lines.setOnQuoteOverlay(() => {
    paints += 1;
  });
  if (lastMode !== undefined) {
    lines.setLastPriceAppearance({ mode: lastMode, color: LAST_COLOR });
  }
  if (pairHidden) {
    lines.setBidAskAppearance(HIDDEN_PAIR_APPEARANCE);
  }
  lines.setBidAsk(quote.ask, quote.bid, quote.last);
  return { lines, tagStates, paints: () => paints };
}

test('follow MT5 draws the last price only while the candles end on it, and the anchor follows', () => {
  const rig = quoteRig();

  expect(rig.lines.quoteLines().last).toBeUndefined();
  expect(rig.lines.lastPriceState()).toMatchObject({ lineVisible: false, labelVisible: false });
  expect(rig.lines.anchorSide()).toBe('bid');

  rig.lines.setCandlesFollowLast(true);

  expect(rig.lines.quoteLines().last).toBe(LAST);
  expect(rig.lines.lastPriceState()).toMatchObject({ lineVisible: true, labelVisible: true });
  expect(rig.lines.anchorSide()).toBe('last');
});

test('the line and label drawing draws the last price while the candles end on the bid, keeping the Bid', () => {
  const rig = quoteRig({ lastMode: 'lineAndLabel' });

  expect(rig.lines.quoteLines().last).toBe(LAST);
  expect(rig.lines.lastPriceState()).toEqual({ lineVisible: true, labelVisible: true, color: LAST_COLOR });
  expect(rig.lines.anchorSide()).toBe('bid');
});

test('hidden draws no last price while the candles end on it, and keeps the Bid as the anchor', () => {
  const rig = quoteRig({ lastMode: 'hidden' });
  rig.lines.setCandlesFollowLast(true);

  expect(rig.lines.quoteLines().last).toBeUndefined();
  expect(rig.lines.anchorSide()).toBe('bid');
});

test('the line and label drawing draws nothing while the broker has sent no last price, keeping the Bid', () => {
  const rig = quoteRig({ lastMode: 'lineAndLabel', quote: { ask: ASK, bid: BID } });
  rig.lines.setCandlesFollowLast(true);

  expect(rig.lines.quoteLines().last).toBeUndefined();
  expect(rig.lines.lastPriceState()).toEqual({ lineVisible: false, labelVisible: false, color: LAST_COLOR });
  expect(rig.lines.anchorSide()).toBe('bid');
});

test('the line drawing draws the last price line alone, and keeps its tag and the countdown without it', () => {
  const rig = quoteRig({ lastMode: 'line' });
  rig.lines.setCandlesFollowLast(true);

  expect(rig.lines.quoteLines().last).toBe(LAST);
  expect(rig.lines.lastPriceState()).toEqual({ lineVisible: true, labelVisible: false, color: LAST_COLOR });
  expect(rig.lines.anchorSide()).toBe('bid');
  expect(rig.lines.countdownQuote()).toEqual({ ask: ASK, bid: BID });
  expect(rig.tagStates.at(-1)).toMatchObject({ pairHidden: false, anchorSide: 'bid', last: undefined });
});

test('the label drawing draws the last price tag alone, with no line, and anchors the axis on it', () => {
  const rig = quoteRig({ lastMode: 'label' });
  rig.lines.setCandlesFollowLast(true);

  expect(rig.lines.quoteLines().last).toBeUndefined();
  expect(rig.lines.lastPriceState()).toEqual({ lineVisible: false, labelVisible: true, color: LAST_COLOR });
  expect(rig.lines.anchorSide()).toBe('last');
  expect(rig.lines.drawnQuote()).toEqual({ ask: ASK, bid: BID, last: LAST });
  expect(rig.lines.countdownQuote()).toEqual({ ask: ASK, bid: BID, last: LAST });
  expect(rig.tagStates.at(-1)).toMatchObject({ pairHidden: false, anchorSide: 'last', last: LAST });
});

test('the drawn quote moves all three prices onto the drawn close from the last price', () => {
  const rig = quoteRig();
  rig.lines.setCandlesFollowLast(true);
  rig.lines.setDrawnClose(DRAWN_CLOSE);

  expect(rig.lines.drawnQuote()).toEqual({ ask: 10.625, bid: 10.375, last: DRAWN_CLOSE });
});

test('the drawn quote moves onto the close from the bid while the last price is still drawn', () => {
  const rig = quoteRig({ lastMode: 'lineAndLabel' });
  rig.lines.setDrawnClose(DRAWN_CLOSE);

  expect(rig.lines.drawnQuote()).toEqual({ ask: 10.75, bid: DRAWN_CLOSE, last: 10.625 });
});

test('the countdown takes the whole drawn quote while the Bid and Ask labels are drawn', () => {
  const rig = quoteRig({ lastMode: 'lineAndLabel' });

  expect(rig.lines.countdownQuote()).toEqual({ ask: ASK, bid: BID, last: LAST });
});

test('the countdown takes only the last price while the Bid and Ask labels hide and its label is drawn', () => {
  const rig = quoteRig({ lastMode: 'lineAndLabel', pairHidden: true });

  expect(rig.lines.countdownQuote()).toEqual({ last: LAST });
});

test('the countdown keeps the drawn quote while the Bid and Ask labels hide and no last price is drawn', () => {
  const rig = quoteRig({ lastMode: 'hidden', pairHidden: true });

  expect(rig.lines.countdownQuote()).toEqual({ ask: ASK, bid: BID });
});

test('with the Bid and Ask hidden the last price keeps its own line and tag', () => {
  const rig = quoteRig({ lastMode: 'lineAndLabel', pairHidden: true });

  const lines = rig.lines.quoteLines();
  expect(lines.visible).toBe(false);
  expect(lines.last).toBe(LAST);
  expect(rig.tagStates.at(-1)).toMatchObject({ pairHidden: true, last: LAST });
});

test('with the Bid and Ask hidden and no last price drawn, a new quote hands the tags no price at all', () => {
  const rig = quoteRig({ lastMode: 'hidden', pairHidden: true });

  expect(rig.tagStates.at(-1)).toEqual({});
});

test('with the Bid and Ask hidden a line-only last price draws its line and leaves the axis tags empty', () => {
  const rig = quoteRig({ lastMode: 'line', pairHidden: true });

  const lines = rig.lines.quoteLines();
  expect(lines.visible).toBe(false);
  expect(lines.last).toBe(LAST);
  expect(rig.lines.countdownQuote()).toEqual({ ask: ASK, bid: BID });
  expect(rig.tagStates.at(-1)).toEqual({});
});

test('a quote that moved only the last price answers true and asks for one overlay paint', () => {
  const rig = quoteRig();
  const paints = rig.paints();

  expect(rig.lines.setBidAsk(ASK, BID, LAST + 0.25)).toBe(true);
  expect(rig.paints()).toBe(paints + 1);
});

test('a quote that moved nothing answers false and asks for no overlay paint', () => {
  const rig = quoteRig();
  const paints = rig.paints();

  expect(rig.lines.setBidAsk(ASK, BID, LAST)).toBe(false);
  expect(rig.paints()).toBe(paints);
});
