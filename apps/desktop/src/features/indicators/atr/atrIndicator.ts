import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame, IndicatorPlot } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from '../barByBarIndicator';
import { closedAverageOf, isMovingAverageKind, type ClosedAverage, type MovingAverageKind } from '../closedAverage';
import { LENGTH_INPUT } from '../indicatorInputs';
import { linePlotSetting, numberSetting, stringSetting } from '../indicatorSettingValues';
import { trueRangeOf } from '../trueRange';

/** The stored id of the input naming which average smooths the true ranges. */
export const SMOOTHING_INPUT = 'smoothing';
export const PLOT_STYLE = 'plot';
export const DEFAULT_LENGTH = 14;
export const DEFAULT_SMOOTHING: MovingAverageKind = 'RMA';
export const DEFAULT_COLOR = '#B71C1C';

const PLOT_TITLE = 'ATR';
const PLOT_WIDTH = 1;
/** How many windows of a smoothed average its seed's bias takes to fade. */
const SEED_WARMUP_WINDOWS = 3;

/** The length and the average the settings name, which `warmupBars` and `reset` both read. */
interface AtrSettings {
  readonly length: number;
  readonly smoothing: MovingAverageKind;
}

function atrSettingsOf(settings: SettingValues): AtrSettings {
  const smoothing = stringSetting(settings, SMOOTHING_INPUT, DEFAULT_SMOOTHING);
  return {
    length: numberSetting(settings, LENGTH_INPUT, DEFAULT_LENGTH),
    smoothing: isMovingAverageKind(smoothing) ? smoothing : DEFAULT_SMOOTHING,
  };
}

/** The one line the ATR draws, titled the way the legend names it. */
function atrPlot(settings: SettingValues): IndicatorPlot {
  return linePlotSetting(settings, PLOT_STYLE, { title: PLOT_TITLE, color: DEFAULT_COLOR, width: PLOT_WIDTH });
}

/**
 * Pine's average true range: each bar's true range — its own range, or how far it gapped from the close
 * before it — averaged by the smoothing the settings choose. The state stays as of the last closed bar, so
 * a tick measures its own bar without moving the average or the close the next bar measures from.
 */
export class AtrIndicator extends BarByBarIndicator {
  private average: ClosedAverage = closedAverageOf(DEFAULT_SMOOTHING, DEFAULT_LENGTH);
  private previousClose: number | null = null;

  /**
   * An average that leans on itself keeps a share of its seed, so three windows of true ranges smooth that
   * seed's bias away; a simple average knows its first value as soon as its window is full.
   */
  warmupBars(settings: SettingValues): number {
    const { length, smoothing } = atrSettingsOf(settings);
    if (smoothing === 'RMA' || smoothing === 'EMA') {
      return length * SEED_WARMUP_WINDOWS;
    }
    return length;
  }

  protected reset(settings: SettingValues): void {
    const { length, smoothing } = atrSettingsOf(settings);
    this.average = closedAverageOf(smoothing, length);
    this.previousClose = null;
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    return [this.average.valueWith(trueRangeOf(bar, this.previousClose))];
  }

  /** A closed bar moves the average on and becomes the close the next bar's true range measures from. */
  protected commit(bar: RenderBar): void {
    this.average.commit(trueRangeOf(bar, this.previousClose));
    this.previousClose = bar.close;
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return { plots: [atrPlot(settings)] };
  }
}
