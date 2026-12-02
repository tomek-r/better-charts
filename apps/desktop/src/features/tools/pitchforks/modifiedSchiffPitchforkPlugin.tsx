import type { ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createPitchforkPlugin } from './pitchforkPluginFactory';

/**
 * The modified Schiff pitchfork: the median starts halfway from A to B in both time and price, so it is
 * neither pinned to A's slot like the Schiff fork nor to A itself. It still passes through the midpoint of
 * B and C, which is what every variant shares.
 */
export const modifiedSchiffPitchforkPlugin: ChartToolPlugin<'modifiedSchiffPitchfork'> = createPitchforkPlugin({
  id: 'modifiedSchiffPitchfork',
  label: 'Modified Schiff pitchfork',
  variant: 'modifiedSchiff',
  icon: {
    node: (
      <>
        <path d="M6.8 16 23 9.5" />
        <path d="M9.5 10.5 23 4" />
        <path d="M9.5 21.5 23 15" />
        <path d="M9.5 10.5v11M4.7 19.8 9.5 10.5" />
        <circle cx="4" cy="21.5" r="1.8" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});
