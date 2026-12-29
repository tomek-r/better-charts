import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { backgroundStyle, lineStyle } from '../indicatorInputs';
import {
  BACKGROUND_COLOR,
  BACKGROUND_STYLE,
  CLOUD_LINES,
  IchimokuIndicator,
  ichimokuInputs,
} from './ichimokuIndicator';

export const ichimokuPlugin = {
  id: 'ichimoku',
  title: 'Ichimoku Cloud',
  shortTitle: 'Ichimoku',
  pane: 'overlay',
  inputs: ichimokuInputs(),
  styles: [
    ...CLOUD_LINES.map((line) => lineStyle(line.id, line.title, line.color)),
    backgroundStyle(BACKGROUND_STYLE, BACKGROUND_COLOR),
  ],
  indicatorClass: IchimokuIndicator,
} as const satisfies ChartIndicatorPlugin;
