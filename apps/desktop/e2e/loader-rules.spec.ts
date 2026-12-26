import { expect, test } from '@playwright/test';
import {
  drawLoader,
  LOADER_ROW_COUNT,
  LOADER_ROW_HEIGHT,
  loaderRowWidths,
  type LoaderColors,
} from '../src/shared/canvas/loader';

/**
 * Pure Node spec for the shared loader (no page): the bar widths its integer hash and per-bar step timing
 * produce, and the 2D-context calls `drawLoader` makes, recorded on a typed fake context.
 *
 * The expected widths are hand-computed from `loader.ts`. `hashUnit(bar, step)` starts from
 * `imul(bar + 1, 0x9e3779b1) ^ imul(step, 0x85ebca6b)` and finalises that 32-bit `h` with
 * `imul(h ^ (h >>> 16), 0x7feb352d)` then `imul(h ^ (h >>> 15), 0x846ca68b)`, reading the result as
 * `((h ^ (h >>> 16)) >>> 0) / 2^32`. A bar holds one step for `350 + ((bar * 3) % 5) * 50` ms and blends
 * `hashUnit(bar, step - 1)` towards `hashUnit(bar, step)` by the smoothstep of its progress in that step, so
 * at `nowMs` 0 — the start of step 0 — its width is exactly `3 + 15 * hashUnit(bar, -1)`.
 */

/** The palette's down (red), up (teal) and textBright, pinned as hex like the fixed-range-profile spec. */
const COLORS: LoaderColors = { bid: '#f7525f', ask: '#26a69a', line: '#f2f5fa' };
const CENTER_X = 100;
const MIDDLE_Y = 50;
/** Five 4 px rows with 2 px gaps span 28 px, so the block starts 14 px above the middle: 36..60. */
const ROW_TOPS = [36, 42, 48, 54, 60];
/** The centre line overhangs the rows by `LOADER_LINE_MARGIN` (3 px) at both ends: y 33 to y 67. */
const LINE_YS = [33, 67];

type LoaderOp =
  | { kind: 'save' }
  | { kind: 'restore' }
  | { kind: 'beginPath' }
  | { kind: 'moveTo'; x: number; y: number }
  | { kind: 'lineTo'; x: number; y: number }
  | { kind: 'setLineDash'; pattern: readonly number[] }
  | { kind: 'stroke'; style: string; lineWidth: number; alpha: number; dash: readonly number[] }
  | { kind: 'fillRect'; x: number; y: number; width: number; height: number; style: string; alpha: number };

/** The slice of `CanvasRenderingContext2D` that the loader paints through. */
interface LoaderContext {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  globalAlpha: number;
  save(): void;
  restore(): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  setLineDash(pattern: readonly number[]): void;
  stroke(): void;
  fillRect(x: number, y: number, width: number, height: number): void;
}

/** Records every call the loader makes, in order, with the style state current at that call. */
function recordingContext(): { ctx: CanvasRenderingContext2D; ops: LoaderOp[] } {
  const ops: LoaderOp[] = [];
  let dash: readonly number[] = [];
  const ctx: LoaderContext = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    globalAlpha: 0,
    save: () => ops.push({ kind: 'save' }),
    restore: () => ops.push({ kind: 'restore' }),
    beginPath: () => ops.push({ kind: 'beginPath' }),
    moveTo: (x, y) => ops.push({ kind: 'moveTo', x, y }),
    lineTo: (x, y) => ops.push({ kind: 'lineTo', x, y }),
    setLineDash: (pattern) => {
      dash = [...pattern];
      ops.push({ kind: 'setLineDash', pattern: dash });
    },
    stroke: () =>
      ops.push({
        kind: 'stroke',
        style: ctx.strokeStyle,
        lineWidth: ctx.lineWidth,
        alpha: ctx.globalAlpha,
        dash: [...dash],
      }),
    fillRect: (x, y, width, height) =>
      ops.push({ kind: 'fillRect', x, y, width, height, style: ctx.fillStyle, alpha: ctx.globalAlpha }),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, ops };
}

