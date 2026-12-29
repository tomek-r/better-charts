import type { IndicatorFill, IndicatorLevel } from '../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../chart/engine/settings/settingInputs';
import type {
  SettingStyleDefinition,
  SettingStyleLine,
  SettingStyleLineStyle,
} from '../chart/engine/settings/settingStyles';
import { backgroundFill } from './backgroundFill';
import { backgroundStyle, lineStyle } from './indicatorInputs';
import { levelSetting } from './indicatorSettingValues';

/** The stored id of the upper band's style: the first level an oscillator draws. */
export const UPPER_BAND_STYLE = 'upperBand';
/** The stored id of the middle band's style: the level the source is measured around. */
export const MIDDLE_BAND_STYLE = 'middleBand';
/** The stored id of the lower band's style: the last level an oscillator draws. */
export const LOWER_BAND_STYLE = 'lowerBand';
/** The stored id of the fill between the outer two bands, which switches them off. */
export const BACKGROUND_STYLE = 'background';
/** The stored id of the single level an oscillator measures around zero with. */
export const ZERO_LINE_STYLE = 'zeroLine';

const BAND_WIDTH = 1;
const DASHED: SettingStyleLineStyle = 'dashed';
const DOTTED: SettingStyleLineStyle = 'dotted';
const UPPER_LEVEL_INDEX = 0;
const LOWER_LEVEL_INDEX = 2;
const ZERO_LINE_TITLE = 'Zero Line';
const ZERO_LINE_PRICE = 0;
const DEFAULT_ZERO_LINE_COLOR = '#787B8680';

/** One band of an oscillator: the title and colour its style carries, and the level it draws at. */
export interface BandLook {
  readonly title: string;
  readonly price: number;
  readonly color: string;
}

/** The three bands an oscillator measures its reading between, and the colour of the fill inside them. */
export interface OscillatorBands {
  readonly upper: BandLook;
  readonly middle: BandLook;
  readonly lower: BandLook;
  readonly background: string;
}

/** The style rows of an oscillator's three bands and the fill between the outer two. */
export function bandStyles(bands: OscillatorBands): SettingStyleDefinition[] {
  return [
    lineStyle(UPPER_BAND_STYLE, bands.upper.title, bands.upper.color, DASHED),
    lineStyle(MIDDLE_BAND_STYLE, bands.middle.title, bands.middle.color, DOTTED),
    lineStyle(LOWER_BAND_STYLE, bands.lower.title, bands.lower.color, DASHED),
    backgroundStyle(BACKGROUND_STYLE, bands.background),
  ];
}

/** The three levels an oscillator draws, upper first, in the style each stored in the settings. */
export function bandLevels(settings: SettingValues, bands: OscillatorBands): IndicatorLevel[] {
  return [
    levelSetting(settings, UPPER_BAND_STYLE, { ...bands.upper, width: BAND_WIDTH }),
    levelSetting(settings, MIDDLE_BAND_STYLE, { ...bands.middle, width: BAND_WIDTH }),
    levelSetting(settings, LOWER_BAND_STYLE, { ...bands.lower, width: BAND_WIDTH }),
  ];
}

/** The fill between the upper and the lower band, unless the Background style switches it off. */
export function bandFill(settings: SettingValues, color: string): IndicatorFill[] {
  return backgroundFill(
    settings,
    BACKGROUND_STYLE,
    color,
    { kind: 'level', index: UPPER_LEVEL_INDEX },
    { kind: 'level', index: LOWER_LEVEL_INDEX },
  );
}

/** The style row of the level an oscillator measures around zero with. */
export function zeroLevelStyle(color: string = DEFAULT_ZERO_LINE_COLOR): SettingStyleLine {
  return lineStyle(ZERO_LINE_STYLE, ZERO_LINE_TITLE, color, DASHED);
}

/** The zero line an oscillator draws, as the one-entry level list a frame carries. */
export function zeroLevel(settings: SettingValues, color: string = DEFAULT_ZERO_LINE_COLOR): IndicatorLevel[] {
  return [
    levelSetting(settings, ZERO_LINE_STYLE, {
      title: ZERO_LINE_TITLE,
      price: ZERO_LINE_PRICE,
      color,
      width: BAND_WIDTH,
    }),
  ];
}
