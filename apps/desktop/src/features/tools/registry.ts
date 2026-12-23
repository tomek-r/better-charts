import type { ChartToolPlugin } from './chartToolPlugin';
import { anchoredVolumeProfilePlugin } from './anchoredVolumeProfile/anchoredVolumeProfilePlugin';
import { anchoredVwapPlugin } from './anchoredVwap/anchoredVwapPlugin';
import { arrowPlugin } from './arrow/arrowPlugin';
import { arrowLinePlugin } from './arrows/arrowLinePlugin';
import { arrowMarkerPlugin } from './arrows/arrowMarkerPlugin';
import { arrowMarkDownPlugin, arrowMarkUpPlugin } from './arrows/arrowMarkPlugin';
import { brushPlugin } from './brushes/brushPlugin';
import { highlighterPlugin } from './brushes/highlighterPlugin';
import { barsPatternPlugin } from './forecast/barsPatternPlugin';
import { ghostFeedPlugin } from './forecast/ghostFeedPlugin';
import { disjointChannelPlugin } from './channels/disjointChannelPlugin';
import { flatTopBottomPlugin } from './channels/flatTopBottomPlugin';
import { parallelChannelPlugin } from './channels/parallelChannelPlugin';
import { regressionTrendPlugin } from './channels/regressionTrendPlugin';
import { crosshairPlugin } from './crosshair/crosshairPlugin';
import { fibChannelPlugin } from './fibonacci/fibChannelPlugin';
import { fibCirclesPlugin } from './fibonacci/fibCirclesPlugin';
import { fibRetracementPlugin } from './fibonacci/fibRetracementPlugin';
import { fibSpeedResistanceArcsPlugin } from './fibonacci/fibSpeedResistanceArcsPlugin';
import { fibSpeedResistanceFanPlugin } from './fibonacci/fibSpeedResistanceFanPlugin';
import { fibSpiralPlugin } from './fibonacci/fibSpiralPlugin';
import { fibTimeZonePlugin } from './fibonacci/fibTimeZonePlugin';
import { fibWedgePlugin } from './fibonacci/fibWedgePlugin';
import { pitchfanPlugin } from './fibonacci/pitchfanPlugin';
import { trendBasedFibExtensionPlugin } from './fibonacci/trendBasedFibExtensionPlugin';
import { trendBasedFibTimePlugin } from './fibonacci/trendBasedFibTimePlugin';
import { fixedRangeProfilePlugin } from './fixedRangeProfile/fixedRangeProfilePlugin';
import { positionForecastPlugin } from './forecast/positionForecastPlugin';
import { sectorPlugin } from './forecast/sectorPlugin';
import { gannBoxPlugin } from './gann/gannBoxPlugin';
import { gannFanPlugin } from './gann/gannFanPlugin';
import { gannSquareFixedPlugin } from './gann/gannSquareFixedPlugin';
import { gannSquarePlugin } from './gann/gannSquarePlugin';
import { crosslinePlugin } from './lines/crosslinePlugin';
import { extendedLinePlugin } from './lines/extendedLinePlugin';
import { horizontalLinePlugin } from './lines/horizontalLinePlugin';
import { horizontalRayPlugin } from './lines/horizontalRayPlugin';
import { infoLinePlugin } from './lines/infoLinePlugin';
import { rayPlugin } from './lines/rayPlugin';
import { trendAnglePlugin } from './lines/trendAnglePlugin';
import { trendlinePlugin } from './lines/trendlinePlugin';
import { verticalLinePlugin } from './lines/verticalLinePlugin';
import { measurePlugin } from './measure/measurePlugin';
import { dateAndPriceRangePlugin } from './measurers/dateAndPriceRangePlugin';
import { dateRangePlugin } from './measurers/dateRangePlugin';
import { priceRangePlugin } from './measurers/priceRangePlugin';
import { calloutPlugin } from './notes/calloutPlugin';
import { commentPlugin } from './notes/commentPlugin';
import { flagMarkPlugin } from './notes/flagMarkPlugin';
import { notePlugin } from './notes/notePlugin';
import { pinPlugin } from './notes/pinPlugin';
import { priceLabelPlugin } from './notes/priceLabelPlugin';
import { priceNotePlugin } from './notes/priceNotePlugin';
import { signpostPlugin } from './notes/signpostPlugin';
import { tablePlugin } from './notes/tablePlugin';
import { textPlugin } from './notes/textPlugin';
import { insidePitchforkPlugin } from './pitchforks/insidePitchforkPlugin';
import { modifiedSchiffPitchforkPlugin } from './pitchforks/modifiedSchiffPitchforkPlugin';
import { pitchforkPlugin } from './pitchforks/pitchforkPlugin';
import { schiffPitchforkPlugin } from './pitchforks/schiffPitchforkPlugin';
import { longPositionPlugin, shortPositionPlugin } from './positions/positionPlugins';
import { arcPlugin } from './shapes/arcPlugin';
import { circlePlugin } from './shapes/circlePlugin';
import { curvePlugin, doubleCurvePlugin } from './shapes/curvePlugin';
import { ellipsePlugin } from './shapes/ellipsePlugin';
import { pathPlugin } from './shapes/pathPlugin';
import { polylinePlugin } from './shapes/polylinePlugin';
import { rectanglePlugin } from './shapes/rectanglePlugin';
import { rotatedRectanglePlugin } from './shapes/rotatedRectanglePlugin';
import { trianglePlugin } from './shapes/trianglePlugin';
import { zoomInPlugin } from './zoom/zoomInPlugin';