test('loader row widths: the first two rows at nowMs 0 pin the integer hash of the first step', () => {
  const [firstRow, secondRow] = loaderRowWidths(0);
  // Bar 0 hashes to unit 0.979909599 (h = 0xfadb5b01), so 3 + 15 * 0.979909599 = 17.69864398.
  expect(firstRow.bid).toBeCloseTo(17.69864398, 6);
  // Bar 1 hashes to unit 0.445555430 (h = 0x720febaf), so 3 + 15 * 0.445555430 = 9.68333145.
  expect(firstRow.ask).toBeCloseTo(9.68333145, 6);
  // Bar 2 hashes to unit 0.476043901 (h = 0x79de035a), so 3 + 15 * 0.476043901 = 10.14065851.
  expect(secondRow.bid).toBeCloseTo(10.14065851, 6);
  // Bar 3 hashes to unit 0.936028265 (h = 0xef9f8c63), so 3 + 15 * 0.936028265 = 17.04042398.
  expect(secondRow.ask).toBeCloseTo(17.04042398, 6);
});

test('loader row widths: bar 1 holds its step for 500 ms, so 1000 ms is still the start of its second step', () => {
  // Bar 1 spreads its step by (1 * 3) % 5 = 3 increments, so stepMs = 350 + 3 * 50 = 500 and 1000 ms is
  // exactly step 2's start: the width is hashUnit(1, 2 - 1) alone, 3 + 15 * 0.137066482 = 5.05599723.
  expect(loaderRowWidths(1000)[0].ask).toBeCloseTo(5.05599723, 6);
});

test('drawLoader saves, begins its own path for the centre line and restores at the end', () => {
  const { ctx, ops } = recordingContext();
  drawLoader(ctx, CENTER_X, MIDDLE_Y, 0, COLORS);
  const bars = Array.from({ length: LOADER_ROW_COUNT }, () => ['fillRect', 'fillRect']).flat();
  expect(ops.map((op) => op.kind)).toEqual([
    'save',
    'setLineDash',
    'beginPath',
    'moveTo',
    'lineTo',
    'stroke',
    'setLineDash',
    ...bars,
    'restore',
  ]);
});

test('drawLoader dashes the centre line 4 on 3 off over the rows, then clears the dash', () => {
  const { ctx, ops } = recordingContext();
  drawLoader(ctx, CENTER_X, MIDDLE_Y, 0, COLORS);
  const points = ops.flatMap((op) => (op.kind === 'moveTo' || op.kind === 'lineTo' ? [[op.x, op.y]] : []));
  expect(points).toEqual([
    [CENTER_X, LINE_YS[0]],
    [CENTER_X, LINE_YS[1]],
  ]);
  expect(ops.flatMap((op) => (op.kind === 'setLineDash' ? [[...op.pattern]] : []))).toEqual([[4, 3], []]);
  expect(ops.filter((op) => op.kind === 'stroke')).toEqual([
    { kind: 'stroke', style: COLORS.line, lineWidth: 1, alpha: 1, dash: [4, 3] },
  ]);
});

test('drawLoader fills a bid bar growing left and an ask bar growing right in each of the five rows', () => {
  const { ctx, ops } = recordingContext();
  drawLoader(ctx, CENTER_X, MIDDLE_Y, 0, COLORS);
  const rects = ops.filter((op): op is Extract<LoaderOp, { kind: 'fillRect' }> => op.kind === 'fillRect');
  expect(rects).toHaveLength(LOADER_ROW_COUNT * 2);
  const widths = loaderRowWidths(0);
  rects.forEach((rect, index) => {
    const row = widths[Math.floor(index / 2)];
    const isBid = index % 2 === 0;
    expect(rect.y).toBe(ROW_TOPS[Math.floor(index / 2)]);
    expect(rect.height).toBe(LOADER_ROW_HEIGHT);
    expect(rect.style).toBe(isBid ? COLORS.bid : COLORS.ask);
    expect(rect.alpha).toBe(1);
    expect(rect.width).toBeCloseTo(isBid ? row.bid : row.ask, 9);
    expect(rect.x).toBeCloseTo(isBid ? CENTER_X - row.bid : CENTER_X, 9);
  });
});
