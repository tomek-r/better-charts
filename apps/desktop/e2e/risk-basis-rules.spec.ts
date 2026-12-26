import { expect, test } from '@playwright/test';
import {
  clampRiskPercentInput,
  deriveOrderRiskBasis,
  equityAllocationIssue,
  MAX_RISK_PERCENT,
  type OrderRiskBasis,
} from '../src/features/order-ticket/sizing/riskBasis';

type RiskBasisInput = Parameters<typeof deriveOrderRiskBasis>[0];

// The account snapshot crosses IPC, so a balance or currency can arrive as null at runtime.
type WireRiskBasisInput = Omit<RiskBasisInput, 'equity' | 'currency'> & {
  equity: string | null | undefined;
  currency: string | null | undefined;
};

const ALLOCATION_ISSUE = 'Equity allocation must be greater than 0 and at most 100%.';

const EQUITY_BASIS: RiskBasisInput = {
  unitsMode: 'equity',
  riskAmount: '1',
  equity: '10000',
  currency: 'USD',
  stagedOnChart: true,
};

function riskBasis(overrides: Partial<RiskBasisInput>): OrderRiskBasis {
  return deriveOrderRiskBasis({ ...EQUITY_BASIS, ...overrides });
}

function riskBasisFromWire(overrides: Partial<WireRiskBasisInput>): OrderRiskBasis {
  return deriveOrderRiskBasis({ ...EQUITY_BASIS, ...overrides } as RiskBasisInput);
}

test('the risk percentage cap is 100', () => {
  expect(MAX_RISK_PERCENT).toBe(100);
});

const allocationReadings: { label: string; allocation: string; issue: string | undefined }[] = [
  { label: 'the cap itself', allocation: '100', issue: undefined },
  { label: 'the cap written with a decimal', allocation: '100.0', issue: undefined },
  { label: 'the cap in exponent form', allocation: '1e2', issue: undefined },
  { label: 'a padded percentage', allocation: ' 50 ', issue: undefined },
  { label: 'a fraction of a percent', allocation: '0.0000001', issue: undefined },
  { label: 'zero', allocation: '0', issue: ALLOCATION_ISSUE },
  { label: 'negative zero', allocation: '-0', issue: ALLOCATION_ISSUE },
  { label: 'a negative percentage', allocation: '-1', issue: ALLOCATION_ISSUE },
  { label: 'a hair above the cap', allocation: '100.01', issue: ALLOCATION_ISSUE },
  { label: 'blank text', allocation: '', issue: ALLOCATION_ISSUE },
  { label: 'whitespace only', allocation: '   ', issue: ALLOCATION_ISSUE },
  { label: 'unreadable text', allocation: 'abc', issue: ALLOCATION_ISSUE },
  { label: 'not-a-number text', allocation: 'NaN', issue: ALLOCATION_ISSUE },
  { label: 'infinite text', allocation: 'Infinity', issue: ALLOCATION_ISSUE },
];

for (const reading of allocationReadings) {
  test(`equity allocation issue for ${reading.label}`, () => {
    expect(equityAllocationIssue(reading.allocation)).toBe(reading.issue);
  });
}

const clampReadings: { label: string; typed: string; clamped: string }[] = [
  { label: 'a value inside the range keeps its text', typed: '50', clamped: '50' },
  { label: 'a decimal inside the range keeps its text', typed: '50.0', clamped: '50.0' },
  { label: 'a padded value inside the range keeps its padding', typed: ' 50 ', clamped: ' 50 ' },
  { label: 'the cap keeps its text', typed: '100.0', clamped: '100.0' },
  { label: 'zero keeps its text', typed: '0', clamped: '0' },
  { label: 'zero written with a decimal keeps its text', typed: '0.0', clamped: '0.0' },
  { label: 'negative zero keeps its sign', typed: '-0', clamped: '-0' },
  { label: 'a value above the cap clamps to the cap', typed: '150', clamped: '100' },
  { label: 'a value a hair above the cap clamps to the cap', typed: '100.01', clamped: '100' },
  { label: 'a value far above the cap clamps to the cap', typed: '1e3', clamped: '100' },
  { label: 'a negative value clamps to zero', typed: '-5', clamped: '0' },
  { label: 'a small negative value clamps to zero', typed: '-0.5', clamped: '0' },
  { label: 'a large negative value clamps to zero', typed: '-1e3', clamped: '0' },
  { label: 'blank text is returned untouched', typed: '', clamped: '' },
  { label: 'whitespace only is returned untouched', typed: '   ', clamped: '   ' },
  { label: 'a tab is returned untouched', typed: '\t', clamped: '\t' },
  { label: 'unreadable text clears the input', typed: 'abc', clamped: '' },
  { label: 'not-a-number text clears the input', typed: 'NaN', clamped: '' },
  { label: 'infinite text clears the input', typed: 'Infinity', clamped: '' },
  { label: 'an overflowing exponent clears the input', typed: '1e309', clamped: '' },
  { label: 'a decimal comma clears the input', typed: '10,5', clamped: '' },
];

