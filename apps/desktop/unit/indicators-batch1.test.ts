// Every module states its own imports, so this block is a deliberately independent copy.
// jscpd:ignore-start
import { expect, test } from 'vitest';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { ChartIndicator } from '../src/features/chart/engine/indicators/indicatorContract';
import type { IndicatorFrame } from '../src/features/chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { AtrIndicator } from '../src/features/indicators/atr/atrIndicator';
import { atrPlugin } from '../src/features/indicators/atr/atrPlugin';
import { BbpIndicator } from '../src/features/indicators/bbp/bbpIndicator';
import { bbpPlugin } from '../src/features/indicators/bbp/bbpPlugin';
import { BbwIndicator } from '../src/features/indicators/bbw/bbwIndicator';
import { bbwPlugin } from '../src/features/indicators/bbw/bbwPlugin';
import type { ChartIndicatorPlugin } from '../src/features/indicators/chartIndicatorPlugin';
import {
  closedAverageOf,
  HullClosedAverage,
  WeightedClosedAverage,
  WilderClosedAverage,
  type ClosedAverage,
} from '../src/features/indicators/closedAverage';
import { HmaIndicator, hmaPlugin } from '../src/features/indicators/hma/hmaPlugin';
import { periodKeyOf } from '../src/features/indicators/periodAnchor';
import { ClosedExtremaWindow } from '../src/features/indicators/rollingExtrema';
import { SmmaIndicator, smmaPlugin } from '../src/features/indicators/smma/smmaPlugin';
import { StdDevIndicator } from '../src/features/indicators/stddev/stddevIndicator';
import { stddevPlugin } from '../src/features/indicators/stddev/stddevPlugin';
import { trueRangeOf } from '../src/features/indicators/trueRange';
import { windowMean, windowMeanAbsDeviation, windowPopulationStdev } from '../src/features/indicators/windowStats';
import { WmaIndicator, wmaPlugin } from '../src/features/indicators/wma/wmaPlugin';
// jscpd:ignore-end

/** A double carries about fifteen digits, so a hand-computed fraction is compared to twelve of them. */
const FRACTION_DIGITS = 12;
/** 2024-01-01T00:00:00Z, a Monday, and the minute the synthetic bars start on. */
const SERIES_START_SECONDS = 1_704_067_200;
const BAR_INTERVAL_SECONDS = 60;

/** One synthetic bar: the open sits on the close, and the caller sets the range it spans. */
function barAt(index: number, close: number, high: number, low: number): RenderBar {
  return {
    time: SERIES_START_SECONDS + index * BAR_INTERVAL_SECONDS,
    open: close,
    high,
    low,
    close,
    volume: 1,
  };
}

/** Bars that span nothing: every price is the close, so a `close` source reads the given series. */
function closeSeries(closes: readonly number[]): RenderBar[] {
  return closes.map((close, index) => barAt(index, close, close, close));
}

/** Bars whose high and low sit `spread` above and below the close, so a true range has a width. */
function rangedSeries(closes: readonly number[], spread: number): RenderBar[] {
  return closes.map((close, index) => barAt(index, close, close + spread, close - spread));
}

/** Bars whose true ranges are 4, 5, 2, 7 and 1 in turn, so an average over them is hand-computable. */
const ATR_BARS: readonly RenderBar[] = [
  barAt(0, 10, 12, 8), // the only bar without a previous close: its own range is 4
  barAt(1, 14, 15, 11), // range 4, but the gap up from 10 makes it 5
  barAt(2, 13, 14, 12), // range 2, and the gap down from 14 is 2 too
  barAt(3, 18, 20, 16), // range 4, but the gap up from 13 makes it 7
  barAt(4, 18.5, 19, 18), // range 1, and the gap up from 18 is 1 too
];

/** One plugin beside what the Indicators dialog reads off it: its id, title, short title and pane. */
type PluginHeader = readonly [ChartIndicatorPlugin, string, string, string, string];

/** What the Indicators dialog reads off each Batch 1 plugin. */
const PLUGIN_HEADERS: readonly PluginHeader[] = [
  [wmaPlugin, 'wma', 'Moving Average Weighted', 'WMA', 'overlay'],
  [hmaPlugin, 'hma', 'Hull Moving Average', 'HMA', 'overlay'],
  [smmaPlugin, 'smma', 'Smoothed Moving Average', 'SMMA', 'overlay'],
  [atrPlugin, 'atr', 'Average True Range', 'ATR', 'own'],
  [stddevPlugin, 'stddev', 'Standard Deviation', 'StdDev', 'own'],
  [bbwPlugin, 'bbw', 'Bollinger Bands Width', 'BBW', 'own'],
  [bbpPlugin, 'bbp', 'Bollinger Bands %B', 'BB %B', 'own'],
];

