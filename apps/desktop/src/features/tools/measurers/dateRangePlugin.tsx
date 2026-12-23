import type { ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createRangePlugin } from './rangePluginFactory';

/**
 * The date range measurer: the two date borders of the range its anchors name, the horizontal arrow that shows
 * how far the second instant lies from the first, and the bars and time it spans written beside it.
 */
export const dateRangePlugin: ChartToolPlugin<'dateRange'> = createRangePlugin({
  id: 'dateRange',
  label: 'Date range',
  axis: 'date',
  icon: {
    node: (
      <>
        <path d="M8 3v20" />
        <path d="M18 3v20" />
        <path d="M8 13h10" />
        <path d="M15.5 10.5 18 13 15.5 15.5" />
        <circle cx="8" cy="7" r="1.8" />
        <circle cx="18" cy="19" r="1.8" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});
