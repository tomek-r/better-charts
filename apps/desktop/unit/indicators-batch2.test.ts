import { expect, test } from 'vitest';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { IndicatorFrame } from '../src/features/chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { DonchianIndicator } from '../src/features/indicators/donchian/donchianIndicator';
import { donchianPlugin } from '../src/features/indicators/donchian/donchianPlugin';
import { IchimokuIndicator } from '../src/features/indicators/ichimoku/ichimokuIndicator';
import { ichimokuPlugin } from '../src/features/indicators/ichimoku/ichimokuPlugin';
import { KeltnerIndicator } from '../src/features/indicators/keltner/keltnerIndicator';
import { keltnerPlugin } from '../src/features/indicators/keltner/keltnerPlugin';
import { ParabolicSarIndicator } from '../src/features/indicators/psar/psarIndicator';
import { psarPlugin } from '../src/features/indicators/psar/psarPlugin';
import { SupertrendIndicator } from '../src/features/indicators/supertrend/supertrendIndicator';
import { supertrendPlugin } from '../src/features/indicators/supertrend/supertrendPlugin';
import { expectLiveTicksMatchLoad } from './helpers/indicatorParity';

/** A double carries about fifteen digits, so a hand-computed fraction is compared to twelve of them. */
const FRACTION_DIGITS = 12;
/** 2024-01-01T00:00:00Z, a Monday, and the minute the synthetic bars start on. */
const SERIES_START_SECONDS = 1_704_067_200;
const BAR_INTERVAL_SECONDS = 60;

/** The stop the SAR tests run on: a step that reaches its ceiling within a few bars. */
const SAR_INPUTS: SettingValues = { start: 0.1, increment: 0.1, maximum: 0.2 };
/** The cloud the Ichimoku tests run on: periods short enough to hand-compute every line. */
const ICHIMOKU_INPUTS: SettingValues = {
  conversionPeriods: 3,
  basePeriods: 4,
  laggingSpan2Periods: 5,
  displacement: 2,
};

/** One synthetic bar of the series: the open sits on the close, and the caller gives the high and the low. */
function priceBar(index: number, close: number, high: number, low: number): RenderBar {
  const time = SERIES_START_SECONDS + index * BAR_INTERVAL_SECONDS;
  return { time, open: close, high, low, close, volume: 1 };
}

/** Bars of a hand-worked series, each row given as its close, its high and its low. */
function rowsOf(rows: readonly (readonly [number, number, number])[]): RenderBar[] {
  return rows.map(([close, high, low], index) => priceBar(index, close, high, low));
}

/**
 * The cloud's bars, given as close, high and low: a wide first bar, a slide, and a recovery, so the
 * conversion, base and second lagging spans each read a different set of extrema.
 */
const ICHIMOKU_BARS = rowsOf([
  [10, 20, 10],
  [12, 12, 8],
  [13, 13, 9],
  [14, 14, 6],
  [11, 11, 5],
  [16, 18, 14],
]);

/** Bars whose high and low sit `spread` above and below the close, so each true range has a width. */
function spreadSeries(closes: readonly number[], spread: number): RenderBar[] {
  return closes.map((close, index) => priceBar(index, close, close + spread, close - spread));
}

/** One plot of every bar in a frame, in bar order. */
function plotOf(frame: IndicatorFrame, plotIndex: number): readonly (number | null)[] {
  return frame.bars.map((frameBar) => frameBar.values[plotIndex]);
}

/** Compares one plot bar by bar: numbers to twelve places, and a gap where the plot breaks. */
function expectPlot(actual: readonly (number | null)[], expected: readonly (number | null)[]): void {
  expect(actual).toHaveLength(expected.length);
  for (const [index, value] of expected.entries()) {
    if (value === null) {
      expect(actual[index]).toBeNull();
    } else {
      expect(actual[index]).toBeCloseTo(value, FRACTION_DIGITS);
    }
  }
}

test('the Donchian indicator draws the highest high, the lowest low and the basis between them', () => {
  const bars = rowsOf([
    [10, 12, 8],
    [11, 13, 9],
    [12, 15, 10],
    [9, 10, 7],
  ]);
  const frame = new DonchianIndicator().load(bars, { length: 3 });
  expectPlot(plotOf(frame, 0), [null, null, 11.5, 11]);
  expectPlot(plotOf(frame, 1), [null, null, 15, 15]);
  expectPlot(plotOf(frame, 2), [null, null, 8, 7]);
});

