import { expect, test } from 'vitest';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { IndicatorFrame } from '../src/features/chart/engine/indicators/indicatorFrame';
import { defaultSettingInputValues } from '../src/features/chart/engine/settings/settingInputs';
import { AdIndicator } from '../src/features/indicators/ad/adIndicator';
import { adPlugin } from '../src/features/indicators/ad/adPlugin';
import type { ChartIndicatorPlugin } from '../src/features/indicators/chartIndicatorPlugin';
import { CmfIndicator } from '../src/features/indicators/cmf/cmfIndicator';
import { cmfPlugin } from '../src/features/indicators/cmf/cmfPlugin';
import { ObvIndicator } from '../src/features/indicators/obv/obvIndicator';
import { obvPlugin } from '../src/features/indicators/obv/obvPlugin';
import { PdhlIndicator } from '../src/features/indicators/pdhl/pdhlIndicator';
import { pdhlPlugin } from '../src/features/indicators/pdhl/pdhlPlugin';
import { PivotsIndicator } from '../src/features/indicators/pivots/pivotsIndicator';
import { pivotsPlugin } from '../src/features/indicators/pivots/pivotsPlugin';
import { CHART_INDICATOR_PLUGINS } from '../src/features/indicators/registry';
import { moneyFlowVolume } from '../src/features/indicators/volumeFlow';
import { VwapIndicator } from '../src/features/indicators/vwap/vwapIndicator';
import { vwapPlugin } from '../src/features/indicators/vwap/vwapPlugin';
import { expectLiveTicksMatchLoad } from './helpers/indicatorParity';

/** A double carries about fifteen digits, so a hand-computed fraction is compared to twelve of them. */
const FRACTION_DIGITS = 12;
/** 2024-01-01T00:00:00Z, a UTC midnight and a Monday: the day the synthetic bars start on. */
const FIRST_DAY_START = 1_704_067_200;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3_600;
const SECONDS_PER_DAY = 86_400;
/** The hourly bars the registry smoke series holds: two and a half UTC days of them. */
const SMOKE_BAR_COUNT = 60;
/** How many built-in indicators the app registers. */
const REGISTERED_INDICATOR_COUNT = 33;

/** One bar at an explicit time: the open sits on the close, and the caller gives the range and the volume. */
function barAt(timeSeconds: number, close: number, high: number, low: number, volume: number): RenderBar {
  return { time: timeSeconds, open: close, high, low, close, volume };
}

/** One bar `index` minutes into the series' first day. */
function minuteBar(index: number, close: number, high: number, low: number, volume: number): RenderBar {
  return barAt(FIRST_DAY_START + index * SECONDS_PER_MINUTE, close, high, low, volume);
}

/** One plot's values across a frame's bars, in bar order, with `null` where the plot has no value. */
function columnOf(frame: IndicatorFrame, plot: number): readonly (number | null)[] {
  return frame.bars.map((frameBar) => frameBar.values.at(plot) ?? null);
}

/** The values of every bar of a frame, in bar order. */
function valuesOf(frame: IndicatorFrame): readonly (readonly (number | null)[])[] {
  return frame.bars.map((frameBar) => frameBar.values);
}

/** One hourly bar of the smoke series: its close climbs and drops on a seven-bar cycle, and volume grows. */
function smokeBar(index: number): RenderBar {
  const close = 100 + (index % 7);
  return barAt(FIRST_DAY_START + index * SECONDS_PER_HOUR, close, close + 2, close - 2, 10 + index);
}

/** Three bars of the first day and two of the second: a prior day of high 15, low 7 and close 11. */
const TWO_DAY_BARS: readonly RenderBar[] = [
  minuteBar(0, 10, 12, 8, 1),
  minuteBar(1, 14, 15, 9, 1),
  minuteBar(2, 11, 13, 7, 1),
  barAt(FIRST_DAY_START + SECONDS_PER_DAY, 11, 12, 10, 1),
  barAt(FIRST_DAY_START + SECONDS_PER_DAY + SECONDS_PER_MINUTE, 12, 13, 10, 1),
];

/** Six bars that cross a UTC day, so a period-anchored reading changes inside the series. */
const PARITY_BARS: readonly RenderBar[] = [
  minuteBar(0, 10, 12, 8, 100),
  minuteBar(1, 13, 15, 10, 200),
  minuteBar(2, 11, 14, 9, 50),
  barAt(FIRST_DAY_START + SECONDS_PER_DAY, 15, 17, 12, 100),
  barAt(FIRST_DAY_START + SECONDS_PER_DAY + SECONDS_PER_MINUTE, 12, 14, 10, 300),
  barAt(FIRST_DAY_START + SECONDS_PER_DAY + 2 * SECONDS_PER_MINUTE, 16, 18, 13, 100),
];

