import type { RenderBar } from '../chart/engine/bars/renderBar';
import type { IndicatorFrame } from '../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from './barByBarIndicator';
import { linePlotSetting } from './indicatorSettingValues';

/** The one line a cumulative volume indicator draws: its style id, its legend title and its colour. */
export interface VolumeFlowPlot {
  readonly id: string;
  readonly title: string;
  readonly color: string;
}

const PLOT_WIDTH = 1;
/** A cumulative volume is a whole number of units, so its line carries no decimals of its own. */
const VOLUME_PRECISION = 0;

/**
 * The volume a bar weighs on the side of its close: how far the close sits inside the bar's range, counted
 * from the middle and doubled, times the volume. A close on the high moves the whole volume in, a close on
 * the low moves the whole volume out, and a bar that spans nothing moves nothing.
 */
export function moneyFlowVolume(bar: RenderBar): number {
  const range = bar.high - bar.low;
  if (range === 0) {
    return 0;
  }
  const closeAboveLow = bar.close - bar.low;
  const closeBelowHigh = bar.high - bar.close;
  const positionInRange = (closeAboveLow - closeBelowHigh) / range;
  return positionInRange * bar.volume;
}

/**
 * A reading that only ever adds each closed bar's own contribution to a running total, the way On Balance
 * Volume and the Accumulation/Distribution line do.
 *
 * The total stays as of the last closed bar, so a tick reads its own contribution on top of it without
 * moving the total or the close the next bar is measured from.
 */
export abstract class CumulativeVolumeIndicator extends BarByBarIndicator {
  private total = 0;
  private prevClose: number | null = null;

  /** A running total is right from the first bar: the series opens it, and nothing before it is missing. */
  warmupBars(): number {
    return 0;
  }

  protected reset(settings: SettingValues): void {
    this.total = 0;
    this.prevClose = null;
    this.resetState(settings);
  }

  /** Clears whatever a subclass keeps beside the running total. */
  protected resetState(_settings: SettingValues): void {}

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    return [this.total + this.barDelta(bar, this.prevClose)];
  }

  protected commit(bar: RenderBar): void {
    this.total += this.barDelta(bar, this.prevClose);
    this.prevClose = bar.close;
  }

  /** What one bar adds to the running total, read against the close of the bar before it. */
  protected abstract barDelta(bar: RenderBar, prevClose: number | null): number;

  /** The line the total is drawn as: the style its colour and visibility are stored in, its title, its colour. */
  protected abstract plotSpec(): VolumeFlowPlot;

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    const plot = this.plotSpec();
    return {
      plots: [linePlotSetting(settings, plot.id, { title: plot.title, color: plot.color, width: PLOT_WIDTH })],
      precision: VOLUME_PRECISION,
    };
  }
}
