import type { ChartToolPlugin } from '../chartToolPlugin';
import { createTwoPointLinePlugin } from './linePluginFactory';
import { LINE_ICON_FRAME, lineStyles } from './lineSettings';

/**
 * The ray: a line from its first anchor through its second and on to the pane's edge, whichever side it was
 * drawn on, so only Extend Left is a choice: it adds the reach back past the first anchor. Inline angled
 * text reads along it the way the trend line's does.
 */
export const rayPlugin: ChartToolPlugin<'ray'> = createTwoPointLinePlugin({
  id: 'ray',
  label: 'Ray',
  icon: {
    node: (
      <>
        <path d="M6.9 19.1 22 4" />
        <circle cx="5.5" cy="20.5" r="2" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  withText: true,
  inputs: [{ kind: 'bool', id: 'extendLeft', title: 'Extend Left', defaultValue: false }],
  styles: lineStyles(),
  ends: { left: 'input', right: true },
  throughSecond: true,
});
