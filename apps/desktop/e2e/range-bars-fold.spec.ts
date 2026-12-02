import { expect, test } from '@playwright/test';
import {
  foldGroupingOf,
  foldTick,
  tickBarTimeline,
  type FoldGrouping,
  type TickBarTimeline,
} from '../src/features/chart/engine/bars/tickBarTimeline';
import type { IndicatorTick } from '../src/shared/bridge/types';

/**
 * The live fold of quotes into range bars: an R<n> bar is n ticks of the symbol's price
 * wide, so a tick further than that past the bar's far edge closes the bar and opens the
 * next one, with a bar for every whole range the tick skipped over.
 */

/** EURUSD's tick size, so an R10 bar spans a tenth of a cent. */
const TICK_SIZE = 0.0001;

const RANGE_GROUPING: FoldGrouping = { kind: 'range', rangeTicks: 10, tickSize: TICK_SIZE };

/** A whole second, so a tick's own second is its time in seconds. */
const FIRST_TICK_MS = 1_700_000_000_000;

/** The second the first tick falls in, which every expected bar time counts from. */
const T0 = FIRST_TICK_MS / 1000;

/** The empty timeline a live range chart starts with, before its first quote. */
const EMPTY_TIMELINE: TickBarTimeline = { bars: [], formingPrices: [] };

/** The base price a generated walk counts its offsets from. */
const WALK_BASE_PRICE = 1.085;

/** The decimals that write a walk's price exactly at the symbol's own tick size. */
const PRICE_DECIMALS = 5;

/** The stride of a zig-zag tick's offset, which cycles through every offset a tick can land on. */
const ZIG_ZAG_JUMP_MULTIPLIER = 7919;

/** The offsets a zig-zag tick's stride cycles through, counted from zero. */
const ZIG_ZAG_OFFSET_COUNT = 61;

/** Half those offsets, so the zig-zag walks thirty ticks either side of the base price. */
const ZIG_ZAG_CENTRE = 30;

/** A zig-zag long enough to cross several ranges and to land back inside the one it left. */
const ZIG_ZAG_TICK_COUNT = 300;

/** A step of twenty-five ticks: past R10's ten, so nearly every tick of the long walk breaks a range. */
const BREAK_STEP_TICKS = 25;

/** A walk long enough that a build copying all its bars per tick would not finish in any usable time. */
const LONG_WALK_TICK_COUNT = 200_000;

/** The ceiling of a linear build of the long walk, generously far above it. */
const MAXIMUM_LONG_BUILD_MILLISECONDS = 1500;

/** The bar a range fold is expected to hold: prices to ten decimals, its time and volume exact. */
interface ExpectedBar {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
}

type TimelineBar = TickBarTimeline['bars'][number];

/** The quote `bid` arrived `secondsAfterFirst` seconds after the first tick. */
function tickAt(secondsAfterFirst: number, bid: string): IndicatorTick {
  return { timeMs: FIRST_TICK_MS + secondsAfterFirst * 1000, bid, ask: bid, last: '0', volume: 1 };
}

/** The quote `offsetTicks` above the base price, `secondsAfterFirst` seconds after the first tick. */
function walkTick(secondsAfterFirst: number, offsetTicks: number): IndicatorTick {
  return tickAt(secondsAfterFirst, (WALK_BASE_PRICE + offsetTicks * TICK_SIZE).toFixed(PRICE_DECIMALS));
}

/** A walk of `tickCount` quotes a second apart, each `offsetTicksAt` ticks above the base price. */
function offsetWalk(tickCount: number, offsetTicksAt: (index: number) => number): IndicatorTick[] {
  const ticks: IndicatorTick[] = [];
  for (let index = 0; index < tickCount; index += 1) {
    ticks.push(walkTick(index, offsetTicksAt(index)));
  }
  return ticks;
}

/** A deterministic zig-zag: jumps of many ticks at a time, so the walk leaves its range again and again. */
function zigZagOffsetTicks(index: number): number {
  return ((index * ZIG_ZAG_JUMP_MULTIPLIER) % ZIG_ZAG_OFFSET_COUNT) - ZIG_ZAG_CENTRE;
}

/** The base price and one `BREAK_STEP_TICKS` above it, alternating, so almost every tick breaks a range. */
function alternatingBreakOffsetTicks(index: number): number {
  return index % 2 === 0 ? -BREAK_STEP_TICKS : BREAK_STEP_TICKS;
}

/** The timeline the live chart reaches by folding each of `ticks` in, in the order they arrived. */
function folded(...ticks: readonly IndicatorTick[]): TickBarTimeline {
  return ticks.reduce<TickBarTimeline>((timeline, tick) => foldTick(timeline, tick, RANGE_GROUPING), EMPTY_TIMELINE);
}

/** The bar `timeline` holds at `index`, failing the case when it holds none. */
function barAt(timeline: TickBarTimeline, index: number): TimelineBar {
  const bar: TimelineBar | undefined = timeline.bars[index];
  if (bar === undefined) {
    throw new Error(`the timeline holds no bar at ${index}.`);
  }
  return bar;
}

/** Asserts `timeline` holds exactly `expected`: times and volumes exactly, prices to ten decimals. */
function expectTimeline(timeline: TickBarTimeline, expected: readonly ExpectedBar[]): void {
  expect(timeline.formingPrices).toEqual([]);
  expect(timeline.bars).toHaveLength(expected.length);
  expected.forEach((want, index) => {
    const bar = barAt(timeline, index);
    expect(bar.time).toBe(want.time);
    expect(bar.volume).toBe(want.volume);
    expect(bar.open).toBeCloseTo(want.open, 10);
    expect(bar.high).toBeCloseTo(want.high, 10);
    expect(bar.low).toBeCloseTo(want.low, 10);
    expect(bar.close).toBeCloseTo(want.close, 10);
  });
}

