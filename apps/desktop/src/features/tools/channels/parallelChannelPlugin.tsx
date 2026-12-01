import { palette } from '../../../shared/theme/palette';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createChannelPlugin } from './channelPluginFactory';

/**
 * The parallel channel: the line through its first two anchors and a second line parallel to it through the
 * third, the band between them filled, and a dashed midline. Six handles on selection: the four corners, and
 * a midpoint on either edge that widens the channel without tilting it or changing its time span.
 */
export const parallelChannelPlugin: ChartToolPlugin<'parallelChannel'> = createChannelPlugin({
  id: 'parallelChannel',
  label: 'Parallel channel',
  shape: 'parallel',
  icon: {
    node: (
      <>
        <path d="M4 18.5 17 5.5" />
        <path d="M9 22.5 22 9.5" />
        <path d="M6.5 20.5 19.5 7.5" strokeDasharray="1.5 2.5" strokeWidth={1} />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  styles: {
    edge: { visible: true, color: palette.selection, width: 2, style: 'solid' },
    fill: '#2962ff26',
    midline: { visible: true, color: palette.selection, width: 1, style: 'dashed' },
  },
});
