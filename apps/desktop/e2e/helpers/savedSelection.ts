import type { Page } from '@playwright/test';
import {
  lastChartSelectionKey,
  type LastChartSelection,
} from '../../src/features/bridge/lastChartSelection/lastChartSelection';
import { seedStoredValue } from './pageStorage';

/** The account the stub's bridge status, account snapshot and portfolio all report. */
export const STUB_ACCOUNT_KEY = '50123456@Broker-Demo';

/** Writes a raw value under the saved-selection key once, so a reload keeps what the app stored. */
export async function seedSavedSelection(page: Page, selections: Record<string, LastChartSelection>): Promise<void> {
  await seedStoredValue(page, lastChartSelectionKey, JSON.stringify(selections));
}
