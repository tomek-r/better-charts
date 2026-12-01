import type { ChartToolPlugin } from './chartToolPlugin';
import { arrowPlugin } from './arrow/arrowPlugin';
import { disjointChannelPlugin } from './channels/disjointChannelPlugin';
import { flatTopBottomPlugin } from './channels/flatTopBottomPlugin';
import { parallelChannelPlugin } from './channels/parallelChannelPlugin';
import { regressionTrendPlugin } from './channels/regressionTrendPlugin';
import { crosshairPlugin } from './crosshair/crosshairPlugin';
import { fixedRangeProfilePlugin } from './fixedRangeProfile/fixedRangeProfilePlugin';
import { crosslinePlugin } from './lines/crosslinePlugin';
import { extendedLinePlugin } from './lines/extendedLinePlugin';
import { horizontalLinePlugin } from './lines/horizontalLinePlugin';
import { horizontalRayPlugin } from './lines/horizontalRayPlugin';
import { infoLinePlugin } from './lines/infoLinePlugin';
import { rayPlugin } from './lines/rayPlugin';
import { trendAnglePlugin } from './lines/trendAnglePlugin';
import { trendlinePlugin } from './lines/trendlinePlugin';
import { verticalLinePlugin } from './lines/verticalLinePlugin';
import { insidePitchforkPlugin } from './pitchforks/insidePitchforkPlugin';
import { modifiedSchiffPitchforkPlugin } from './pitchforks/modifiedSchiffPitchforkPlugin';
import { pitchforkPlugin } from './pitchforks/pitchforkPlugin';
import { schiffPitchforkPlugin } from './pitchforks/schiffPitchforkPlugin';

/**
 * Every chart tool, pointers included, in rail order. Adding a tool is a folder
 * under `features/tools/` and one entry here; the controller, rail, icon and
 * lifecycle iterate this list.
 *
 * The line tools, the channels and the pitchforks stay in that order because a
 * flyout lists one section after another in registry order: the members of one
 * `railGroup` must sit together for their sections to come out as Lines,
 * Channels and Pitchforks.
 */
export const CHART_TOOL_PLUGINS = [
  arrowPlugin,
  crosshairPlugin,
  fixedRangeProfilePlugin,
  trendlinePlugin,
  rayPlugin,
  infoLinePlugin,
  extendedLinePlugin,
  trendAnglePlugin,
  horizontalLinePlugin,
  horizontalRayPlugin,
  verticalLinePlugin,
  crosslinePlugin,
  parallelChannelPlugin,
  regressionTrendPlugin,
  flatTopBottomPlugin,
  disjointChannelPlugin,
  pitchforkPlugin,
  schiffPitchforkPlugin,
  modifiedSchiffPitchforkPlugin,
  insidePitchforkPlugin,
] as const satisfies readonly ChartToolPlugin[];

export type ChartToolId = (typeof CHART_TOOL_PLUGINS)[number]['id'];

/** A registered plugin, with its id narrowed to the known tool ids. */
export type RegisteredChartToolPlugin = ChartToolPlugin<ChartToolId>;

/** The registered plugin with this id; undefined for a tool the app no longer knows. */
export function findChartToolPlugin(id: string): RegisteredChartToolPlugin | undefined {
  return CHART_TOOL_PLUGINS.find((plugin) => plugin.id === id);
}

/** Active when nothing else is: at startup, after Escape and after a placement tool finishes. */
export const DEFAULT_CHART_TOOL_ID: ChartToolId = 'arrow';
