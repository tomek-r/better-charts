// Every module states its own imports, so this block is a deliberately independent copy.
// jscpd:ignore-start
import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame, IndicatorPlot } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { settingStyleKey } from '../../chart/engine/settings/settingStyles';
import { BarByBarIndicator } from '../barByBarIndicator';
import { closedAverageOf, type ClosedAverage } from '../closedAverage';
import { booleanSetting, colorSetting, numberSetting } from '../indicatorSettingValues';
import { zeroLevel } from '../oscillatorBands';
// jscpd:ignore-end

export const FAST_LENGTH_INPUT = 'fastLength';
export const SLOW_LENGTH_INPUT = 'slowLength';
export const PLOT_STYLE = 'plot';
export const DEFAULT_FAST_LENGTH = 5;
export const DEFAULT_SLOW_LENGTH = 34;
export const DEFAULT_GROW_COLOR = '#089981';
export const DEFAULT_FALL_COLOR = '#F23645';

const PLOT_TITLE = 'AO';
const PLOT_WIDTH = 1;
const DEFAULT_VISIBLE = true;
const RANGE_DIVISOR = 2;

/** The midpoint of a bar's range: the price both means are taken over. */
function midpointOf(bar: RenderBar): number {
  return (bar.high + bar.low) / RANGE_DIVISOR;
}

/** The one column series the oscillator draws: every column takes its own bar's colour. */
function aoPlot(settings: SettingValues): IndicatorPlot {
  return {
    title: PLOT_TITLE,
    style: 'histogram',
    color: colorSetting(settings, PLOT_STYLE, DEFAULT_GROW_COLOR),
    lineWidth: PLOT_WIDTH,
    visible: booleanSetting(settings, settingStyleKey(PLOT_STYLE, 'visible'), DEFAULT_VISIBLE),
  };
}

/**
 * TradingView's Awesome Oscillator: the gap between a fast and a slow simple mean of the bars' midpoints.
 * The state stays as of the last closed bar, so a tick reads its own column without moving either mean on,
 * and a column takes its colour from the column the last closed bar drew.
 */
export class AoIndicator extends BarByBarIndicator {
  private fastAverage: ClosedAverage = closedAverageOf('SMA', DEFAULT_FAST_LENGTH);
  private slowAverage: ClosedAverage = closedAverageOf('SMA', DEFAULT_SLOW_LENGTH);
  private previousAo: number | null = null;

  /** The bars of its own timeframe a first value is right after: the window of the slower mean. */
  warmupBars(settings: SettingValues): number {
    return numberSetting(settings, SLOW_LENGTH_INPUT, DEFAULT_SLOW_LENGTH);
  }

  protected reset(settings: SettingValues): void {
    const fast = numberSetting(settings, FAST_LENGTH_INPUT, DEFAULT_FAST_LENGTH);
    const slow = numberSetting(settings, SLOW_LENGTH_INPUT, DEFAULT_SLOW_LENGTH);
    this.fastAverage = closedAverageOf('SMA', fast);
    this.slowAverage = closedAverageOf('SMA', slow);
    this.previousAo = null;
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    return [this.aoAt(bar)];
  }

  /** One colour per column: growing for a column above the last closed one, falling for any other. */
  protected colorsAt(bar: RenderBar): readonly (string | null)[] {
    const ao = this.aoAt(bar);
    if (ao === null) {
      return [null];
    }
    return [this.previousAo !== null && ao > this.previousAo ? DEFAULT_GROW_COLOR : DEFAULT_FALL_COLOR];
  }

  /** Both means move on to a bar that closed, whose column is the one the next is compared with. */
  protected commit(bar: RenderBar): void {
    const midpoint = midpointOf(bar);
    const ao = this.aoAt(bar);
    this.fastAverage.commit(midpoint);
    this.slowAverage.commit(midpoint);
    this.previousAo = ao;
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return { plots: [aoPlot(settings)], levels: zeroLevel(settings) };
  }

  /** The gap between the two means of the bar's midpoint, or nothing while either mean is still filling. */
  private aoAt(bar: RenderBar): number | null {
    const midpoint = midpointOf(bar);
    const fast = this.fastAverage.valueWith(midpoint);
    const slow = this.slowAverage.valueWith(midpoint);
    if (fast === null || slow === null) {
      return null;
    }
    return fast - slow;
  }
}
