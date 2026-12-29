import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame } from '../../chart/engine/indicators/indicatorFrame';
import { sourceValue } from '../../chart/engine/indicators/indicatorSource';
import type { SettingInputSource, SettingValues } from '../../chart/engine/settings/settingInputs';
import { backgroundFill } from '../backgroundFill';
import { BarByBarIndicator } from '../barByBarIndicator';
import { SOURCE_INPUT } from '../indicatorInputs';
import { linePlotSetting, numberSetting, sourceSetting, stringSetting } from '../indicatorSettingValues';
import { periodAnchorOf, periodKeyOf, type PeriodAnchor } from '../periodAnchor';

export const ANCHOR_INPUT = 'anchor';
export const BAND_MULT_INPUT = 'bandMult';
export const VWAP_STYLE = 'vwap';
export const UPPER_STYLE = 'upper';
export const LOWER_STYLE = 'lower';
export const BACKGROUND_STYLE = 'background';
export const DEFAULT_ANCHOR: PeriodAnchor = 'day';
export const DEFAULT_SOURCE: SettingInputSource = 'hlc3';
export const DEFAULT_BAND_MULT = 1;
export const VWAP_COLOR = '#2962FF';
export const BAND_COLOR = '#089981';
export const BAND_BACKGROUND_COLOR = '#0899811A';
export const VWAP_TITLE = 'VWAP';
export const UPPER_TITLE = 'Upper Band';
export const LOWER_TITLE = 'Lower Band';

const PLOT_WIDTH = 1;
const UPPER_PLOT_INDEX = 1;
const LOWER_PLOT_INDEX = 2;
const NO_VALUES = [null, null, null] as const;

/** The running weights of one period: the price times volume, the volume, and the price squared times it. */
interface PriceVolumeTotals {
  readonly priceVolume: number;
  readonly volume: number;
  readonly priceSquaredVolume: number;
}

/** The totals a period starts from: nothing has traded in it yet. */
const EMPTY_TOTALS: PriceVolumeTotals = { priceVolume: 0, volume: 0, priceSquaredVolume: 0 };

/** What one bar weighs into its period's totals. */
function totalsOfBar(bar: RenderBar, source: SettingInputSource): PriceVolumeTotals {
  const price = sourceValue(bar, source);
  return { priceVolume: price * bar.volume, volume: bar.volume, priceSquaredVolume: price * price * bar.volume };
}

/** Two sets of totals added up: the running totals once one more bar has joined the period. */
function addedTotals(totals: PriceVolumeTotals, contribution: PriceVolumeTotals): PriceVolumeTotals {
  return {
    priceVolume: totals.priceVolume + contribution.priceVolume,
    volume: totals.volume + contribution.volume,
    priceSquaredVolume: totals.priceSquaredVolume + contribution.priceSquaredVolume,
  };
}

/**
 * The volume weighted average price of the period the chart is in, with a band `bandMult` population
 * deviations of the price around it.
 *
 * Each period opens its own totals, so a session never carries the volume of the session before it, and the
 * totals stay as of the last closed bar, so a tick weighs its own bar without moving them.
 */
export class VwapIndicator extends BarByBarIndicator {
  private anchor: PeriodAnchor = DEFAULT_ANCHOR;
  private source: SettingInputSource = DEFAULT_SOURCE;
  private bandMult = DEFAULT_BAND_MULT;
  private periodKey: number | null = null;
  private totals: PriceVolumeTotals = EMPTY_TOTALS;

  /** The period itself opens the totals the average needs, so the first bar already carries a value. */
  warmupBars(): number {
    return 0;
  }

  protected reset(settings: SettingValues): void {
    this.anchor = periodAnchorOf(stringSetting(settings, ANCHOR_INPUT, DEFAULT_ANCHOR), DEFAULT_ANCHOR);
    this.source = sourceSetting(settings, SOURCE_INPUT, DEFAULT_SOURCE);
    this.bandMult = numberSetting(settings, BAND_MULT_INPUT, DEFAULT_BAND_MULT);
    this.periodKey = null;
    this.totals = EMPTY_TOTALS;
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    const totals = addedTotals(this.totalsAt(bar), totalsOfBar(bar, this.source));
    if (totals.volume === 0) {
      return NO_VALUES;
    }
    const vwap = totals.priceVolume / totals.volume;
    const meanSquare = totals.priceSquaredVolume / totals.volume;
    // The deviations average to zero around their own mean, so a rounding error that undershoots it reads flat.
    const deviation = Math.sqrt(Math.max(0, meanSquare - vwap * vwap));
    return [vwap, vwap + deviation * this.bandMult, vwap - deviation * this.bandMult];
  }

  protected commit(bar: RenderBar): void {
    const totals = addedTotals(this.totalsAt(bar), totalsOfBar(bar, this.source));
    this.periodKey = periodKeyOf(bar.time, this.anchor);
    this.totals = totals;
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    const bandFill = backgroundFill(
      settings,
      BACKGROUND_STYLE,
      BAND_BACKGROUND_COLOR,
      { kind: 'plot', index: UPPER_PLOT_INDEX },
      { kind: 'plot', index: LOWER_PLOT_INDEX },
    );
    return {
      plots: [
        linePlotSetting(settings, VWAP_STYLE, { title: VWAP_TITLE, color: VWAP_COLOR, width: PLOT_WIDTH }),
        linePlotSetting(settings, UPPER_STYLE, { title: UPPER_TITLE, color: BAND_COLOR, width: PLOT_WIDTH }),
        linePlotSetting(settings, LOWER_STYLE, { title: LOWER_TITLE, color: BAND_COLOR, width: PLOT_WIDTH }),
      ],
      fills: bandFill,
    };
  }

  /** The totals of the bar's own period: a bar past the period they belong to starts the totals over. */
  private totalsAt(bar: RenderBar): PriceVolumeTotals {
    if (periodKeyOf(bar.time, this.anchor) !== this.periodKey) {
      return EMPTY_TOTALS;
    }
    return this.totals;
  }
}
