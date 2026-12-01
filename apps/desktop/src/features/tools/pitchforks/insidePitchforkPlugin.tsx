import type { ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createPitchforkPlugin } from './pitchforkPluginFactory';

/**
 * The inside pitchfork: the median starts on the B–C midpoint and heads from the A–B midpoint towards C,
 * so the fork reads the turn inside the three points rather than the swing from A. It draws all three
 * construction segments, which is what makes the inside shape legible on the pane.
 */
export const insidePitchforkPlugin: ChartToolPlugin<'insidePitchfork'> = createPitchforkPlugin({
  id: 'insidePitchfork',
  label: 'Inside pitchfork',
  variant: 'inside',
  icon: {
    node: (
      <>
        <path d="M8 15 23 11" />
        <path d="M8 9 23 5" />
        <path d="M8 21 23 17" />
        <path d="M8 9v12" />
        <path d="M4 21 8 9" />
        <path d="M6 15 8 21" />
        <circle cx="4" cy="21" r="1.3" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});
