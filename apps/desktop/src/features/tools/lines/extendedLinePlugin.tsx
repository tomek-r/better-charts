import type { ChartToolPlugin } from '../chartToolPlugin';
import { createTwoPointLinePlugin } from './linePluginFactory';
import { LINE_ICON_FRAME } from './lineSettings';

/**
 * The extended line: the trend line's segment reaching past both of its anchors to the pane's edges, with
 * no Extend switch to turn and the same inline angled text.
 */
export const extendedLinePlugin: ChartToolPlugin<'extendedLine'> = createTwoPointLinePlugin({
  id: 'extendedLine',
  label: 'Extended line',
  icon: {
    node: (
      <>
        <path d="M4 22 22 4" />
        <circle cx="13" cy="13" r="1.6" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  ends: { left: true, right: true },
});
