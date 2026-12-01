import { palette } from '../../../shared/theme/palette';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createChannelPlugin } from './channelPluginFactory';

/**
 * The flat top/bottom: a sloped edge between its first two anchors and a flat edge over the same span at
 * the third anchor's price, the band between them filled. Its four corners are the handles; the two on the
 * flat edge move its price, so the band widens or narrows without any end-cap strokes.
 */
export const flatTopBottomPlugin: ChartToolPlugin<'flatTopBottom'> = createChannelPlugin({
  id: 'flatTopBottom',
  label: 'Flat top/bottom',
  shape: 'flat',
  icon: {
    node: (
      <>
        <path d="M4 21 12 11" />
        <path d="M4 16h8" />
        <path d="M12 11h9" />
        <circle cx="4" cy="21" r="1.4" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  styles: {
    edge: { visible: true, color: palette.warn, width: 2, style: 'solid' },
    fill: '#ff98002e',
  },
});
