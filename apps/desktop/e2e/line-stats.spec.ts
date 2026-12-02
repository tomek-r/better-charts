import { expect, test } from '@playwright/test';
import { formatDuration } from '../src/features/tools/geometry/lineGeometry';
import {
  angleText,
  distanceText,
  durationText,
  joinText,
  pairText,
  percentText,
  pipSizeOf,
  pipsText,
  priceChangeText,
} from '../src/features/tools/lines/lineStats';

/**
 * The measures the info line's card reads from a two-point line, checked on their own: the pip size of a
 * quote, and the price, percent, pip, distance, angle and duration texts the card's rows show. Pure Node, no
 * browser.
 */

/** Two pane points 40 px apart across and 100 px down: 108 px apart, at −68.20°. */
const P1 = { x: 20, y: 100 };
const P2 = { x: 60, y: 200 };

test.describe('pipSizeOf', () => {
  test('a pip is ten price steps on a 3- or 5-decimal quote, and one step on every other', () => {
    expect(pipSizeOf(5)).toBeCloseTo(0.0001, 12);
    expect(pipSizeOf(3)).toBeCloseTo(0.01, 12);
    expect(pipSizeOf(2)).toBeCloseTo(0.01, 12);
    expect(pipSizeOf(1)).toBeCloseTo(0.1, 12);
  });
});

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

test.describe('pipsText', () => {
  test('a ten-step pip shows its tenth, and a one-step pip counts whole', () => {
    expect(pipsText(0.0025, 5)).toBe('25.0 pips');
    expect(pipsText(-0.0025, 5)).toBe('\u221225.0 pips');
    expect(pipsText(0.125, 3)).toBe('12.5 pips');
    expect(pipsText(0.5, 2)).toBe('50 pips');
  });

  test('a change the pane cannot measure has no text at all', () => {
    expect(pipsText(Number.NaN, 5)).toBe('');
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
