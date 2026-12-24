import type { SelectionStorage } from '../bridge/lastChartSelection/chartSelectionRecord';
import { isSameChartSelection, type LastChartSelection } from '../bridge/lastChartSelection/lastChartSelection';
import type { SavedChart } from './chartGroups';
import type { ChartGroupsBackend } from './chartGroupsBackend';

/** What one chart's saved selections need: the backend, the chart's own selections and the import. */
interface SavedChartSelectionsOptions {
  readonly backend: ChartGroupsBackend;
  readonly chart: SavedChart;
  /** Older versions' browser storage, whose windows fill accounts the chart holds none for. */
  readonly imported?: SelectionStorage | undefined;
  readonly onSaveFailed: (error: unknown) => void;
}

/** One account's window as this chart holds it and what the backend has answered about it. */
interface SelectionState {
  /** What the chart holds for the account: what a load answers before the backend does. */
  readonly held: LastChartSelection;
  /** The window the backend last accepted, which a save of that same window leaves unsent. */
  readonly persisted: LastChartSelection | undefined;
  /** The window waiting in the chart's send queue, absent once its send answered. */
  readonly pending: LastChartSelection | undefined;
}

/** One window waiting for its turn to reach the backend. */
interface PendingSend {
  readonly accountKey: string;
  readonly selection: LastChartSelection;
}

/**
 * One chart's saved selections: the chart's own windows first, then the older browser storage's for
 * accounts it holds none for. A save is kept at once, so the chart reads its own choice synchronously,
 * and its sends run one after another, so the last window chosen is the one the backend keeps.
 */
export function createSavedChartSelections({
  backend,
  chart,
  imported,
  onSaveFailed,
}: SavedChartSelectionsOptions): SelectionStorage {
  const selections = new Map<string, SelectionState>();
  for (const [accountKey, selection] of chart.selections) {
    selections.set(accountKey, { held: selection, persisted: selection, pending: undefined });
  }
  const pendingSends: PendingSend[] = [];
  let processing: Promise<void> | undefined;

  /** Records a send's answer: the backend now holds that window, unless a newer one is queued. */
  const recordSaved = (accountKey: string, selection: LastChartSelection): void => {
    const current = selections.get(accountKey);
    if (current === undefined) {
      return;
    }
    if (isSameChartSelection(current.pending, selection)) {
      selections.set(accountKey, { held: current.held, persisted: selection, pending: undefined });
      return;
    }
    selections.set(accountKey, { ...current, persisted: selection });
  };

  /** Drops the failed window from the queue, so saving it again sends it again. */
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

  const send = (accountKey: string, selection: LastChartSelection): void => {
    pendingSends.push({ accountKey, selection });
    if (processing === undefined) {
      processing = processPendingSends();
    }
  };

  const save = (accountKey: string, selection: LastChartSelection): void => {
    const current = selections.get(accountKey);
    const held = isSameChartSelection(current?.held, selection);
    const known =
      isSameChartSelection(current?.persisted, selection) || isSameChartSelection(current?.pending, selection);
    if (held && known) {
      return;
    }
    selections.set(accountKey, { held: selection, persisted: current?.persisted, pending: selection });
    send(accountKey, selection);
  };

  const load = (accountKey: string | undefined): LastChartSelection | undefined => {
    const own = accountKey === undefined ? undefined : selections.get(accountKey)?.held;
    return own ?? imported?.load(accountKey);
  };

  return { load, save };
}
