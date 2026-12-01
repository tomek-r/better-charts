import { expect, test } from '@playwright/test';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { SettingInputEnum } from '../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import type { ChartDrawTarget } from '../src/features/chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../src/features/tools/chartToolPlugin';
import { anchorFromPointer, screenPointOf } from '../src/features/tools/geometry/anchorPoint';
import {
  clipLineToRect,
  distanceToLine,
  distanceToSegment,
  formatDuration,
  paneSidesReach,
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
import { mirroredEdge } from '../src/features/tools/channels/channelPluginFactory';
import { computeLinearRegression } from '../src/features/tools/channels/regressionMath';
import { regressionTrendPlugin } from '../src/features/tools/channels/regressionTrendPlugin';
import { drawAngledLineText } from '../src/features/tools/geometry/canvasDraw';
import { disjointChannelPlugin } from '../src/features/tools/channels/disjointChannelPlugin';
import { flatTopBottomPlugin } from '../src/features/tools/channels/flatTopBottomPlugin';
import { parallelChannelPlugin } from '../src/features/tools/channels/parallelChannelPlugin';
import { palette } from '../src/shared/theme/palette';
import { createPreviewToolHost } from './helpers/fakeToolHost';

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

test.describe('paneSidesReach', () => {
  test('a line drawn left to right reaches the left side under Extend Left', () => {
    expect(paneSidesReach(20, 60, true, false)).toEqual({ extendLeft: true, extendRight: false });
  });

  test('a line drawn right to left reaches the right side for Extend Left and the left side for Extend Right', () => {
    expect(paneSidesReach(60, 20, true, false)).toEqual({ extendLeft: false, extendRight: true });
    expect(paneSidesReach(60, 20, false, true)).toEqual({ extendLeft: true, extendRight: false });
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

/** The closes of the 21 hourly bars a regression trend was read against TradingView over. */
const TRADINGVIEW_CLOSES = [
  60437.61, 60337.46, 60106.86, 60078.31, 59702.45, 59558.21, 59271.31, 59700, 59384.77, 59613.99, 59170.56, 59101.95,
  58894.67, 58946.7, 58918.01, 58290.62, 58104.01, 58315.52, 59011.62, 59329.89, 59612.76,
];

/** Those closes as bars an hour apart, the first opening an hour past the epoch. */
const TRADINGVIEW_BARS = TRADINGVIEW_CLOSES.map((close, index) => closeBar(3600 * (index + 1), close));

test.describe('computeLinearRegression', () => {
  test('a slice whose closes rise by the same step follows its line exactly', () => {
    const fit = computeLinearRegression(STRAIGHT_BARS, 10_000, 40_000, 'close')!;

    expect(fit.slope).toBe(2);
    expect(fit.intercept).toBe(10);
    expect(fit.startPrice).toBe(10);
    expect(fit.endPrice).toBe(16);
    expect(fit.stdDev).toBe(0);
    expect(fit.pearsonR).toBe(-1);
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
    expect(fit.stdDev).toBeCloseTo(0.2886751346, 9);
    expect(fit.pearsonR).toBeCloseTo(-0.9819805061, 9);
  });

  test("the fit matches TradingView: a sample deviation for the bands and Pearson's R against bars back", () => {
    const fit = computeLinearRegression(TRADINGVIEW_BARS, 3_600_000, 75_600_000, 'close')!;

    expect(fit.barCount).toBe(21);
    expect(fit.startPrice).toBeCloseTo(60100.84896103895, 6);
    expect(fit.endPrice).toBeCloseTo(58555.082467532484, 6);
    expect(fit.stdDev).toBeCloseTo(424.1358027538554, 6);
    expect(fit.startPrice + 2 * fit.stdDev).toBeCloseTo(60949.12056654666, 6);
    expect(fit.pearsonR).toBeCloseTo(0.7490675841083411, 9);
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

/**
 * What one draw walked: the points it moved to, the points it lined to, each stroke it finished, the text
 * of every `fillText` it painted with the fill colour in force as it was written, and the box of every
 * rounded mask it asked for.
 */
interface PaneCalls {
  readonly moveTo: Array<readonly [number, number]>;
  readonly lineTo: Array<readonly [number, number]>;
  readonly strokes: Array<Readonly<Record<string, unknown>>>;
  readonly fillText: string[];
  /** The `fillStyle` the pane carried at each `fillText`, so a mask behind a text cannot pass for its colour. */
  readonly fillStyleAtFillText: string[];
  readonly roundRect: Array<readonly [number, number, number, number]>;
}

/** A blank record for one draw to fill in. */
function newPaneCalls(): PaneCalls {
  return { moveTo: [], lineTo: [], strokes: [], fillText: [], fillStyleAtFillText: [], roundRect: [] };
}

/** The fake pane stands in for either of the two things drawing code is handed a pane as. */
type FakePane = ChartDrawTarget & CanvasRenderingContext2D;

/**
 * A pane for drawing code to paint on: the path it walks is recorded on `calls`, and every other canvas
 * method or style it reaches for is answered here — an unknown method hands the pane back, so a chain
 * such as a gradient's `addColorStop` still runs — which saves these cases from listing the whole 2D API.
 */
function fakePane(calls: PaneCalls): FakePane {
  /** Answers for a canvas call this file does not read back, handing the pane on so a chain still runs. */
  let handedOn: () => unknown = () => undefined;
  /** The fill colours a `save` has put aside, which a `restore` puts back. */
  const savedFillStyles: string[] = [];

  const pane: Record<string, unknown> = {
    canvas: { width: 800, height: 600 },
    strokeStyle: '#000000',
    fillStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '12px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    globalCompositeOperation: 'source-over',
    measureText: (text: string) => ({
      width: text.length * 7,
      actualBoundingBoxAscent: 9,
      actualBoundingBoxDescent: 3,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: text.length * 7,
      fontBoundingBoxAscent: 9,
      fontBoundingBoxDescent: 3,
    }),
    moveTo: (x: number, y: number) => calls.moveTo.push([x, y]),
    lineTo: (x: number, y: number) => calls.lineTo.push([x, y]),
    // Only the text is read back: the line a text was painted on is the text's own business, while the fill it
    // was written in is what the case reads, as that is what a mask behind it must leave alone.
    fillText: (text: string) => {
      calls.fillText.push(text);
      calls.fillStyleAtFillText.push(String(pane.fillStyle));
    },
    // The fake carries the fill colour across a save and a restore, the one canvas state a mask paints in and the
    // text after it must not inherit; every other style stays as set, which is how the cases above read it back.
    save: () => {
      savedFillStyles.push(String(pane.fillStyle));
    },
    restore: () => {
      const saved = savedFillStyles.pop();
      if (saved !== undefined) {
        pane.fillStyle = saved;
      }
    },
    // Every rounded mask is recorded by its box, so a case can tell which lines were masked at all.
    roundRect: (x: number, y: number, width: number, height: number) => calls.roundRect.push([x, y, width, height]),
    // A stroke is recorded as the path it finished, so a case can tell the edges apart.
    stroke: () => calls.strokes.push({ moveTo: calls.moveTo.length, lineTo: calls.lineTo.length }),
  };

  const fake = new Proxy(pane, {
    get: (target, key) => {
      const value = target[key as string];
      if (value !== undefined) {
        return value;
      }
      return typeof key === 'string' ? handedOn : undefined;
    },
    set: (target, key, value) => {
      target[key as string] = value;
      return true;
    },
  });

  handedOn = () => fake;

  return fake as unknown as FakePane;
}

/** The box a drawn text cue reports for hit testing: where it sits, how big it is, and its angle. */
interface CueBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly angle: number;
}

/** The box a draw reports, whether it hands the box back on its own or alongside what else it painted. */
function cueBoxOf(drawn: unknown): CueBox | null {
  const reported = typeof drawn === 'object' && drawn !== null && 'hitBox' in drawn ? drawn.hitBox : drawn;

  if (typeof reported !== 'object' || reported === null) {
    return null;
  }

  const { x, y, width, height, angle } = reported as Record<keyof CueBox, unknown>;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    typeof angle !== 'number'
  ) {
    return null;
  }

  return { x, y, width, height, angle };
}

test.describe('drawAngledLineText', () => {
  test('angled line text cue rotates along the line and is centred on the midpoint', () => {
    const ctx = fakePane(newPaneCalls());

    // A line from the bottom left to the top right of a 100 px square: the cue climbs at 45°.
    const hitBox = cueBoxOf(
      drawAngledLineText(ctx, 0, 100, 100, 0, '', { color: '#fff', fontSize: 12, selected: true }),
    );

    expect(hitBox?.angle).toBeCloseTo(-Math.PI / 4, 5);
    // The cue sits on the line's own middle, so its turned box is centred there too.
    expect(hitBox!.x + hitBox!.width / 2).toBeCloseTo(50, 5);
    expect(hitBox!.y + hitBox!.height / 2).toBeCloseTo(50, 5);
  });

  test('existing line text exposes an angled hit box only while selected', () => {
    const ctx = fakePane(newPaneCalls());
    const selected = drawAngledLineText(ctx, 0, 100, 100, 0, 'Breakout', {
      color: '#fff',
      fontSize: 14,
      selected: true,
    });
    expect(selected.hitBox?.fontSize).toBe(14);
    expect(selected.hitBox?.angle).toBeCloseTo(-Math.PI / 4, 5);

    const unselected = drawAngledLineText(ctx, 0, 100, 100, 0, 'Breakout', {
      color: '#fff',
      fontSize: 14,
      selected: false,
    });
    expect(unselected.hitBox).toBeUndefined();
  });

  test('a text of two lines paints each line and reports a box a line taller than single-line text', () => {
    const calls = newPaneCalls();
    const ctx = fakePane(calls);

    const twoLines = cueBoxOf(
      drawAngledLineText(ctx, 0, 100, 100, 0, 'First line\nSecond line', {
        color: '#fff',
        fontSize: 14,
        selected: true,
      }),
    );
    const oneLine = cueBoxOf(
      drawAngledLineText(ctx, 0, 100, 100, 0, 'First line', { color: '#fff', fontSize: 14, selected: true }),
    );

    // The line break stacks the two lines instead of painting them as one string.
    expect(calls.fillText).toEqual(['First line', 'Second line', 'First line']);
    // Two lines ask for a box a line taller than one, still centred on the line's midpoint.
    expect(twoLines!.height).toBeGreaterThan(oneLine!.height);
    expect(twoLines!.y + twoLines!.height / 2).toBeCloseTo(50, 5);
  });

  test('a text of three lines with an empty one masks no line at all, never one box over the block', () => {
    const calls = newPaneCalls();
    const ctx = fakePane(calls);

    // 'top' and 'bottom' sit a whole line above and below the middle of the block, where they are painted but
    // left unmasked; the empty middle line has nothing to mask, so the draw asks for no mask anywhere.
    drawAngledLineText(ctx, 0, 100, 100, 0, 'top\n\nbottom', { color: '#fff', fontSize: 14 });

    expect(calls.fillText).toEqual(['top', '', 'bottom']);
    expect(calls.roundRect).toHaveLength(0);
  });

  test('a text above or below its line paints no mask, while one centred on the line does', () => {
    const above = newPaneCalls();
    drawAngledLineText(fakePane(above), 0, 100, 100, 0, 'Breakout', { color: '#fff', fontSize: 14, vAlign: 'top' });
    expect(above.roundRect).toHaveLength(0);

    const below = newPaneCalls();
    drawAngledLineText(fakePane(below), 0, 100, 100, 0, 'Breakout', { color: '#fff', fontSize: 14, vAlign: 'bottom' });
    expect(below.roundRect).toHaveLength(0);

    const onTheLine = newPaneCalls();
    drawAngledLineText(fakePane(onTheLine), 0, 100, 100, 0, 'Breakout', {
      color: '#fff',
      fontSize: 14,
      vAlign: 'middle',
    });
    expect(onTheLine.roundRect).toHaveLength(1);
  });

  test('a bold italic text asks the canvas for the weight and the slant its settings name', () => {
    const ctx = fakePane(newPaneCalls());

    drawAngledLineText(ctx, 0, 100, 100, 0, 'Breakout', { color: '#fff', fontSize: 14, bold: true, italic: true });

    expect(ctx.font).toContain('italic 700');
    expect(ctx.font).toContain('14px');
  });

  test('a masked line is written in the text colour, never in the panel colour of the mask behind it', () => {
    // The "+ Add text" cue carries a mask, and reads in the muted colour whatever colour the label was given.
    const cue = newPaneCalls();
    drawAngledLineText(fakePane(cue), 0, 100, 100, 0, '', { color: palette.text, fontSize: 12, selected: true });

    expect(cue.roundRect).toHaveLength(1);
    expect(cue.fillText).toEqual(['+ Add text']);
    expect(cue.fillStyleAtFillText).toEqual([palette.muted]);

    // Two lines of a label take a mask each, and every line is written in the colour the label asks for.
    const label = newPaneCalls();
    drawAngledLineText(fakePane(label), 0, 100, 100, 0, 'First line\nSecond line', {
      color: palette.accent,
      fontSize: 14,
    });

    expect(label.roundRect).toHaveLength(2);
    expect(label.fillText).toEqual(['First line', 'Second line']);
    expect(label.fillStyleAtFillText).toEqual([palette.accent, palette.accent]);
  });
});

const CHANNEL_PLUGINS = [parallelChannelPlugin, flatTopBottomPlugin, disjointChannelPlugin] as const;

/** The input a drawing stores where its label sits vertically, as a case reads its choices back by id. */
function textVAlignInput(plugin: ChartToolPlugin): SettingInputEnum | undefined {
  const input = plugin.inputs?.find((candidate) => candidate.id === 'textVAlign');
  return input !== undefined && input.kind === 'enum' ? input : undefined;
}

test.describe('channel tools', () => {
  test('channels preview the first edge after the first click', () => {
    for (const plugin of CHANNEL_PLUGINS) {
      const calls = newPaneCalls();
      const pane = fakePane(calls);
      const tool = new plugin.toolClass(createPreviewToolHost());

      tool.pointerDown?.(20, 100, 'startNewDrawing');
      tool.pointerUp?.('released');
      tool.pointerHover?.(60, 200);
      tool.draw?.({
        context: pane,
        layer: { surface: 'pane', depth: 'belowTradingOverlays' },
        isDark: false,
        pixelRatio: 1,
      } as unknown as ChartDrawTarget);

      expect(calls.moveTo).toContainEqual([20, 100]);
      expect(calls.lineTo).toContainEqual([60, 200]);
      expect(calls.strokes).toHaveLength(1);
    }
  });

  test('every channel names its middle alignment Inside, where its band is, and offers the text the toolbar edits', () => {
    for (const plugin of CHANNEL_PLUGINS) {
      const choices = textVAlignInput(plugin)?.options.map(({ value, title }) => [value, title]) ?? [];

      expect(choices).toEqual([
        ['top', 'Top'],
        ['middle', 'Inside'],
        ['bottom', 'Bottom'],
      ]);
      expect(plugin.toolbarStyle).toMatchObject({ textColorId: 'textColor', textInputId: 'text' });
    }
  });

  test('the disjoint channel ends its mirrored edge on the third price, at the second anchor instant', () => {
    expect(mirroredEdge({ timeMs: 0, price: 100 }, { timeMs: 10, price: 120 }, 90)).toEqual({
      start: { timeMs: 0, price: 110 },
      end: { timeMs: 10, price: 90 },
    });
  });

  test('a channel starts its label at the top left of its band, written in the colour of its own edge', () => {
    for (const plugin of CHANNEL_PLUGINS) {
      const values = resolveSettingValues(plugin, undefined);

      expect(values.textVAlign).toBe('top');
      expect(values.textHAlign).toBe('left');
      expect(values.textColor).toBe(values[settingStyleKey('edge', 'color')]);
    }
  });
});

test.describe('regression trend tool', () => {
  test('the regression trend starts with both bands two deviations either side of a fit of the closes', () => {
    const values = resolveSettingValues(regressionTrendPlugin, undefined);

    expect(values).toMatchObject({
      useUpperDeviation: true,
      useLowerDeviation: true,
      upperDeviation: 2,
      lowerDeviation: -2,
      source: 'close',
    });
  });

  test('the upper band background starts as TradingView draws it, its blue at 30 percent alpha', () => {
    const values = resolveSettingValues(regressionTrendPlugin, undefined);

    expect(values[settingStyleKey('upperBandFill', 'color')]).toBe('#2962ff4d');
  });
});

test.describe('anchorFromPointer', () => {
  test('a fractional slot anchors between two bars, and the anchor reads back to the same pane point', () => {
    const host = createPreviewToolHost();
    // Bars sit 20 px apart, so x = 25 is a quarter of the way from the 1080 s bar to the 1140 s one.
    host.geometry.fractionalSlotAt = (x: number) => x / 20;

    const anchor = anchorFromPointer(host, 25, 150, 'timePrice');

    // That quarter of a 60 s bar past 1080 s, and price 250 on a pane whose y is 400 - price.
    expect(anchor).toEqual({ timeMs: 1_095_000, price: 250 });
    if (anchor === null) {
      throw new Error('a fractional slot over the bars must place an anchor');
    }
    expect(screenPointOf(host.geometry, anchor, 'timePrice')).toEqual({ x: 25, y: 150 });
  });
});
