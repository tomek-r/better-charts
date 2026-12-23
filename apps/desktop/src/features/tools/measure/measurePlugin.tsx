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
        <path d="M4.4 16.4L16.4 4.4L19.6 7.6L7.6 19.6z" />
        <path d="M6.5 14.3l1.8 1.8M9.5 11.3l1.8 1.8M12.5 8.3l1.8 1.8" />
      </>
    ),
    strokeWidth: 1.2,
  },
  cursor: 'crosshair',
  placesDrawings: false,
  claimsPresses: true,
  startsOnShiftPress: true,
  toolClass: MeasureTool,
};
