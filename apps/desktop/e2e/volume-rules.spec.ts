import { expect, test } from '@playwright/test';
import { orderVolumeIssue } from '../src/features/order-ticket/sizing/volumeRules';
import type { BrokerSymbol } from '../src/shared/bridge/types';
import { brokerSymbolFixture } from './helpers/tauriStub';

/** Instrument metadata narrowed to the three volume limits the rule reads, padded as a broker sends them. */
function volumeInstrument(limits: { min: string; max: string; step: string }): BrokerSymbol {
  return brokerSymbolFixture('TEST', 'Test instrument', {
    volumeMin: limits.min,
    volumeMax: limits.max,
    volumeStep: limits.step,
  });
}

const paddedLots = volumeInstrument({ min: '0.10000000', max: '1000.00000000', step: '0.01000000' });

test('a blank, non-numeric or non-positive volume is refused whatever the instrument knows', () => {
  const message = 'Volume must be a positive decimal.';
  for (const value of ['', '   ', '0', '-1', 'abc', 'Infinity', '0.1x']) {
    expect(orderVolumeIssue(value)).toBe(message);
    expect(orderVolumeIssue(value, paddedLots)).toBe(message);
  }
  expect(orderVolumeIssue('0.1')).toBeUndefined();
  expect(orderVolumeIssue('0.1', undefined)).toBeUndefined();
  // Number() drops surrounding whitespace itself, so padding neither helps nor hurts a valid volume.
  expect(orderVolumeIssue(' 0.2 ', paddedLots)).toBeUndefined();
});

test('the broker range is inclusive at both ends', () => {
  const range = 'Volume must be between 0.1 and 1000.';
  expect(orderVolumeIssue('0.1', paddedLots)).toBeUndefined();
  expect(orderVolumeIssue('0.09', paddedLots)).toBe(range);
  expect(orderVolumeIssue('1000', paddedLots)).toBeUndefined();
  expect(orderVolumeIssue('1000.01', paddedLots)).toBe(range);
});

test('a volume off the broker step is refused with the padded zeros dropped', () => {
  expect(orderVolumeIssue('0.105', paddedLots)).toBe('Volume must respect 0.01 step (min 0.1, max 1000)');
  expect(orderVolumeIssue('0.11', paddedLots)).toBeUndefined();
});

test('binary-float noise around a whole step multiple is absorbed', () => {
  const tenthLots = volumeInstrument({ min: '0', max: '2', step: '0.1' });
  // 0.3 / 0.1 evaluates to 2.9999999999999996: inside the tolerance, so the volume is a whole multiple.
  expect(orderVolumeIssue('0.3', tenthLots)).toBeUndefined();
  expect(orderVolumeIssue('0.35', tenthLots)).toBe('Volume must respect 0.1 step (min 0, max 2)');
});

test('a step that is not a positive finite number never refuses a volume', () => {
  for (const step of ['0', '-0.03', '', 'abc', 'Infinity', '-Infinity']) {
    expect(orderVolumeIssue('0.11', volumeInstrument({ min: '0', max: '2', step }))).toBeUndefined();
  }
});

test('the step tolerance accepts a residual of exactly the tolerance and refuses the next one', () => {
  const wholeStepLots = volumeInstrument({ min: '0', max: '2', step: '1' });
  // With step 1 the quotient is the volume itself, so 1e-8 is the tolerance exactly.
  expect(orderVolumeIssue('0.00000001', wholeStepLots)).toBeUndefined();
  expect(orderVolumeIssue('0.00000002', wholeStepLots)).toBe('Volume must respect 1 step (min 0, max 2)');
});

test('a non-numeric min or max leaves the range unconstrained', () => {
  const unknownRange = volumeInstrument({ min: 'abc', max: 'abc', step: '0.01' });
  expect(orderVolumeIssue('0.11', unknownRange)).toBeUndefined();
});
