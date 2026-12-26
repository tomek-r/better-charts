import { expect, test } from '@playwright/test';

import { presentWhileTrue } from '../src/features/object-tree/objectTreeRowAttributes';

type AttributeCase = {
  name: string;
  holds: boolean;
  expected: 'true' | undefined;
};

const attributeCases: AttributeCase[] = [
  { name: 'condition holds', holds: true, expected: 'true' },
  { name: 'condition fails', holds: false, expected: undefined },
];

test('presentWhileTrue returns the true attribute only while its condition holds', () => {
  for (const attributeCase of attributeCases) {
    expect(presentWhileTrue(attributeCase.holds), attributeCase.name).toBe(attributeCase.expected);
  }
});
