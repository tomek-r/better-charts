import type { SelectionStorage } from '../bridge/lastChartSelection/chartSelectionRecord';
import { isSameChartSelection, type LastChartSelection } from '../bridge/lastChartSelection/lastChartSelection';
import type { SavedChart } from './chartGroups';
import type { ChartGroupsBackend } from './chartGroupsBackend';

/** A selection naming both a symbol and an interval; a `null` inherited from the bridge is not one. */
function isValidSelection(selection: LastChartSelection | undefined): selection is LastChartSelection {
  return (
    selection !== undefined &&
    typeof selection.symbol === 'string' &&
    selection.symbol.length > 0 &&
    typeof selection.timeframe === 'string' &&
    selection.timeframe.length > 0
  );
}

interface SavedChartSelectionsOptions {
  readonly backend: ChartGroupsBackend;
  readonly chart: SavedChart;
  /** Older versions' browser storage, consulted only for accounts this chart holds none for. */
  readonly imported?: SelectionStorage | undefined;
  readonly onSaveFailed: (error: unknown) => void;
}

interface SelectionState {
  /** What a load answers for this account. */
  readonly held: LastChartSelection;
  /** The window the backend holds, the chart's own at start; saving that same window sends nothing. */
  readonly persisted: LastChartSelection | undefined;
  /** The window waiting in the send queue, absent once its send answered. */
  readonly pending: LastChartSelection | undefined;
}

interface PendingSend {
  readonly accountKey: string;
  readonly selection: LastChartSelection;
}

/**
 * One chart's saved selections: the chart's own windows first, then the older browser storage's for
 * accounts it holds none for. A save is kept at once, so the chart reads its own choice synchronously;
 * sends run one after another, so the last window chosen is the one the backend keeps.
 */
export function createSavedChartSelections({
  backend,
  chart,
  imported,
  onSaveFailed,
}: SavedChartSelectionsOptions): SelectionStorage {
  const selections = new Map<string, SelectionState>();
  for (const [accountKey, selection] of chart.selections) {
    if (isValidSelection(selection)) {
      selections.set(accountKey, { held: selection, persisted: selection, pending: undefined });
    }
  }
  const pendingSends: PendingSend[] = [];
  let processing: Promise<void> | undefined;

  /** An accepted window is persisted; its queue slot frees unless a newer window took it. */
  const recordSaved = (accountKey: string, selection: LastChartSelection): void => {
    const current = selections.get(accountKey);
    if (current === undefined) {
      return;
    }
    const pending = isSameChartSelection(current.pending, selection) ? undefined : current.pending;
    selections.set(accountKey, { ...current, persisted: selection, pending });
  };

  /** A refused window leaves the queue, so saving it again sends it again. */
  const recordRefused = (accountKey: string, selection: LastChartSelection): void => {
    const current = selections.get(accountKey);
    if (current !== undefined && isSameChartSelection(current.pending, selection)) {
      selections.set(accountKey, { ...current, pending: undefined });
    }
  };

  const sendOne = async ({ accountKey, selection }: PendingSend): Promise<void> => {
    try {
      await backend.saveSelection({ chartId: chart.chartId, accountKey }, selection);
      recordSaved(accountKey, selection);
    } catch (error: unknown) {
      recordRefused(accountKey, selection);
      onSaveFailed(error);
    }
  };

  const processPendingSends = async (): Promise<void> => {
    try {
      for (let next = pendingSends.shift(); next !== undefined; next = pendingSends.shift()) {
        await sendOne(next);
      }
    } finally {
      processing = undefined;
    }
  };

  const save = (accountKey: string, selection: LastChartSelection): void => {
    if (!isValidSelection(selection)) {
      return;
    }
    const current = selections.get(accountKey);
    const alreadyHeld = isSameChartSelection(current?.held, selection);
    const alreadySent =
      isSameChartSelection(current?.persisted, selection) || isSameChartSelection(current?.pending, selection);
    if (alreadyHeld && alreadySent) {
      return;
    }
    selections.set(accountKey, { held: selection, persisted: current?.persisted, pending: selection });
    pendingSends.push({ accountKey, selection });
    if (processing === undefined) {
      processing = processPendingSends();
    }
  };

  const load = (accountKey: string | undefined): LastChartSelection | undefined => {
    const own = accountKey === undefined ? undefined : selections.get(accountKey)?.held;
    return isValidSelection(own) ? own : imported?.load(accountKey);
  };

  return { load, save };
}
