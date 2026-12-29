import { channelStyles } from '../channelBandStyle';
import type { ChartIndicatorPlugin } from '../chartIndicatorPlugin';
import { lengthInput } from '../indicatorInputs';
import { DEFAULT_LENGTH, DonchianIndicator } from './donchianIndicator';

export const donchianPlugin = {
  id: 'donchian',
  title: 'Donchian Channels',
  shortTitle: 'DC',
  pane: 'overlay',
  inputs: [lengthInput(DEFAULT_LENGTH)],
  styles: channelStyles(),
  indicatorClass: DonchianIndicator,
} as const satisfies ChartIndicatorPlugin;