test.describe('folding quotes into range bars', () => {
  test('a tick exactly a range away stays in the bar it opened', () => {
    expectTimeline(folded(tickAt(0, '1.0850'), tickAt(0, '1.0860')), [
      { time: T0, open: 1.085, high: 1.086, low: 1.085, close: 1.086, volume: 2 },
    ]);
  });

  test('a tick past the range closes the bar on its edge and opens the next one', () => {
    expectTimeline(folded(tickAt(0, '1.0850'), tickAt(1, '1.0861')), [
      { time: T0, open: 1.085, high: 1.086, low: 1.085, close: 1.086, volume: 1 },
      { time: T0 + 1, open: 1.086, high: 1.0861, low: 1.086, close: 1.0861, volume: 1 },
    ]);
  });

  test('every whole range a break skips over becomes a bar with no ticks of its own', () => {
    expectTimeline(folded(tickAt(0, '1.0850'), tickAt(1, '1.0885')), [
      { time: T0, open: 1.085, high: 1.086, low: 1.085, close: 1.086, volume: 1 },
      { time: T0 + 1, open: 1.086, high: 1.087, low: 1.086, close: 1.087, volume: 0 },
      { time: T0 + 2, open: 1.087, high: 1.088, low: 1.087, close: 1.088, volume: 0 },
      { time: T0 + 3, open: 1.088, high: 1.0885, low: 1.088, close: 1.0885, volume: 1 },
    ]);
  });

  test('a fall past the range closes the bar on its lower edge and opens the next one', () => {
    expectTimeline(folded(tickAt(0, '1.0850'), tickAt(0, '1.0858'), tickAt(0, '1.0847')), [
      { time: T0, open: 1.085, high: 1.0858, low: 1.0848, close: 1.0848, volume: 2 },
      { time: T0 + 1, open: 1.0848, high: 1.0848, low: 1.0847, close: 1.0847, volume: 1 },
    ]);
  });

  test('a tick carrying no price leaves the timeline as it was', () => {
    const timeline = folded(tickAt(0, '1.0850'));
    const pricelessTick: IndicatorTick = { timeMs: FIRST_TICK_MS + 1000, bid: '0', ask: '0', last: '0', volume: 0 };

    expect(foldTick(timeline, pricelessTick, RANGE_GROUPING)).toBe(timeline);
  });

  test('a whole series builds the timeline its ticks fold into one by one', () => {
    const ticks = [tickAt(0, '1.0850'), tickAt(1, '1.0885'), tickAt(2, '1.0883')];

    expect(tickBarTimeline(ticks, RANGE_GROUPING)).toEqual(folded(...ticks));
  });
});

test.describe('building a whole range series', () => {
  test('every bar of a zig-zag walk is a whole bar the chart draws: ordered in time, its prices inside its range', () => {
    const { bars } = tickBarTimeline(offsetWalk(ZIG_ZAG_TICK_COUNT, zigZagOffsetTicks), RANGE_GROUPING);
    // Half a tick of slack absorbs the binary error of prices written as decimals.
    const span = (RANGE_GROUPING.kind === 'range' ? RANGE_GROUPING.rangeTicks : 0) * TICK_SIZE + TICK_SIZE / 2;

    expect(bars.length).toBeGreaterThan(1);
    bars.forEach((bar, index) => {
      expect(bar.low).toBeLessThanOrEqual(Math.min(bar.open, bar.close));
      expect(bar.high).toBeGreaterThanOrEqual(Math.max(bar.open, bar.close));
      expect(bar.high - bar.low).toBeLessThanOrEqual(span);
      expect(bar.time).toBeGreaterThan(bars[index - 1]?.time ?? -Infinity);
    });
  });

  test('a few hundred zig-zag ticks build the timeline they fold into one by one', () => {
    const ticks = offsetWalk(ZIG_ZAG_TICK_COUNT, zigZagOffsetTicks);

    expect(tickBarTimeline(ticks, RANGE_GROUPING)).toEqual(folded(...ticks));
  });

  test('two hundred thousand range-breaking ticks build without copying their bars per tick', () => {
    const ticks = offsetWalk(LONG_WALK_TICK_COUNT, alternatingBreakOffsetTicks);

    const buildStartedAt = performance.now();
    const timeline = tickBarTimeline(ticks, RANGE_GROUPING);
    const buildMillis = performance.now() - buildStartedAt;

    expect(timeline.bars.length).toBeGreaterThanOrEqual(LONG_WALK_TICK_COUNT);
    // The bound is generous: a quadratic build takes minutes.
    expect(buildMillis).toBeLessThan(MAXIMUM_LONG_BUILD_MILLISECONDS);
  });
});

test.describe('reading the grouping a range interval folds with', () => {
  test('a range grouping folds only with the symbol’s own tick size', () => {
    const rangeGrouping = { kind: 'range', rangeTicks: 10 } as const;

    expect(foldGroupingOf(rangeGrouping, undefined)).toBeUndefined();
    expect(foldGroupingOf(rangeGrouping, 0)).toBeUndefined();
    expect(foldGroupingOf(rangeGrouping, TICK_SIZE)).toEqual(RANGE_GROUPING);
  });

  test('every other grouping folds as it comes', () => {
    const tickGrouping = { kind: 'ticks', ticksPerBar: 10 } as const;
    const secondGrouping = { kind: 'seconds', seconds: 5 } as const;

    expect(foldGroupingOf(tickGrouping, undefined)).toEqual(tickGrouping);
    expect(foldGroupingOf(secondGrouping, undefined)).toEqual(secondGrouping);
  });
});
