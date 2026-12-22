import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { fibLevelToolPluginOf } from './fibLevelToolFactory';

/**
 * The Trend-based fib extension tool: three anchors A, B and C, a level for every ratio the Style tab shows
 * measured from C along the A-to-B trend, and the trend line that strokes the two segments A-B and B-C.
 */

/** The radius of the circle that marks each anchor of the rail glyph's trend line, in glyph px. */
const FIB_ICON_ANCHOR_RADIUS = 1.8;

/** The rail glyph's first trend run, up from A short of B so it never runs through either anchor circle. */
const FIB_ICON_FIRST_RUN = 'M5.4 17.1 L11.6 8.9';

/** The rail glyph's second trend run, down from past B short of C. */
const FIB_ICON_SECOND_RUN = 'M14.8 8.6 L20.2 13.4';

/** The rail glyph: the two trend runs an extension is drawn from, its three anchors marked and its levels. */
const FIB_EXTENSION_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d={FIB_ICON_FIRST_RUN} />
      <path d={FIB_ICON_SECOND_RUN} />
      <path d="M4 9 H22" />
      <path d="M4 13 H22" />
      <path d="M4 17 H22" />
      <circle cx="4" cy="19" r={FIB_ICON_ANCHOR_RADIUS} />
      <circle cx="13" cy="7" r={FIB_ICON_ANCHOR_RADIUS} />
      <circle cx="22" cy="15" r={FIB_ICON_ANCHOR_RADIUS} />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/**
 * The price a level's ratio sits at from three anchor prices: the third price plus the ratio of the
 * distance from the first anchor to the second, so ratio 0 sits on the third anchor and ratio 1 one
 * A-to-B distance past it. A reversed tool passes the first two prices the other way round.
 */
export function extensionPrice(value: number, a: number, b: number, c: number): number {
  return c + value * (b - a);
}

/**
 * The Trend-based fib extension tool: a level at every shown ratio past the third anchor, measured along
 * the A-to-B trend and joined by the two trend segments A-B and B-C.
 */
export const trendBasedFibExtensionPlugin: ChartToolPlugin<'trendBasedFibExtension'> = fibLevelToolPluginOf({
  id: 'trendBasedFibExtension',
  label: 'Trend-based fib extension',
  icon: FIB_EXTENSION_ICON,
  pointCount: 3,
  trendSegments: [
    [0, 1],
    [1, 2],
  ],
  spanAnchors: [1, 2],
  levelValueOf: (ratio, [a, b, c]) => extensionPrice(ratio, a, b, c),
});
