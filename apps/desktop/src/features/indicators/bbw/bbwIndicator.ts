import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame, IndicatorPlot } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { BollingerWindowIndicator, type BollingerReading } from '../bollingerWindowIndicator';
import { linePlotSetting } from '../indicatorSettingValues';

export const PLOT_STYLE = 'plot';
export const DEFAULT_COLOR = '#138484';

/** The width is a share of the basis rather than a price, so it is written with four decimals of its own. */
const BBW_PRECISION = 4;
const PLOT_TITLE = 'BBW';
const PLOT_WIDTH = 1;

/** The one line the width draws, titled the way the legend names it. */
function widthPlot(settings: SettingValues): IndicatorPlot {
  return linePlotSetting(settings, PLOT_STYLE, { title: PLOT_TITLE, color: DEFAULT_COLOR, width: PLOT_WIDTH });
}

/**
 * The band width as a share of the basis: `2 * mult * stdev / basis`. A basis of nothing leaves no share to
 * measure the bands against, so it reads as no width at all.
 */
function widthOfReading(reading: BollingerReading): number {
  if (reading.basis === 0) {
    return 0;
  }
  return (2 * reading.deviation) / reading.basis;
}

/** Bollinger Bands Width: how wide the bands are as a share of the basis they centre on. */
export class BbwIndicator extends BollingerWindowIndicator {
  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    return this.measuredAt(bar, widthOfReading);
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return { plots: [widthPlot(settings)], precision: BBW_PRECISION };
  }
}
