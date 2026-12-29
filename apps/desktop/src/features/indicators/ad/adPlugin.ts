import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lineStyle } from '../indicatorInputs';
import { AdIndicator, DEFAULT_COLOR, PLOT_STYLE, PLOT_TITLE } from './adIndicator';

export const adPlugin = {
  id: 'ad',
  title: 'Accumulation/Distribution',
  shortTitle: 'Accum/Dist',
  pane: 'own',
  styles: [lineStyle(PLOT_STYLE, PLOT_TITLE, DEFAULT_COLOR)],
  indicatorClass: AdIndicator,
} as const satisfies ChartIndicatorPlugin;
