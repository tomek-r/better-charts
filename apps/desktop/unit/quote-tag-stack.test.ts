import { expect, test } from 'vitest';
import { quoteTagTops, tagStackTops } from '../src/features/chart/engine/quotes/tagStack';

/** The price tag height these cases stack: one 12px tag in whole pixels. */
const TAG_HEIGHT = 20;

test('leaves the tags as they were while there is no last price to draw', () => {
  const tops = quoteTagTops({ askY: 100, bidY: 300, lastY: null, countdownUnder: 'last' }, TAG_HEIGHT);
  expect(tops).toEqual({ ...tagStackTops(100, 300, TAG_HEIGHT), last: NaN });
});

test('keeps every tag on its own price while the three prices are far apart', () => {
  const tops = quoteTagTops({ askY: 100, bidY: 300, lastY: 200, countdownUnder: 'last' }, TAG_HEIGHT);
  expect(tops).toEqual({ ask: 90, bid: 290, last: 190, countdown: 210, symbol: 230 });
});

test('stacks the ask above and the bid under the countdown while the prices are one tag apart', () => {
  const tops = quoteTagTops({ askY: 198, bidY: 202, lastY: 200, countdownUnder: 'last' }, TAG_HEIGHT);
  expect(tops).toEqual({ ask: 170, bid: 230, last: 190, countdown: 210, symbol: 250 });
});

test('stacks the ask and the bid under the countdown while the last price is above the ask', () => {
  const tops = quoteTagTops({ askY: 200, bidY: 210, lastY: 190, countdownUnder: 'last' }, TAG_HEIGHT);
  expect(tops).toEqual({ ask: 220, bid: 240, last: 180, countdown: 200, symbol: 260 });
});

test('stacks the ask and the last price above the bid while the countdown sits under the bid', () => {
  const tops = quoteTagTops({ askY: 198, bidY: 202, lastY: 200, countdownUnder: 'bid' }, TAG_HEIGHT);
  expect(tops).toEqual({ ask: 152, bid: 192, last: 172, countdown: 212, symbol: 232 });
});

test('anchors on the last price while the countdown is asked for under a missing bid', () => {
  const tops = quoteTagTops({ askY: 198, bidY: null, lastY: 200, countdownUnder: 'bid' }, TAG_HEIGHT);
  expect(tops).toEqual({ ask: 170, bid: NaN, last: 190, countdown: 210, symbol: 230 });
});

test('leaves the ask without a top while the ask has no coordinate', () => {
  const tops = quoteTagTops({ askY: null, bidY: 202, lastY: 200, countdownUnder: 'last' }, TAG_HEIGHT);
  expect(tops).toEqual({ ask: NaN, bid: 230, last: 190, countdown: 210, symbol: 250 });
});

test('puts the last price above the anchor and the ask further out while all three share one coordinate', () => {
  const tops = quoteTagTops({ askY: 200, bidY: 200, lastY: 200, countdownUnder: 'bid' }, TAG_HEIGHT);
  expect(tops).toEqual({ ask: 150, bid: 190, last: 170, countdown: 210, symbol: 230 });
});
