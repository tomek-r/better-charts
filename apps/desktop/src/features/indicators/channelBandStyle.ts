import type { IndicatorFill, IndicatorFillEdge, IndicatorPlot } from '../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../chart/engine/settings/settingStyles';
import { backgroundFill } from './backgroundFill';
import { backgroundStyle, lineStyle } from './indicatorInputs';
import { linePlotSetting } from './indicatorSettingValues';

/** The stored ids of a channel's three lines and of the fill between its two bands. */
export const BASIS_STYLE = 'basis';
export const UPPER_STYLE = 'upper';
export const LOWER_STYLE = 'lower';
export const BACKGROUND_STYLE = 'background';

/** The colours a channel starts from: its basis, its two bands and the fill inside them. */
export const DEFAULT_BASIS_COLOR = '#FF6D00';
export const DEFAULT_BAND_COLOR = '#2962FF';
export const DEFAULT_BACKGROUND_COLOR = '#2962FF1A';

const CHANNEL_WIDTH = 1;
const UPPER_PLOT_INDEX = 1;
const LOWER_PLOT_INDEX = 2;

/** One line of a channel: the style row it draws with, the title the legend shows and its colour. */
interface ChannelLine {
  readonly id: string;
  readonly title: string;
  readonly color: string;
}

const CHANNEL_LINES: readonly ChannelLine[] = [
  { id: BASIS_STYLE, title: 'Basis', color: DEFAULT_BASIS_COLOR },
  { id: UPPER_STYLE, title: 'Upper', color: DEFAULT_BAND_COLOR },
  { id: LOWER_STYLE, title: 'Lower', color: DEFAULT_BAND_COLOR },
];

/** The plots and the fill one channel frame carries. */
export interface ChannelFrameStyle {
  readonly plots: readonly IndicatorPlot[];
  readonly fills: readonly IndicatorFill[];
}

/** The style rows a channel declares: its three lines, then the fill between the two bands. */
export function channelStyles(): SettingStyleDefinition[] {
  const lines = CHANNEL_LINES.map((line) => lineStyle(line.id, line.title, line.color));
  return [...lines, backgroundStyle(BACKGROUND_STYLE, DEFAULT_BACKGROUND_COLOR)];
}

/** The plots and the fill a channel draws, each in the style the settings stored for it. */
export function channelFrame(settings: SettingValues): ChannelFrameStyle {
  const upper: IndicatorFillEdge = { kind: 'plot', index: UPPER_PLOT_INDEX };
  const lower: IndicatorFillEdge = { kind: 'plot', index: LOWER_PLOT_INDEX };
  return {
    plots: CHANNEL_LINES.map((line) => channelPlotOf(settings, line)),
    fills: backgroundFill(settings, BACKGROUND_STYLE, DEFAULT_BACKGROUND_COLOR, upper, lower),
  };
}

/** One line of a channel, drawn in the colour and width the settings stored for its style. */
function channelPlotOf(settings: SettingValues, line: ChannelLine): IndicatorPlot {
  return linePlotSetting(settings, line.id, { title: line.title, color: line.color, width: CHANNEL_WIDTH });
}