test('on balance volume adds a rising bar volume and takes off a falling one', () => {
  const bars = [
    minuteBar(0, 10, 11, 9, 5),
    minuteBar(1, 12, 13, 11, 7),
    minuteBar(2, 12, 13, 11, 4),
    minuteBar(3, 11, 12, 10, 6),
  ];
  const frame = new ObvIndicator().load(bars, {});
  expect(columnOf(frame, 0)).toEqual([0, 7, 7, 1]);
  expect(frame.precision).toBe(0);
  expect(frame.plots.map((plot) => [plot.title, plot.style])).toEqual([['OBV', 'line']]);
});

test('the accumulation/distribution line adds the volume a close weighs on its own side of the range', () => {
  expect(moneyFlowVolume(barAt(FIRST_DAY_START, 10, 10, 10, 80))).toBe(0);
  const bars = [
    minuteBar(0, 10, 12, 8, 100),
    minuteBar(1, 11, 12, 8, 100),
    minuteBar(2, 9, 12, 8, 50),
    minuteBar(3, 10, 12, 8, 80),
  ];
  const frame = new AdIndicator().load(bars, {});
  expect(columnOf(frame, 0)).toEqual([0, 50, 25, 25]);
  expect(frame.precision).toBe(0);
  expect(frame.plots.map((plot) => plot.title)).toEqual(['Accum/Dist']);
});

test('Chaikin money flow reads the share of the window volume that flowed in', () => {
  const bars = [
    minuteBar(0, 11, 12, 8, 100),
    minuteBar(1, 9, 12, 8, 50),
    minuteBar(2, 10, 12, 8, 50),
    minuteBar(3, 11, 12, 8, 100),
  ];
  const frame = new CmfIndicator().load(bars, { length: 3 });
  expect(columnOf(frame, 0)).toEqual([null, null, 0.125, 0.125]);
  expect(frame.precision).toBe(2);
  expect(frame.plots.map((plot) => plot.title)).toEqual(['MF']);
  expect((frame.levels ?? []).map((level) => [level.title, level.price])).toEqual([['Zero', 0]]);
});

test('Chaikin money flow reads a window that traded no volume as no flow at all', () => {
  const bars = [minuteBar(0, 10, 12, 8, 0), minuteBar(1, 11, 13, 9, 0), minuteBar(2, 12, 14, 10, 0)];
  const frame = new CmfIndicator().load(bars, { length: 2 });
  expect(columnOf(frame, 0)).toEqual([null, 0, 0]);
});

test('the volume weighted average price weighs each bar of the session by its volume', () => {
  const bars = [minuteBar(0, 10, 12, 8, 10), minuteBar(1, 13, 15, 12, 20), minuteBar(2, 12, 14, 10, 30)];
  const frame = new VwapIndicator().load(bars, {});
  const average = columnOf(frame, 0);
  expect(average[0]).toBe(10);
  expect(average[1]).toBeCloseTo(110 / 9, FRACTION_DIGITS);
  expect(average[2]).toBeCloseTo(109 / 9, FRACTION_DIGITS);
  const upper = columnOf(frame, 1);
  const lower = columnOf(frame, 2);
  expect(upper[1]).toBeCloseTo(110 / 9 + (3 * Math.sqrt(200)) / 9, FRACTION_DIGITS);
  expect(lower[1]).toBeCloseTo(110 / 9 - (3 * Math.sqrt(200)) / 9, FRACTION_DIGITS);
  expect(upper[2]).toBeCloseTo(109 / 9 + (3 * Math.sqrt(101)) / 9, FRACTION_DIGITS);
  expect(lower[2]).toBeCloseTo(109 / 9 - (3 * Math.sqrt(101)) / 9, FRACTION_DIGITS);
  expect(frame.plots.map((plot) => plot.title)).toEqual(['VWAP', 'Upper Band', 'Lower Band']);
  const bandFill = { from: { kind: 'plot', index: 1 }, to: { kind: 'plot', index: 2 }, color: '#0899811A' };
  expect(frame.fills).toEqual([bandFill]);
});

