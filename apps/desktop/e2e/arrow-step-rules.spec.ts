import { expect, test } from '@playwright/test';

import { arrowStep, wrapIndex, type ArrowSteps } from '../src/shared/ui/keyboard/arrowStep';

type StepCase = {
  name: string;
  key: string;
  steps: ArrowSteps;
  expected: number | undefined;
};

type WrapCase = {
  name: string;
  index: number;
  step: number;
  count: number;
  expected: number;
};

const stepCases: StepCase[] = [
  { name: 'key listed with a forward step', key: 'ArrowDown', steps: { ArrowDown: 1, ArrowUp: -1 }, expected: 1 },
  { name: 'key listed with a backward step', key: 'ArrowUp', steps: { ArrowDown: 1, ArrowUp: -1 }, expected: -1 },
  { name: 'key listed with a zero step', key: 'ArrowRight', steps: { ArrowRight: 0 }, expected: 0 },
  { name: 'key listed with a step wider than one', key: 'PageDown', steps: { PageDown: 5 }, expected: 5 },
  { name: 'key missing from the steps', key: 'ArrowLeft', steps: { ArrowDown: 1, ArrowUp: -1 }, expected: undefined },
  { name: 'key read from empty steps', key: 'ArrowLeft', steps: {}, expected: undefined },
];

const wrapCases: WrapCase[] = [
  { name: 'forward step within the sequence', index: 0, step: 1, count: 3, expected: 1 },
  { name: 'forward step landing on the last place', index: 1, step: 1, count: 3, expected: 2 },
  { name: 'forward step past the end wraps to the first', index: 2, step: 1, count: 3, expected: 0 },
  { name: 'forward step landing exactly on count wraps to zero', index: 1, step: 2, count: 3, expected: 0 },
  { name: 'forward step longer than one cycle wraps', index: 1, step: 4, count: 3, expected: 2 },
  { name: 'backward step within the sequence', index: 2, step: -1, count: 3, expected: 1 },
  { name: 'backward step past the start wraps to the end', index: 0, step: -1, count: 3, expected: 2 },
  { name: 'backward step landing exactly on zero stays put', index: 2, step: -2, count: 3, expected: 0 },
  { name: 'backward step of a whole cycle stays put', index: 1, step: -3, count: 3, expected: 1 },
  { name: 'zero step keeps the index', index: 4, step: 0, count: 5, expected: 4 },
  { name: 'sequence of one stays at zero', index: 0, step: 1, count: 1, expected: 0 },
];

test('arrowStep returns the step stored for the key and undefined for a missing key', () => {
  for (const stepCase of stepCases) {
    expect(arrowStep(stepCase.key, stepCase.steps), stepCase.name).toBe(stepCase.expected);
  }
});

test('wrapIndex wraps the index into the sequence in both directions', () => {
  for (const wrapCase of wrapCases) {
    expect(wrapIndex(wrapCase.index, wrapCase.step, wrapCase.count), wrapCase.name).toBe(wrapCase.expected);
  }
});
