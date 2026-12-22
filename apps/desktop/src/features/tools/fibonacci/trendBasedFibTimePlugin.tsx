import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import type { FibAnchorPair } from './fibLevelToolFactory';
import { trendBasedFibTimeMeasure } from './fibTimePlacement';
import { fibTimeToolOf, type FibTimeLevelRow } from './fibTimeToolFactory';

/**
 * The Trend-based fib time tool: three anchors A, B and C, the trend line A-B-C, and one vertical line over
 * the whole pane height on every whole bar a multiple of B's bar minus A's bar stands from C's bar.
 */

/** How many anchors a trend-based tool is placed from: A, B and C. */
const POINT_COUNT = 3;

/** The two segments the trend line joins, in stroke order: A to B, then B to C. */
const TREND_SEGMENTS: readonly FibAnchorPair[] = [
  [0, 1],
  [1, 2],
];

/** The thickness the trend line starts at, in pane CSS px. */
const TREND_LINE_WIDTH = 2;

/** The radius of the circle that marks each anchor of the rail glyph's trend line, in glyph px. */
const TREND_ICON_ANCHOR_RADIUS = 1.8;

/** The rail glyph: the trend line A-B-C with the level lines standing off it. */
const TREND_BASED_FIB_TIME_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M3 16 L10 7 L13 12 L21 5" />
      <path d="M6 3 L6 21" />
      <path d="M14 3 L14 21" />
      <circle cx="3" cy="16" r={TREND_ICON_ANCHOR_RADIUS} />
      <circle cx="13" cy="12" r={TREND_ICON_ANCHOR_RADIUS} />
      <circle cx="21" cy="5" r={TREND_ICON_ANCHOR_RADIUS} />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The level rows a Trend-based fib time draws: its ratio, its colour and whether it starts shown. */
const TREND_BASED_LEVEL_ROWS: readonly FibTimeLevelRow[] = [
  { value: 0, color: '#808080', visible: true },
  { value: 0.382, color: '#f23645', visible: true },
  { value: 0.5, color: '#81c784', visible: false },
  { value: 0.618, color: '#4caf50', visible: true },
  { value: 1, color: '#089981', visible: true },
  { value: 1.382, color: '#00bcd4', visible: true },
  { value: 1.618, color: '#808080', visible: true },
  { value: 2, color: '#2962ff', visible: true },
  { value: 2.382, color: '#e91e63', visible: true },
  { value: 2.618, color: '#9c27b0', visible: true },
  { value: 3, color: '#673ab7', visible: true },
];

/** The Trend-based fib time tool built from its declaration: its level styles, its Style tab and its plugin. */
const TREND_BASED_FIB_TIME_TOOL = fibTimeToolOf<'trendBasedFibTime'>({
  id: 'trendBasedFibTime',
  label: 'Trend-based fib time',
  icon: TREND_BASED_FIB_TIME_ICON,
  pointCount: POINT_COUNT,
  trendSegments: TREND_SEGMENTS,
  measure: trendBasedFibTimeMeasure,
  trendLineWidth: TREND_LINE_WIDTH,
  backgroundVisible: true,
  levelRows: TREND_BASED_LEVEL_ROWS,
});

/** The level rows of a Trend-based fib time, in the order its Style tab lists them. */
export const FIB_TREND_BASED_TIME_LEVEL_STYLES = TREND_BASED_FIB_TIME_TOOL.levelStyles;

/** The Style tab of a Trend-based fib time: its trend line, its level rows, its shaded bands and its labels. */
export const FIB_TREND_BASED_TIME_STYLES = TREND_BASED_FIB_TIME_TOOL.styles;

/** The Trend-based fib time tool: one line on every multiple of B minus A standing from C's bar. */
export const trendBasedFibTimePlugin: ChartToolPlugin<'trendBasedFibTime'> = TREND_BASED_FIB_TIME_TOOL.plugin;
