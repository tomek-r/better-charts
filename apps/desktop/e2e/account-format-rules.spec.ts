import { expect, test } from '@playwright/test';

import { formatAccountMoney, formatMarginThreshold, marginModeName } from '../src/shared/accountFormat';

type MoneyAccountFake = {
  currency: string;
  currencyDigits?: number;
};

type MarginLevelAccountFake = MoneyAccountFake & {
  marginLevelsUnit?: string;
};

type MoneyCase = {
  name: string;
  value: string | null | undefined;
  account: MoneyAccountFake | undefined;
  expected: string | undefined;
};

type ThresholdCase = {
  name: string;
  value: string | null | undefined;
  account: MarginLevelAccountFake | undefined;
  expected: string | undefined;
};

type ModeCase = {
  name: string;
  mode: number;
  expected: string | undefined;
};

const usdAccount: MoneyAccountFake = { currency: 'USD', currencyDigits: 2 };
const euroAccount: MoneyAccountFake = { currency: 'EUR' };
const yenAccount: MoneyAccountFake = { currency: 'JPY', currencyDigits: 0 };
const noCurrencyAccount: MoneyAccountFake = { currency: '', currencyDigits: 2 };
const percentAccount: MarginLevelAccountFake = { currency: 'USD', currencyDigits: 2, marginLevelsUnit: 'percent' };
const moneyAccount: MarginLevelAccountFake = { currency: 'USD', currencyDigits: 2, marginLevelsUnit: 'money' };
const unknownUnitAccount: MarginLevelAccountFake = {
  currency: 'USD',
  currencyDigits: 2,
  marginLevelsUnit: 'unknown',
};
const percentWithoutCurrency: MarginLevelAccountFake = { currency: '', marginLevelsUnit: 'percent' };
const moneyWithoutCurrency: MarginLevelAccountFake = { currency: '', marginLevelsUnit: 'money' };

function expectMoneyCases(cases: MoneyCase[]) {
  for (const moneyCase of cases) {
    expect(formatAccountMoney(moneyCase.value, moneyCase.account), moneyCase.name).toBe(moneyCase.expected);
  }
}

function expectThresholdCases(cases: ThresholdCase[]) {
  for (const thresholdCase of cases) {
    expect(formatMarginThreshold(thresholdCase.value, thresholdCase.account), thresholdCase.name).toBe(
      thresholdCase.expected,
    );
  }
}

function expectModeCases(cases: ModeCase[]) {
  for (const modeCase of cases) {
    expect(marginModeName(modeCase.mode), modeCase.name).toBe(modeCase.expected);
  }
}

test('formatAccountMoney formats the amount in the account currency', () => {
  expectMoneyCases([
    { name: 'whole amount', value: '1', account: usdAccount, expected: '1.00 USD' },
    { name: 'zero amount', value: '0', account: usdAccount, expected: '0.00 USD' },
    { name: 'grouped thousands', value: '1234.5', account: usdAccount, expected: '1,234.50 USD' },
    { name: 'padded amount', value: ' 2 ', account: usdAccount, expected: '2.00 USD' },
    { name: 'two digits by default', value: '1', account: euroAccount, expected: '1.00 EUR' },
    { name: 'zero digits', value: '1', account: yenAccount, expected: '1 JPY' },
  ]);
});

test('formatAccountMoney is undefined without an account currency', () => {
  expectMoneyCases([
    { name: 'empty currency', value: '1', account: noCurrencyAccount, expected: undefined },
    { name: 'absent account', value: '1', account: undefined, expected: undefined },
  ]);
});

test('formatAccountMoney is undefined when the value is not a finite number', () => {
  expectMoneyCases([
    { name: 'null value', value: null, account: usdAccount, expected: undefined },
    { name: 'absent value', value: undefined, account: usdAccount, expected: undefined },
    { name: 'blank value', value: '', account: usdAccount, expected: undefined },
    { name: 'whitespace value', value: '  ', account: usdAccount, expected: undefined },
    { name: 'non-numeric value', value: 'x', account: usdAccount, expected: undefined },
    { name: 'infinite value', value: 'Infinity', account: usdAccount, expected: undefined },
  ]);
});

test('marginModeName names the known position accounting modes', () => {
  expectModeCases([
    { name: 'retail netting', mode: 0, expected: 'Netting' },
    { name: 'exchange', mode: 1, expected: 'Exchange' },
    { name: 'retail hedging', mode: 2, expected: 'Hedging' },
    { name: 'unknown mode', mode: 3, expected: undefined },
    { name: 'negative mode', mode: -1, expected: undefined },
    { name: 'fractional mode', mode: 0.5, expected: undefined },
  ]);
});

test('formatMarginThreshold shows a percentage for the percent unit', () => {
  expectThresholdCases([
    { name: 'whole percent', value: '2', account: percentAccount, expected: '2%' },
    { name: 'zero percent', value: '0', account: percentAccount, expected: '0%' },
    { name: 'negative percent', value: '-2', account: percentAccount, expected: '-2%' },
    { name: 'decimal percent', value: '2.5', account: percentAccount, expected: '2.5%' },
    { name: 'padded percent', value: ' 2 ', account: percentAccount, expected: '2%' },
    { name: 'percent without currency', value: '2', account: percentWithoutCurrency, expected: '2%' },
  ]);
});

test('formatMarginThreshold shows account money for the money unit', () => {
  expectThresholdCases([
    { name: 'whole amount', value: '2', account: moneyAccount, expected: '2.00 USD' },
    { name: 'zero amount', value: '0', account: moneyAccount, expected: '0.00 USD' },
    { name: 'grouped amount', value: '1000', account: moneyAccount, expected: '1,000.00 USD' },
    { name: 'money without currency', value: '2', account: moneyWithoutCurrency, expected: undefined },
  ]);
});

test('formatMarginThreshold is undefined for an unknown unit or an absent account', () => {
  expectThresholdCases([
    { name: 'unknown unit', value: '2', account: unknownUnitAccount, expected: undefined },
    { name: 'absent unit', value: '2', account: usdAccount, expected: undefined },
    { name: 'absent account', value: '2', account: undefined, expected: undefined },
  ]);
});

test('formatMarginThreshold is undefined when the value is not a finite number', () => {
  expectThresholdCases([
    { name: 'percent with null', value: null, account: percentAccount, expected: undefined },
    { name: 'percent with absent', value: undefined, account: percentAccount, expected: undefined },
    { name: 'percent with blank', value: '', account: percentAccount, expected: undefined },
    { name: 'percent with text', value: 'x', account: percentAccount, expected: undefined },
    { name: 'percent with infinity', value: 'Infinity', account: percentAccount, expected: undefined },
    { name: 'money with text', value: 'x', account: moneyAccount, expected: undefined },
    { name: 'money with blank', value: '', account: moneyAccount, expected: undefined },
  ]);
});
