// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

/** The key the app keeps the one-click flag under. */
const STORAGE_KEY = 'better-charts.oneClickTrading.v1';

/** The module under test: loaded per case, so its module-level store starts on the storage seeded now. */
type OneClickTradingModule = typeof import('../src/features/execution/oneClickTrading');

/** Every stored value but an explicit boolean true: one-click trading must stay off for each of them. */
const OFF_STORED: readonly { name: string; raw: string | null }[] = [
  { name: 'nothing at all', raw: null },
  { name: 'an explicit false', raw: 'false' },
  { name: 'the JSON string "true"', raw: '"true"' },
  { name: 'the number 1', raw: '1' },
  { name: 'malformed JSON', raw: 'not-json' },
];

/** The two flags a toggle may set, with the text each one leaves under the app key. */
const TOGGLES: readonly { name: string; flag: boolean; stored: string }[] = [
  { name: 'on', flag: true, stored: 'true' },
  { name: 'off', flag: false, stored: 'false' },
];

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

afterEach(() => {
  cleanup();
});

/** The module on a freshly evaluated store, reading the storage as it stands right now. */
function loadOneClickTrading(): Promise<OneClickTradingModule> {
  return import('../src/features/execution/oneClickTrading');
}

test('one-click trading starts on when the storage holds an explicit boolean true', async () => {
  localStorage.setItem(STORAGE_KEY, 'true');
  const { getOneClickTrading } = await loadOneClickTrading();

  expect(getOneClickTrading()).toBe(true);
});

for (const stored of OFF_STORED) {
  test(`one-click trading starts off when the storage holds ${stored.name}`, async () => {
    if (stored.raw !== null) {
      localStorage.setItem(STORAGE_KEY, stored.raw);
    }
    const { getOneClickTrading } = await loadOneClickTrading();

    expect(getOneClickTrading()).toBe(false);
  });
}

for (const toggle of TOGGLES) {
  test(`turning one-click trading ${toggle.name} stores ${toggle.stored} under the app key`, async () => {
    const { getOneClickTrading, setOneClickTrading } = await loadOneClickTrading();
    setOneClickTrading(!toggle.flag);

    setOneClickTrading(toggle.flag);

    expect(getOneClickTrading()).toBe(toggle.flag);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(toggle.stored);
    expect(localStorage.getItem('')).toBeNull();
  });
}

test('the flag the app wrote is the one the next startup reads back', async () => {
  const firstRun = await loadOneClickTrading();
  firstRun.setOneClickTrading(true);

  vi.resetModules();
  const nextRun = await loadOneClickTrading();

  expect(nextRun.getOneClickTrading()).toBe(true);
});

test('the hook shows the stored flag and follows every change of the store', async () => {
  localStorage.setItem(STORAGE_KEY, 'true');
  const { setOneClickTrading, useOneClickTrading } = await loadOneClickTrading();
  const { result } = renderHook(() => useOneClickTrading());

  expect(result.current).toBe(true);

  act(() => {
    setOneClickTrading(false);
  });
  expect(result.current).toBe(false);

  act(() => {
    setOneClickTrading(true);
  });
  expect(result.current).toBe(true);
});
