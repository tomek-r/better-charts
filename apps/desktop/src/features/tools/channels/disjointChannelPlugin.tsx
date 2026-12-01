import type { ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createChannelPlugin } from './channelPluginFactory';

/**
 * The disjoint channel: the edge through its first two anchors and a second edge over the same span whose
 * price change mirrors it, anchored at the third anchor's price, the band between them filled. Its three
 * anchors are circles; the derived fourth corner is a square that widens the band by moving the third
 * anchor's price.
 */
export const disjointChannelPlugin: ChartToolPlugin<'disjointChannel'> = createChannelPlugin({
  id: 'disjointChannel',
  label: 'Disjoint channel',
  shape: 'mirrored',
  icon: {
    node: (
      <>
        <path d="M4 19.5 22 6.5" />
        <path d="M4 6.5 22 19.5" />
        <circle cx="4" cy="19.5" r="1.4" />
        <circle cx="4" cy="6.5" r="1.4" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  styles: {
    edge: { visible: true, color: '#089981', width: 2, style: 'solid' },
    fill: '#0899812e',
  },
});
