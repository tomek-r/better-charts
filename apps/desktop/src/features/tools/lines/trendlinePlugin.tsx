import type { SettingInputDefinition } from '../../chart/engine/settings/settingInputs';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { extendInputs } from '../geometry/lineSettingsSchemas';
import { createTwoPointLinePlugin } from './linePluginFactory';
import { LINE_ICON_FRAME, lineStyles } from './lineSettings';

/** The switch that shows the middle point, which moves the whole line when it is dragged. */
const MIDDLE_POINT_INPUT_ID = 'showMiddlePoint';
const MIDDLE_POINT_INPUT: SettingInputDefinition = {
  kind: 'bool',
  id: MIDDLE_POINT_INPUT_ID,
  title: 'Show Middle Point',
  defaultValue: false,
};

/**
 * The trend line: the shared blue two-pixel line between two time-and-price anchors, reaching past either
 * end when its own switches say so, with the middle point that moves the whole line and inline angled text
 * placed above the line. TradingView starts the middle point switched off.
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
  inputs: [...extendInputs(), MIDDLE_POINT_INPUT],
  styles: lineStyles(),
  ends: { left: 'input', right: 'input' },
  middlePointInputId: MIDDLE_POINT_INPUT_ID,
});
