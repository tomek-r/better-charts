import { expect, test } from 'vitest';
import type { QuoteSide } from '../src/features/chart/engine/quotes/drawnQuote';
import { quoteTagTops, type QuoteTagTops } from '../src/features/chart/engine/quotes/tagStack';

/** The price tag height these cases stack: one 12px tag in whole pixels. */
const TAG_HEIGHT = 20;
/** The pane height these cases place the tags on, so every listed tag is on the pane. */
const PANE_HEIGHT = 1000;

function expectTagTops(
  askY: number | null,
  bidY: number | null,
  lastY: number | null,
  anchorSide: QuoteSide,
  expected: QuoteTagTops,
): void {
  const centres = { askY, bidY, lastY, anchorSide, paneHeight: PANE_HEIGHT };
  expect(quoteTagTops(centres, TAG_HEIGHT)).toEqual(expected);
}

test('stacks the Ask and Bid as a pair with the countdown under the lowest while there is no last price', () => {
  expectTagTops(100, 300, null, 'last', { ask: 90, bid: 290, last: NaN, countdown: 310, symbol: 330 });
});

test('keeps the far apart Ask and Bid on their own prices with the countdown under the Bid', () => {
  expectTagTops(100, 300, 200, 'last', { ask: 90, bid: 290, last: 190, countdown: 310, symbol: 330 });
});

test('stacks the Ask above and the Bid under the anchored Last Price while the prices are one tag apart', () => {
  expectTagTops(198, 202, 200, 'last', { ask: 170, bid: 210, last: 190, countdown: 230, symbol: 250 });
});

test('stacks the Ask and Bid below the anchored Last Price while the Last Price is above both', () => {
  expectTagTops(200, 210, 190, 'last', { ask: 200, bid: 220, last: 180, countdown: 240, symbol: 260 });
});

test('stacks the Ask and Last Price above the anchored Bid while the countdown follows the Bid', () => {
  expectTagTops(198, 202, 200, 'bid', { ask: 152, bid: 192, last: 172, countdown: 212, symbol: 232 });
});

test('anchors on the Last Price while the Bid is missing even when the Bid is asked for', () => {
  expectTagTops(198, null, 200, 'bid', { ask: 170, bid: NaN, last: 190, countdown: 210, symbol: 230 });
});

test('leaves the Ask without a top and stacks the countdown under the Bid while the Ask has no coordinate', () => {
  expectTagTops(null, 202, 200, 'last', { ask: NaN, bid: 210, last: 190, countdown: 230, symbol: 250 });
});

test('stacks the Last Price and Ask above the anchored Bid while all three share one coordinate', () => {
  expectTagTops(200, 200, 200, 'bid', { ask: 150, bid: 190, last: 170, countdown: 210, symbol: 230 });
});

test('ignores a Last Price box off the pane when placing the countdown under the lowest on-pane tag', () => {
  expectTagTops(100, 120, 1500, 'bid', { ask: 90, bid: 110, last: 1490, countdown: 130, symbol: 150 });
});

test('stacks an inverted Ask below the Bid and puts the countdown under the Ask while there is no last price', () => {
  expectTagTops(210, 200, null, 'last', { ask: 205, bid: 185, last: NaN, countdown: 225, symbol: 245 });
});

test('leaves the countdown and symbol unplaced while only the Ask is located', () => {
  expectTagTops(100, null, null, 'bid', { ask: 90, bid: NaN, last: NaN, countdown: NaN, symbol: NaN });
});
