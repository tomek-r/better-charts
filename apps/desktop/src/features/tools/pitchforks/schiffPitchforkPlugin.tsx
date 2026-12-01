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
        <path d="M8 16 23 8.5" />
        <path d="M8 12 23 4.5" />
        <path d="M8 20 23 12.5" />
        <path d="M8 12v8" />
        <path d="M4 20 8 12" />
        <circle cx="4" cy="20" r="1.3" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});
