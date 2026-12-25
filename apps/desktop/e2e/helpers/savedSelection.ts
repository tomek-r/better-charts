import type { Page } from '@playwright/test';
import {
  lastChartSelectionKey,
  type LastChartSelection,
} from '../../src/features/bridge/lastChartSelection/lastChartSelection';
import { readStoredJson, seedStoredValue } from './pageStorage';
import { storedChartGroups, type StubChartSelection } from './tauriStub';

/** The account the stub's bridge status, account snapshot and portfolio all report. */
export const STUB_ACCOUNT_KEY = '50123456@Broker-Demo';

/** Writes a raw value under the saved-selection key once, so a reload keeps what the app stored. */
export async function seedSavedSelection(page: Page, selections: Record<string, LastChartSelection>): Promise<void> {
  await seedStoredValue(page, lastChartSelectionKey, JSON.stringify(selections));
}

/** The window older versions stored for `accountKey`, as the import reads it, or nothing when storage holds none. */
function importedSelection(stored: unknown, accountKey: string): StubChartSelection | undefined {
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) {
    return undefined;
  }
  const entry = (stored as Record<string, unknown>)[accountKey];
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    return undefined;
  }
  const { symbol, timeframe } = entry as { symbol?: unknown; timeframe?: unknown };
  return typeof symbol === 'string' && typeof timeframe === 'string' ? { symbol, timeframe } : undefined;
}

/** The window the app would reopen for accountKey: the chart's own selection, else the one it still imports from older versions. */
export async function storedSelection(page: Page, accountKey: string): Promise<StubChartSelection | undefined> {
  const groups = await storedChartGroups(page);
  for (const group of groups) {
    for (const chart of group.charts) {
      const selection = chart.selections[accountKey];
      if (selection !== undefined) {
        return selection;
      }
    }
  }
  let stored: unknown;
  try {
    stored = await readStoredJson(page, lastChartSelectionKey);
  } catch {
    return undefined;
  }
  return importedSelection(stored, accountKey);
}