/** The first plot's value of every bar in the frame, as the frame drew it. */
function firstValues(frame: IndicatorFrame): readonly (number | null)[] {
  return frame.bars.map((bar) => bar.values[0] ?? null);
}

/** Compares a plot's values bar by bar: numbers to `FRACTION_DIGITS` places, and a gap where it breaks. */
function expectValues(actual: readonly (number | null)[], expected: readonly (number | null)[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => {
    if (value === null) {
      expect(actual[index]).toBeNull();
      return;
    }
    expect(actual[index]).toBeCloseTo(value, FRACTION_DIGITS);
  });
}

/** Feeds `values` to `average` one bar each, drawing every one before committing it. */
function drawWith(average: ClosedAverage, values: readonly number[]): readonly (number | null)[] {
  return values.map((value) => {
    const drawn = average.valueWith(value);
    average.commit(value);
    return drawn;
  });
}

/** A length-3 average draws nothing for the values 1 and 2 it takes in: neither fills its window yet. */
function expectTwoValuesDrawNothing(average: ClosedAverage): void {
  expect(average.valueWith(1)).toBeNull();
  average.commit(1);
  expect(average.valueWith(2)).toBeNull();
  average.commit(2);
}

/**
 * A live indicator that ticks a forming bar and then sees it close must draw what a fresh load of the same
 * bars draws: a tick redraws its own bar, leaves the state alone, and the closed bar is committed once.
 */
function expectLiveParity(create: () => ChartIndicator, bars: readonly RenderBar[], settings: SettingValues): void {
  const loaded = create().load(bars, settings, 'M1');
  const formingIndex = bars.length - 2;
  const live = create();
  live.load(bars.slice(0, -1), settings, 'M1');
  const forming = bars[formingIndex];
  const tick = { ...forming, high: forming.high * 2, low: forming.low * 2, close: forming.close * 2 };
  const ticked = live.update(tick, settings);
  expect(ticked.bars).toHaveLength(1);
  expect(ticked.bars[0].confirmed).toBe(false);
  const settled = live.update(forming, settings);
  expect(settled.bars[0].values).toEqual(loaded.bars[formingIndex].values);
  expect(settled.bars[0].values).not.toEqual(ticked.bars[0].values);
  const closed = live.update(bars[bars.length - 1], settings);
  expect(closed.bars.map((bar) => bar.confirmed)).toEqual([true, false]);
  expect(closed.bars[0].values).toEqual(loaded.bars[formingIndex].values);
  expect(closed.bars[1].values).toEqual(loaded.bars[formingIndex + 1].values);
}

test('the true range of a first bar is its own range and a gap widens the ones after it', () => {
  expect(trueRangeOf(barAt(0, 10, 12, 8), null)).toBe(4);
  expect(trueRangeOf(barAt(1, 14, 15, 11), 10)).toBe(5);
  expect(trueRangeOf(barAt(2, 13, 14, 12), 13)).toBe(2);
  expect(trueRangeOf(barAt(3, 9, 11, 7), 12)).toBe(5);
});

test('the extrema window spans its closed values and the one the forming bar carries', () => {
  const extrema = new ClosedExtremaWindow();
  extrema.reset(3);
  extrema.push(1);
  expect(extrema.highestWith(4)).toBeNull();
  expect(extrema.lowestWith(4)).toBeNull();
  extrema.push(5);
  expect(extrema.highestWith(4)).toBe(5);
  expect(extrema.lowestWith(4)).toBe(1);
  extrema.push(2);
  expect(extrema.highestWith(4)).toBe(5);
  expect(extrema.lowestWith(4)).toBe(2);
  expect(extrema.highestWith(9)).toBe(9);
  expect(extrema.lowestWith(0)).toBe(0);
});

test('a period key moves at the UTC day, Monday and month boundaries', () => {
  expect(periodKeyOf(SERIES_START_SECONDS - 1, 'day')).toBe(19_722);
  expect(periodKeyOf(SERIES_START_SECONDS, 'day')).toBe(19_723);
  expect(periodKeyOf(SERIES_START_SECONDS - 1, 'week')).toBe(2_817);
  expect(periodKeyOf(SERIES_START_SECONDS, 'week')).toBe(2_818);
  const nextMonday = SERIES_START_SECONDS + 7 * 86_400;
  expect(periodKeyOf(nextMonday - 1, 'week')).toBe(2_818);
  expect(periodKeyOf(nextMonday, 'week')).toBe(2_819);
  const february = 1_706_745_600; // 2024-02-01T00:00:00Z
  expect(periodKeyOf(SERIES_START_SECONDS, 'month')).toBe(2024 * 12);
  expect(periodKeyOf(february - 1, 'month')).toBe(2024 * 12);
  expect(periodKeyOf(february, 'month')).toBe(2024 * 12 + 1);
});

