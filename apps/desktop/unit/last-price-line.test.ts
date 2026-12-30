// @vitest-environment jsdom
import { expect, test } from 'vitest';
import type { ISeriesApi } from 'lightweight-charts';
import type {
  PriceAxisTagsPrimitive,
  PriceAxisTagsState,
} from '../src/features/chart/engine/quotes/priceAxisTagsPrimitive';
import { PriceLineController } from '../src/features/chart/engine/quotes/priceLineController';
import type { ChartOverlayState } from '../src/features/chart/engine/surface/buildChartPlugins';

/** Three quote prices whose distances are exact in binary, so a shift lands them exactly where expected. */
const ASK = 11.25;
const BID = 11;
const LAST = 11.125;
/** The close the quote is moved onto: also exact in binary, so every shifted price is exact too. */
const DRAWN_CLOSE = 10.5;
const LAST_COLOR = '#3388ff';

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

/** Builds the rig: a fake price-line host, a fake tags primitive and an overlay paint counter. */
function quoteRig(): QuoteRig {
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
  return { lines, tagStates, paints: () => paints };
}

test('follow MT5 draws the last price only while the candles end on it, and the countdown follows', () => {
  const rig = quoteRig();
  rig.lines.setBidAsk(ASK, BID, LAST);

  expect(rig.lines.quoteLines().last).toBeUndefined();
  expect(rig.lines.countdownUnder()).toBe('bid');

  rig.lines.setCandlesFollowLast(true);

  expect(rig.lines.quoteLines().last).toBe(LAST);
  expect(rig.lines.countdownUnder()).toBe('last');
});

test('always draws the last price while the candles end on the bid, and keeps the countdown under the bid', () => {
  const rig = quoteRig();
  rig.lines.setLastPriceAppearance({ mode: 'always', color: LAST_COLOR });
  rig.lines.setBidAsk(ASK, BID, LAST);

  expect(rig.lines.quoteLines().last).toBe(LAST);
  expect(rig.lines.countdownUnder()).toBe('bid');
});

test('hidden draws no last price while the candles end on it, and keeps the countdown under the bid', () => {
  const rig = quoteRig();
  rig.lines.setLastPriceAppearance({ mode: 'hidden', color: LAST_COLOR });
  rig.lines.setCandlesFollowLast(true);
  rig.lines.setBidAsk(ASK, BID, LAST);

  expect(rig.lines.quoteLines().last).toBeUndefined();
  expect(rig.lines.countdownUnder()).toBe('bid');
});

test('always draws nothing while the broker has sent no last price, and keeps the countdown under the bid', () => {
  const rig = quoteRig();
  rig.lines.setLastPriceAppearance({ mode: 'always', color: LAST_COLOR });
  rig.lines.setCandlesFollowLast(true);
  rig.lines.setBidAsk(ASK, BID);

  expect(rig.lines.quoteLines().last).toBeUndefined();
  expect(rig.lines.lastPriceState().visible).toBe(false);
  expect(rig.lines.countdownUnder()).toBe('bid');
});

test('the drawn quote moves all three prices onto the drawn close from the last price', () => {
  const rig = quoteRig();
  rig.lines.setCandlesFollowLast(true);
  rig.lines.setBidAsk(ASK, BID, LAST);
  rig.lines.setDrawnClose(DRAWN_CLOSE);

  expect(rig.lines.drawnQuote()).toEqual({ ask: 10.625, bid: 10.375, last: DRAWN_CLOSE });
});

test('the drawn quote moves onto the close from the bid while the always mode still draws the last price', () => {
  const rig = quoteRig();
  rig.lines.setLastPriceAppearance({ mode: 'always', color: LAST_COLOR });
  rig.lines.setBidAsk(ASK, BID, LAST);
  rig.lines.setDrawnClose(DRAWN_CLOSE);

  expect(rig.lines.drawnQuote()).toEqual({ ask: 10.75, bid: DRAWN_CLOSE, last: 10.625 });
});

test('with the Bid and Ask hidden the last price keeps its own line and tag', () => {
  const rig = quoteRig();
  rig.lines.setLastPriceAppearance({ mode: 'always', color: LAST_COLOR });
  rig.lines.setBidAskAppearance({ mode: 'hidden', bid: '#dd4444', ask: '#22aa66' });
  rig.lines.setBidAsk(ASK, BID, LAST);

  const lines = rig.lines.quoteLines();
  expect(lines.visible).toBe(false);
  expect(lines.last).toBe(LAST);
  expect(rig.tagStates.at(-1)).toMatchObject({ pairHidden: true, last: LAST });
});

test('with the Bid and Ask hidden and no last price drawn, a new quote hands the tags no price at all', () => {
  const rig = quoteRig();
  rig.lines.setLastPriceAppearance({ mode: 'hidden', color: LAST_COLOR });
  rig.lines.setBidAskAppearance({ mode: 'hidden', bid: '#dd4444', ask: '#22aa66' });
  rig.lines.setBidAsk(ASK, BID, LAST);

  expect(rig.tagStates.at(-1)).toEqual({});
});

test('a quote that moved only the last price answers true and asks for one overlay paint', () => {
  const rig = quoteRig();
  rig.lines.setBidAsk(ASK, BID, LAST);
  const paints = rig.paints();

  expect(rig.lines.setBidAsk(ASK, BID, LAST + 0.25)).toBe(true);
  expect(rig.paints()).toBe(paints + 1);
});

test('a quote that moved nothing answers false and asks for no overlay paint', () => {
  const rig = quoteRig();
  rig.lines.setBidAsk(ASK, BID, LAST);
  const paints = rig.paints();

  expect(rig.lines.setBidAsk(ASK, BID, LAST)).toBe(false);
  expect(rig.paints()).toBe(paints);
});
