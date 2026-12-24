import { expect, test } from '@playwright/test';
import {
  createChartSelectionRecord,
  type SelectionStorage,
} from '../src/features/bridge/lastChartSelection/chartSelectionRecord';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';

const ACCOUNT_KEY = 'trader@broker-one';
const OTHER_ACCOUNT_KEY = 'trader@broker-two';
const PICKED_SYMBOL = 'EURUSD';
const OTHER_SYMBOL = 'GBPUSD';
const SAVED_WINDOW: LastChartSelection = { symbol: PICKED_SYMBOL, timeframe: 'H1' };

/** One storage per test, standing in for the window's own and readable back. */
function memorySelectionStorage() {
  const saved = new Map<string, LastChartSelection>();
  const storage: SelectionStorage = {
    load: (accountKey) => (accountKey === undefined ? undefined : saved.get(accountKey)),
    save: (accountKey, selection) => {
      saved.set(accountKey, selection);
    },
  };
  return { storage, saved };
}

test('two charts keep their own picks', () => {
  const { storage } = memorySelectionStorage();
  const firstChart = createChartSelectionRecord(storage);
  const secondChart = createChartSelectionRecord(storage);

  firstChart.recordUserPick(ACCOUNT_KEY, PICKED_SYMBOL);
  secondChart.recordUserPick(ACCOUNT_KEY, OTHER_SYMBOL);

  expect(firstChart.hasUserPicked(ACCOUNT_KEY, PICKED_SYMBOL)).toBe(true);
  expect(firstChart.hasUserPicked(ACCOUNT_KEY, OTHER_SYMBOL)).toBe(false);
  expect(secondChart.hasUserPicked(ACCOUNT_KEY, OTHER_SYMBOL)).toBe(true);
  expect(secondChart.hasUserPicked(ACCOUNT_KEY, PICKED_SYMBOL)).toBe(false);
});

test('a chart that made no pick vouches for nothing', () => {
  const chart = createChartSelectionRecord(memorySelectionStorage().storage);

  expect(chart.hasUserPicked(ACCOUNT_KEY, PICKED_SYMBOL)).toBe(false);
});

test('a pick of another symbol or another account does not vouch for the window shown', () => {
  const chart = createChartSelectionRecord(memorySelectionStorage().storage);
  chart.recordUserPick(ACCOUNT_KEY, PICKED_SYMBOL);

  expect(chart.hasUserPicked(ACCOUNT_KEY, OTHER_SYMBOL)).toBe(false);
  expect(chart.hasUserPicked(OTHER_ACCOUNT_KEY, PICKED_SYMBOL)).toBe(false);
  expect(chart.hasUserPicked(ACCOUNT_KEY, PICKED_SYMBOL)).toBe(true);
});

test('clearUserPick forgets the pick the session made', () => {
  const chart = createChartSelectionRecord(memorySelectionStorage().storage);
  chart.recordUserPick(ACCOUNT_KEY, PICKED_SYMBOL);

  chart.clearUserPick();

  expect(chart.hasUserPicked(ACCOUNT_KEY, PICKED_SYMBOL)).toBe(false);
});

test('the listeners of one record never hear another record pick', () => {
  const { storage } = memorySelectionStorage();
  const watchedChart = createChartSelectionRecord(storage);
  const otherChart = createChartSelectionRecord(storage);
  const heardPicks: string[] = [];
  watchedChart.subscribeToUserPicks(() => heardPicks.push('watched'));

  otherChart.recordUserPick(ACCOUNT_KEY, OTHER_SYMBOL);
  expect(heardPicks).toEqual([]);

  watchedChart.recordUserPick(ACCOUNT_KEY, PICKED_SYMBOL);
  expect(heardPicks).toEqual(['watched']);
});

test('a listener stops hearing picks once it unsubscribes', () => {
  const chart = createChartSelectionRecord(memorySelectionStorage().storage);
  const heardPicks: string[] = [];
  const unsubscribe = chart.subscribeToUserPicks(() => heardPicks.push('heard'));
  unsubscribe();

  chart.recordUserPick(ACCOUNT_KEY, PICKED_SYMBOL);

  expect(heardPicks).toEqual([]);
});

test('load and save go to the storage the record was given', () => {
  const { storage, saved } = memorySelectionStorage();
  const chart = createChartSelectionRecord(storage);

  chart.save(ACCOUNT_KEY, SAVED_WINDOW);

  expect(saved.get(ACCOUNT_KEY)).toEqual(SAVED_WINDOW);
  expect(createChartSelectionRecord(storage).load(ACCOUNT_KEY)).toEqual(SAVED_WINDOW);
});
