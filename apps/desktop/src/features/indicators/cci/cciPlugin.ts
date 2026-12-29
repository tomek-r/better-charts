import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lengthInput, lineStyle, sourceInput } from '../indicatorInputs';
import { bandStyles } from '../oscillatorBands';
import { CCI_BANDS } from '../oscillatorBandSets';
import { CciIndicator, DEFAULT_COLOR, DEFAULT_LENGTH, DEFAULT_SOURCE, PLOT_STYLE } from './cciIndicator';

export const cciPlugin = {
  id: 'cci',
  title: 'Commodity Channel Index',
  shortTitle: 'CCI',
  pane: 'own',
  inputs: [lengthInput(DEFAULT_LENGTH), sourceInput(DEFAULT_SOURCE)],
  styles: [lineStyle(PLOT_STYLE, 'CCI', DEFAULT_COLOR), ...bandStyles(CCI_BANDS)],
  indicatorClass: CciIndicator,
} as const satisfies ChartIndicatorPlugin;
