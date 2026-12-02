import type { ChartToolPlugin } from '../chartToolPlugin';
import { extendInputs } from '../geometry/lineSettingsSchemas';
import { createTwoPointLinePlugin } from './linePluginFactory';
import { LINE_ICON_FRAME, lineStyles } from './lineSettings';

/**
 * The ray: TradingView's trend line with Extend Right on, reaching from its first anchor through its second
 * to the pane's edge whichever side it was drawn on. Both switches are then the drawing's own to change, so
 * Extend Left adds the reach back past the first anchor. Inline angled text reads along it the way the trend
 * line's does.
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
  inputs: extendInputs(false, true),
  styles: lineStyles(),
  ends: { left: 'input', right: 'input' },
  stats: true,
});
