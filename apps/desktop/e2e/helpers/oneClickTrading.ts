import type { Page } from '@playwright/test';
import { seedStoredValue } from './pageStorage';

/** The page storage key the app-wide one-click trading switch is kept under. */
export const ONE_CLICK_TRADING_KEY = 'better-charts.oneClickTrading.v1';

/** Turns one-click trading on before the app loads, so closes dispatch without a confirmation dialog. */
export async function seedOneClickTradingOn(page: Page): Promise<void> {
  await seedStoredValue(page, ONE_CLICK_TRADING_KEY, 'true');
}
