import { bollingerInputs } from '../bollingerWindowIndicator';
import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lineStyle } from '../indicatorInputs';
import { bandStyles } from '../oscillatorBands';
import { BBP_BANDS, BbpIndicator, DEFAULT_COLOR, PLOT_STYLE } from './bbpIndicator';

export const bbpPlugin = {
  id: 'bbp',
  title: 'Bollinger Bands %B',
  shortTitle: 'BB %B',
  pane: 'own',
  inputs: bollingerInputs(),
  styles: [lineStyle(PLOT_STYLE, 'BB %B', DEFAULT_COLOR), ...bandStyles(BBP_BANDS)],
  indicatorClass: BbpIndicator,
} as const satisfies ChartIndicatorPlugin;