test('both channel overlays fill between their upper and lower band', () => {
  const bars = rowsOf([
    [10, 11, 9],
    [11, 12, 10],
  ]);
  const upperEdge = { kind: 'plot', index: 1 };
  const lowerEdge = { kind: 'plot', index: 2 };
  const fill = { from: upperEdge, to: lowerEdge, color: '#2962FF1A' };
  expect(new DonchianIndicator().load(bars, { length: 2 }).fills).toEqual([fill]);
  expect(new KeltnerIndicator().load(bars, { length: 2, atrLength: 2 }).fills).toEqual([fill]);
});

test('the Keltner channels band an exponential basis by a multiple of the average true range', () => {
  const bars = spreadSeries([10, 12, 14, 13], 1);
  const frame = new KeltnerIndicator().load(bars, { length: 3, atrLength: 2, mult: 2 });
  expectPlot(plotOf(frame, 0), [null, null, 12, 12.5]);
  expectPlot(plotOf(frame, 1), [null, null, 17.5, 17.25]);
  expectPlot(plotOf(frame, 2), [null, null, 6.5, 7.75]);
});

test('the Keltner channels band a simple basis when the exponential switch is off', () => {
  const bars = spreadSeries([10, 12, 14, 13], 1);
  const frame = new KeltnerIndicator().load(bars, { length: 3, atrLength: 2, mult: 2, useExp: false });
  expectPlot(plotOf(frame, 0), [null, null, 12, 13]);
  expectPlot(plotOf(frame, 2), [null, null, 6.5, 8.25]);
});

test('the Supertrend indicator trails the price and flips when a bar closes through its band', () => {
  const bars = rowsOf([
    [10, 11, 9],
    [12, 13, 11],
    [14, 15, 13],
    [16, 17, 15],
    [15, 16, 14],
    [10, 11, 9],
    [16, 17, 15],
  ]);
  const frame = new SupertrendIndicator().load(bars, { atrLength: 2, factor: 1 });
  expectPlot(plotOf(frame, 0), [null, null, null, 13.125, 13.125, null, 10.390625]);
  expectPlot(plotOf(frame, 1), [null, 14.5, 14.5, null, null, 14.21875, null]);
});

test('the Supertrend lines break across the bars they draw no band on', () => {
  const frame = new SupertrendIndicator().load(rowsOf([[10, 11, 9]]), { atrLength: 2, factor: 1 });
  expect(frame.plots.map((plot) => [plot.title, plot.style, plot.gaps, plot.color])).toEqual([
    ['Up Trend', 'line', 'break', '#089981'],
    ['Down Trend', 'line', 'break', '#F23645'],
  ]);
});

test('the Parabolic SAR indicator trails a rising price and turns over when the price breaks it', () => {
  const bars = rowsOf([
    [10, 11, 10],
    [12, 13, 11],
    [14, 15, 13],
    [16, 17, 15],
    [18, 19, 17],
    [20, 21, 19],
    [13, 16, 12],
    [11, 13, 10],
    [9, 11, 8],
    [7, 10, 6],
    [19, 20, 7],
  ]);
  const frame = new ParabolicSarIndicator().load(bars, SAR_INPUTS);
  expectPlot(plotOf(frame, 0), [null, 10, 10, 11, 12.2, 13.56, 21, 21, 18.8, 16.64, 6]);
});

test('the Parabolic SAR indicator starts over the price when the second bar closes lower', () => {
  const bars = rowsOf([
    [12, 13, 11],
    [10, 11, 9],
    [8, 9, 7],
    [6, 7, 5],
  ]);
  const frame = new ParabolicSarIndicator().load(bars, SAR_INPUTS);
  expectPlot(plotOf(frame, 0), [null, 13, 13, 11.8]);
});

test('the Parabolic SAR indicator draws crosses that break across the bars without a stop', () => {
  const frame = new ParabolicSarIndicator().load(
    rowsOf([
      [10, 11, 10],
      [12, 13, 11],
    ]),
    {},
  );
  expect(frame.plots).toHaveLength(1);
  expect(frame.plots[0]).toMatchObject({ title: 'SAR', style: 'crosses', gaps: 'break', color: '#2962FF' });
});

