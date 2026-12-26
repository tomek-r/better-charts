import { expect, test } from '@playwright/test';
import type { RiskPreview } from '../src/shared/bridge/types';
import { formatSignedMoney } from '../src/shared/format';
import type { StagedOrderDisplayInput } from '../src/features/order-ticket/stagedOrder/stagedOrderDisplay';
import { deriveStagedOrderDisplay } from '../src/features/order-ticket/stagedOrder/stagedOrderDisplay';
import { goldBrokerSymbol } from './helpers/goldFixtures';

// One point of price movement is worth 10 PLN per lot, so entry 100 with a 90 stop
// and a 110 target is -100 PLN of risk and +100 PLN of reward at one lot.
const instrument = goldBrokerSymbol({
  symbol: 'GOLD',
  tickSize: '1',
  pointSize: '1',
  contractSize: '1',
  tickValueProfit: '10',
  tickValueLoss: '10',
});

const account = { currency: 'PLN', currencyDigits: 2 };

/** A broker sizing result for the base draft: one lot, 50 PLN of risk, 60 PLN of reward. */
const sizedPreview: RiskPreview = {
  symbol: 'GOLD',
  side: 'buy',
  draftVersion: 3,
  entry: '100',
  stopLoss: '90',
  takeProfit: '110',
  riskBudget: '50',
  volume: '1',
  estimatedRisk: '50',
  estimatedReward: '60',
  estimatedMargin: '1',
  currency: 'PLN',
  quotedAtMs: 0,
};

/** An older broker result for the same symbol and side: 80 PLN of risk, 20 PLN of reward. */
const oldPreview: RiskPreview = { ...sizedPreview, estimatedRisk: '80', estimatedReward: '20' };

const baseInput: StagedOrderDisplayInput = {
  instrument,
  account,
  snapshot: { symbol: 'GOLD' },
  riskSide: 'buy',
  entry: '100',
  limitPrice: '',
  orderKind: 'market',
  stopLoss: '90',
  takeProfit: '110',
  slOn: true,
  tpOn: true,
  effectiveVolume: '1',
  unitsMode: 'equity',
  riskPreview: undefined,
  draftVersion: 3,
};

const money = (value: number) => formatSignedMoney(value, 'PLN', 2);

/** The base draft with `drift` applied to the broker result kept as the last preview. */
const displayFromLastPreview = (drift: Partial<RiskPreview>, overrides: Partial<StagedOrderDisplayInput> = {}) =>
  deriveStagedOrderDisplay({ ...baseInput, ...overrides, lastPreview: { ...sizedPreview, ...drift } });

/** Asserts a level with no money estimate: both money labels are undefined and the risk-reward label falls back to 1.00. */
function expectUnpricedLevels(display: ReturnType<typeof deriveStagedOrderDisplay>): void {
  expect(display.slMoney).toBeUndefined();
  expect(display.tpMoney).toBeUndefined();
  expect(display.riskRewardLabel).toBe('1.00');
}

test('an account that has not arrived yet leaves the money labels empty', () => {
  const display = deriveStagedOrderDisplay({ ...baseInput, account: undefined });
  expectUnpricedLevels(display);
});

test('missing tick values leave the level estimates empty instead of throwing', () => {
  const display = deriveStagedOrderDisplay({ ...baseInput, unitsMode: 'units', instrument: undefined });
  expectUnpricedLevels(display);
});

test('units mode takes the last broker preview even while a current one matches', () => {
  const display = deriveStagedOrderDisplay({
    ...baseInput,
    unitsMode: 'units',
    riskPreview: sizedPreview,
    lastPreview: oldPreview,
  });
  expect(display.slMoney).toBe(money(-80));
  expect(display.tpMoney).toBe(money(20));
  expect(display.riskRewardLabel).toBe('0.25');
});

test('a current sizing result prices both exits and the ratio from its own amounts', () => {
  const display = deriveStagedOrderDisplay({ ...baseInput, riskPreview: sizedPreview });
  expect(display.slMoney).toBe(money(-50));
  expect(display.tpMoney).toBe(money(60));
  expect(display.riskRewardLabel).toBe('1.20');
});

test('a zero estimated reward keeps the broker ratio at zero', () => {
  const display = deriveStagedOrderDisplay({
    ...baseInput,
    riskPreview: { ...sizedPreview, estimatedReward: '0' },
  });
  expect(display.slMoney).toBe(money(-50));
  expect(display.tpMoney).toBe(money(0));
  expect(display.riskRewardLabel).toBe('0.00');
});

