// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { useWatchlistAccount, type WatchlistAccount } from '../src/features/watchlist/useWatchlistAccount';
import type { AccountSnapshot } from '../src/shared/bridge/types';
import { bridgeSessionWrapperOf, createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { TRADED_ACCOUNT } from './helpers/tradedAccount';

/** The storage key the account the watchlist showed last is kept under. */
const REMEMBERED_ACCOUNT_KEY = 'better-charts.watchlist-account';

/** A second account on another login, which a switch lands on. */
const OTHER_ACCOUNT: AccountSnapshot = { ...TRADED_ACCOUNT, accountLogin: '50999999' };

/** The demo account as the hook answers it, keyed the way its watchlists are scoped. */
const DEMO: WatchlistAccount = { accountKey: '50123456@Broker-Demo', login: '50123456', server: 'Broker-Demo' };

/** The second account as the hook answers it. */
const OTHER: WatchlistAccount = { accountKey: '50999999@Broker-Demo', login: '50999999', server: 'Broker-Demo' };

/** Stored text that names no account, every one of which the hook reads as none. */
const UNREADABLE_STORED_ACCOUNTS = [
  '{"login":"50123456"}',
  '["50123456","Broker-Demo"]',
  '50123456@Broker-Demo',
  '{"login":"","server":"Broker-Demo"}',
];

/** The account the hook remembered, read back from the store. */
function rememberedAccount(): unknown {
  return JSON.parse(localStorage.getItem(REMEMBERED_ACCOUNT_KEY) ?? 'null');
}

/** Renders the hook over a fresh session holding the traded account, so a test can switch it later. */
function renderTradedAccount() {
  const session = createIsolatedBridgeSession();
  session.stores.account.setField('account', TRADED_ACCOUNT);
  return { session, ...renderHook(useWatchlistAccount, { wrapper: bridgeSessionWrapperOf(session) }) };
}

afterEach(() => {
  cleanup();
  localStorage.removeItem(REMEMBERED_ACCOUNT_KEY);
});

test('the connected account is the watchlist account and is remembered', () => {
  const { result } = renderTradedAccount();

  expect(result.current).toEqual(DEMO);
  expect(rememberedAccount()).toEqual({ login: '50123456', server: 'Broker-Demo' });
});

test('the account remembered earlier answers while no account is connected', () => {
  const { unmount } = renderTradedAccount();
  unmount();

  const later = createIsolatedBridgeSession();
  const { result } = renderHook(useWatchlistAccount, { wrapper: bridgeSessionWrapperOf(later) });

  expect(result.current).toEqual(DEMO);
});

test('no connected account and nothing remembered answers none', () => {
  const session = createIsolatedBridgeSession();

  const { result } = renderHook(useWatchlistAccount, { wrapper: bridgeSessionWrapperOf(session) });

  expect(result.current).toBeUndefined();
});

for (const stored of UNREADABLE_STORED_ACCOUNTS) {
  test(`a remembered account stored as ${stored} answers none`, () => {
    localStorage.setItem(REMEMBERED_ACCOUNT_KEY, stored);

    const { result } = renderHook(useWatchlistAccount, {
      wrapper: bridgeSessionWrapperOf(createIsolatedBridgeSession()),
    });

    expect(result.current).toBeUndefined();
  });
}

test('switching the account answers the new one and remembers it for the session after', () => {
  const { session, result } = renderTradedAccount();
  expect(result.current).toEqual(DEMO);

  act(() => {
    session.stores.account.setField('account', OTHER_ACCOUNT);
  });

  expect(result.current).toEqual(OTHER);
  expect(rememberedAccount()).toEqual({ login: '50999999', server: 'Broker-Demo' });

  act(() => {
    session.stores.account.setField('account', undefined);
  });

  expect(result.current).toEqual(OTHER);
});
