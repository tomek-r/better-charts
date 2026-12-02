import type { ChartToolPlugin } from '../chartToolPlugin';
import { createOrthogonalLinePlugin } from './linePluginFactory';
import { HORIZONTAL_TEXT_FONT_SIZE, LINE_ICON_FRAME } from './lineSettings';

/**
 * The horizontal ray: one time-and-price anchor, a crisp line at its price running right from it to the
 * pane's edge, its price tagged on the price axis while it is shown and its Price label switch is on, and an
 * optional label along the line in TradingView's smaller ray text, which sits below the line.
 */
export const horizontalRayPlugin: ChartToolPlugin<'horizontalRay'> = createOrthogonalLinePlugin({
  id: 'horizontalRay',
  label: 'Horizontal ray',
  shortcut: { code: 'KeyJ', key: 'J' },
  icon: {
    node: (
      <>
        <path d="M7.5 13H23" />
        <circle cx="5.5" cy="13" r="2" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  textDefaults: { fontSize: HORIZONTAL_TEXT_FONT_SIZE, vAlign: 'bottom' },
  shape: 'horizontalRay',
  anchorKind: 'timePrice',
  priceAxisTag: true,
});
