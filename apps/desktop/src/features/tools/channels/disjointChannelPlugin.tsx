import type { ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createChannelPlugin } from './channelPluginFactory';

/**
 * The disjoint channel: the edge through its first two anchors and a second edge over the same span whose
 * price change mirrors it, anchored at the third anchor's price, the band between them filled. Its three
 * anchors are circles; the derived fourth corner is a square that widens the band by moving the third
 * anchor's price. Its Style tab offers TradingView's Prices switch, which writes each anchor's price beside
 * that anchor.
 */
export const disjointChannelPlugin: ChartToolPlugin<'disjointChannel'> = createChannelPlugin({
  id: 'disjointChannel',
  label: 'Disjoint channel',
  shape: 'mirrored',
  icon: {
    node: (
      <>
        <path d="M6 18.5 22.5 6.5" />
        <path d="M6 7.5 22.5 19.5" />
        <circle cx="4.5" cy="19.5" r="1.8" />
        <circle cx="4.5" cy="6.5" r="1.8" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  styles: {
    edge: { visible: true, color: '#089981', width: 2, style: 'solid' },
    fill: '#08998133',
  },
  anchorPrices: true,
});
