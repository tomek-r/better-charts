import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lineStyle } from '../indicatorInputs';
import { DEFAULT_COLOR, ObvIndicator, PLOT_STYLE, PLOT_TITLE } from './obvIndicator';

export const obvPlugin = {
  id: 'obv',
  title: 'On Balance Volume',
  shortTitle: 'OBV',
  pane: 'own',
  styles: [lineStyle(PLOT_STYLE, PLOT_TITLE, DEFAULT_COLOR)],
  indicatorClass: ObvIndicator,
} as const satisfies ChartIndicatorPlugin;
