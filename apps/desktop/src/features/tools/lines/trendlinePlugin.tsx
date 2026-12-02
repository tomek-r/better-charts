import type { ChartToolPlugin } from '../chartToolPlugin';
import { extendInputs } from '../geometry/lineSettingsSchemas';
import { createTwoPointLinePlugin } from './linePluginFactory';
import { LINE_ICON_FRAME, lineStyles } from './lineSettings';

/**
 * The trend line: the shared blue two-pixel line between two time-and-price anchors, reaching past either
 * end when its own switches say so, with inline angled text placed above it. Its Style options give it the
 * middle point that moves the whole line, each anchor's price beside it and an arrowhead on either end,
 * all of which TradingView starts switched off, the ends plain.
 */
export const trendlinePlugin: ChartToolPlugin<'trendline'> = createTwoPointLinePlugin({
  id: 'trendline',
  label: 'Trendline',
  shortcut: { code: 'KeyT', key: 'T' },
  icon: {
    node: (
      <>
        <path d="M6.9 19.1 19.1 6.9" />
        <circle cx="5.5" cy="20.5" r="2" />
        <circle cx="20.5" cy="5.5" r="2" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  withText: true,
  inputs: extendInputs(),
  styles: lineStyles(),
  ends: { left: 'input', right: 'input' },
  stats: true,
});
