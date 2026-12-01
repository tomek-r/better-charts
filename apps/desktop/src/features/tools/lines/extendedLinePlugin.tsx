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
        <path d="M3.5 22.5 11.6 14.4M14.4 11.6 22.5 3.5" />
        <circle cx="13" cy="13" r="2" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  ends: { left: true, right: true },
});
