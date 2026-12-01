import type { ChartToolPlugin } from '../chartToolPlugin';
import { createOrthogonalLinePlugin } from './linePluginFactory';
import { LINE_ICON_FRAME } from './lineSettings';

/**
 * The horizontal line: one price anchor, a crisp full-width line at that price, its price tagged on the
 * price axis for as long as it is shown, and an optional label written along the line.
 */
export const horizontalLinePlugin: ChartToolPlugin<'horizontalLine'> = createOrthogonalLinePlugin({
  id: 'horizontalLine',
  label: 'Horizontal line',
  shortcut: { code: 'KeyH', key: 'H' },
  icon: {
    node: (
      <>
        <path d="M4 13h18" />
        <circle cx="13" cy="13" r="1.6" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  shape: 'horizontal',
  anchorKind: 'price',
  priceAxisTag: true,
});
