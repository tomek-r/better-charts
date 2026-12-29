import { expect, test } from 'vitest';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { ChartIndicator } from '../src/features/chart/engine/indicators/indicatorContract';
import type { IndicatorFrame } from '../src/features/chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { AdxIndicator } from '../src/features/indicators/adx/adxIndicator';
import { adxPlugin } from '../src/features/indicators/adx/adxPlugin';
import { AoIndicator } from '../src/features/indicators/ao/aoIndicator';
import { aoPlugin } from '../src/features/indicators/ao/aoPlugin';
import { CciIndicator } from '../src/features/indicators/cci/cciIndicator';
import { cciPlugin } from '../src/features/indicators/cci/cciPlugin';
import type { ChartIndicatorPlugin } from '../src/features/indicators/chartIndicatorPlugin';
import { MfiIndicator } from '../src/features/indicators/mfi/mfiIndicator';
import { mfiPlugin } from '../src/features/indicators/mfi/mfiPlugin';
import { MomIndicator } from '../src/features/indicators/mom/momIndicator';
import { momPlugin } from '../src/features/indicators/mom/momPlugin';
import { RocIndicator } from '../src/features/indicators/roc/rocIndicator';
import { rocPlugin } from '../src/features/indicators/roc/rocPlugin';
import { StochIndicator } from '../src/features/indicators/stoch/stochIndicator';
import { stochPlugin } from '../src/features/indicators/stoch/stochPlugin';
import { StochRsiIndicator } from '../src/features/indicators/stochrsi/stochRsiIndicator';
import { stochRsiPlugin } from '../src/features/indicators/stochrsi/stochRsiPlugin';
import { WillrIndicator } from '../src/features/indicators/willr/willrIndicator';
import { willrPlugin } from '../src/features/indicators/willr/willrPlugin';

/** A double carries about fifteen digits, so a hand-computed fraction is compared to twelve of them. */
const FRACTION_DIGITS = 12;
/** 2024-01-01T00:00:00Z, a Monday, and the minute the synthetic bars start on. */
const SERIES_START_SECONDS = 1_704_067_200;
const BAR_INTERVAL_SECONDS = 60;

/** The two lengths the ADX tests run on: short enough that four bars fill the whole chain of means. */
const ADX_INPUTS: SettingValues = { diLength: 2, adxSmoothing: 2 };
/** The stochastic the hand-worked bars are read with: a span of three bars and a %D of two readings. */
const STOCH_INPUTS: SettingValues = { kLength: 3, kSmoothing: 1, dSmoothing: 2 };
/** The stochastic RSI the hand-worked closes are read with: two changes seed the RSI, then a span of three. */
const STOCH_RSI_INPUTS: SettingValues = { rsiLength: 2, stochLength: 3, kSmoothing: 1, dSmoothing: 2 };
/** The oscillator lengths the midpoint bars are read with, so both means fill inside six bars. */
const AO_INPUTS: SettingValues = { fastLength: 2, slowLength: 3 };

/** One synthetic bar, its open sitting on the close and the caller giving the range it spans and its volume. */
function barAt(index: number, close: number, high: number, low: number, volume: number): RenderBar {
  const time = SERIES_START_SECONDS + index * BAR_INTERVAL_SECONDS;
  return { time, open: close, high, low, close, volume };
}

/** Bars of a hand-worked series, each row given as its close, its high, its low and its volume. */
function rowsOf(rows: readonly (readonly [number, number, number, number])[]): RenderBar[] {
  return rows.map(([close, high, low, volume], index) => barAt(index, close, high, low, volume));
}

/** Bars that span nothing, so the close is every price of the bar: a `close` source reads the given series. */
function closeSeries(closes: readonly number[]): RenderBar[] {
  return closes.map((close, index) => barAt(index, close, close, close, 1));
}

/** Four bars that never move, so every span an indicator closes over them reads flat. */
function flatBars(): RenderBar[] {
  return closeSeries([10, 10, 10, 10]);
}

/** One plot of every bar in a frame, in bar order. */
function plotValues(frame: IndicatorFrame, plotIndex: number): readonly (number | null)[] {
  return frame.bars.map((frameBar) => frameBar.values[plotIndex]);
}