test('the Ichimoku cloud draws its four lines with the leading spans displaced forward', () => {
  const frame = new IchimokuIndicator().load(ICHIMOKU_BARS, ICHIMOKU_INPUTS);
  expectPlot(plotOf(frame, 0), [null, null, 14, 10, 9.5, 11.5]);
  expectPlot(plotOf(frame, 1), [null, null, null, 13, 9.5, 11.5]);
  expectPlot(plotOf(frame, 2), [null, null, null, null, 11.5, 9.5]);
  expectPlot(plotOf(frame, 3), [null, null, null, null, null, 12.5]);
});

test('the Ichimoku cloud draws its leading spans on their own bar when the displacement is one', () => {
  const frame = new IchimokuIndicator().load(ICHIMOKU_BARS, { ...ICHIMOKU_INPUTS, displacement: 1 });
  expectPlot(plotOf(frame, 2), [null, null, null, 11.5, 9.5, 11.5]);
  expectPlot(plotOf(frame, 3), [null, null, null, null, 12.5, 11.5]);
});

test('the Ichimoku cloud names its four lines in plot order', () => {
  const frame = new IchimokuIndicator().load(ICHIMOKU_BARS, ICHIMOKU_INPUTS);
  expect(frame.plots.map((plot) => [plot.title, plot.color])).toEqual([
    ['Conversion Line', '#2962FF'],
    ['Base Line', '#B71C1C'],
    ['Leading Span A', '#A5D6A7'],
    ['Leading Span B', '#EF9A9A'],
  ]);
});

test('the Ichimoku cloud fills between its two leading spans unless the background style is off', () => {
  const frame = new IchimokuIndicator().load(ICHIMOKU_BARS, ICHIMOKU_INPUTS);
  expect(frame.fills).toEqual([
    { from: { kind: 'plot', index: 2 }, to: { kind: 'plot', index: 3 }, color: '#A5D6A726' },
  ]);
  const hidden = new IchimokuIndicator().load(ICHIMOKU_BARS, { ...ICHIMOKU_INPUTS, 'background.visible': false });
  expect(hidden.fills).toEqual([]);
});

test('every Batch 2 indicator draws the same bars live as a fresh load', () => {
  const bars = rowsOf([
    [12, 13, 11],
    [16, 17, 15],
    [14, 15, 13],
    [18, 19, 17],
    [15, 16, 14],
    [19, 20, 18],
    [17, 18, 16],
    [21, 22, 20],
  ]);
  expectLiveTicksMatchLoad(() => new DonchianIndicator(), bars, { length: 3 });
  expectLiveTicksMatchLoad(() => new KeltnerIndicator(), bars, { length: 3, atrLength: 2 });
  expectLiveTicksMatchLoad(() => new SupertrendIndicator(), bars, { atrLength: 2, factor: 1 });
  expectLiveTicksMatchLoad(() => new ParabolicSarIndicator(), bars, SAR_INPUTS);
  expectLiveTicksMatchLoad(() => new IchimokuIndicator(), bars, ICHIMOKU_INPUTS);
});

test('the Batch 2 indicators declare the bars their first value needs', () => {
  expect(new DonchianIndicator().warmupBars({ length: 7 })).toBe(7);
  expect(new DonchianIndicator().warmupBars({})).toBe(20);
  expect(new KeltnerIndicator().warmupBars({ length: 5, atrLength: 9 })).toBe(27);
  expect(new KeltnerIndicator().warmupBars({})).toBe(60);
  expect(new SupertrendIndicator().warmupBars({ atrLength: 4 })).toBe(12);
  expect(new SupertrendIndicator().warmupBars({})).toBe(30);
  expect(new ParabolicSarIndicator().warmupBars({})).toBe(10);
  expect(new IchimokuIndicator().warmupBars({})).toBe(78);
  expect(new IchimokuIndicator().warmupBars({ laggingSpan2Periods: 20, displacement: 5 })).toBe(25);
});

test('the Batch 2 plugins declare the id, title, short title and overlay pane the dialog reads', () => {
  const plugins = [donchianPlugin, keltnerPlugin, supertrendPlugin, psarPlugin, ichimokuPlugin];
  expect(plugins.map((plugin) => [plugin.id, plugin.title, plugin.shortTitle, plugin.pane])).toEqual([
    ['donchian', 'Donchian Channels', 'DC', 'overlay'],
    ['keltner', 'Keltner Channels', 'KC', 'overlay'],
    ['supertrend', 'Supertrend', 'Supertrend', 'overlay'],
    ['psar', 'Parabolic SAR', 'SAR', 'overlay'],
    ['ichimoku', 'Ichimoku Cloud', 'Ichimoku', 'overlay'],
  ]);
});
