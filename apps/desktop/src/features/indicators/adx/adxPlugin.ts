import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lengthInput, lineStyle } from '../indicatorInputs';
import {
  ADX_SMOOTHING_INPUT,
  ADX_STYLE,
  AdxIndicator,
  DEFAULT_ADX_COLOR,
  DEFAULT_ADX_SMOOTHING,
  DEFAULT_DI_LENGTH,
  DEFAULT_MINUS_DI_COLOR,
  DEFAULT_PLUS_DI_COLOR,
  DI_LENGTH_INPUT,
  MINUS_DI_STYLE,
  PLUS_DI_STYLE,
} from './adxIndicator';

export const adxPlugin = {
  id: 'adx',
  title: 'Average Directional Index',
  shortTitle: 'ADX',
  pane: 'own',
  inputs: [
    lengthInput(DEFAULT_DI_LENGTH, { id: DI_LENGTH_INPUT, title: 'DI Length' }),
    lengthInput(DEFAULT_ADX_SMOOTHING, { id: ADX_SMOOTHING_INPUT, title: 'ADX Smoothing' }),
  ],
  styles: [
    lineStyle(ADX_STYLE, 'ADX', DEFAULT_ADX_COLOR),
    lineStyle(PLUS_DI_STYLE, '+DI', DEFAULT_PLUS_DI_COLOR),
    lineStyle(MINUS_DI_STYLE, '-DI', DEFAULT_MINUS_DI_COLOR),
  ],
  indicatorClass: AdxIndicator,
} as const satisfies ChartIndicatorPlugin;