test('the window statistics measure the mean, the population deviation and the mean distance from it', () => {
  const values = [2, 4, 4, 4, 5, 5, 7, 9];
  const mean = windowMean(values);
  expect(mean).toBe(5);
  expect(windowPopulationStdev(values, mean)).toBe(2);
  expect(windowMeanAbsDeviation(values, mean)).toBe(1.5);
  expect(windowMean([3])).toBe(3);
  expect(windowPopulationStdev([3], 3)).toBe(0);
});

test('the weighted average weights the newest value by its length', () => {
  const average = new WeightedClosedAverage(3);
  expectTwoValuesDrawNothing(average);
  expect(average.valueWith(3)).toBeCloseTo(14 / 6, FRACTION_DIGITS);
  average.commit(3);
  expect(average.valueWith(4)).toBeCloseTo(20 / 6, FRACTION_DIGITS);
});

test('a weighted average reads a tick without moving its window', () => {
  const average = new WeightedClosedAverage(2);
  average.commit(1);
  expect(average.valueWith(100)).toBeCloseTo(201 / 3, FRACTION_DIGITS);
  expect(average.valueWith(2)).toBeCloseTo(5 / 3, FRACTION_DIGITS);
  average.commit(2);
  expect(average.valueWith(3)).toBeCloseTo(8 / 3, FRACTION_DIGITS);
});

test('the Wilder average seeds with the simple mean and leans on itself from there', () => {
  const average = new WilderClosedAverage(3);
  expectTwoValuesDrawNothing(average);
  expect(average.valueWith(3)).toBe(2);
  average.commit(3);
  expect(average.valueWith(4)).toBeCloseTo(8 / 3, FRACTION_DIGITS);
  average.commit(4);
  expect(average.valueWith(5)).toBeCloseTo(31 / 9, FRACTION_DIGITS);
});

test('a Wilder average keeps the tick it is asked about out of its seed', () => {
  const average = new WilderClosedAverage(2);
  average.commit(4);
  expect(average.valueWith(100)).toBeCloseTo(52, FRACTION_DIGITS);
  expect(average.valueWith(6)).toBeCloseTo(5, FRACTION_DIGITS);
  average.commit(6);
  expect(average.valueWith(8)).toBeCloseTo(6.5, FRACTION_DIGITS);
});

test('the Hull average smooths the gap between a half-length and a full-length weighted average', () => {
  const average = new HullClosedAverage(4);
  expectValues(drawWith(average, [10, 20, 30, 40, 50, 60]), [null, null, null, null, 50, 60]);
});

test('the average factory builds the kind of average its name gives', () => {
  expectValues(drawWith(closedAverageOf('SMA', 3), [1, 2, 3, 4]), [null, null, 2, 3]);
  expectValues(drawWith(closedAverageOf('EMA', 3), [1, 2, 3, 4]), [null, null, 2, 3]);
  expectValues(drawWith(closedAverageOf('RMA', 3), [1, 2, 3, 4]), [null, null, 2, 8 / 3]);
  expectValues(drawWith(closedAverageOf('WMA', 3), [1, 2, 3, 4]), [null, null, 14 / 6, 20 / 6]);
});

test('the WMA indicator draws the weighted average of its source', () => {
  const frame = new WmaIndicator().load(closeSeries([1, 2, 3, 4]), { length: 3 });
  expectValues(firstValues(frame), [null, null, 14 / 6, 20 / 6]);
});

test('the HMA indicator draws the Hull average of its source', () => {
  const frame = new HmaIndicator().load(closeSeries([10, 20, 30, 40, 50, 60]), { length: 4 });
  expectValues(firstValues(frame), [null, null, null, null, 50, 60]);
});

test('the SMMA indicator draws the Wilder average of its source', () => {
  const frame = new SmmaIndicator().load(closeSeries([1, 2, 3, 4, 5, 6]), { length: 3 });
  expectValues(firstValues(frame), [null, null, 2, 8 / 3, 31 / 9, 116 / 27]);
});

test('the ATR indicator averages true ranges with the Wilder average it starts on', () => {
  const frame = new AtrIndicator().load(ATR_BARS, { length: 3 });
  expectValues(firstValues(frame), [null, null, 11 / 3, 43 / 9, 95 / 27]);
  const chosen = new AtrIndicator().load(ATR_BARS, { length: 3, smoothing: 'RMA' });
  expect(firstValues(chosen)).toEqual(firstValues(frame));
});

