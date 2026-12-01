import type { ChartToolPlugin } from '../chartToolPlugin';
import { createOrthogonalLinePlugin } from './linePluginFactory';
import { LINE_ICON_FRAME } from './lineSettings';

/**
 * The horizontal ray: one time-and-price anchor, a crisp line at its price running right from it to the
 * pane's edge, its price tagged on the price axis while it is shown, and an optional label along the line.
 */
export const horizontalRayPlugin: ChartToolPlugin<'horizontalRay'> = createOrthogonalLinePlugin({
  id: 'horizontalRay',
  label: 'Horizontal ray',
  shortcut: { code: 'KeyJ', key: 'J' },
  icon: {
    node: (
      <>
        <path d="M5 13h16" />
        <circle cx="5" cy="13" r="1.6" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  shape: 'horizontalRay',
  anchorKind: 'timePrice',
  priceAxisTag: true,
});
