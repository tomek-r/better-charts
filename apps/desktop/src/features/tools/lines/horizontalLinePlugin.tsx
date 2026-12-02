import type { ChartToolPlugin } from '../chartToolPlugin';
import { createOrthogonalLinePlugin } from './linePluginFactory';
import { HORIZONTAL_TEXT_FONT_SIZE, LINE_ICON_FRAME } from './lineSettings';

/**
 * The horizontal line: one price anchor, a crisp full-width line at that price, its price tagged on the
 * price axis for as long as it is shown and its Price label switch is on, and an optional label written
 * along the line in TradingView's smaller, middle-aligned horizontal-line text.
 */
export const horizontalLinePlugin: ChartToolPlugin<'horizontalLine'> = createOrthogonalLinePlugin({
  id: 'horizontalLine',
  label: 'Horizontal line',
  shortcut: { code: 'KeyH', key: 'H' },
  icon: {
    node: (
      <>
        <path d="M3 13h8M15 13h8" />
        <circle cx="13" cy="13" r="2" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  textDefaults: { fontSize: HORIZONTAL_TEXT_FONT_SIZE, vAlign: 'middle' },
  shape: 'horizontal',
  anchorKind: 'price',
  priceAxisTag: true,
});
