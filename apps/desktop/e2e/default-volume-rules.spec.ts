import { expect, test } from '@playwright/test';

import {
  FALLBACK_ORDER_VOLUME,
  defaultOrderVolume,
  unitsStepAttributes,
} from '../src/features/order-ticket/sizing/defaultVolume';

type StepAttributes = {
  min?: string;
  max?: string;
  step: string;
};

type SymbolVolumeRange = {
  volumeMin: string;
  volumeMax: string;
};

type StepCase = {
  name: string;
  instrument: SymbolVolumeRange | undefined;
  expected: StepAttributes;
};

type SymbolMinimum = {
  volumeMin: string;
};

type VolumeCase = {
  name: string;
  instrument: SymbolMinimum | undefined;
  expected: string;
};

const stepCases: StepCase[] = [
  { name: 'no metadata', instrument: undefined, expected: { step: 'any' } },
  { name: 'zero minimum', instrument: { volumeMin: '0', volumeMax: '1' }, expected: { step: 'any' } },
  { name: 'padded zero', instrument: { volumeMin: '0.0', volumeMax: '1' }, expected: { step: 'any' } },
  { name: 'blank minimum', instrument: { volumeMin: '', volumeMax: '1' }, expected: { step: 'any' } },
  { name: 'negative minimum', instrument: { volumeMin: '-1', volumeMax: '1' }, expected: { step: 'any' } },
  { name: 'non-numeric minimum', instrument: { volumeMin: 'x', volumeMax: '1' }, expected: { step: 'any' } },
  {
    name: 'infinite minimum keeps both bounds',
    instrument: { volumeMin: 'Infinity', volumeMax: 'Infinity' },
    expected: { min: 'Infinity', max: 'Infinity', step: 'Infinity' },
  },
  {
    name: 'minimum below maximum carries both bounds',
    instrument: { volumeMin: '1', volumeMax: '5' },
    expected: { min: '1', max: '5', step: '1' },
  },
  {
    name: 'minimum equal to maximum keeps both bounds',
    instrument: { volumeMin: '0.5', volumeMax: '0.5' },
    expected: { min: '0.5', max: '0.5', step: '0.5' },
  },
  {
    name: 'minimum above maximum drops the maximum',
    instrument: { volumeMin: '1', volumeMax: '0.5' },
    expected: { min: '1', step: '1' },
  },
  {
    name: 'padded minimum volume becomes the step',
    instrument: { volumeMin: '0.10000000', volumeMax: '1.00000000' },
    expected: { min: '0.1', max: '1', step: '0.1' },
  },
  {
    name: 'non-numeric maximum drops the maximum',
    instrument: { volumeMin: '1', volumeMax: 'x' },
    expected: { min: '1', step: '1' },
  },
];

const volumeCases: VolumeCase[] = [
  { name: 'no metadata', instrument: undefined, expected: '1' },
  { name: 'blank minimum', instrument: { volumeMin: '' }, expected: '1' },
  { name: 'zero minimum', instrument: { volumeMin: '0' }, expected: '1' },
  { name: 'padded zero', instrument: { volumeMin: '0.00000000' }, expected: '1' },
  { name: 'negative minimum', instrument: { volumeMin: '-1' }, expected: '1' },
  { name: 'non-numeric minimum', instrument: { volumeMin: 'x' }, expected: '1' },
  { name: 'infinite minimum', instrument: { volumeMin: 'Infinity' }, expected: '1' },
  { name: 'whole minimum is kept', instrument: { volumeMin: '2' }, expected: '2' },
  { name: 'decimal minimum is kept', instrument: { volumeMin: '0.1' }, expected: '0.1' },
  { name: 'padded decimal minimum', instrument: { volumeMin: '0.05000000' }, expected: '0.05' },
];

test('the fallback order volume is one unit', () => {
  expect(FALLBACK_ORDER_VOLUME).toBe('1');
});

test('unitsStepAttributes steps from the minimum volume up to the maximum', () => {
  for (const stepCase of stepCases) {
    expect(unitsStepAttributes(stepCase.instrument), stepCase.name).toEqual(stepCase.expected);
  }
});

test('defaultOrderVolume takes a positive finite minimum volume, else one unit', () => {
  for (const volumeCase of volumeCases) {
    expect(defaultOrderVolume(volumeCase.instrument), volumeCase.name).toBe(volumeCase.expected);
  }
});
