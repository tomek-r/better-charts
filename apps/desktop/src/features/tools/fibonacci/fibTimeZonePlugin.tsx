import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import type { FibAnchorPair } from './fibLevelToolFactory';
import { fibTimeZoneMeasure } from './fibTimePlacement';
import { fibTimeToolOf, type FibTimeLevelRow } from './fibTimeToolFactory';
import { FibTrendGlyph } from './fibToolPlugin';

/**
 * The Fib time zone tool: two anchors A and B, and one vertical line over the whole pane height on every
 * whole bar a Fibonacci multiple of A's bar by B's bar minus A's bar lands on.
 */

/** How many anchors a time zone is placed from: A and B. */
const POINT_COUNT = 2;

/** The two anchors the trend line joins: A to B. */
const TREND_SEGMENTS: readonly FibAnchorPair[] = [[0, 1]];

/** The thickness the trend line starts at, in pane CSS px. */
const TREND_LINE_WIDTH = 1;

/** The ratios a Fib time zone counts its levels at: the Fibonacci sequence from 0. */
const TIME_ZONE_LEVEL_VALUES = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89];

/** The colour the zero level's line and label take, and the signal blue every other level takes. */
const ZERO_LEVEL_COLOR = '#808080';
const LEVEL_COLOR = '#2962ff';

/** The rail glyph: the trend line A-B with the level lines standing off it. */
const FIB_TIME_ZONE_ICON: ChartToolIconSpec = {
  node: (
    <>
      <FibTrendGlyph />
      <path d="M8 3 L8 21" />
      <path d="M13 3 L13 21" />
      <path d="M18 3 L18 21" />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The level rows a Fib time zone draws: the Fibonacci ratios, all shown, the first gray and the rest blue. */
const TIME_ZONE_LEVEL_ROWS: readonly FibTimeLevelRow[] = TIME_ZONE_LEVEL_VALUES.map((value) => ({
  value,
  color: value === 0 ? ZERO_LEVEL_COLOR : LEVEL_COLOR,
  visible: true,
}));

/** The Fib time zone tool built from its declaration: its level styles, its Style tab and its plugin. */
const TIME_ZONE_TOOL = fibTimeToolOf<'fibTimeZone'>({
  id: 'fibTimeZone',
  label: 'Fib time zone',
  icon: FIB_TIME_ZONE_ICON,
  pointCount: POINT_COUNT,
  trendSegments: TREND_SEGMENTS,
  measure: fibTimeZoneMeasure,
  trendLineWidth: TREND_LINE_WIDTH,
  backgroundVisible: false,
  levelRows: TIME_ZONE_LEVEL_ROWS,
});

/** The level rows of a Fib time zone, in the order its Style tab lists them. */
export const FIB_TIME_ZONE_LEVEL_STYLES = TIME_ZONE_TOOL.levelStyles;

/** The Style tab of a Fib time zone: its trend line, its level rows, its unshaded bands and its labels. */
export const FIB_TIME_ZONE_STYLES = TIME_ZONE_TOOL.styles;

/** The Fib time zone tool: one line on every Fibonacci multiple of A's bar by B's bar minus A's. */
export const fibTimeZonePlugin: ChartToolPlugin<'fibTimeZone'> = TIME_ZONE_TOOL.plugin;
