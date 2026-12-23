import type { ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createRangePlugin } from './rangePluginFactory';

/**
 * The date and price range measurer: the box its anchors span, both the vertical price arrow and the horizontal
 * date arrow inside it, and every measure of that box written beside it.
 */
export const dateAndPriceRangePlugin: ChartToolPlugin<'dateAndPriceRange'> = createRangePlugin({
  id: 'dateAndPriceRange',
  label: 'Date and price range',
  axis: 'both',
  icon: {
    node: (
      <>
        <path d="M5 5h16v16H5z" />
        <path d="M13 5v16" />
        <path d="M10.5 18.5 13 21 15.5 18.5" />
        <path d="M5 13h16" />
        <path d="M18.5 10.5 21 13 18.5 15.5" />
        <circle cx="5" cy="5" r="1.8" />
        <circle cx="21" cy="21" r="1.8" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});