/** Compares a plot bar by bar: numbers to twelve places, and a gap where the plot breaks. */
function expectPlot(actual: readonly (number | null)[], expected: readonly (number | null)[]): void {
  expect(actual).toHaveLength(expected.length);
  for (const [index, wanted] of expected.entries()) {
    if (wanted === null) {
      expect(actual[index]).toBeNull();
    } else {
      expect(actual[index]).toBeCloseTo(wanted, FRACTION_DIGITS);
    }
  }
}

/** The prices of the levels a frame draws, in the order the frame lists them. */
function levelsOf(frame: IndicatorFrame): readonly number[] {
  return (frame.levels ?? []).map((level) => level.price);
}

/** The stored ids of the style rows a plugin declares, in the order the Style tab lists them. */
function styleIdsOf(plugin: ChartIndicatorPlugin): readonly string[] {
  return (plugin.styles ?? []).map((style) => style.id);
}

/** Bars whose midpoints rise, fall flat and climb again, so both histogram colours appear. */
const AO_BARS = rowsOf([
  [10, 12, 8, 1],
  [12, 14, 10, 1],
  [14, 16, 12, 1],
  [10, 12, 8, 1],
  [20, 22, 18, 1],
  [20, 22, 18, 1],
]);

/** Closes of a series that rises, eases back and then drops well below where it stood two bars before. */
const LOOKBACK_BARS = closeSeries([10, 12, 15, 12, 6]);

/** Bars that move every price of the series, so the live ticks of each indicator redraw something new. */
const PARITY_BARS = rowsOf([
  [10, 12, 8, 1],
  [13, 15, 10, 2],
  [11, 14, 9, 3],
  [15, 17, 12, 1],
  [12, 14, 10, 2],
  [16, 18, 13, 1],
  [14, 16, 11, 4],
  [17, 19, 14, 1],
]);

/** A tick of the forming bar that stretches it far past every price around it. */
function stretchedTick(bar: RenderBar): RenderBar {
  return { ...bar, high: bar.high * 2, low: bar.low / 2, close: bar.close * 2 };
}

/**
 * A live indicator that ticks a forming bar and then sees it close must draw what a fresh load of the same
 * bars draws: the tick redraws its own bar without touching the state, and the closed bar is committed once.
 */
function expectLiveParity(create: () => ChartIndicator, bars: readonly RenderBar[], settings: SettingValues): void {
  const expected = create().load(bars, settings, 'M1');
  const formingIndex = bars.length - 2;
  const forming = bars[formingIndex];
  const live = create();
  const history = bars.slice(0, -1);
  live.load(history, settings, 'M1');

  const tick = live.update(stretchedTick(forming), settings);
  expect(tick.bars.map((frameBar) => frameBar.confirmed)).toEqual([false]);
  const settled = live.update(forming, settings);
  const committed = live.update(bars[formingIndex + 1], settings);
  expect([settled, committed].map((frame) => frame.bars.map((frameBar) => frameBar.values))).toEqual([
    [expected.bars[formingIndex].values],
    [expected.bars[formingIndex].values, expected.bars[formingIndex + 1].values],
  ]);
}

test('the ADX indicator builds its directional lines out of the true range of four rising bars', () => {
  const bars = rowsOf([
    [10, 11, 9, 1],
    [12, 13, 11, 1],
    [14, 15, 13, 1],
    [16, 17, 15, 1],
  ]);
  const frame = new AdxIndicator().load(bars, ADX_INPUTS);
  expectPlot(plotValues(frame, 0), [null, null, null, 100]);
  expectPlot(plotValues(frame, 1), [null, null, 200 / 3, 200 / 3]);
  expectPlot(plotValues(frame, 2), [null, null, 0, 0]);
  expect(frame.precision).toBe(2);
});

test('the ADX indicator reads a market that never moves as no direction at all', () => {
  const frame = new AdxIndicator().load(flatBars(), ADX_INPUTS);
  expectPlot(plotValues(frame, 0), [null, null, null, 0]);
  expectPlot(plotValues(frame, 1), [null, null, 0, 0]);
  expectPlot(plotValues(frame, 2), [null, null, 0, 0]);
  expect(frame.levels).toBeUndefined();
});

