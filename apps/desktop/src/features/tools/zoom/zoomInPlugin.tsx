import type { ChartToolPlugin } from '../chartToolPlugin';
import { ZoomInTool } from './zoomInTool';

/**
 * Frames the area the pointer clicks or drags out and zooms the chart into it. It places no drawing, so
 * the rail lists it beside its own buttons rather than among the tools that read as drawings.
 */
export const zoomInPlugin: ChartToolPlugin<'zoom-in'> = {
  id: 'zoom-in',
  label: 'Zoom in',
  // The magnifier the rail's zoom controls draw, boxed for a tool row rather than for a control button.
  icon: {
    node: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="M15.5 15.5L20 20" />
        <path d="M7.5 10.5h6M10.5 7.5v6" />
      </>
    ),
    strokeWidth: 1.2,
  },
  cursor: 'zoom-in',
  placesDrawings: false,
  claimsPresses: true,
  toolClass: ZoomInTool,
};
