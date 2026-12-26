import { expect, test } from '@playwright/test';

import { accountAmount, formatAccountAmount, type PortfolioAccount } from '../src/features/portfolio/accountAmount';

type AccountAmountCase = {
  name: string;
  value: string | undefined;
  currency?: string;
  digits?: number;
  expected: string;
};

type AccountFixture = NonNullable<PortfolioAccount>;

type AccountFormatCase = {
  name: string;
  value: string | undefined;
  account: PortfolioAccount;
  expected: string;
};

const brokerAccount: AccountFixture = {
  accountLogin: '123456',
  brokerServer: 'Broker-Demo',
  currency: 'USD',
  currencyDigits: 3,
};

const digitslessAccount: AccountFixture = {
  accountLogin: '123456',
  brokerServer: 'Broker-Demo',
  currency: 'EUR',
};

const currencylessAccount: AccountFixture = {
  accountLogin: '123456',
  brokerServer: 'Broker-Demo',
  currency: '',
  currencyDigits: 3,
};

const amountCases: AccountAmountCase[] = [
  { name: 'missing value', value: undefined, expected: '—' },
  { name: 'empty text', value: '', expected: '—' },
  { name: 'whitespace-only text', value: '   ', expected: '—' },
  { name: 'whole number without currency', value: '5', expected: '5.00' },
  { name: 'zero text without currency', value: '0', expected: '0.00' },
  { name: 'padded number without currency', value: ' 5 ', expected: '5.00' },
  { name: 'grouped magnitude without currency', value: '1234.5', expected: '1,234.50' },
  { name: 'negative number without currency', value: '-5', expected: '−5.00' },
  { name: 'non-numeric text', value: 'abc', expected: 'abc' },
  { name: 'padded non-numeric text', value: ' x ', expected: 'x' },
  { name: 'infinite text', value: 'Infinity', expected: 'Infinity' },
  { name: 'overflowing text', value: '1e999', expected: '1e999' },
  { name: 'grouped non-numeric text', value: '1,000', expected: '1,000' },
  { name: 'currency with default digits', value: '5', currency: 'USD', expected: '5.00 USD' },
  { name: 'currency with three digits', value: '5', currency: 'USD', digits: 3, expected: '5.000 USD' },
  { name: 'currency with zero digits', value: '5', currency: 'USD', digits: 0, expected: '5 USD' },
  { name: 'currency with eight digits', value: '5', currency: 'USD', digits: 8, expected: '5.00000000 USD' },
  { name: 'negative currency amount', value: '-5', currency: 'USD', expected: '−5.00 USD' },
  { name: 'blank currency falls back', value: '5', currency: '', digits: 3, expected: '5.00' },
  { name: 'missing currency falls back', value: '5', digits: 3, expected: '5.00' },
];

const accountFormatCases: AccountFormatCase[] = [
  { name: 'account currency and digits', value: '5', account: brokerAccount, expected: '5.000 USD' },
  { name: 'padded value with account', value: ' 5 ', account: brokerAccount, expected: '5.000 USD' },
  { name: 'missing value with account', value: undefined, account: brokerAccount, expected: '—' },
  { name: 'non-numeric text with account', value: 'abc', account: brokerAccount, expected: 'abc' },
  { name: 'account without digits', value: '5', account: digitslessAccount, expected: '5.00 EUR' },
  { name: 'account with blank currency', value: '5', account: currencylessAccount, expected: '5.00' },
  { name: 'missing account', value: '5', account: undefined, expected: '5.00' },
  { name: 'missing account and value', value: undefined, account: undefined, expected: '—' },
  { name: 'missing account negative value', value: '-5', account: undefined, expected: '−5.00' },
];

test('accountAmount trims text, parses finite numbers and picks the currency rule', () => {
  for (const amountCase of amountCases) {
    expect(accountAmount(amountCase.value, amountCase.currency, amountCase.digits), amountCase.name).toBe(
      amountCase.expected,
    );
  }
});

test('formatAccountAmount reads the account currency and digits', () => {
  for (const accountCase of accountFormatCases) {
    expect(formatAccountAmount(accountCase.value, accountCase.account), accountCase.name).toBe(accountCase.expected);
  }
});
