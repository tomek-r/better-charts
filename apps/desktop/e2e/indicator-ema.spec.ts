import { expect, test } from '@playwright/test';

import { initialHistoryWindow } from '../src/features/chart/engine/bars/initialHistoryWindow';
import {
  DEFAULT_INDICATOR_WARMUP_BARS,
  indicatorWarmupBars,
  type ChartIndicator,
} from '../src/features/chart/engine/indicators/indicatorContract';
import type { IndicatorFrame } from '../src/features/chart/engine/indicators/indicatorFrame';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { EmaIndicator, LENGTH_INPUT, SOURCE_INPUT } from '../src/features/indicators/ema/emaIndicator';
import { emaPlugin } from '../src/features/indicators/ema/emaPlugin';
import { indicatorLegendTitle } from '../src/features/indicators/indicatorLegendTitle';
import { findChartIndicatorPlugin } from '../src/features/indicators/registry';
import { HISTORY_BARS } from '../src/shared/bridge/config';
import { barAt, barsFromCloses, expectNewerBarClosesTheFormingOne } from './helpers/indicatorBars';

const INDICATOR_ID = 'ema';
const LENGTH_THREE = resolveSettingValues(emaPlugin, { [LENGTH_INPUT]: 3 });
const DEFAULT_PLOT = {
  title: 'EMA',
  style: 'line',
  color: '#2962FF',
  lineWidth: 1,
  lineStyle: 'solid',
  visible: true,
};

/** The one value each bar plots, in bar order. */
function emaValues(frame: IndicatorFrame): readonly (number | null)[] {
  return frame.bars.map((bar) => bar.values[0]);
}

/** The closes whose forming fourth bar, 10, every tick test starts from. */
const CLOSES_THROUGH_TEN = barsFromCloses([2, 4, 6, 10]);

/** A frame drawing nothing, which the stand-in indicators below return. */
function emptyFrame(): IndicatorFrame {
  return { plots: [], bars: [] };
}

/**
 * An indicator whose lookback the host cannot know, as a Pine Script or external indicator: it names no
 * `warmupBars`, so only the host default can warm it up.
 */
const UNKNOWN_LOOKBACK: ChartIndicator = { load: emptyFrame, update: emptyFrame };

/** The same indicator, but naming a warm-up of none, which is a value of its own rather than a missing one. */
const NO_WARMUP: ChartIndicator = { ...UNKNOWN_LOOKBACK, warmupBars: () => 0 };

test('an EMA of three closes seeds on their simple average and smooths from there', () => {
  const frame = new EmaIndicator().load(barsFromCloses([2, 4, 6, 10, 2]), LENGTH_THREE);

  expect(emaValues(frame)).toEqual([null, null, 4, 7, 4.5]);
  expect(frame.bars.map((bar) => bar.confirmed)).toEqual([true, true, true, true, false]);
});

test('the source input names the price the EMA smooths', () => {
  const twoBars = [barAt(0, 10, 12, 8), barAt(1, 20, 22, 18)];
  const settings = resolveSettingValues(emaPlugin, { [LENGTH_INPUT]: 2, [SOURCE_INPUT]: 'high' });

  expect(emaValues(new EmaIndicator().load(twoBars, settings))).toEqual([null, 17]);
});

test('the hl2 source smooths the midpoint of high and low', () => {
  const twoBars = [barAt(0, 10, 12, 8), barAt(1, 20, 22, 18)];
  const settings = resolveSettingValues(emaPlugin, { [LENGTH_INPUT]: 2, [SOURCE_INPUT]: 'hl2' });

  expect(emaValues(new EmaIndicator().load(twoBars, settings))).toEqual([null, 15]);
});

test('a tick of the forming bar redraws it without moving the state', () => {
  const indicator = new EmaIndicator();
  indicator.load(CLOSES_THROUGH_TEN, LENGTH_THREE);

  const rising = indicator.update(barAt(3, 20), LENGTH_THREE);
  const falling = indicator.update(barAt(3, 10), LENGTH_THREE);

  expect(emaValues(rising)).toEqual([12]);
  expect(emaValues(falling)).toEqual([7]);
  expect(falling.bars.map((bar) => bar.confirmed)).toEqual([false]);
});