/**
 * Every chart tool, pointers included, in rail order. Adding a tool is a folder
 * under `features/tools/` and one entry here; the controller, rail, icon and
 * lifecycle iterate this list.
 *
 * The line tools, the channels and the pitchforks stay in that order because a
 * flyout lists one section after another in registry order: the members of one
 * `railGroup` must sit together for their sections to come out as Lines,
 * Channels and Pitchforks. The forecasting and measuring group reads the same
 * way, from Forecasting through Volume-based to Measurers, with the two
 * position tools, the position forecast, the bars pattern, the ghost feed and
 * the sector leading Forecasting before the anchored VWAP, and the anchored
 * VWAP leading the profile. The shapes group follows it, as Brushes, Arrows and
 * Shapes. The text and notes group follows the shapes.
 */
export const CHART_TOOL_PLUGINS = [
  arrowPlugin,
  crosshairPlugin,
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
  fibRetracementPlugin,
  trendBasedFibExtensionPlugin,
  fibChannelPlugin,
  fibTimeZonePlugin,
  trendBasedFibTimePlugin,
  fibSpeedResistanceFanPlugin,
  fibCirclesPlugin,
  fibSpiralPlugin,
  fibSpeedResistanceArcsPlugin,
  fibWedgePlugin,
  pitchfanPlugin,
  gannFanPlugin,
  gannBoxPlugin,
  gannSquareFixedPlugin,
  gannSquarePlugin,
  longPositionPlugin,
  shortPositionPlugin,
  positionForecastPlugin,
  barsPatternPlugin,
  ghostFeedPlugin,
  sectorPlugin,
  anchoredVwapPlugin,
  anchoredVolumeProfilePlugin,
  fixedRangeProfilePlugin,
  priceRangePlugin,
  dateRangePlugin,
  dateAndPriceRangePlugin,
  brushPlugin,
  highlighterPlugin,
  arrowMarkerPlugin,
  arrowLinePlugin,
  arrowMarkUpPlugin,
  arrowMarkDownPlugin,
  rectanglePlugin,
  rotatedRectanglePlugin,
  pathPlugin,
  circlePlugin,
  ellipsePlugin,
  polylinePlugin,
  trianglePlugin,
  arcPlugin,
  curvePlugin,
  doubleCurvePlugin,
  textPlugin,
  notePlugin,
  priceNotePlugin,
  pinPlugin,
  tablePlugin,
  calloutPlugin,
  commentPlugin,
  priceLabelPlugin,
  signpostPlugin,
  flagMarkPlugin,
  measurePlugin,
  zoomInPlugin,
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