test('the volume weighted average price starts over each session and widens its bands by the multiplier', () => {
  const bars = [
    minuteBar(0, 10, 12, 8, 10),
    minuteBar(1, 12, 14, 10, 30),
    barAt(FIRST_DAY_START + SECONDS_PER_DAY, 18, 20, 16, 10),
    barAt(FIRST_DAY_START + SECONDS_PER_DAY + SECONDS_PER_MINUTE, 21, 23, 19, 10),
  ];
  const frame = new VwapIndicator().load(bars, {});
  expect(columnOf(frame, 0)).toEqual([10, 11.5, 18, 19.5]);
  const dayOneDeviation = Math.sqrt(0.75);
  expect(columnOf(frame, 1)[1]).toBeCloseTo(11.5 + 3 * dayOneDeviation, FRACTION_DIGITS);
  expect(columnOf(frame, 2)[1]).toBeCloseTo(11.5 - 3 * dayOneDeviation, FRACTION_DIGITS);
  expect(columnOf(frame, 1)[3]).toBeCloseTo(24, FRACTION_DIGITS);
  expect(columnOf(frame, 2)[3]).toBeCloseTo(15, FRACTION_DIGITS);
  const widened = new VwapIndicator().load(bars, { bandMult: 2 });
  expect(columnOf(widened, 0)).toEqual([10, 11.5, 18, 19.5]);
  expect(columnOf(widened, 1)[1]).toBeCloseTo(11.5 + 2 * dayOneDeviation, FRACTION_DIGITS);
  expect(columnOf(widened, 2)[1]).toBeCloseTo(11.5 - 2 * dayOneDeviation, FRACTION_DIGITS);
});

test('the volume weighted average price draws nothing on a session that traded no volume', () => {
  const frame = new VwapIndicator().load([minuteBar(0, 10, 12, 8, 0), minuteBar(1, 11, 13, 9, 0)], {});
  expect(valuesOf(frame)).toEqual([
    [null, null, null],
    [null, null, null],
  ]);
});

test('the traditional pivot points project the previous day onto its pivot and three levels each side', () => {
  const frame = new PivotsIndicator().load(TWO_DAY_BARS, { kind: 'traditional' });
  const none = [null, null, null, null, null, null, null];
  const levels = [11, 15, 7, 19, 3, 23, -1];
  expect(valuesOf(frame)).toEqual([none, none, none, levels, levels]);
  expect(frame.plots.map((plot) => [plot.title, plot.style])).toEqual([
    ['P', 'stepline'],
    ['R1', 'stepline'],
    ['S1', 'stepline'],
    ['R2', 'stepline'],
    ['S2', 'stepline'],
    ['R3', 'stepline'],
    ['S3', 'stepline'],
  ]);
});

test('the Fibonacci pivot points step the previous day by fractions of its range', () => {
  const frame = new PivotsIndicator().load(TWO_DAY_BARS, { kind: 'fibonacci' });
  const deep = 8 * 0.382;
  const shallow = 8 * 0.618;
  expect(frame.bars.at(-1)?.values).toEqual([11, 11 + deep, 11 - deep, 11 + shallow, 11 - shallow, 19, 3]);
});

test('the Camarilla pivot points step the previous close by fractions of its range', () => {
  const frame = new PivotsIndicator().load(TWO_DAY_BARS, { kind: 'camarilla' });
  const first = 8 * (1.1 / 12);
  const second = 8 * (1.1 / 6);
  const third = 8 * (1.1 / 4);
  const levels = [11, 11 + first, 11 - first, 11 + second, 11 - second, 11 + third, 11 - third];
  expect(frame.bars.at(-1)?.values).toEqual(levels);
});

test('the previous period high and low hold the day before over both bars of the new day', () => {
  const frame = new PdhlIndicator().load(TWO_DAY_BARS, {});
  const none = [null, null];
  const previousDay = [15, 7];
  expect(valuesOf(frame)).toEqual([none, none, none, previousDay, previousDay]);
  expect(frame.plots.map((plot) => [plot.title, plot.style])).toEqual([
    ['Previous High', 'stepline'],
    ['Previous Low', 'stepline'],
  ]);
});

test('the previous period levels read the period the settings name and leave the rest empty', () => {
  const bars = [
    barAt(FIRST_DAY_START, 10, 12, 8, 1),
    barAt(FIRST_DAY_START + SECONDS_PER_DAY, 11, 15, 6, 1),
    barAt(FIRST_DAY_START + 7 * SECONDS_PER_DAY, 12, 13, 9, 1),
  ];
  const none = [null, null];
  expect(valuesOf(new PdhlIndicator().load(bars, {}))).toEqual([none, [12, 8], [15, 6]]);
  expect(valuesOf(new PdhlIndicator().load(bars, { timeframe: 'week' }))).toEqual([none, none, [15, 6]]);
});

test('the Batch 4 indicators declare the bars their first value needs', () => {
  expect(new ObvIndicator().warmupBars()).toBe(0);
  expect(new AdIndicator().warmupBars()).toBe(0);
  expect(new CmfIndicator().warmupBars({ length: 7 })).toBe(7);
  expect(new CmfIndicator().warmupBars({})).toBe(20);
  expect(new VwapIndicator().warmupBars()).toBe(0);
  expect(new PivotsIndicator().warmupBars()).toBe(0);
  expect(new PdhlIndicator().warmupBars()).toBe(0);
});