test('the stochastic indicator reads the close between the highs and the lows of its span', () => {
  const bars = rowsOf([
    [10, 12, 8, 1],
    [11, 13, 9, 1],
    [14, 15, 10, 1],
    [12, 13, 11, 1],
  ]);
  const frame = new StochIndicator().load(bars, STOCH_INPUTS);
  expectPlot(plotValues(frame, 0), [null, null, 600 / 7, 50]);
  expectPlot(plotValues(frame, 1), [null, null, null, 475 / 7]);
  expect(frame.precision).toBe(2);
});

test('the stochastic indicator reads a span that never moved as the middle of its scale', () => {
  const frame = new StochIndicator().load(flatBars(), { kLength: 2, kSmoothing: 1, dSmoothing: 2 });
  expectPlot(plotValues(frame, 0), [null, 50, 50, 50]);
  expectPlot(plotValues(frame, 1), [null, null, 50, 50]);
});

test('the stochastic RSI reads the stochastic of the RSI it computes from its source', () => {
  const frame = new StochRsiIndicator().load(closeSeries([10, 13, 10, 13, 10, 13]), STOCH_RSI_INPUTS);
  expectPlot(plotValues(frame, 0), [null, null, null, null, 0, 250 / 3]);
  expectPlot(plotValues(frame, 1), [null, null, null, null, null, 125 / 3]);
  expect(frame.precision).toBe(2);
});

test('the stochastic RSI leaves the span it reads empty while the RSI is still filling', () => {
  const frame = new StochRsiIndicator().load(closeSeries([10, 13, 10]), STOCH_RSI_INPUTS);
  expectPlot(plotValues(frame, 0), [null, null, null]);
  expectPlot(plotValues(frame, 1), [null, null, null]);
});

test('the CCI measures the source against its own mean in mean deviations of the window', () => {
  const bars = rowsOf([
    [10, 12, 8, 1],
    [12, 14, 10, 1],
    [14, 16, 12, 1],
    [11, 13, 9, 1],
  ]);
  const frame = new CciIndicator().load(bars, { length: 3 });
  expectPlot(plotValues(frame, 0), [null, null, 100, -80]);
  expect(frame.precision).toBe(2);
});

test('the CCI reads a window that never moved as no deviation from its mean', () => {
  const frame = new CciIndicator().load(closeSeries([10, 10, 10]), { length: 3 });
  expectPlot(plotValues(frame, 0), [null, null, 0]);
});

test('the Williams %R reads the close inside its span up from the lowest price', () => {
  const bars = rowsOf([
    [10, 12, 8, 1],
    [13, 15, 11, 1],
    [14, 16, 12, 1],
    [9, 11, 7, 1],
    [12, 14, 10, 1],
  ]);
  const frame = new WillrIndicator().load(bars, { length: 4 });
  expectPlot(plotValues(frame, 0), [null, null, null, -700 / 9, -400 / 9]);
  expect(frame.precision).toBe(2);
});

test('the Williams %R reads a span that never moved as the middle of its scale', () => {
  const frame = new WillrIndicator().load(closeSeries([10, 10, 10]), { length: 3 });
  expectPlot(plotValues(frame, 0), [null, null, -50]);
});

test('the money flow index weighs the money flowing in against the money flowing out', () => {
  const bars = rowsOf([
    [10, 10, 10, 1],
    [12, 12, 12, 2],
    [9, 9, 9, 3],
    [11, 11, 11, 1],
    [11, 11, 11, 4],
  ]);
  const frame = new MfiIndicator().load(bars, { length: 3 });
  expectPlot(plotValues(frame, 0), [null, null, null, 1750 / 31, 550 / 19]);
  expect(frame.precision).toBe(2);
});

