import { bollingerInputs } from '../bollingerWindowIndicator';
import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lineStyle } from '../indicatorInputs';
import { BbwIndicator, DEFAULT_COLOR, PLOT_STYLE } from './bbwIndicator';

export const bbwPlugin = {
  id: 'bbw',
  title: 'Bollinger Bands Width',
  shortTitle: 'BBW',
  pane: 'own',
  inputs: bollingerInputs(),
  styles: [lineStyle(PLOT_STYLE, 'BBW', DEFAULT_COLOR)],
  indicatorClass: BbwIndicator,
} as const satisfies ChartIndicatorPlugin;
