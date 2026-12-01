import { expect, test } from '@playwright/test';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import {
  clipLineToRect,
  distanceToLine,
  distanceToSegment,
  formatDuration,
  pointInPolygon,
  screenAngleDegrees,
} from '../src/features/tools/geometry/lineGeometry';
import {
  computePitchforkGeometry,
  type PitchforkRay,
  type PitchforkSegment,
  type PitchforkVariant,
  type SlotPricePoint,
} from '../src/features/tools/pitchforks/pitchforkGeometry';
import { computeLinearRegression } from '../src/features/tools/channels/regressionMath';

/**
 * The geometry the line, channel, pitchfork and regression drawings are built on, checked on its own:
 * clipping a line to the plot area, measuring a pointer's distance to one, telling whether a point lies
 * inside a closed shape, naming an angle and a span, fitting a line through a slice of bars, and placing
 * a pitchfork's median for each of its four variants. Pure Node, no browser.
 */

/** A plot area 100 px wide and 50 px tall, the box every clip below is measured against. */
const RECT = { width: 100, height: 50 };

/** A square on the pane: the closed shape the fill hit test asks about. */
const SQUARE = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

test.describe('clipLineToRect', () => {
  test('a segment already inside the plot area is left where it is', () => {
    expect(clipLineToRect(10, 10, 40, 40, RECT, false, false)).toEqual({ x1: 10, y1: 10, x2: 40, y2: 40 });
  });

  test('a segment reaching past both sides is cut to the plot area', () => {
    expect(clipLineToRect(-50, 25, 150, 25, RECT, false, false)).toEqual({ x1: 0, y1: 25, x2: 100, y2: 25 });
  });

  test('each extension switch reaches its own end of the line out to the plot area', () => {
    expect(clipLineToRect(10, 10, 40, 10, RECT, false, true)).toEqual({ x1: 10, y1: 10, x2: 100, y2: 10 });
    expect(clipLineToRect(10, 10, 40, 10, RECT, true, false)).toEqual({ x1: 0, y1: 10, x2: 40, y2: 10 });
  });

  test('a vertical segment is cut to the plot area but never stretched sideways', () => {
    expect(clipLineToRect(50, -10, 50, 60, RECT, true, true)).toEqual({ x1: 50, y1: 0, x2: 50, y2: 50 });
  });

  test('a line that misses the plot area clips to nothing', () => {
    expect(clipLineToRect(-10, -10, -20, -20, RECT, false, false)).toBeNull();
  });

  test('a coordinate the chart cannot place clips to nothing, so no path of NaN is stroked', () => {
    expect(clipLineToRect(Number.NaN, 10, 40, 40, RECT, false, false)).toBeNull();
  });

  test('a segment of no length is that point inside the plot area and nothing outside it', () => {
    expect(clipLineToRect(50, 20, 50, 20, RECT, false, false)).toEqual({ x1: 50, y1: 20, x2: 50, y2: 20 });
    expect(clipLineToRect(150, 20, 150, 20, RECT, false, false)).toBeNull();
  });
});

test.describe('distanceToSegment and distanceToLine', () => {
  test('the distance to a segment stops at its nearer end', () => {
    expect(distanceToSegment(0, 0, 10, 0, 20, 0)).toBe(10);
    expect(distanceToSegment(15, 3, 10, 0, 20, 0)).toBe(3);
  });

  test('a line extended past an end reaches a point the bare segment does not', () => {
    expect(distanceToLine(0, 0, 10, 0, 20, 0, true, false)).toBe(0);
    expect(distanceToLine(0, 0, 10, 0, 20, 0, false, false)).toBe(10);
  });

  test('two coinciding ends measure from that one point, which names no line', () => {
    expect(distanceToSegment(8, 9, 5, 5, 5, 5)).toBe(5);
  });
});

test.describe('pointInPolygon', () => {
  test('a point inside the square is in, and every side around it is out', () => {
    expect(pointInPolygon(5, 5, SQUARE)).toBe(true);
    expect(pointInPolygon(15, 5, SQUARE)).toBe(false);
    expect(pointInPolygon(-1, 5, SQUARE)).toBe(false);
    expect(pointInPolygon(5, 11, SQUARE)).toBe(false);
  });

  test('fewer than three vertices enclose nothing', () => {
    expect(pointInPolygon(5, 5, [])).toBe(false);
  });
});

test.describe('screenAngleDegrees', () => {
  test('the pane angle counts up as positive, the way the user reads a rising line', () => {
    expect(screenAngleDegrees(0, 100, 100, 100)).toBe(0);
    expect(screenAngleDegrees(0, 100, 100, 0)).toBe(45);
    expect(screenAngleDegrees(0, 100, 100, 200)).toBe(-45);
    expect(screenAngleDegrees(0, 0, -10, 0)).toBe(180);
  });
});