test('the money flow index reads no money leaving as fully bought and no flow at all as the middle', () => {
  const rising = rowsOf([
    [10, 10, 10, 1],
    [11, 11, 11, 1],
    [12, 12, 12, 1],
    [13, 13, 13, 1],
  ]);
  expectPlot(plotValues(new MfiIndicator().load(rising, { length: 3 }), 0), [null, null, null, 100]);
  expectPlot(plotValues(new MfiIndicator().load(flatBars(), { length: 3 }), 0), [null, null, null, 50]);
});

test('the awesome oscillator draws the gap between its two means of the bar midpoints', () => {
  const frame = new AoIndicator().load(AO_BARS, AO_INPUTS);
  expectPlot(plotValues(frame, 0), [null, null, 1, 0, 1 / 3, 10 / 3]);
  expect(frame.plots.map((plot) => [plot.title, plot.style])).toEqual([['AO', 'histogram']]);
  expect(levelsOf(frame)).toEqual([0]);
});

test('the awesome oscillator colours a column by whether it grew above the last closed one', () => {
  const frame = new AoIndicator().load(AO_BARS, AO_INPUTS);
  const colors = frame.bars.map((frameBar) => frameBar.colors?.[0] ?? null);
  expect(colors).toEqual([null, null, '#F23645', '#F23645', '#089981', '#089981']);
});

test('the rate of change reads the percentage the source moved over its lookback', () => {
  const frame = new RocIndicator().load(LOOKBACK_BARS, { length: 2 });
  expectPlot(plotValues(frame, 0), [null, null, 50, 0, -60]);
  expect(frame.precision).toBe(2);
  expect(levelsOf(frame)).toEqual([0]);
});

test('the rate of change reads a source of nothing before the bar as no change', () => {
  const frame = new RocIndicator().load(closeSeries([0, 0, 5]), { length: 2 });
  expectPlot(plotValues(frame, 0), [null, null, 0]);
});

test('the momentum reads how far the source moved over its lookback', () => {
  const frame = new MomIndicator().load(LOOKBACK_BARS, { length: 2 });
  expectPlot(plotValues(frame, 0), [null, null, 5, 0, -9]);
  expect(levelsOf(frame)).toEqual([0]);
});

test('the Batch 3 oscillators draw the three levels and the fill their bands carry', () => {
  const bars = closeSeries([10, 11, 12]);
  expect(levelsOf(new StochIndicator().load(bars, {}))).toEqual([80, 50, 20]);
  expect(levelsOf(new StochRsiIndicator().load(bars, {}))).toEqual([80, 50, 20]);
  expect(levelsOf(new MfiIndicator().load(bars, {}))).toEqual([80, 50, 20]);
  expect(levelsOf(new CciIndicator().load(bars, {}))).toEqual([100, 0, -100]);
  expect(levelsOf(new WillrIndicator().load(bars, {}))).toEqual([-20, -50, -80]);
  const fill = { from: { kind: 'level', index: 0 }, to: { kind: 'level', index: 2 }, color: '#787B861A' };
  expect(new StochIndicator().load(bars, {}).fills).toEqual([fill]);
  expect(new CciIndicator().load(bars, {}).fills).toEqual([fill]);
  expect(new MfiIndicator().load(bars, {}).fills).toEqual([fill]);
  expect(new WillrIndicator().load(bars, {}).fills).toEqual([fill]);
});

test('a Batch 3 oscillator drops the fill between its bands when the background style is off', () => {
  const bars = closeSeries([10, 11, 12]);
  expect(new StochIndicator().load(bars, { 'background.visible': false }).fills).toEqual([]);
  expect(new CciIndicator().load(bars, { 'background.visible': false }).fills).toEqual([]);
});

test('every Batch 3 indicator draws the same bars live as a fresh load', () => {
  expectLiveParity(() => new AdxIndicator(), PARITY_BARS, ADX_INPUTS);
  expectLiveParity(() => new StochIndicator(), PARITY_BARS, STOCH_INPUTS);
  expectLiveParity(() => new StochRsiIndicator(), PARITY_BARS, STOCH_RSI_INPUTS);
  expectLiveParity(() => new CciIndicator(), PARITY_BARS, { length: 3 });
  expectLiveParity(() => new WillrIndicator(), PARITY_BARS, { length: 4 });
  expectLiveParity(() => new MfiIndicator(), PARITY_BARS, { length: 3 });
  expectLiveParity(() => new AoIndicator(), PARITY_BARS, AO_INPUTS);
  expectLiveParity(() => new RocIndicator(), PARITY_BARS, { length: 2 });
  expectLiveParity(() => new MomIndicator(), PARITY_BARS, { length: 2 });
});

