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
        <path d="M6 16 23 7.5" />
        <path d="M8 12 23 4.5" />
        <path d="M8 20 23 12.5" />
        <path d="M8 12v8" />
        <path d="M4 20 6 16" />
        <circle cx="4" cy="20" r="1.3" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});
