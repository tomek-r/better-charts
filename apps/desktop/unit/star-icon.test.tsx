// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { StarIcon } from '../src/shared/ui/icons/StarIcon';

afterEach(cleanup);

/** The star in both of its states: filled when the symbol is a favorite, outlined when it is not. */
const STAR_FILLS: readonly { name: string; filled: boolean; fill: string }[] = [
  { name: 'the star of a favorite symbol', filled: true, fill: 'currentColor' },
  { name: 'the star of any other symbol', filled: false, fill: 'none' },
];

for (const star of STAR_FILLS) {
  test(`${star.name} draws the 24-unit frame and fills its path with ${star.fill}`, () => {
    const { container } = render(<StarIcon filled={star.filled} />);
    const svg = container.querySelector('svg');
    const path = container.querySelector('path');

    expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(path?.getAttribute('fill')).toBe(star.fill);
    expect(path?.getAttribute('stroke')).toBe('currentColor');
  });
}
