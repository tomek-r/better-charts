import { palette } from '../../../shared/theme/palette';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createChannelPlugin } from './channelPluginFactory';

/**
 * The flat top/bottom: a sloped edge between its first two anchors and a flat edge over the same span at
 * the third anchor's price, the band between them filled. Its four corners are the handles; the two on the
 * flat edge move its price, so the band widens or narrows without any end-cap strokes. Its Style tab offers
 * TradingView's Prices switch, which writes each anchor's price beside that anchor.
 */
export const flatTopBottomPlugin: ChartToolPlugin<'flatTopBottom'> = createChannelPlugin({
  id: 'flatTopBottom',
  label: 'Flat top/bottom',
  shape: 'flat',
  icon: {
    node: (
      <>
        <path d="M6.8 6.5H22.5" />
        <path d="M6.6 19.8 22.5 13" />
        <circle cx="5" cy="6.5" r="1.8" />
        <circle cx="5" cy="20.5" r="1.8" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  styles: {
    edge: { visible: true, color: palette.warn, width: 2, style: 'solid' },
    fill: '#ff980033',
  },
  anchorPrices: true,
});
