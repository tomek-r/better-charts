import { settingInput, type SettingInputDefinition } from '../../chart/engine/settings/settingInputs';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { extendInputs } from '../geometry/lineSettingsSchemas';
import { createTwoPointLinePlugin } from '../lines/linePluginFactory';
import {
  LEFT_END_INPUT,
  LINE_END_CHOICES,
  LINE_ICON_FRAME,
  RIGHT_END_INPUT_ID,
  twoPointAnchorStyleInputs,
} from '../lines/lineSettings';
import { ARROW_RAIL_GROUP } from './arrowMarkerPlugin';

/**
 * The arrow: the trend line in every respect — its two Extend switches, its Stats options, its inline text, its
 * line style and its anchors — except that the drawing's right end is drawn as an arrowhead until its own Right
 * end choice says otherwise. It sits in the arrows' section of the shapes rail group, before the shapes.
 */

/** The arrow's Right end row, which starts at an arrowhead where the trend line's starts at a plain tip. */
const ARROW_RIGHT_END_INPUT = settingInput('enum', RIGHT_END_INPUT_ID, 'Right end', 'arrow', {
  options: LINE_END_CHOICES,
});

/** The Style options of the arrow: the trend line's own, with its right end starting as an arrowhead. */
function arrowStyleInputs(): readonly SettingInputDefinition[] {
  return [...twoPointAnchorStyleInputs(), LEFT_END_INPUT, ARROW_RIGHT_END_INPUT];
}

export const arrowLinePlugin: ChartToolPlugin<'arrowLine'> = createTwoPointLinePlugin({
  id: 'arrowLine',
  label: 'Arrow',
  icon: {
    node: (
      <>
        <path d="M6.5 19.5 19.5 6.5" />
        <path d="M13.2 6.5h6.3v6.3" />
        <circle cx="6.5" cy="19.5" r="2" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  railGroup: ARROW_RAIL_GROUP,
  inputs: extendInputs(),
  ends: { left: 'input', right: 'input' },
  styleInputs: arrowStyleInputs(),
  stats: {},
});
