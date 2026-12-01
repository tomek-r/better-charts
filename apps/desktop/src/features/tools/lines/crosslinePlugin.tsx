import type { ChartToolPlugin } from '../chartToolPlugin';
import { createOrthogonalLinePlugin } from './linePluginFactory';
import { LINE_ICON_FRAME, lineStyles } from './lineSettings';

/**
 * The crossline: one time-and-price anchor, a crisp full-width line and a crisp full-height line crossing
 * where it was placed. It carries no text: the two lines are what the drawing is.
 */
export const crosslinePlugin: ChartToolPlugin<'crossline'> = createOrthogonalLinePlugin({
  id: 'crossline',
  label: 'Crossline',
  shortcut: { code: 'KeyC', key: 'C' },
  icon: {
    node: (
      <>
        <path d="M4 13h18M13 4v18" />
        <circle cx="13" cy="13" r="1.6" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  withText: false,
  inputs: [],
  styles: lineStyles(),
  shape: 'cross',
  anchorKind: 'timePrice',
});
