// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { BarCountdownState } from '../src/features/chart/engine/barCountdown/barCountdownOptions';
import { BarCountdownPrimitive } from '../src/features/chart/engine/barCountdown/barCountdownPrimitive';
import { BrokerTime } from '../src/features/chart/engine/brokerTime/brokerTime';
import type { QuoteSide } from '../src/features/chart/engine/quotes/drawnQuote';
import { PriceAxisTagsPrimitive } from '../src/features/chart/engine/quotes/priceAxisTagsPrimitive';
import { priceTagHeight } from '../src/features/chart/engine/quotes/tagStack';
import { attachPriceTags, FONT_SIZE, PANE_HEIGHT, type FakeChartOptions } from './helpers/attachedPriceTags';

const ASK_COLOR = '#22aa66';
const BID_COLOR = '#dd4444';
const LAST_COLOR = '#3388ff';
const ASK_PRICE = 101;
const BID_PRICE = 100;
const LAST_PRICE = 100.5;
/** Height of every axis tag the fake chart draws, from its font size. */
const TAG_HEIGHT = priceTagHeight(FONT_SIZE);
/** An N-tick interval, which the countdown counts in ticks and so needs no clock. */
const TICK_INTERVAL = 'T100';
/** Width the fake canvas measures every character at, which only has to be a constant. */
const CHAR_WIDTH = 6;

/** A tag box the fake axis canvas recorded: the rectangle `paintTag` filled and the colour it used. */
interface PaintedTag {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly color: string;
}

interface FakeAxisCanvas {
  readonly context: CanvasRenderingContext2D;
  readonly tags: PaintedTag[];
}

/** A fake 2D context recording the tag boxes `paintTag` fills, and measuring text in fixed cells. */
function fakeAxisCanvas(): FakeAxisCanvas {
  const tags: PaintedTag[] = [];
  let box = { left: 0, top: 0, width: 0, height: 0 };
  let fill = '';
  const context = {
    get fillStyle(): string {
      return fill;
    },
    set fillStyle(color: string) {
      fill = color;
    },
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
    save: () => undefined,
    restore: () => undefined,
    beginPath: () => undefined,
    roundRect: (left: number, top: number, width: number, height: number) => {
      box = { left, top, width, height };
    },
    fill: () => {
      tags.push({ ...box, color: fill });
    },
    fillText: () => undefined,
    measureText: (text: string) => ({ width: text.length * CHAR_WIDTH }),
  };
  return { context: context as unknown as CanvasRenderingContext2D, tags };
}

let axis: FakeAxisCanvas;

