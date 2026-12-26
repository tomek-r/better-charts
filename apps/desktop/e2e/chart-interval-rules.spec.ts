import { expect, test } from '@playwright/test';
import type { AggregatedInterval } from '../src/shared/bridge/chartIntervalModel';
import {
  aggregatedIntervalOf,
  intervalGroup,
  intervalOrderKey,
  isSpanlessInterval,
  rangeTicksOf,
  secondsPerBarOf,
  tickGroupingOf,
  ticksPerBarOf,
  type IntervalGroup,
  type TickGrouping,
} from '../src/shared/bridge/chartIntervals';

/**
 * The rules every interval code is read by: the grouping its bars are built from, the ticks,
 * seconds or range ticks it answers with, the header group it sits in and where it sorts.
 * Each case calls the exported function itself, with no chart on screen.
 */

/** The three groupings bars are built from, each read from a code of its own kind. */
const GROUPING_CASES: readonly (readonly [string, TickGrouping])[] = [
  ['T1', { kind: 'ticks', ticksPerBar: 1 }],
  ['T37', { kind: 'ticks', ticksPerBar: 37 }],
  ['S5', { kind: 'seconds', seconds: 5 }],
  ['R10', { kind: 'range', rangeTicks: 10 }],
];

/** The codes that name no grouping: a timeframe, an aggregated code, a malformed code, no code. */
const UNGROUPED_CODES: readonly (string | undefined)[] = ['M5', 'M7', 'H4', 'T0', 'R0', 'BOGUS', '', undefined];

test.describe('the grouping an interval code is built from', () => {
  test('a tick, seconds and range code each name the grouping their bars are built from', () => {
    for (const [code, grouping] of GROUPING_CASES) {
      expect(tickGroupingOf(code), `grouping of ${code}`).toEqual(grouping);
    }
  });

  test('a timeframe, an aggregated code, an unknown code and no code name no grouping', () => {
    for (const code of UNGROUPED_CODES) {
      expect(tickGroupingOf(code), `grouping of ${String(code)}`).toBeUndefined();
    }
  });
});

/** Each code read for the ticks one bar groups, `undefined` for a code that groups no ticks. */
const TICK_COUNT_CASES: readonly (readonly [string | undefined, number | undefined])[] = [
  ['T1', 1],
  ['T37', 37],
  ['T100000', 100000],
  ['T100001', undefined],
  ['S5', undefined],
  ['R10', undefined],
  ['M5', undefined],
  [undefined, undefined],
];

/** Each code read for the seconds one bar spans, `undefined` for a code that spans no seconds. */
const SECONDS_COUNT_CASES: readonly (readonly [string | undefined, number | undefined])[] = [
  ['S1', 1],
  ['S90', 90],
  ['S86400', 86400],
  ['S86401', undefined],
  ['T37', undefined],
  ['R10', undefined],
  ['M5', undefined],
  [undefined, undefined],
];

/** Each code read for the ticks of price one bar spans, `undefined` for a code that spans no range. */
const RANGE_TICK_CASES: readonly (readonly [string | undefined, number | undefined])[] = [
  ['R1', 1],
  ['R500', 500],
  ['R10000', 10000],
  ['R10001', undefined],
  ['T37', undefined],
  ['S5', undefined],
  ['M5', undefined],
  [undefined, undefined],
];

test.describe('the ticks, seconds and range ticks a code answers with', () => {
  test('a tick code answers the ticks its bar groups, up to the 100000 a bar may group', () => {
    for (const [code, ticksPerBar] of TICK_COUNT_CASES) {
      expect(ticksPerBarOf(code), `ticks per bar of ${String(code)}`).toBe(ticksPerBar);
    }
  });

  test('a seconds code answers the seconds its bar spans, up to the 86400 of a day', () => {
    for (const [code, seconds] of SECONDS_COUNT_CASES) {
      expect(secondsPerBarOf(code), `seconds per bar of ${String(code)}`).toBe(seconds);
    }
  });

  test('a range code answers the ticks of price its bar spans, up to the 10000 a bar may span', () => {
    for (const [code, rangeTicks] of RANGE_TICK_CASES) {
      expect(rangeTicksOf(code), `range ticks of ${String(code)}`).toBe(rangeTicks);
    }
  });
});