test('a newer bar closes the forming one and smooths on from its close', () => {
  const indicator = new EmaIndicator();
  indicator.load(CLOSES_THROUGH_TEN, LENGTH_THREE);
  indicator.update(barAt(3, 20), LENGTH_THREE);
  indicator.update(barAt(3, 10), LENGTH_THREE);

  const frame = indicator.update(barAt(4, 2), LENGTH_THREE);

  expect(emaValues(frame)).toEqual([7, 4.5]);
  expect(frame.bars.map((bar) => bar.confirmed)).toEqual([true, false]);
});

test('a bar older than the forming one draws nothing', () => {
  const indicator = new EmaIndicator();
  indicator.load(CLOSES_THROUGH_TEN, LENGTH_THREE);

  expect(indicator.update(barAt(2, 5), LENGTH_THREE).bars).toEqual([]);
});

test('a newer bar returns the one it closed, confirmed, and then itself, still forming', () => {
  expectNewerBarClosesTheFormingOne(new EmaIndicator(), barsFromCloses([1, 2, 3, 4]), LENGTH_THREE);
});

test('the EMA line starts in the style defaults', () => {
  const frame = new EmaIndicator().load(barsFromCloses([2]), resolveSettingValues(emaPlugin, {}));

  expect(frame.plots).toEqual([DEFAULT_PLOT]);
});

test('the plugin registers on the price pane and titles itself EMA 9 close', () => {
  expect(findChartIndicatorPlugin(INDICATOR_ID)?.title).toBe(emaPlugin.title);
  expect(emaPlugin.pane).toBe('overlay');
  expect(indicatorLegendTitle(INDICATOR_ID, resolveSettingValues(emaPlugin, {}))).toBe('EMA 9 close');
});

/** A long EMA whose warm-up outgrows the slack the first window already carries. */
const LONG_LENGTH = 200;
/** A pane and a spacing whose window, without any warm-up, lands between the minimum and the page bound. */
const PANE_WIDTH = 1200;
const BAR_SPACING = 10;
/** The window that pane needs with no warm-up, which every warm-up below is measured against. */
const PANE_WINDOW = initialHistoryWindow(PANE_WIDTH, BAR_SPACING, 0);

test('the EMA warm-up is three windows of its length, so a long average starts on a smoothed value', () => {
  const long = resolveSettingValues(emaPlugin, { [LENGTH_INPUT]: LONG_LENGTH });

  expect(new EmaIndicator().warmupBars(long)).toBe(LONG_LENGTH * 3);
  expect(new EmaIndicator().warmupBars(LENGTH_THREE)).toBe(9);
});

test('an indicator naming no warm-up warms up the host default, one naming it keeping its own value', () => {
  // A Pine Script or external indicator names no lookback, so the host warms up enough for a 200-bar EMA.
  expect(indicatorWarmupBars(UNKNOWN_LOOKBACK, {})).toBe(DEFAULT_INDICATOR_WARMUP_BARS);
  // The EMA knows its own lookback, which the default never overrides.
  expect(indicatorWarmupBars(new EmaIndicator(), LENGTH_THREE)).toBe(9);
  // A warm-up of zero is a lookback the indicator states, so it is kept instead of the default.
  expect(indicatorWarmupBars(NO_WARMUP, {})).toBe(0);
});

test('the first history window grows by the indicator warm-up, capped at the page bound and nothing without one', () => {
  const warmup = new EmaIndicator().warmupBars(resolveSettingValues(emaPlugin, { [LENGTH_INPUT]: LONG_LENGTH }));

  expect(warmup).toBeGreaterThan(0);
  // A warm-up beyond the slack the window already carries replaces that slack instead of adding to it:
  // length 200 needs 600 bars, which with the 120 that fit the pane come to 720 rather than 770.
  expect(initialHistoryWindow(PANE_WIDTH, BAR_SPACING, 0, warmup)).toBe(
    Math.ceil(PANE_WIDTH / BAR_SPACING) + LONG_LENGTH * 3,
  );
  // A warm-up the slack already covers leaves the window as it was, as does none at all or an unmeasurable one.
  expect(initialHistoryWindow(PANE_WIDTH, BAR_SPACING, 0, 20)).toBe(PANE_WINDOW);
  expect(initialHistoryWindow(PANE_WIDTH, BAR_SPACING, 0, 0)).toBe(PANE_WINDOW);
  expect(initialHistoryWindow(PANE_WIDTH, BAR_SPACING, 0, Number.NaN)).toBe(PANE_WINDOW);
  // The backend rejects a request above the page bound, so a longer warm-up is cut there.
  expect(initialHistoryWindow(PANE_WIDTH, BAR_SPACING, 0, HISTORY_BARS)).toBe(HISTORY_BARS);
});