beforeEach(() => {
  axis = fakeAxisCanvas();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => axis.context);
  // The width read the primitives schedule after a paint is not part of these tests.
  vi.stubGlobal('requestAnimationFrame', () => 0);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Whole-pixel top of a tag box centred on `price`, which the fake chart's coordinate of it equals. */
function centredTop(price: number): number {
  return Math.round(price - TAG_HEIGHT / 2);
}

/** The tags primitive the fake chart draws, in the test's own tag colours and without the symbol tag. */
function priceTags(options: FakeChartOptions = {}): PriceAxisTagsPrimitive {
  const primitive = new PriceAxisTagsPrimitive({
    askColor: ASK_COLOR,
    bidColor: BID_COLOR,
    lastColor: LAST_COLOR,
    symbolNameLabel: false,
  });
  attachPriceTags(primitive, options);
  return primitive;
}

test('the last price tag is painted in the last colour at the box centred on its price', () => {
  const tags = priceTags({ priceDigits: 1 });

  tags.update({ last: LAST_PRICE });
  tags.paintTo(axis.context, PANE_HEIGHT);

  expect(axis.tags).toStrictEqual([
    {
      left: 0,
      top: centredTop(LAST_PRICE),
      width: expect.any(Number),
      height: TAG_HEIGHT,
      color: LAST_COLOR,
    },
  ]);
});

test('with the Bid and Ask tags hidden, only the last price tag is painted', () => {
  const tags = priceTags({ priceDigits: 1 });

  tags.update({ ask: ASK_PRICE, bid: BID_PRICE, last: LAST_PRICE, pairHidden: true });
  tags.paintTo(axis.context, PANE_HEIGHT);

  expect(axis.tags.length).toBe(1);
  expect(axis.tags[0].color).toBe(LAST_COLOR);
});

test('with the Bid and Ask tags hidden, the last price tag stays on its own price just above the hidden Bid', () => {
  const tags = priceTags({ priceDigits: 1 });

  // The fake chart draws a price at its own coordinate, so five above the Bid's coordinate is five less.
  tags.update({ bid: BID_PRICE, last: BID_PRICE - 5, pairHidden: true, anchorSide: 'bid' });
  tags.paintTo(axis.context, PANE_HEIGHT);

  expect(axis.tags.length).toBe(1);
  expect(axis.tags[0].top).toBe(centredTop(BID_PRICE - 5));
});

/** The tags primitive on the fake chart, with a counter of the chart repaints it has asked for. */
function countingPriceTags(): { tags: PriceAxisTagsPrimitive; repaints: () => number } {
  const counter = { repaints: 0 };
  const tags = priceTags({
    onRequestUpdate: () => {
      counter.repaints += 1;
    },
  });
  return { tags, repaints: () => counter.repaints };
}

test('a quote state that did not change asks for no chart repaint', () => {
  const { tags, repaints } = countingPriceTags();
  const state = { ask: ASK_PRICE, bid: BID_PRICE, last: LAST_PRICE, anchorSide: 'last' as const };

  tags.update(state);
  tags.update(state);

  expect(repaints()).toBe(1);
});

test('a changed last price alone asks for a chart repaint', () => {
  const { tags, repaints } = countingPriceTags();
  tags.update({ ask: ASK_PRICE, bid: BID_PRICE, last: LAST_PRICE });
  const before = repaints();

  tags.update({ ask: ASK_PRICE, bid: BID_PRICE, last: LAST_PRICE + 0.1 });

  expect(repaints()).toBe(before + 1);
});

/**
 * The countdown primitive on the fake chart, counting an N-tick bar so it needs no live broker tick
 * and runs no timer.
 */
function countdown(): BarCountdownPrimitive {
  const primitive = new BarCountdownPrimitive(new BrokerTime());
  attachPriceTags(primitive);
  return primitive;
}

/** A connected chart's countdown state, on an N-tick bar whose newest bar has grouped no tick yet. */
function countdownState(anchorSide: QuoteSide): BarCountdownState {
  return {
    symbol: 'EURUSD',
    timeframe: TICK_INTERVAL,
    newestBarTicks: 0,
    anchorPrice: BID_PRICE,
    askPrice: ASK_PRICE,
    lastPrice: LAST_PRICE,
    anchorSide,
    connected: true,
    suspended: false,
    chartTypeBars: false,
  };
}

/** The single tag the countdown primitive paints for a chart state anchored at `anchorSide`. */
function paintedCountdownTag(anchorSide: QuoteSide): PaintedTag {
  const primitive = countdown();

  primitive.update(countdownState(anchorSide));
  primitive.paintTo(axis.context, PANE_HEIGHT);

  expect(axis.tags.length).toBe(1);
  return axis.tags[0];
}

test('with the candles ending on the last price, the countdown sits under the lowest drawn price tag', () => {
  // The Ask's coordinate lies below the anchor's, so it is the lowest drawn tag.
  expect(paintedCountdownTag('last').top).toBe(centredTop(LAST_PRICE) + 2 * TAG_HEIGHT);
});

test('with the candles ending on the Bid, the countdown sits under the lowest drawn price tag', () => {
  // The Ask stacks lowest, two boxes below the anchored Bid; the countdown follows it.
  expect(paintedCountdownTag('bid').top).toBe(centredTop(BID_PRICE) + 3 * TAG_HEIGHT);
});
