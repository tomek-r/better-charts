import { settingInput } from '../../chart/engine/settings/settingInputs';
import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lengthInput, lineStyle } from '../indicatorInputs';
import {
  ATR_LENGTH_INPUT,
  DEFAULT_ATR_LENGTH,
  DEFAULT_FACTOR,
  DOWN_TREND_COLOR,
  DOWN_TREND_STYLE,
  DOWN_TREND_TITLE,
  FACTOR_INPUT,
  SupertrendIndicator,
  UP_TREND_COLOR,
  UP_TREND_STYLE,
  UP_TREND_TITLE,
} from './supertrendIndicator';

export const supertrendPlugin = {
  id: 'supertrend',
  title: 'Supertrend',
  shortTitle: 'Supertrend',
  pane: 'overlay',
  inputs: [
    lengthInput(DEFAULT_ATR_LENGTH, { id: ATR_LENGTH_INPUT, title: 'ATR Length' }),
    settingInput('float', FACTOR_INPUT, 'Factor', DEFAULT_FACTOR, { minValue: 0.01, maxValue: 50, step: 0.1 }),
  ],
  styles: [
    lineStyle(UP_TREND_STYLE, UP_TREND_TITLE, UP_TREND_COLOR),
    lineStyle(DOWN_TREND_STYLE, DOWN_TREND_TITLE, DOWN_TREND_COLOR),
  ],
  indicatorClass: SupertrendIndicator,
} as const satisfies ChartIndicatorPlugin;
