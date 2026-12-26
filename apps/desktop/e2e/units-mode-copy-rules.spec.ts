import { expect, test } from '@playwright/test';
import type { UnitsMode } from '../src/features/order-ticket/sizing/unitsMode';
import {
  UNITS_MODE_COPY,
  sizingModeMenuItems,
  type SizingModeMenuItem,
} from '../src/features/order-ticket/sizing/unitsModeCopy';

type MenuLabelCase = {
  name: string;
  mode: UnitsMode;
  currency: string | undefined;
  expected: string;
};

const menuLabelCases: MenuLabelCase[] = [
  { name: 'units label ignores the currency', mode: 'units', currency: 'USD', expected: 'Units' },
  { name: 'units label without a currency', mode: 'units', currency: undefined, expected: 'Units' },
  { name: 'money label prints the currency', mode: 'money', currency: 'USD', expected: 'Risk, USD' },
  { name: 'money label falls back to CCY', mode: 'money', currency: undefined, expected: 'Risk, CCY' },
  { name: 'money label keeps an empty currency', mode: 'money', currency: '', expected: 'Risk, ' },
  { name: 'equity label prints the equity share', mode: 'equity', currency: 'USD', expected: 'Risk, % equity' },
  { name: 'equity label without a currency', mode: 'equity', currency: undefined, expected: 'Risk, % equity' },
];

test('UNITS_MODE_COPY menu labels print their exact text', () => {
  for (const labelCase of menuLabelCases) {
    const label = UNITS_MODE_COPY[labelCase.mode].menuLabel(labelCase.currency);
    expect(label, labelCase.name).toBe(labelCase.expected);
  }
});

const menuItemsForUsd: SizingModeMenuItem[] = [
  {
    mode: 'units',
    label: 'Units',
    infoTitle: 'Manually set volume in lots',
    infoAria: 'About Units sizing',
  },
  {
    mode: 'money',
    label: 'Risk, USD',
    infoTitle: 'Volume sized from the risk amount and SL distance',
    infoAria: 'About Risk sizing',
  },
  {
    mode: 'equity',
    label: 'Risk, % equity',
    infoTitle: 'Volume sized from a percentage of account equity',
    infoAria: 'About percent-of-equity sizing',
  },
];

test('sizingModeMenuItems lists every mode in menu order with its copy', () => {
  expect(sizingModeMenuItems('USD')).toStrictEqual(menuItemsForUsd);
});

test('sizingModeMenuItems falls back to CCY without a currency', () => {
  const labels = sizingModeMenuItems(undefined).map((menuEntry) => menuEntry.label);
  expect(labels).toStrictEqual(['Units', 'Risk, CCY', 'Risk, % equity']);
});
