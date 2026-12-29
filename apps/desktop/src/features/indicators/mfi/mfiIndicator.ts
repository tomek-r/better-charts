import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame, IndicatorPlot } from '../../chart/engine/indicators/indicatorFrame';
import { sourceValue } from '../../chart/engine/indicators/indicatorSource';
import type { SettingInputSource, SettingValues } from '../../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from '../barByBarIndicator';
import { ClosedValueWindow } from '../closedValueWindow';
import { LENGTH_INPUT } from '../indicatorInputs';
import { linePlotSetting, numberSetting } from '../indicatorSettingValues';
import { bandFill, bandLevels } from '../oscillatorBands';
import { BOUNDED_BANDS } from '../oscillatorBandSets';

export const PLOT_STYLE = 'plot';
export const DEFAULT_LENGTH = 14;
export const DEFAULT_COLOR = '#7E57C2';
export const MFI_PRECISION = 2;

const PLOT_TITLE = 'MFI';
const PLOT_WIDTH = 1;
const NO_VALUES = [null] as const;
/** Money flowing in with nothing flowing out reads fully bought; no flow either way reads the middle. */
const MAX_FLOW_READING = 100;
const FLAT_READING = 50;
const PERCENT = 100;
/** The three prices a bar's money flow is measured at. */
const TYPICAL_PRICE_SOURCE: SettingInputSource = 'hlc3';

/** The money a bar moves into the market and out of it. */
interface MoneyFlows {
  readonly positive: number;
  readonly negative: number;
}

/** The length the settings name, which `warmupBars` and `reset` both read. */
function lengthOf(settings: SettingValues): number {
  return numberSetting(settings, LENGTH_INPUT, DEFAULT_LENGTH);
}

/** The one line the index draws, titled the way the legend names it. */
function mfiPlot(settings: SettingValues): IndicatorPlot {
  return linePlotSetting(settings, PLOT_STYLE, { title: PLOT_TITLE, color: DEFAULT_COLOR, width: PLOT_WIDTH });
}

/** The mean of a bar's three prices: the price its money flow is measured at. */
function typicalPriceOf(bar: RenderBar): number {
  return sourceValue(bar, TYPICAL_PRICE_SOURCE);
}

/** The index of the money that flowed in and out over the window: the share the inflow holds of the whole. */
function moneyFlowIndexOf(positiveSum: number, negativeSum: number): number {
  if (negativeSum === 0) {
    return positiveSum === 0 ? FLAT_READING : MAX_FLOW_READING;
  }
  return PERCENT - PERCENT / (1 + positiveSum / negativeSum);
}

/** The sum of a bar's own flow over the closed flows the window holds before it. */
function windowSumOf(window: ClosedValueWindow, flow: number): number {
  return window.values().reduce((sum, held) => sum + held, flow);
}

/**
 * The Money Flow Index: how much of the money moving through the market over the last `length` bars came in
 * rather than went out, so a bar whose typical price rose counts its money flow as inflow. The state stays as
 * of the last closed bar, so a tick reads its own bar without moving the flows or the price before it on.
 */
export class MfiIndicator extends BarByBarIndicator {
  private readonly positiveFlows = new ClosedValueWindow();
  private readonly negativeFlows = new ClosedValueWindow();
  private previousPrice: number | null = null;

  /** The bars of its own timeframe a first value is right after: the bar the price moves from, then the span. */
  warmupBars(settings: SettingValues): number {
    return lengthOf(settings) + 1;
  }

  protected reset(settings: SettingValues): void {
    const length = lengthOf(settings);
    this.positiveFlows.reset(length - 1);
    this.negativeFlows.reset(length - 1);
    this.previousPrice = null;
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    const flows = this.flowsAt(bar);
    if (flows === null || !this.positiveFlows.isFull()) {
      return NO_VALUES;
    }
    const positiveSum = windowSumOf(this.positiveFlows, flows.positive);
    const negativeSum = windowSumOf(this.negativeFlows, flows.negative);
    return [moneyFlowIndexOf(positiveSum, negativeSum)];
  }

  /** A bar that closed moves its flows into the windows, and its price becomes the one the next moves from. */
  protected commit(bar: RenderBar): void {
    const flows = this.flowsAt(bar);
    if (flows !== null) {
      this.positiveFlows.push(flows.positive);
      this.negativeFlows.push(flows.negative);
    }
    this.previousPrice = typicalPriceOf(bar);
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return {
      plots: [mfiPlot(settings)],
      levels: bandLevels(settings, BOUNDED_BANDS),
      fills: bandFill(settings, BOUNDED_BANDS.background),
      precision: MFI_PRECISION,
    };
  }

  /** The money a bar moves in and out against the price before it, or nothing for the series' first bar. */
  private flowsAt(bar: RenderBar): MoneyFlows | null {
    const previous = this.previousPrice;
    if (previous === null) {
      return null;
    }
    const price = typicalPriceOf(bar);
    const moneyFlow = price * bar.volume;
    return { positive: price > previous ? moneyFlow : 0, negative: price < previous ? moneyFlow : 0 };
  }
}
