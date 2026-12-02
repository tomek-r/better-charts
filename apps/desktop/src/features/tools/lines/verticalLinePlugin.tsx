import type { ChartToolPlugin } from '../chartToolPlugin';
import { createOrthogonalLinePlugin } from './linePluginFactory';
import { LINE_ICON_FRAME } from './lineSettings';

/**
 * The vertical line: one time anchor, a crisp full-height line at that instant and an optional label, which
 * is written along the line the way the chart tilts the text of its other vertical drawings. Its time is
 * tagged on the time axis in the line's colour, for as long as the drawing is shown and its Time label
 * switch is on.
 */
export const verticalLinePlugin: ChartToolPlugin<'verticalLine'> = createOrthogonalLinePlugin({
  id: 'verticalLine',
  label: 'Vertical line',
  shortcut: { code: 'KeyV', key: 'V' },
  icon: {
    node: (
      <>
        <path d="M13 3v8M13 15v8" />
        <circle cx="13" cy="13" r="2" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  shape: 'vertical',
  anchorKind: 'time',
  timeAxisTag: true,
});
