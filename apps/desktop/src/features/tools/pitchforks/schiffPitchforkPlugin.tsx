import type { ChartToolPlugin } from '../chartToolPlugin';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createPitchforkPlugin } from './pitchforkPluginFactory';

/**
 * The Schiff pitchfork: A keeps its slot but half of its height towards B, so the median starts inside
 * the A–B leg instead of at A. The median still passes through the midpoint of B and C, which keeps the
 * fork aimed where it was while lifting it off A's low.
 */
export const schiffPitchforkPlugin: ChartToolPlugin<'schiffPitchfork'> = createPitchforkPlugin({
  id: 'schiffPitchfork',
  label: 'Schiff pitchfork',
  variant: 'schiff',
  icon: {
    node: (
      <>
        <path d="M5.5 16.5 23 9.5" />
        <path d="M9.5 10.5 23 5" />
        <path d="M9.5 21.5 23 16" />
        <path d="M9.5 10.5v11" />
        <path d="M4.7 19.8 9.5 10.5" />
        <circle cx="4" cy="21.5" r="1.8" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});
