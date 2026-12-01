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
        <path d="M9.5 15.5 23 12.5" />
        <path d="M9.5 9.5 23 6.5" />
        <path d="M9.5 21.5 23 18.5" />
        <path d="M9.5 9.5v12" />
        <path d="M4.7 19.8 9.5 9.5" />
        <path d="M6.8 15.5 9.5 21.5" />
        <circle cx="4" cy="21.5" r="1.8" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});
