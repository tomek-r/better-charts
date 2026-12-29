import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lengthInput, lineStyle } from '../indicatorInputs';
import { bandStyles } from '../oscillatorBands';
import { BOUNDED_BANDS } from '../oscillatorBandSets';
import { DEFAULT_COLOR, DEFAULT_LENGTH, MfiIndicator, PLOT_STYLE } from './mfiIndicator';

export const mfiPlugin = {
  id: 'mfi',
  title: 'Money Flow Index',
  shortTitle: 'MFI',
  pane: 'own',
  inputs: [lengthInput(DEFAULT_LENGTH)],
  styles: [lineStyle(PLOT_STYLE, 'MFI', DEFAULT_COLOR), ...bandStyles(BOUNDED_BANDS)],
  indicatorClass: MfiIndicator,
} as const satisfies ChartIndicatorPlugin;
