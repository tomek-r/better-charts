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
        <path d="M5.8 20.2 12.2 13.8" />
        <circle cx="4.5" cy="21.5" r="1.8" />
        <rect x="11.5" y="3.5" width="11.5" height="9.5" rx="1.8" />
        <path d="M14.5 6.8h5.5M14.5 9.8h3.5" />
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