test('the Batch 3 indicators declare the bars their first value needs', () => {
  expect(new AdxIndicator().warmupBars({ diLength: 4, adxSmoothing: 2 })).toBe(18);
  expect(new AdxIndicator().warmupBars({})).toBe(84);
  expect(new StochIndicator().warmupBars({ kLength: 5, kSmoothing: 2, dSmoothing: 3 })).toBe(10);
  expect(new StochIndicator().warmupBars({})).toBe(18);
  expect(new StochRsiIndicator().warmupBars(STOCH_RSI_INPUTS)).toBe(12);
  expect(new StochRsiIndicator().warmupBars({})).toBe(62);
  expect(new CciIndicator().warmupBars({ length: 7 })).toBe(7);
  expect(new CciIndicator().warmupBars({})).toBe(20);
  expect(new WillrIndicator().warmupBars({ length: 7 })).toBe(7);
  expect(new WillrIndicator().warmupBars({})).toBe(14);
  expect(new MfiIndicator().warmupBars({ length: 7 })).toBe(8);
  expect(new MfiIndicator().warmupBars({})).toBe(15);
  expect(new AoIndicator().warmupBars({ fastLength: 2, slowLength: 5 })).toBe(5);
  expect(new AoIndicator().warmupBars({})).toBe(34);
  expect(new RocIndicator().warmupBars({ length: 4 })).toBe(5);
  expect(new RocIndicator().warmupBars({})).toBe(10);
  expect(new MomIndicator().warmupBars({ length: 4 })).toBe(5);
  expect(new MomIndicator().warmupBars({})).toBe(11);
});

test('the Batch 3 plugins declare the id, title, short title and pane the Indicators dialog reads', () => {
  const plugins = [
    adxPlugin,
    stochPlugin,
    stochRsiPlugin,
    cciPlugin,
    willrPlugin,
    mfiPlugin,
    aoPlugin,
    rocPlugin,
    momPlugin,
  ];
  const headers = plugins.map((plugin) => [plugin.id, plugin.title, plugin.shortTitle, plugin.pane]);
  expect(headers).toEqual([
    ['adx', 'Average Directional Index', 'ADX', 'own'],
    ['stoch', 'Stochastic', 'Stoch', 'own'],
    ['stochrsi', 'Stochastic RSI', 'Stoch RSI', 'own'],
    ['cci', 'Commodity Channel Index', 'CCI', 'own'],
    ['willr', 'Williams %R', '%R', 'own'],
    ['mfi', 'Money Flow Index', 'MFI', 'own'],
    ['ao', 'Awesome Oscillator', 'AO', 'own'],
    ['roc', 'Rate Of Change', 'ROC', 'own'],
    ['mom', 'Momentum', 'Mom', 'own'],
  ]);
});

test('the Batch 3 plugins offer the style rows their plots and bands draw with', () => {
  const bands = ['upperBand', 'middleBand', 'lowerBand', 'background'];
  expect(styleIdsOf(adxPlugin)).toEqual(['adx', 'plusDi', 'minusDi']);
  expect(styleIdsOf(stochPlugin)).toEqual(['k', 'd', ...bands]);
  expect(styleIdsOf(stochRsiPlugin)).toEqual(['k', 'd', ...bands]);
  expect(styleIdsOf(cciPlugin)).toEqual(['plot', ...bands]);
  expect(styleIdsOf(willrPlugin)).toEqual(['plot', ...bands]);
  expect(styleIdsOf(mfiPlugin)).toEqual(['plot', ...bands]);
  expect(styleIdsOf(aoPlugin)).toEqual(['plot', 'zeroLine']);
  expect(styleIdsOf(rocPlugin)).toEqual(['plot', 'zeroLine']);
  expect(styleIdsOf(momPlugin)).toEqual(['plot', 'zeroLine']);
});
