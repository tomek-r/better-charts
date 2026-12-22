import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { fibLevelToolPluginOf } from './fibLevelToolFactory';

/**
 * The Fib retracement tool: two anchors, a level for every ratio the Style tab shows between them and the
 * trend line that joins them. Its Inputs, Style rows, span, levels and handles come from the level tool
 * factory; this file holds only what the retracement's own drawing decides: that its ratios run from the
 * second anchor to the first and that its levels span the two anchors' x.
 */

/** The radius of the circle that marks each end of the rail glyph's trend line, in glyph px. */
const FIB_ICON_END_RADIUS = 1.8;

/** The rail glyph's trend line, a touch short of both anchors so it never runs through their circles. */
const FIB_ICON_TREND_LINE = 'M6.4 7.1 L19.6 18.9';

/** The rail glyph: the trend line a retracement is drawn from, its ends marked and crossed by its levels. */
const FIB_RETRACEMENT_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d={FIB_ICON_TREND_LINE} />
      <path d="M4 9 H22" />
      <path d="M4 13 H22" />
      <path d="M4 17 H22" />
      <circle cx="4" cy="5" r={FIB_ICON_END_RADIUS} />
      <circle cx="22" cy="21" r={FIB_ICON_END_RADIUS} />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/**
 * The price a level's ratio sits at between two anchor prices: the second price plus the ratio of the
 * distance from it to the first, so ratio 0 sits on the second anchor and ratio 1 on the first.
 */
export function retracementPrice(value: number, firstPrice: number, secondPrice: number): number {
  return secondPrice + value * (firstPrice - secondPrice);
}

/** The Fibonacci retracement tool: a level at every shown ratio between its two anchors, joined by a trend line. */
export const fibRetracementPlugin: ChartToolPlugin<'fibRetracement'> = fibLevelToolPluginOf({
  id: 'fibRetracement',
  label: 'Fib retracement',
  icon: FIB_RETRACEMENT_ICON,
  shortcut: { code: 'KeyF', key: 'F' },
  pointCount: 2,
  trendSegments: [[0, 1]],
  spanAnchors: [0, 1],
  levelValueOf: (ratio, [first, second]) => retracementPrice(ratio, first, second),
});
