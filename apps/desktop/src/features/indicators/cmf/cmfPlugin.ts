import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lengthInput, lineStyle } from '../indicatorInputs';
import {
  CmfIndicator,
  DEFAULT_LENGTH,
  PLOT_COLOR,
  PLOT_STYLE,
  PLOT_TITLE,
  ZERO_COLOR,
  ZERO_STYLE,
  ZERO_TITLE,
} from './cmfIndicator';

export const cmfPlugin = {
  id: 'cmf',
  title: 'Chaikin Money Flow',
  shortTitle: 'CMF',
  pane: 'own',
  inputs: [lengthInput(DEFAULT_LENGTH)],
  styles: [lineStyle(PLOT_STYLE, PLOT_TITLE, PLOT_COLOR), lineStyle(ZERO_STYLE, ZERO_TITLE, ZERO_COLOR, 'dashed')],
  indicatorClass: CmfIndicator,
} as const satisfies ChartIndicatorPlugin;
