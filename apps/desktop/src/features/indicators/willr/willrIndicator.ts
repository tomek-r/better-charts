import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame, IndicatorPlot } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { HighLowRangeIndicator } from '../highLowRangeIndicator';
import { linePlotSetting } from '../indicatorSettingValues';
import { bandFill, bandLevels } from '../oscillatorBands';
import { WILLIAMS_BANDS } from '../oscillatorBandSets';
import type { ClosedHighLowRange } from '../rollingExtrema';

export const PLOT_STYLE = 'plot';
export const DEFAULT_LENGTH = 14;
export const DEFAULT_COLOR = '#7E57C2';
export const WILLR_PRECISION = 2;

const PLOT_TITLE = '%R';
const PLOT_WIDTH = 1;
const NO_VALUES = [null] as const;
/** A span that closed onto itself leaves nothing to measure the close against, so it reads at its middle. */
const FLAT_READING = -50;
const PERCENT = 100;

/** The one line the index draws, titled the way the legend names it. */
function willrPlot(settings: SettingValues): IndicatorPlot {
  return linePlotSetting(settings, PLOT_STYLE, { title: PLOT_TITLE, color: DEFAULT_COLOR, width: PLOT_WIDTH });
}

/**
 * Williams %R: where the close sits inside the highest high and the lowest low of the last `length` bars,
 * read from -100 at the lowest up to 0 at the highest. The state stays as of the last closed bar, so a tick
 * reads its own bar without moving the extrema span on.
 */
export class WillrIndicator extends HighLowRangeIndicator {
  protected readonly defaultLength: number = DEFAULT_LENGTH;
  protected readonly emptyValues: readonly (number | null)[] = NO_VALUES;

  protected valuesFromRange(bar: RenderBar, range: ClosedHighLowRange): readonly (number | null)[] {
    if (range.high === range.low) {
      return [FLAT_READING];
    }
    return [(-PERCENT * (range.high - bar.close)) / (range.high - range.low)];
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return {
      plots: [willrPlot(settings)],
      levels: bandLevels(settings, WILLIAMS_BANDS),
      fills: bandFill(settings, WILLIAMS_BANDS.background),
      precision: WILLR_PRECISION,
    };
  }
}
