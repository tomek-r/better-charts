import type { MouseEvent } from 'react';
import { useSavedBarsShown } from '../../bridge/bridgeSelectors';
import './saved-bars-cover.css';

/** Keeps the frame's context menu closed while saved bars are the only thing on the chart. */
function keepChartContextMenuClosed(event: MouseEvent<HTMLDivElement>): void {
  event.preventDefault();
  event.stopPropagation();
}

/**
 * Covers a chart that draws only saved bars: they are a picture, so no press, wheel or right click on them may
 * draw, drag or order anything until live data lands.
 */
export function SavedBarsCover() {
  const savedBarsShown = useSavedBarsShown();
  if (!savedBarsShown) {
    return null;
  }
  return (
    <div className="saved-bars-cover" onContextMenu={keepChartContextMenuClosed}>
      <div className="saved-bars-cover-label" role="status">
        Saved bars. Loading live data…
      </div>
    </div>
  );
}
