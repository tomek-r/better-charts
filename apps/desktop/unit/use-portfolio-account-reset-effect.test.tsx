// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { AccountSnapshot, PortfolioSnapshot } from '../src/shared/bridge/types';
import { mountPortfolioResetRig, relayOf } from './helpers/portfolioResetRig';
import { accountOf, portfolioOf } from './helpers/tradingData';

const ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-A',
  currencyDigits: undefined,
});

const OTHER_BROKER: AccountSnapshot = { ...ACCOUNT, brokerServer: 'Broker-B' };
const OTHER_LOGIN: AccountSnapshot = { ...ACCOUNT, accountLogin: '77777777' };
const OTHER_CURRENCY: AccountSnapshot = { ...ACCOUNT, currency: 'EUR' };
const STALE_LOGIN = '99999999';

function accountWithout(field: 'accountLogin' | 'brokerServer'): AccountSnapshot {
  const account = { ...ACCOUNT };
  Reflect.deleteProperty(account, field);
  return account;
}

const MISSING_LOGIN = accountWithout('accountLogin');
const MISSING_BROKER = accountWithout('brokerServer');

function portfolioFor(accountLogin: string): PortfolioSnapshot {
  return portfolioOf({ accountLogin, brokerServer: ACCOUNT.brokerServer });
}

afterEach(cleanup);

test('a first account keeps a portfolio whose login matches it', () => {
  const portfolio = portfolioFor(ACCOUNT.accountLogin);
  const rig = mountPortfolioResetRig(ACCOUNT, portfolio);

  expect(rig.portfolio()).toStrictEqual(portfolio);
});

test('a first account clears a portfolio whose login differs from it', () => {
  const rig = mountPortfolioResetRig(ACCOUNT, portfolioFor(STALE_LOGIN));

  expect(rig.portfolio()).toBeUndefined();
});

test('a same-account rerun for a currency change keeps the matching portfolio', () => {
  const portfolio = portfolioFor(ACCOUNT.accountLogin);
  const rig = mountPortfolioResetRig(ACCOUNT, portfolio);
  rig.rerender(OTHER_CURRENCY);

  expect(rig.portfolio()).toStrictEqual(portfolio);
});

test('switching to another broker with the same login clears its portfolio', () => {
  const rig = mountPortfolioResetRig(ACCOUNT, portfolioFor(ACCOUNT.accountLogin));
  rig.rerender(OTHER_BROKER);

  expect(rig.portfolio()).toBeUndefined();
});

test('switching to another login on the same broker clears a portfolio labelled with the new login', () => {
  const rig = mountPortfolioResetRig(ACCOUNT);
  rig.seed(portfolioFor(OTHER_LOGIN.accountLogin));
  rig.rerender(OTHER_LOGIN);

  expect(rig.portfolio()).toBeUndefined();
});

test('an incomplete account clears a matching portfolio instead of treating it as the account', () => {
  const rig = mountPortfolioResetRig(MISSING_BROKER, portfolioFor(ACCOUNT.accountLogin));

  expect(rig.portfolio()).toBeUndefined();
});

test('a partial account before a full identity does not make the full identity a switch', () => {
  const rig = mountPortfolioResetRig(MISSING_LOGIN);
  const portfolio = portfolioFor(OTHER_LOGIN.accountLogin);
  rig.seed(portfolio);
  rig.rerender(OTHER_LOGIN);

  expect(rig.portfolio()).toStrictEqual(portfolio);
});

test('losing the account after a full identity clears its portfolio', () => {
  const rig = mountPortfolioResetRig(ACCOUNT, portfolioFor(ACCOUNT.accountLogin));
  rig.rerender(undefined);

  expect(rig.portfolio()).toBeUndefined();
});

test('an absent account clears an existing portfolio', () => {
  const rig = mountPortfolioResetRig(undefined, portfolioFor(ACCOUNT.accountLogin));

  expect(rig.portfolio()).toBeUndefined();
});

test('an account with no portfolio leaves it undefined', () => {
  const rig = mountPortfolioResetRig(ACCOUNT);

  expect(rig.portfolio()).toBeUndefined();
});

interface DependencyCase {
  readonly name: string;
  readonly nextAccount: AccountSnapshot;
  readonly replaceSetter: boolean;
}

const DEPENDENCY_CASES: readonly DependencyCase[] = [
  { name: 'the account login', nextAccount: OTHER_LOGIN, replaceSetter: false },
  { name: 'the broker server', nextAccount: OTHER_BROKER, replaceSetter: false },
  { name: 'the currency', nextAccount: OTHER_CURRENCY, replaceSetter: false },
  { name: 'the portfolio setter', nextAccount: ACCOUNT, replaceSetter: true },
];

for (const dependency of DEPENDENCY_CASES) {
  test(`changing ${dependency.name} reruns the effect and clears the stale portfolio`, () => {
    const rig = mountPortfolioResetRig(ACCOUNT);
    rig.seed(portfolioFor(STALE_LOGIN));
    rig.rerender(dependency.nextAccount, dependency.replaceSetter ? relayOf(rig.setter) : rig.setter);

    expect(rig.portfolio()).toBeUndefined();
  });
}

test('unmounting the effect leaves the kept portfolio untouched', () => {
  const portfolio = portfolioFor(ACCOUNT.accountLogin);
  const rig = mountPortfolioResetRig(ACCOUNT, portfolio);
  rig.unmount();

  expect(rig.portfolio()).toStrictEqual(portfolio);
});
