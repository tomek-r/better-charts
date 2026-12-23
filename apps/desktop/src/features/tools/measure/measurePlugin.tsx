import type { ChartToolPlugin } from '../chartToolPlugin';
import { MeasureTool } from './measureTool';

/**
 * Places a temporary measurement between two corners and paints its prices, dates, bars and volume until a
 * press, a cancel, another timeframe or a reset clears it. It places no drawing, so the rail lists it beside
 * its own buttons rather than among the tools that read as drawings.
 */
export const measurePlugin: ChartToolPlugin<'measure'> = {
  id: 'measure',
  label: 'Measure',
  // The ruler the rail's Measure button draws, boxed for a tool row rather than for a control button.
  icon: {
    node: (
      <>
        <path d="M2.5 16.5L16.5 2.5L23.5 9.5L9.5 23.5z" />
        <path d="M6 13l3.5 3.5M9.5 9.5l2 2M13 6l3.5 3.5" />
      </>
    ),
    viewBox: '0 0 26 26',
    strokeWidth: 1.2,
  },
  cursor: 'crosshair',
  placesDrawings: false,
  claimsPresses: true,
  startsOnShiftPress: true,
  toolClass: MeasureTool,
};
