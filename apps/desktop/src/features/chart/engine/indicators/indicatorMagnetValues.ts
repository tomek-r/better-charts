import { PRICE_PANE, type DrawingPaneId } from '../drawings/drawingPaneStore';
import { legendValueOf, type IndicatorLegendValue } from './indicatorLayerState';
import type { OwnPane } from './indicatorPanes';
import type { IndicatorPlotSeries } from './indicatorPlotStyles';

/** What the magnet reads of one shown indicator: its plots, the pane they sit in and what its frame hides. */
export interface MagnetIndicator {
  readonly hidden: boolean;
  readonly plotVisible: readonly boolean[];
  readonly ownPane: OwnPane | null;
  readonly series: readonly IndicatorPlotSeries[];
}

/**
 * The values the magnet reads off one shown indicator: the value of every plot switched on and drawn, in plot
 * order; a plot switched off and a plot without a value at the bar offer none.
 */
export function visiblePlotValues(
  plotVisible: readonly boolean[],
  legendValues: readonly IndicatorLegendValue[],
): number[] {
  const values: number[] = [];
  for (const [plotIndex, legendValue] of legendValues.entries()) {
    if (plotVisible[plotIndex] && legendValue.value !== null) {
      values.push(legendValue.value);
    }
  }
  return values;
}

/** The indicators shown on `paneId`: those on the price pane, or the one whose own pane that id names. */
function indicatorsShownOn(
  shownById: ReadonlyMap<string, MagnetIndicator>,
  paneId: DrawingPaneId,
): readonly (readonly [string, MagnetIndicator])[] {
  if (paneId === PRICE_PANE) {
    return [...shownById].filter(([, shown]) => shown.ownPane === null);
  }
  const shown = shownById.get(paneId);
  return shown !== undefined && shown.ownPane !== null ? [[paneId, shown]] : [];
}

/** The values the plots of `shown` offer the magnet at `logicalIndex`; a hidden indicator offers none. */
function offeredPlotValues(shown: MagnetIndicator, logicalIndex: number): number[] {
  if (shown.hidden) {
    return [];
  }
  const legendValues = shown.series.map((series) => legendValueOf(series, logicalIndex));
  return visiblePlotValues(shown.plotVisible, legendValues);
}

/**
 * The values the visible plots of the indicators shown on `paneId` offer the magnet at the bar with
 * `logicalIndex`: every shown price-pane indicator for the price pane, and the one indicator whose own pane
 * that id names otherwise.
 */
export function visiblePlotValuesOn(
  shownById: ReadonlyMap<string, MagnetIndicator>,
  paneId: DrawingPaneId,
  logicalIndex: number,
): number[] {
  return indicatorsShownOn(shownById, paneId).flatMap(([, shown]) => offeredPlotValues(shown, logicalIndex));
}
