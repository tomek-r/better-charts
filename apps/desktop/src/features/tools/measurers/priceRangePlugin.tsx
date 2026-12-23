import type { ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createRangePlugin } from './rangePluginFactory';

/**
 * The price range measurer: the two price borders of the range its anchors name, the vertical arrow that shows
 * how far the second price lies from the first, and the measures of that distance written beside it.
 */
export const priceRangePlugin: ChartToolPlugin<'priceRange'> = createRangePlugin({
  id: 'priceRange',
  label: 'Price range',
  axis: 'price',
  icon: {
    node: (
      <>
        <path d="M3 8h20" />
        <path d="M3 18h20" />
        <path d="M13 8v10" />
        <path d="M10.5 15.5 13 18 15.5 15.5" />
        <circle cx="7" cy="8" r="1.8" />
        <circle cx="19" cy="18" r="1.8" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});