const previewFieldDrift: { name: string; preview: Partial<RiskPreview> }[] = [
  { name: 'symbol', preview: { symbol: 'NAS100' } },
  { name: 'side', preview: { side: 'sell' } },
  { name: 'currency', preview: { currency: 'USD' } },
];

const currentPreviewDrift: { name: string; preview: Partial<RiskPreview> }[] = [
  ...previewFieldDrift,
  { name: 'draft version', preview: { draftVersion: 4 } },
  { name: 'volume', preview: { volume: '2' } },
];

for (const scenario of currentPreviewDrift) {
  test(`a current preview with another ${scenario.name} yields to the last preview`, () => {
    const display = deriveStagedOrderDisplay({
      ...baseInput,
      riskPreview: { ...sizedPreview, ...scenario.preview },
      lastPreview: oldPreview,
    });
    expect(display.slMoney).toBe(money(-80));
    expect(display.tpMoney).toBe(money(20));
  });
}

for (const scenario of previewFieldDrift) {
  test(`a last preview with another ${scenario.name} falls back to the level estimates`, () => {
    const display = displayFromLastPreview(scenario.preview, { unitsMode: 'units' });
    expect(display.slMoney).toBe(money(-100));
    expect(display.tpMoney).toBe(money(100));
  });
}

const brokerLevelGap: { name: string; preview: Partial<RiskPreview> }[] = [
  { name: 'the reward amount', preview: { estimatedReward: null } },
  { name: 'the take profit level', preview: { takeProfit: null } },
];

for (const scenario of brokerLevelGap) {
  test(`a preview that leaves out ${scenario.name} falls back to the level estimates`, () => {
    const display = displayFromLastPreview(scenario.preview, { unitsMode: 'units' });
    expect(display.slMoney).toBe(money(-50));
    expect(display.tpMoney).toBe(money(100));
    expect(display.riskRewardLabel).toBe('2.00');
  });
}

const unusablePreviewGeometry: { name: string; preview: Partial<RiskPreview>; risk: number; reward: number }[] = [
  { name: 'a volume beyond the number range', preview: { volume: 'Infinity' }, risk: -100, reward: 100 },
  { name: 'a level infinitely far from the entry', preview: { stopLoss: 'Infinity' }, risk: -100, reward: 60 },
  { name: 'a negative volume', preview: { volume: '-0.05' }, risk: -100, reward: 100 },
];

for (const scenario of unusablePreviewGeometry) {
  test(`a preview with ${scenario.name} falls back to the level estimates`, () => {
    const display = displayFromLastPreview(scenario.preview, { unitsMode: 'units' });
    expect(display.slMoney).toBe(money(scenario.risk));
    expect(display.tpMoney).toBe(money(scenario.reward));
  });
}

test('the projection scales with the edited distance and the volume ratio', () => {
  const display = displayFromLastPreview(
    { volume: '2' },
    { unitsMode: 'units', stopLoss: '95', effectiveVolume: '0.5' },
  );
  expect(display.slMoney).toBe(money(-6.25));
  expect(display.tpMoney).toBe(money(15));
});

const untrustedSizing: { name: string; preview: Partial<RiskPreview> }[] = [
  { name: 'another volume', preview: { volume: '2' } },
  { name: 'another symbol', preview: { symbol: 'NAS100' } },
];

for (const scenario of untrustedSizing) {
  test(`a sizing result for ${scenario.name} is not trusted in risk mode`, () => {
    const display = displayFromLastPreview(scenario.preview);
    expect(display.slMoney).toBeUndefined();
    expect(display.tpMoney).toBeUndefined();
    expect(display.riskRewardLabel).toBe('1.00');
  });
}

const unpricedLevels: { name: string; input: Partial<StagedOrderDisplayInput>; risk?: number; reward?: number }[] = [
  { name: 'a switched-off stop loss', input: { slOn: false }, reward: 60 },
  { name: 'a switched-off take profit', input: { tpOn: false }, risk: -50 },
  { name: 'a zero stop loss', input: { stopLoss: '0' }, reward: 60 },
  { name: 'a zero take profit', input: { takeProfit: '0' }, risk: -50 },
];

for (const scenario of unpricedLevels) {
  test(`${scenario.name} hides its money label and the ratio`, () => {
    const display = displayFromLastPreview({}, { unitsMode: 'units', ...scenario.input });
    expect(display.slMoney).toBe(scenario.risk === undefined ? undefined : money(scenario.risk));
    expect(display.tpMoney).toBe(scenario.reward === undefined ? undefined : money(scenario.reward));
    expect(display.riskRewardLabel).toBeUndefined();
  });
}