for (const reading of clampReadings) {
  test(`clamping ${reading.label}`, () => {
    expect(clampRiskPercentInput(reading.typed)).toBe(reading.clamped);
  });
}

const basisReadings: { label: string; overrides: Partial<RiskBasisInput>; expected: OrderRiskBasis }[] = [
  {
    label: 'equity mode sizes the percent budget from a positive balance',
    overrides: {},
    expected: {
      riskMode: 'equity',
      effectiveRiskAmount: '100.00',
      sizingRiskAmount: '100',
      equityValue: 10000,
      riskModeHint: '≈ 100.00 USD',
    },
  },
  {
    label: 'money mode keeps the typed amount and shows no percent hint',
    overrides: { unitsMode: 'money' },
    expected: {
      riskMode: 'money',
      effectiveRiskAmount: '1',
      sizingRiskAmount: '1',
      equityValue: 10000,
      riskModeHint: undefined,
    },
  },
  {
    label: 'units mode keeps the typed amount and shows no percent hint',
    overrides: { unitsMode: 'units', riskAmount: '0.10', equity: '1000' },
    expected: {
      riskMode: 'money',
      effectiveRiskAmount: '0.10',
      sizingRiskAmount: '0.10',
      equityValue: 1000,
      riskModeHint: undefined,
    },
  },
  {
    label: 'money mode stays silent about a missing balance even on the chart',
    overrides: { unitsMode: 'money', equity: undefined },
    expected: {
      riskMode: 'money',
      effectiveRiskAmount: '1',
      sizingRiskAmount: '1',
      equityValue: undefined,
      riskModeHint: undefined,
    },
  },
  {
    label: 'a missing balance on the chart asks for account data',
    overrides: { equity: '   ' },
    expected: {
      riskMode: 'equity',
      effectiveRiskAmount: '',
      sizingRiskAmount: '',
      equityValue: undefined,
      riskModeHint: 'Account data required',
    },
  },
  {
    label: 'a missing balance off the chart shows no hint',
    overrides: { equity: undefined, stagedOnChart: false },
    expected: {
      riskMode: 'equity',
      effectiveRiskAmount: '',
      sizingRiskAmount: '',
      equityValue: undefined,
      riskModeHint: undefined,
    },
  },
  {
    label: 'a valid balance with an unusable percent shows no hint',
    overrides: { riskAmount: '0' },
    expected: {
      riskMode: 'equity',
      effectiveRiskAmount: '',
      sizingRiskAmount: '',
      equityValue: 10000,
      riskModeHint: undefined,
    },
  },
  {
    label: 'the percent hint is rounded to the currency digits while sizing keeps the raw budget',
    overrides: { riskAmount: '50', equity: '100.125' },
    expected: {
      riskMode: 'equity',
      effectiveRiskAmount: '50.06',
      sizingRiskAmount: '50.0625',
      equityValue: 100.125,
      riskModeHint: '≈ 50.06 USD',
    },
  },
  {
    label: 'three currency digits round the percent hint to thousandths',
    overrides: { riskAmount: '50', equity: '100.0625', currency: 'KWD', currencyDigits: 3 },
    expected: {
      riskMode: 'equity',
      effectiveRiskAmount: '50.031',
      sizingRiskAmount: '50.03125',
      equityValue: 100.0625,
      riskModeHint: '≈ 50.031 KWD',
    },
  },
  {
    label: 'a missing currency leaves the percent hint without a suffix',
    overrides: { riskAmount: '50', equity: '100.125', currency: undefined },
    expected: {
      riskMode: 'equity',
      effectiveRiskAmount: '50.06',
      sizingRiskAmount: '50.0625',
      equityValue: 100.125,
      riskModeHint: '≈ 50.06',
    },
  },
];

