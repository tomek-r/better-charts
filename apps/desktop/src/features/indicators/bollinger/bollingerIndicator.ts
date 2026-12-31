import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFill, IndicatorFrame, IndicatorPlot } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingInputSource, SettingValues } from '../../chart/engine/settings/settingInputs';
import { backgroundFill } from '../backgroundFill';
import { BollingerWindowIndicator, type BollingerReading } from '../bollingerWindowIndicator';
import { linePlotSetting } from '../indicatorSettingValues';

export { LENGTH_INPUT, SOURCE_INPUT } from '../indicatorInputs';
export const MULT_INPUT = 'mult';
export const BASIS_STYLE = 'basis';
export const UPPER_STYLE = 'upper';
export const LOWER_STYLE = 'lower';
export const BACKGROUND_STYLE = 'background';
export const DEFAULT_LENGTH = 20;
export const DEFAULT_SOURCE: SettingInputSource = 'close';
export const DEFAULT_MULT = 2;
export const DEFAULT_BASIS_COLOR = '#FF6D00';
export const DEFAULT_BAND_COLOR = '#2962FF';
export const DEFAULT_BACKGROUND_COLOR = '#2196F30D';
export const DEFAULT_WIDTH = 1;

const BASIS_TITLE = 'Basis';
const UPPER_TITLE = 'Upper';
const LOWER_TITLE = 'Lower';
const UPPER_PLOT_INDEX = 1;
const LOWER_PLOT_INDEX = 2;
const NO_VALUES = [null, null, null] as const;

function resolvePlots(settings: SettingValues): readonly IndicatorPlot[] {
  return [
    linePlotSetting(settings, BASIS_STYLE, { title: BASIS_TITLE, color: DEFAULT_BASIS_COLOR, width: DEFAULT_WIDTH }),
    linePlotSetting(settings, UPPER_STYLE, { title: UPPER_TITLE, color: DEFAULT_BAND_COLOR, width: DEFAULT_WIDTH }),
    linePlotSetting(settings, LOWER_STYLE, { title: LOWER_TITLE, color: DEFAULT_BAND_COLOR, width: DEFAULT_WIDTH }),
  ];
}

/** The band between the upper and the lower plot, unless the Background style switches it off. */
function resolveFills(settings: SettingValues): readonly IndicatorFill[] {
  return backgroundFill(
    settings,
    BACKGROUND_STYLE,
    DEFAULT_BACKGROUND_COLOR,
    { kind: 'plot', index: UPPER_PLOT_INDEX },
    { kind: 'plot', index: LOWER_PLOT_INDEX },
  );
}

/** The basis and its two bands of a reading: the bands sit one deviation either side of the basis. */
function bandsOf(reading: BollingerReading): readonly number[] {
  return [reading.basis, reading.basis + reading.deviation, reading.basis - reading.deviation];
}

/**
 * The basis and the two bands of the newest `length` source values: the basis averages them, and
 * the bands sit `mult` population deviations away from it, the way Pine's `ta.stdev` measures a
 * window.
 */
export class BollingerIndicator extends BollingerWindowIndicator {
  /** The basis and its two bands, or nothing while the window is still filling. */
  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    const reading = this.readingAt(bar);
    return reading === null ? NO_VALUES : bandsOf(reading);
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return { plots: resolvePlots(settings), fills: resolveFills(settings) };
  }
}
