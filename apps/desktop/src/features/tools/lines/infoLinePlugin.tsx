import type { ChartToolPlugin } from '../chartToolPlugin';
import { extendInputs } from '../geometry/lineSettingsSchemas';
import { drawInfoLineCard, INFO_LINE_TOGGLE_INPUTS } from './infoLineCard';
import { createTwoPointLinePlugin } from './linePluginFactory';
import { LINE_ICON_FRAME, lineStyles } from './lineSettings';

/**
 * The info line: a segment between two time-and-price anchors, with the measured card of its price change,
 * its span and its angle floating beside it. Every row of the card has its own switch, and the line reaches
 * past either end the way the trend line does.
 */
export const infoLinePlugin: ChartToolPlugin<'infoLine'> = createTwoPointLinePlugin({
  id: 'infoLine',
  label: 'Info line',
  icon: {
    node: (
      <>
        <path d="M4 21.5 12.5 13" />
        <rect x="12" y="4.5" width="10" height="8" rx="1.5" />
        <path d="M14.5 7.5h5M14.5 9.5h3" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  withText: false,
  inputs: [...extendInputs(), ...INFO_LINE_TOGGLE_INPUTS],
  styles: lineStyles(),
  ends: { left: 'input', right: 'input' },
  decorate: drawInfoLineCard,
});