for (const reading of basisReadings) {
  test(reading.label, () => {
    expect(riskBasis(reading.overrides)).toEqual(reading.expected);
  });
}

test('a null balance behaves like a missing balance', () => {
  expect(riskBasisFromWire({ equity: null })).toEqual({
    riskMode: 'equity',
    effectiveRiskAmount: '',
    sizingRiskAmount: '',
    equityValue: undefined,
    riskModeHint: 'Account data required',
  });
});

test('a null currency leaves the percent hint without a suffix', () => {
  expect(riskBasisFromWire({ riskAmount: '50', equity: '100.125', currency: null }).riskModeHint).toBe('≈ 50.06');
});

test('an unusable currency digit count falls back to two digits', () => {
  const basis = riskBasis({ riskAmount: '50', equity: '100.125', currencyDigits: 11 });
  expect(basis.effectiveRiskAmount).toBe('50.06');
  expect(basis.riskModeHint).toBe('≈ 50.06 USD');
});

const riskAmountReadings: { label: string; riskAmount: string; effective: string; sizing: string }[] = [
  { label: 'one percent', riskAmount: '1', effective: '100.00', sizing: '100' },
  { label: 'the cap of the range', riskAmount: '100', effective: '10000.00', sizing: '10000' },
  { label: 'zero', riskAmount: '0', effective: '', sizing: '' },
  { label: 'a negative percentage', riskAmount: '-1', effective: '', sizing: '' },
  { label: 'a hair above the cap', riskAmount: '100.01', effective: '', sizing: '' },
  { label: 'blank text', riskAmount: '', effective: '', sizing: '' },
  { label: 'whitespace only', riskAmount: '   ', effective: '', sizing: '' },
  { label: 'unreadable text', riskAmount: 'abc', effective: '', sizing: '' },
  { label: 'infinite text', riskAmount: 'Infinity', effective: '', sizing: '' },
];

for (const reading of riskAmountReadings) {
  test(`equity percent budget for ${reading.label}`, () => {
    const basis = riskBasis({ riskAmount: reading.riskAmount });
    expect(basis.effectiveRiskAmount).toBe(reading.effective);
    expect(basis.sizingRiskAmount).toBe(reading.sizing);
  });
}

const allocationBudgetReadings: { label: string; allocation: string; effective: string }[] = [
  { label: 'the whole allocation', allocation: '100', effective: '100.00' },
  { label: 'half the allocation', allocation: '50', effective: '50.00' },
  { label: 'a padded allocation', allocation: ' 40 ', effective: '40.00' },
  { label: 'a zero allocation', allocation: '0', effective: '' },
  { label: 'a negative allocation', allocation: '-1', effective: '' },
  { label: 'an allocation above the cap', allocation: '101', effective: '' },
  { label: 'a blank allocation', allocation: '', effective: '' },
  { label: 'an unreadable allocation', allocation: 'abc', effective: '' },
];

for (const reading of allocationBudgetReadings) {
  test(`percent budget with ${reading.label}`, () => {
    expect(riskBasis({ equityAllocationPercent: reading.allocation }).effectiveRiskAmount).toBe(reading.effective);
  });
}

const equityReadings: { label: string; equity: string | undefined; equityValue: number | undefined }[] = [
  { label: 'a positive balance', equity: '10000', equityValue: 10000 },
  { label: 'a fractional balance', equity: '1234.5', equityValue: 1234.5 },
  { label: 'a padded balance', equity: ' 10000 ', equityValue: 10000 },
  { label: 'zero', equity: '0', equityValue: undefined },
  { label: 'a negative balance', equity: '-250', equityValue: undefined },
  { label: 'blank text', equity: '', equityValue: undefined },
  { label: 'whitespace only', equity: '   ', equityValue: undefined },
  { label: 'unreadable text', equity: 'abc', equityValue: undefined },
  { label: 'infinite text', equity: 'Infinity', equityValue: undefined },
  { label: 'a missing balance', equity: undefined, equityValue: undefined },
];

for (const reading of equityReadings) {
  test(`equity value for ${reading.label}`, () => {
    expect(riskBasis({ equity: reading.equity }).equityValue).toBe(reading.equityValue);
  });
}