test.describe('formatDuration', () => {
  test('a span reads in at most two units, largest first', () => {
    expect(formatDuration(8_000)).toBe('8s');
    expect(formatDuration(90_000)).toBe('1m 30s');
    expect(formatDuration(4_500_000)).toBe('1h 15m');
    expect(formatDuration(93_600_000)).toBe('1d 2h');
  });

  test('a whole unit carries no zero of the next one down', () => {
    expect(formatDuration(3_600_000)).toBe('1h');
    expect(formatDuration(0)).toBe('0s');
  });

  test('a span under a second rounds to the nearest second and a negative one keeps its sign', () => {
    expect(formatDuration(400)).toBe('0s');
    expect(formatDuration(1_500)).toBe('2s');
    expect(formatDuration(-90_000)).toBe('-1m 30s');
  });

  test('a span that is not a number has no text at all', () => {
    expect(formatDuration(Number.NaN)).toBe('');
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('');
  });
});

/** A bar of the regression cases: a time in epoch seconds and one price per OHLC field. */
function barOf(time: number, prices: { open: number; high: number; low: number; close: number }): RenderBar {
  return { time, volume: 1, ...prices };
}

/** A bar whose four prices are all `close`, which is what a fit of the close reads. */
function closeBar(time: number, close: number): RenderBar {
  return barOf(time, { open: close, high: close, low: close, close });
}

/** Four bars five minutes apart whose closes rise by two each: the fit reads them exactly. */
const STRAIGHT_BARS = [closeBar(10, 10), closeBar(20, 12), closeBar(30, 14), closeBar(40, 16)];

/** Four bars opening at 100 s to 400 s, closing at 1, 2, 4 and 8. */
const RISING_BARS = [closeBar(100, 1), closeBar(200, 2), closeBar(300, 4), closeBar(400, 8)];

/** Three bars of one flat price, which follows no slope at all. */
const FLAT_BARS = [closeBar(10, 5), closeBar(20, 5), closeBar(30, 5)];

/** Three bars whose closes rise faster than their index: a fit with a spread around it. */
const NOISY_BARS = [closeBar(10, 1), closeBar(20, 2), closeBar(30, 4)];

/** Two bars whose high and close differ, so the source a fit reads shows in its answer. */
const TWO_BARS = [
  barOf(10, { open: 1.25, high: 5.5, low: 0.75, close: 2.25 }),
  barOf(20, { open: 2.25, high: 6.5, low: 1.75, close: 3.25 }),
];

test.describe('computeLinearRegression', () => {
  test('a slice whose closes rise by the same step follows its line exactly', () => {
    const fit = computeLinearRegression(STRAIGHT_BARS, 10_000, 40_000, 'close')!;

    expect(fit.slope).toBe(2);
    expect(fit.intercept).toBe(10);
    expect(fit.startPrice).toBe(10);
    expect(fit.endPrice).toBe(16);
    expect(fit.stdDev).toBe(0);
    expect(fit.pearsonR).toBe(1);
    expect(fit.barCount).toBe(4);
  });

  test('only the bars opening inside the range are fitted, whichever end names the range', () => {
    const fit = computeLinearRegression(RISING_BARS, 200_000, 400_000, 'close')!;

    expect(fit.startIndex).toBe(1);
    expect(fit.endIndex).toBe(3);
    expect(fit.barCount).toBe(3);
    expect(fit.startTimeMs).toBe(200_000);
    expect(fit.endTimeMs).toBe(400_000);
    expect(fit.slope).toBeCloseTo(3, 10);
    expect(fit.intercept).toBeCloseTo(5 / 3, 10);
    expect(computeLinearRegression(RISING_BARS, 400_000, 200_000, 'close')).toEqual(fit);
  });

  test('a slice of one bar, or of none, names no line', () => {
    expect(computeLinearRegression(RISING_BARS, 350_000, 400_000, 'close')).toBeNull();
    expect(computeLinearRegression(RISING_BARS, 0, 50_000, 'close')).toBeNull();
  });

  test('a flat slice has no slope and no correlation rather than a NaN one', () => {
    const fit = computeLinearRegression(FLAT_BARS, 10_000, 30_000, 'close')!;

    expect(fit.slope).toBe(0);
    expect(fit.intercept).toBe(5);
    expect(fit.stdDev).toBe(0);
    expect(fit.pearsonR).toBe(0);
  });

  test('a noisy slice reads its residual spread and how closely it follows the line', () => {
    const fit = computeLinearRegression(NOISY_BARS, 10_000, 30_000, 'close')!;

    expect(fit.slope).toBeCloseTo(1.5, 10);
    expect(fit.intercept).toBeCloseTo(5 / 6, 10);
    expect(fit.stdDev).toBeCloseTo(0.2357022604, 9);
    expect(fit.pearsonR).toBeCloseTo(0.9819805061, 9);
  });

  test('the source chooses the price each bar contributes', () => {
    expect(computeLinearRegression(TWO_BARS, 10_000, 20_000, 'high')).toMatchObject({ slope: 1, intercept: 5.5 });
    expect(computeLinearRegression(TWO_BARS, 10_000, 20_000, 'close')).toMatchObject({ slope: 1, intercept: 2.25 });
  });
});

