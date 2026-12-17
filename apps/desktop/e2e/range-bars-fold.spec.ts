import { expect, test } from '@playwright/test';
import type { IndicatorTick } from '../src/shared/bridge/types';
import { tickBarTimeline, type FoldGrouping } from './helpers/tickBarTimeline';

/**
 * The reference series of range bars: an R<n> bar is n ticks of the symbol's price wide, so a tick further
 * than that past the bar's far edge closes the bar and opens the next one on the bound it reached; the ranges
 * it skipped over get no bar at all, leaving a price gap. The chart no longer folds ticks itself — the host
 * groups the recorded ticks and the chart draws its bars — so the series is worked out here, independently of
 * the chart, as the host builds it.
 */

/** EURUSD's tick size, so an R10 bar spans a tenth of a cent. */
const TICK_SIZE = 0.0001;

const RANGE_GROUPING: FoldGrouping = { kind: 'range', rangeTicks: 10, tickSize: TICK_SIZE };

/** A whole second, so a tick's own second is its time in seconds. */
const FIRST_TICK_MS = 1_700_000_000_000;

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