test('the ATR indicator averages its true ranges simply when the smoothing names the simple mean', () => {
  const frame = new AtrIndicator().load(ATR_BARS, { length: 3, smoothing: 'SMA' });
  expectValues(firstValues(frame), [null, null, 11 / 3, 14 / 3, 10 / 3]);
});

test('the standard deviation indicator measures the population deviation of its window', () => {
  const frame = new StdDevIndicator().load(closeSeries([2, 4, 6, 10]), { length: 3 });
  expectValues(firstValues(frame), [null, null, Math.sqrt(8 / 3), Math.sqrt(56) / 3]);
});

test('the Bollinger width indicator measures the band span against the basis', () => {
  const frame = new BbwIndicator().load(closeSeries([12, 16, 16, 12]), { length: 4 });
  expectValues(firstValues(frame), [null, null, null, 4 / 7]);
  expect(frame.precision).toBe(4);
});

test('the Bollinger width indicator reads a basis of nothing as no width', () => {
  const frame = new BbwIndicator().load(closeSeries([0, 0, 0, 0]), { length: 4 });
  expectValues(firstValues(frame), [null, null, null, 0]);
});

test('the Bollinger percent-B indicator places its source between the bands', () => {
  const frame = new BbpIndicator().load(closeSeries([12, 16, 16, 12]), { length: 4 });
  expectValues(firstValues(frame), [null, null, null, 0.25]);
  expect(frame.precision).toBe(2);
  expect(frame.levels?.map((level) => level.price)).toEqual([1, 0.5, 0]);
  const fills = frame.fills ?? [];
  expect(fills).toHaveLength(1);
  expect(fills[0].from).toEqual({ kind: 'level', index: 0 });
  expect(fills[0].to).toEqual({ kind: 'level', index: 2 });
});

test('the Bollinger percent-B indicator reads a band of no width as the middle', () => {
  const frame = new BbpIndicator().load(closeSeries([5, 5, 5, 5]), { length: 4 });
  expectValues(firstValues(frame), [null, null, null, 0.5]);
});

test('a load confirms every bar but the forming one and a stale bar draws nothing', () => {
  const bars = closeSeries([1, 2, 3, 4]);
  const indicator = new WmaIndicator();
  const frame = indicator.load(bars, { length: 2 });
  expect(frame.bars.map((bar) => bar.confirmed)).toEqual([true, true, true, false]);
  expect(indicator.update(bars[1], { length: 2 }).bars).toEqual([]);
});

test('every Batch 1 indicator draws the same bars live as a fresh load', () => {
  const closes = [12, 16, 14, 18, 15, 19, 17, 21];
  const series = closeSeries(closes);
  const ranged = rangedSeries(closes, 1);
  expectLiveParity(() => new WmaIndicator(), series, { length: 3 });
  expectLiveParity(() => new HmaIndicator(), series, { length: 4 });
  expectLiveParity(() => new SmmaIndicator(), series, { length: 3 });
  expectLiveParity(() => new AtrIndicator(), ranged, { length: 3, smoothing: 'RMA' });
  expectLiveParity(() => new StdDevIndicator(), series, { length: 4 });
  expectLiveParity(() => new BbwIndicator(), series, { length: 4 });
  expectLiveParity(() => new BbpIndicator(), series, { length: 4 });
});

test('the Batch 1 indicators declare the bars their first value needs', () => {
  expect(new WmaIndicator().warmupBars({ length: 5 })).toBe(5);
  expect(new HmaIndicator().warmupBars({ length: 9 })).toBe(12);
  expect(new SmmaIndicator().warmupBars({ length: 5 })).toBe(15);
  expect(new AtrIndicator().warmupBars({ length: 5 })).toBe(15);
  expect(new AtrIndicator().warmupBars({ length: 5, smoothing: 'EMA' })).toBe(15);
  expect(new AtrIndicator().warmupBars({ length: 5, smoothing: 'SMA' })).toBe(5);
  expect(new AtrIndicator().warmupBars({ length: 5, smoothing: 'WMA' })).toBe(5);
  expect(new StdDevIndicator().warmupBars({ length: 20 })).toBe(20);
  expect(new BbwIndicator().warmupBars({ length: 20 })).toBe(20);
  expect(new BbpIndicator().warmupBars({})).toBe(20);
});

test('the Batch 1 plugins declare the id, title, short title and pane the Indicators dialog reads', () => {
  for (const [plugin, id, title, shortTitle, pane] of PLUGIN_HEADERS) {
    expect([plugin.id, plugin.title, plugin.shortTitle, plugin.pane]).toEqual([id, title, shortTitle, pane]);
  }
});