test('the Batch 4 plugins declare the id, title, short title, pane and style rows the dialog reads', () => {
  const plugins: readonly ChartIndicatorPlugin[] = [
    obvPlugin,
    adPlugin,
    cmfPlugin,
    vwapPlugin,
    pivotsPlugin,
    pdhlPlugin,
  ];
  expect(plugins.map((plugin) => [plugin.id, plugin.title, plugin.shortTitle, plugin.pane])).toEqual([
    ['obv', 'On Balance Volume', 'OBV', 'own'],
    ['ad', 'Accumulation/Distribution', 'Accum/Dist', 'own'],
    ['cmf', 'Chaikin Money Flow', 'CMF', 'own'],
    ['vwap', 'Volume Weighted Average Price', 'VWAP', 'overlay'],
    ['pivots', 'Pivot Points Standard', 'Pivots', 'overlay'],
    ['pdhl', 'Previous Period High/Low', 'PDH/PDL', 'overlay'],
  ]);
  const styleIds = plugins.map((plugin) => (plugin.styles ?? []).map((style) => style.id));
  expect(styleIds).toEqual([
    ['obv'],
    ['ad'],
    ['cmf', 'zero'],
    ['vwap', 'upper', 'lower', 'background'],
    ['p', 'r1', 's1', 'r2', 's2', 'r3', 's3'],
    ['high', 'low'],
  ]);
  expect(defaultSettingInputValues(vwapPlugin.inputs)).toEqual({ anchor: 'day', source: 'hlc3', bandMult: 3 });
  expect(defaultSettingInputValues(cmfPlugin.inputs)).toEqual({ length: 20 });
  expect(defaultSettingInputValues(pivotsPlugin.inputs)).toEqual({ kind: 'traditional', timeframe: 'day' });
  expect(defaultSettingInputValues(pdhlPlugin.inputs)).toEqual({ timeframe: 'day' });
});

test('every Batch 4 indicator draws the same bars live as a fresh load', () => {
  expectLiveTicksMatchLoad(() => new ObvIndicator(), PARITY_BARS, {});
  expectLiveTicksMatchLoad(() => new AdIndicator(), PARITY_BARS, {});
  expectLiveTicksMatchLoad(() => new CmfIndicator(), PARITY_BARS, { length: 3 });
  expectLiveTicksMatchLoad(() => new VwapIndicator(), PARITY_BARS, {});
  expectLiveTicksMatchLoad(() => new VwapIndicator(), PARITY_BARS, { anchor: 'week' });
  expectLiveTicksMatchLoad(() => new PivotsIndicator(), PARITY_BARS, {});
  expectLiveTicksMatchLoad(() => new PivotsIndicator(), PARITY_BARS, { kind: 'fibonacci' });
  expectLiveTicksMatchLoad(() => new PivotsIndicator(), PARITY_BARS, { kind: 'camarilla' });
  expectLiveTicksMatchLoad(() => new PdhlIndicator(), PARITY_BARS, {});
});

test('the registry holds all 33 built-in indicators alphabetically and each draws clean values', () => {
  const registered: readonly ChartIndicatorPlugin[] = CHART_INDICATOR_PLUGINS;
  expect(registered).toHaveLength(REGISTERED_INDICATOR_COUNT);
  expect(new Set(registered.map((plugin) => plugin.id)).size).toBe(REGISTERED_INDICATOR_COUNT);
  const titles = registered.map((plugin) => plugin.title);
  expect(new Set(titles).size).toBe(REGISTERED_INDICATOR_COUNT);
  expect(titles).toEqual([...titles].sort((first, second) => first.localeCompare(second)));

  const bars = Array.from({ length: SMOKE_BAR_COUNT }, (_, index) => smokeBar(index));
  const forming = bars[SMOKE_BAR_COUNT - 1];
  const tick = { ...forming, close: forming.close + 1, high: forming.high + 2 };
  const next = barAt(FIRST_DAY_START + SMOKE_BAR_COUNT * SECONDS_PER_HOUR, 108, 110, 106, 500);
  for (const plugin of registered) {
    const settings = defaultSettingInputValues(plugin.inputs ?? []);
    const indicator = new plugin.indicatorClass();
    const frames = [
      indicator.load(bars, settings, 'M1'),
      indicator.update(tick, settings),
      indicator.update(next, settings),
    ];
    const values = frames.flatMap((frame) => frame.bars.flatMap((frameBar) => frameBar.values));
    expect(values.filter((value) => value !== null && !Number.isFinite(value))).toEqual([]);
  }
});
