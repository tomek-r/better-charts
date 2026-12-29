import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from '../barByBarIndicator';
import { ClosedValueWindow } from '../closedValueWindow';
import { LENGTH_INPUT } from '../indicatorInputs';
import { levelSetting, linePlotSetting, numberSetting } from '../indicatorSettingValues';
import { moneyFlowVolume } from '../volumeFlow';

export const PLOT_STYLE = 'cmf';
export const ZERO_STYLE = 'zero';
export const PLOT_TITLE = 'MF';
export const ZERO_TITLE = 'Zero';
export const PLOT_COLOR = '#43A047';
export const ZERO_COLOR = '#787B86';
export const DEFAULT_LENGTH = 20;
export const CMF_PRECISION = 2;

const ZERO_PRICE = 0;
const PLOT_WIDTH = 1;
const NO_VALUES = [null] as const;
/** A window that traded no volume at all has no flow to weigh, which reads flat. */
const NO_VOLUME_READING = 0;

/**
 * Chaikin Money Flow: how much of the volume the last `length` bars traded flowed in rather than out, as the
 * share the money flow volume holds of the whole volume.
 *
 * The sums stay as of the last closed bar, so a tick weighs its own bar against them without moving them.
 */
export class CmfIndicator extends BarByBarIndicator {
  private readonly flows = new ClosedValueWindow();
  private readonly volumes = new ClosedValueWindow();
  private flowSum = 0;
  private volumeSum = 0;

  /** The bars of its own timeframe a first reading needs: the whole window. */
  warmupBars(settings: SettingValues): number {
    return numberSetting(settings, LENGTH_INPUT, DEFAULT_LENGTH);
  }

  protected reset(settings: SettingValues): void {
    // The window holds the closed bars the bar being framed joins, so one fewer than the length it spans.
    const heldBars = numberSetting(settings, LENGTH_INPUT, DEFAULT_LENGTH) - 1;
    this.flows.reset(heldBars);
    this.volumes.reset(heldBars);
    this.flowSum = 0;
    this.volumeSum = 0;
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    if (!this.flows.isFull()) {
      return NO_VALUES;
    }
    const volumeSum = this.volumeSum + bar.volume;
    if (volumeSum === 0) {
      return [NO_VOLUME_READING];
    }
    return [(this.flowSum + moneyFlowVolume(bar)) / volumeSum];
  }

  protected commit(bar: RenderBar): void {
    const flow = moneyFlowVolume(bar);
    this.flowSum += flow - (this.flows.push(flow) ?? 0);
    this.volumeSum += bar.volume - (this.volumes.push(bar.volume) ?? 0);
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    const zeroLine = levelSetting(settings, ZERO_STYLE, {
      title: ZERO_TITLE,
      price: ZERO_PRICE,
      color: ZERO_COLOR,
      width: PLOT_WIDTH,
    });
    return {
      plots: [linePlotSetting(settings, PLOT_STYLE, { title: PLOT_TITLE, color: PLOT_COLOR, width: PLOT_WIDTH })],
      levels: [zeroLine],
      precision: CMF_PRECISION,
    };
  }
}
