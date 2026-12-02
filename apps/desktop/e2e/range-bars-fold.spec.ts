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
