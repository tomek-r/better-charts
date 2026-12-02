import type { ChartToolPlugin } from '../chartToolPlugin';
import { extendInputs } from '../geometry/lineSettingsSchemas';
import { createTwoPointLinePlugin } from './linePluginFactory';
import { LINE_ICON_FRAME } from './lineSettings';

/**
 * The extended line: TradingView's trend line with both of its Extend switches on, so the line reaches past
 * both anchors to the pane's edges, and the same inline angled text above the line.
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
  inputs: extendInputs(true, true),
  ends: { left: 'input', right: 'input' },
  stats: true,
});
