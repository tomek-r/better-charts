import type { ChartSelection, SavedChart } from '../chart-groups/chartGroups';
import type { OpenChart } from './openChart';
import { shownSelectionOf } from './shownSelection';

/** Whether `text` names something: a non-empty string, never the `null` the bridge forwards. */
function isFilled(text: string | undefined): boolean {
  return typeof text === 'string' && text.length > 0;
}

/** A selection naming both a symbol and an interval; a `null` forwarded from the bridge names neither. */
export function isValidChartSelection(selection: ChartSelection | undefined): selection is ChartSelection {
  return selection !== undefined && isFilled(selection.symbol) && isFilled(selection.timeframe);
}

/**
 * The saved chart `loaded` keeping every valid selection it holds, every one `stored` holds over it, and the
 * one the open chart `open` shows, so a save still in flight is never overwritten by an older load.
 */
export function mergeValidChartSelections(
  loaded: SavedChart,
  stored: SavedChart | undefined,
  open?: OpenChart,
): SavedChart {
  const selections = new Map<string, ChartSelection>();
  for (const source of [loaded, stored]) {
    if (source === undefined) {
      continue;
    }
    for (const [accountKey, selection] of source.selections) {
      if (isValidChartSelection(selection)) {
        selections.set(accountKey, selection);
      }
    }
  }
  if (open !== undefined) {
    const { accountKey, symbol, timeframe } = shownSelectionOf(open);
    if (accountKey !== undefined && symbol !== undefined && timeframe !== undefined) {
      const shown: ChartSelection = { symbol, timeframe };
      if (isValidChartSelection(shown)) {
        selections.set(accountKey, shown);
      }
    }
  }
  return { ...loaded, selections };
}
