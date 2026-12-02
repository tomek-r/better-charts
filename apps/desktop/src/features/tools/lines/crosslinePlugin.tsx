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
        <path d="M3 13h8M15 13h8M13 3v8M13 15v8" />
        <circle cx="13" cy="13" r="2" />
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