/** Each code read for whether its bars have no span of time of their own. */
const SPANLESS_CASES: readonly (readonly [string, boolean])[] = [
  ['T1', true],
  ['T37', true],
  ['T100000', true],
  ['R1', true],
  ['R10000', true],
  ['S5', false],
  ['M5', false],
  ['M7', false],
  ['T0', false],
  ['R0', false],
  ['BOGUS', false],
  ['', false],
];

test.describe('whether the bars of a code can be placed on a clock at all', () => {
  test('a tick or range code has no span, and every time-based or unknown code has one', () => {
    for (const [code, spanless] of SPANLESS_CASES) {
      expect(isSpanlessInterval(code), `spanless ${code}`).toBe(spanless);
    }
  });
});

/** Each code read for the group the chart header puts it in. */
const GROUP_CASES: readonly (readonly [string, IntervalGroup])[] = [
  ['T1', 'ticks'],
  ['T100000', 'ticks'],
  ['R1', 'range'],
  ['R10000', 'range'],
  ['S5', 'time'],
  ['M5', 'time'],
  ['M7', 'time'],
  ['MN4', 'time'],
  ['BOGUS', 'time'],
  ['', 'time'],
];

test.describe('the chart header group a code belongs to', () => {
  test('ticks group with ticks, ranges with ranges, and every other code with time', () => {
    for (const [code, group] of GROUP_CASES) {
      expect(intervalGroup(code), `group of ${code}`).toBe(group);
    }
  });
});

/** Each code read for the aggregated interval it names, `undefined` for every code that is none. */
const AGGREGATED_CASES: readonly (readonly [string | undefined, AggregatedInterval | undefined])[] = [
  ['M7', { kind: 'aggregated', code: 'M7', unit: 'M', count: 7, base: 'M1' }],
  ['M90', { kind: 'aggregated', code: 'M90', unit: 'M', count: 90, base: 'M30' }],
  ['H5', { kind: 'aggregated', code: 'H5', unit: 'H', count: 5, base: 'H1' }],
  ['MN4', { kind: 'aggregated', code: 'MN4', unit: 'MN', count: 4, base: 'MN1' }],
  ['M5', undefined],
  ['T37', undefined],
  ['S5', undefined],
  ['R10', undefined],
  ['BOGUS', undefined],
  [undefined, undefined],
];

test.describe('the aggregated interval a code names', () => {
  test('an aggregated code names the base timeframe it is grouped from, and no other code does', () => {
    for (const [code, aggregated] of AGGREGATED_CASES) {
      expect(aggregatedIntervalOf(code), `aggregated interval of ${String(code)}`).toEqual(aggregated);
    }
  });
});

/**
 * Each code and the key it sorts by, counted by hand from the offsets in `intervalOrderKey`:
 * a tick count less 110002, a range count less 10001, and a time-based interval's own seconds.
 */
const ORDER_KEY_CASES: readonly (readonly [string, number])[] = [
  ['T1', -110001],
  ['T37', -109965],
  ['T100000', -10002],
  ['R1', -10000],
  ['R500', -9501],
  ['R10000', -1],
  ['S1', 1],
  ['S5', 5],
  ['M1', 60],
  ['M7', 420],
  ['MN4', 10368000],
];

test.describe('where an interval code sorts', () => {
  test('ticks sort first, then ranges, then time-based intervals by their own seconds', () => {
    for (const [code, key] of ORDER_KEY_CASES) {
      expect(intervalOrderKey(code), `order key of ${code}`).toBe(key);
    }
  });
});
