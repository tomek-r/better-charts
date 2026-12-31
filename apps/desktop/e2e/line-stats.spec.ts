import { expect, test } from '@playwright/test';
import { formatDuration } from '../src/features/tools/geometry/lineGeometry';
import {
  angleText,
  distanceText,
  durationText,
  joinText,
  pairText,
  percentText,
  priceChangeText,
  ticksText,
} from '../src/features/tools/lines/lineStats';

/**
 * The measures the info line's card reads from a two-point line, checked on their own: the price, percent,
 * tick, distance, angle and duration texts the card's rows show. Pure Node, no browser.
 */

/** Two pane points 40 px apart across and 100 px down: 108 px apart, at −68.20°. */
const P1 = { x: 20, y: 100 };
const P2 = { x: 60, y: 200 };

/** The tick size a five-decimal quote provides, and the tick sizes of a two-decimal and a quarter-tick symbol. */
const FIVE_DECIMAL_TICK = 0.00001;
const TWO_DECIMAL_TICK = 0.01;
const QUARTER_TICK = 0.25;

test.describe('priceChangeText', () => {
  test('the change reads in the decimals the quote has, with the typographic minus when it falls', () => {
    expect(priceChangeText(0.0025, 5)).toBe('0.00250');
    expect(priceChangeText(-0.0025, 5)).toBe('\u22120.00250');
  });

  test('a change the pane cannot measure has no text at all', () => {
    expect(priceChangeText(Number.NaN, 5)).toBe('');
  });
});

test.describe('percentText', () => {
  test('the change reads as a percentage of the price it started from, to two decimals', () => {
    expect(percentText(0.0025, 1.1)).toBe('0.23%');
    expect(percentText(-0.0025, 1.1025)).toBe('\u22120.23%');
  });

  test('a first price of zero, which no percentage divides by, leaves the percent text out', () => {
    expect(percentText(1, 0)).toBe('');
  });
});

test.describe('ticksText', () => {
  test('a change counts in whole ticks of the size the symbol names', () => {
    expect(ticksText(0.0025, FIVE_DECIMAL_TICK)).toBe('250 ticks');
    expect(ticksText(-0.0025, FIVE_DECIMAL_TICK)).toBe('\u2212250 ticks');
    expect(ticksText(-245.67, TWO_DECIMAL_TICK)).toBe('\u221224567 ticks');
    expect(ticksText(1.5, QUARTER_TICK)).toBe('6 ticks');
  });

  test('positive and negative half ticks round to the same magnitude', () => {
    expect(ticksText(2.5 * QUARTER_TICK, QUARTER_TICK)).toBe('3 ticks');
    expect(ticksText(-2.5 * QUARTER_TICK, QUARTER_TICK)).toBe('\u22123 ticks');
  });

  test('a change too small to fill a tick reads as zero without a minus', () => {
    expect(ticksText(-0.004, TWO_DECIMAL_TICK)).toBe('0 ticks');
  });

  test('a change the pane cannot measure has no text at all', () => {
    expect(ticksText(Number.NaN, FIVE_DECIMAL_TICK)).toBe('');
  });
});

test.describe('distanceText, angleText and durationText', () => {
  test('the distance reads in whole CSS px and the angle in the degrees the pane shows', () => {
    expect(distanceText(P1, P2)).toBe('distance: 108 px');
    expect(angleText(P1, P2)).toBe('\u221268.20°');
  });

  test('a span reads the way the chart labels read it', () => {
    expect(durationText(120_000)).toBe(formatDuration(120_000));
  });
});

test.describe('pairText and joinText', () => {
  test('the second text stands in parentheses beside the first, and alone when the first is empty', () => {
    expect(pairText('a', 'b')).toBe('a (b)');
    expect(pairText('', 'b')).toBe('b');
  });

  test('the parts that carry text join as one row, the empty ones left out', () => {
    expect(joinText(['a', '', 'b'])).toBe('a, b');
  });
});
