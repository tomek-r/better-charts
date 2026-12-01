import type { ChartToolPlugin } from '../chartToolPlugin';
import { createOrthogonalLinePlugin } from './linePluginFactory';
import { LINE_ICON_FRAME } from './lineSettings';

/**
 * The vertical line: one time anchor, a crisp full-height line at that instant and an optional label, which
 * is written along the line the way the chart tilts the text of its other vertical drawings.
 */
export const verticalLinePlugin: ChartToolPlugin<'verticalLine'> = createOrthogonalLinePlugin({
  id: 'verticalLine',
  label: 'Vertical line',
  shortcut: { code: 'KeyV', key: 'V' },
  icon: {
    node: (
      <>
        <path d="M13 4v18" />
        <circle cx="13" cy="13" r="1.6" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  shape: 'vertical',
  anchorKind: 'time',
});