/** Every variant the pitchfork factory builds a tool for, in registry order. */
const VARIANTS: readonly PitchforkVariant[] = ['original', 'schiff', 'modifiedSchiff', 'inside'];

/** The three points the fork cases pick: A, B and C, rising two units per slot. */
const A: SlotPricePoint = { slot: 0, price: 100 };
const B: SlotPricePoint = { slot: 4, price: 120 };
const C: SlotPricePoint = { slot: 8, price: 140 };

/** The middle of A and B, which the Inside fork aims its median from. */
const MID_AB: SlotPricePoint = { slot: 2, price: 110 };

/** The middle of B and C: the base the tines are parallel to and the Inside fork's median starts on. */
const MID_BC: SlotPricePoint = { slot: 6, price: 130 };

/** The segments both the Schiff and the Modified Schiff fork draw alongside their median: A to B, then B to C. */
const AB_BC_SEGMENTS: readonly PitchforkSegment[] = [
  { a: A, b: B },
  { a: B, b: C },
];

/** Where one variant starts its median, which way it heads, and how many segments place it. */
interface ForkLayout {
  readonly origin: SlotPricePoint;
  readonly dir: PitchforkRay['dir'];
  readonly segments: number;
}

/** The median each variant draws through A, B and C. */
const LAYOUTS: Readonly<Record<PitchforkVariant, ForkLayout>> = {
  original: { origin: A, dir: { dSlot: 6, dPrice: 30 }, segments: 1 },
  schiff: { origin: { slot: 0, price: 110 }, dir: { dSlot: 6, dPrice: 20 }, segments: 2 },
  modifiedSchiff: { origin: MID_AB, dir: { dSlot: 4, dPrice: 20 }, segments: 2 },
  inside: { origin: MID_BC, dir: { dSlot: 6, dPrice: 30 }, segments: 3 },
};

test.describe('computePitchforkGeometry', () => {
  for (const variant of VARIANTS) {
    test(`the ${variant} fork starts where its variant puts it and heads the way it defines`, () => {
      const layout = LAYOUTS[variant];
      const geometry = computePitchforkGeometry(variant, A, B, C)!;

      expect(geometry.origin).toEqual(layout.origin);
      expect(geometry.median).toEqual({ start: layout.origin, dir: layout.dir });
      expect(geometry.auxiliarySegments).toHaveLength(layout.segments);
    });
  }

  test('the original fork starts at A and aims at the midpoint of B and C', () => {
    const geometry = computePitchforkGeometry('original', A, B, C)!;

    expect(geometry.median.start).toEqual(A);
    expect(geometry.auxiliarySegments).toEqual([{ a: B, b: C }]);
  });

  test('the Schiff fork keeps the slot of A and halves its price towards B', () => {
    const geometry = computePitchforkGeometry('schiff', A, B, C)!;

    expect(geometry.median.start).toEqual({ slot: A.slot, price: (A.price + B.price) / 2 });
    expect(geometry.auxiliarySegments).toEqual(AB_BC_SEGMENTS);
  });

  test('the Modified Schiff fork starts on the middle of A and B', () => {
    const geometry = computePitchforkGeometry('modifiedSchiff', A, B, C)!;

    expect(geometry.median.start).toEqual(MID_AB);
    expect(geometry.auxiliarySegments).toEqual(AB_BC_SEGMENTS);
  });

  test('the Inside fork starts its median on M_BC and aims it from M_AB towards C', () => {
    const geometry = computePitchforkGeometry('inside', A, B, C)!;

    // M_BC: where the first tine crosses the median, halfway along the base.
    expect(geometry.median.start).toEqual(MID_BC);
    // C - M_AB: the median's direction, from the middle of A and B out to C.
    expect(geometry.median.dir).toEqual({ dSlot: C.slot - MID_AB.slot, dPrice: C.price - MID_AB.price });
    expect(geometry.auxiliarySegments).toEqual([
      { a: A, b: B },
      { a: MID_AB, b: C },
      { a: B, b: C },
    ]);
  });

  test('every fork draws its tines parallel to its median, from M_BC towards B', () => {
    for (const variant of VARIANTS) {
      const geometry = computePitchforkGeometry(variant, A, B, C)!;

      expect(geometry.tineAt(0).start).toEqual(MID_BC);
      expect(geometry.tineAt(1).start).toEqual(B);
      expect(geometry.tineAt(0.5).start).toEqual({ slot: 5, price: 125 });
      expect(geometry.tineAt(0.5).dir).toEqual(geometry.median.dir);
    }
  });

  test('a point the pane cannot place, or a median with no length, names no geometry', () => {
    expect(computePitchforkGeometry('original', { slot: Number.NaN, price: 100 }, B, C)).toBeNull();
    expect(computePitchforkGeometry('schiff', A, B, { slot: 8, price: Number.POSITIVE_INFINITY })).toBeNull();
    // A, B and C are one point, so the median has no direction to head in.
    expect(computePitchforkGeometry('original', A, A, A)).toBeNull();
  });
});
