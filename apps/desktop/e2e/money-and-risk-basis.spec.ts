import { test, expect } from '@playwright/test';
import {
  accountMoneyBasis,
  currencyFractionDigits,
  estimateLevelMoney,
  type AccountMoneyBasis,
} from '../src/shared/money';
import { deriveOrderRiskBasis } from '../src/features/order-ticket/sizing/riskBasis';
import type { BrokerSymbol, RiskSide } from '../src/shared/bridge/types';
import { brokerSymbolFixture } from './helpers/tauriStub';

const moneyBasis: AccountMoneyBasis = {
  currency: 'USD',
  tickSize: 0.1,
  tickValueProfit: 0.4,
  tickValueLoss: 0.42,
};

function moneyInstrument(tickValueCurrency: string, tickSize = '0.1'): BrokerSymbol {
  return brokerSymbolFixture('TEST', 'Test instrument', {
    digits: 2,
    tickSize,
    pointSize: '0.1',
    contractSize: '1',
    tickValueProfit: '0.4',
    tickValueLoss: '0.42',
    tickValueCurrency,
  });
}

test('currencyFractionDigits keeps integers from 0 to 8 and falls back to two digits', () => {
  for (const digits of [0, 3, 8]) {
    expect(currencyFractionDigits(digits)).toBe(digits);
  }
  for (const digits of [undefined, 1.5, -1, 9]) {
    expect(currencyFractionDigits(digits), String(digits)).toBe(2);
  }
});

test('estimateLevelMoney rejects zero or non-finite inputs and unknown sides', () => {
  expect(estimateLevelMoney(100, 99, 0.5, 'buy', moneyBasis)).toBeCloseTo(-2.1);

  const brokenPrices = [
    { field: 'entry 0', entry: 0, level: 99 },
    { field: 'entry NaN', entry: Number.NaN, level: 99 },
    { field: 'level 0', entry: 100, level: 0 },
    { field: 'level NaN', entry: 100, level: Number.NaN },
  ];
  for (const { field, entry, level } of brokenPrices) {
    expect(estimateLevelMoney(entry, level, 0.5, 'buy', moneyBasis), field).toBeUndefined();
  }

  for (const volume of [0, Number.NaN]) {
    expect(estimateLevelMoney(100, 99, volume, 'buy', moneyBasis), `volume ${volume}`).toBeUndefined();
  }

  const brokenBasis: { field: string; money: AccountMoneyBasis }[] = [
    { field: 'tickSize 0', money: { ...moneyBasis, tickSize: 0 } },
    { field: 'tickSize NaN', money: { ...moneyBasis, tickSize: Number.NaN } },
    { field: 'tickValueProfit 0', money: { ...moneyBasis, tickValueProfit: 0 } },
    { field: 'tickValueProfit NaN', money: { ...moneyBasis, tickValueProfit: Number.NaN } },
    { field: 'tickValueLoss 0', money: { ...moneyBasis, tickValueLoss: 0 } },
    { field: 'tickValueLoss NaN', money: { ...moneyBasis, tickValueLoss: Number.NaN } },
  ];
  for (const { field, money } of brokenBasis) {
    expect(estimateLevelMoney(100, 99, 0.5, 'buy', money), field).toBeUndefined();
  }

  expect(estimateLevelMoney(100, 99, 0.5, 'hold' as unknown as RiskSide, moneyBasis)).toBeUndefined();
});

test('accountMoneyBasis requires an instrument, a currency, and positive tick values', () => {
  expect(accountMoneyBasis(moneyInstrument('USD'), 'USD')).toEqual({
    currency: 'USD',
    currencyDigits: 2,
    tickSize: 0.1,
    tickValueProfit: 0.4,
    tickValueLoss: 0.42,
  });

  const rejectedBases = [
    { name: 'no instrument', instrument: undefined, currency: 'USD' },
    { name: 'no currency', instrument: moneyInstrument('USD'), currency: undefined },
    { name: 'blank currency', instrument: moneyInstrument(' '), currency: ' ' },
    { name: 'zero tick size', instrument: moneyInstrument('USD', '0'), currency: 'USD' },
  ];
  for (const { name, instrument, currency } of rejectedBases) {
    expect(accountMoneyBasis(instrument, currency), name).toBeUndefined();
  }
});

test('deriveOrderRiskBasis keeps a typed money risk amount as both amounts', () => {
  for (const equity of ['10000', undefined]) {
    const basis = deriveOrderRiskBasis({
      unitsMode: 'money',
      riskAmount: '25',
      equity,
      currency: 'USD',
      currencyDigits: 2,
      stagedOnChart: true,
    });
    expect(basis.riskMode).toBe('money');
    expect(basis.effectiveRiskAmount).toBe('25');
    expect(basis.sizingRiskAmount).toBe('25');
    expect(basis.riskModeHint).toBeUndefined();
  }
});

test('deriveOrderRiskBasis asks for account data only while the ticket is staged', () => {
  const expectations = [
    { stagedOnChart: true, hint: 'Account data required' },
    { stagedOnChart: false, hint: undefined },
  ];
  for (const { stagedOnChart, hint } of expectations) {
    const basis = deriveOrderRiskBasis({
      unitsMode: 'equity',
      riskAmount: '1',
      equity: undefined,
      currency: 'USD',
      currencyDigits: 2,
      stagedOnChart,
    });
    expect(basis.effectiveRiskAmount).toBe('');
    expect(basis.sizingRiskAmount).toBe('');
    expect(basis.riskModeHint).toBe(hint);
  }
});

test('deriveOrderRiskBasis scales a percent equity risk without a currency suffix', () => {
  const basis = deriveOrderRiskBasis({
    unitsMode: 'equity',
    riskAmount: '1',
    equity: '10000',
    equityAllocationPercent: '50',
    currency: undefined,
    currencyDigits: 2,
    stagedOnChart: true,
  });
  expect(basis.effectiveRiskAmount).toBe('50.00');
  expect(basis.sizingRiskAmount).toBe('50');
  expect(basis.riskModeHint).toBe('≈ 50.00');
});
