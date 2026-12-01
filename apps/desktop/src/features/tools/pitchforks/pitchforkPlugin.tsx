import type { ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createPitchforkPlugin } from './pitchforkPluginFactory';

/**
 * The original pitchfork: the median runs from A through the midpoint of B and C, and a tine parallel to
 * it sits either side at 0.5, 1, 1.5 and 2 times the way from that midpoint towards B. The segment B–C is
 * the only construction line it draws, so the first two clicks set the fork's width and slope and the
 * third tilts it.
 */
export const pitchforkPlugin: ChartToolPlugin<'pitchfork'> = createPitchforkPlugin({
  id: 'pitchfork',
  label: 'Pitchfork',
  variant: 'original',
  icon: {
    node: (
      <>
        <path d="M4 18 23 8.5" />
        <path d="M8 12 23 4.5" />
        <path d="M8 20 23 12.5" />
        <path d="M8 12v8" />
        <circle cx="4" cy="18" r="1.3" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});
