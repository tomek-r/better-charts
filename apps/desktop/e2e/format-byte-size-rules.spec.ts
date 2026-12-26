import { expect, test } from '@playwright/test';

import { formatByteSize } from '../src/features/settings/formatByteSize';

const MEGABYTE = 1024 * 1024;
const SMALLEST_DISPLAYED_BYTES = 0.1 * MEGABYTE;

type FormatCase = {
  name: string;
  bytes: number;
  expected: string;
};

const formatCases: FormatCase[] = [
  { name: 'zero bytes', bytes: 0, expected: '0 MB' },
  { name: 'single byte', bytes: 1, expected: 'Less than 0.1 MB' },
  { name: 'exactly 0.1 MB', bytes: SMALLEST_DISPLAYED_BYTES, expected: '0.1 MB' },
  { name: 'exactly 1 MB', bytes: MEGABYTE, expected: '1.0 MB' },
  { name: 'exactly 1 GB', bytes: MEGABYTE * 1024, expected: '1.0 GB' },
];

test('formatByteSize shows MB below one GB and GB from one GB up', () => {
  for (const formatCase of formatCases) {
    expect(formatByteSize(formatCase.bytes), formatCase.name).toBe(formatCase.expected);
  }
});
