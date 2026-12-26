// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { CaretIcon } from '../src/shared/ui/icons/CaretIcon';

afterEach(cleanup);

/** The class the caret wears; it must reach the svg unchanged instead of a default. */
const CARET_CLASS = 'ticket-caret';

/** The chevron's paint and geometry, exactly as the icon writes them on its svg. */
const CARET_PAINT: Record<string, string> = {
  'aria-hidden': 'true',
  width: '10',
  height: '10',
  viewBox: '0 0 10 10',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '1.5',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
};

/** The one element a root holds, so a caret that draws none or several fails before its attributes. */
function onlyChild(parent: Element): Element {
  const child = parent.firstElementChild;
  if (child === null || parent.childElementCount !== 1) {
    throw new Error(`expected one child element, found ${parent.childElementCount}`);
  }
  return child;
}

test('the caret draws one hidden 10px down-chevron in the class it was handed', () => {
  const { container } = render(<CaretIcon className={CARET_CLASS} />);
  const svg = onlyChild(container);

  expect(svg.localName).toBe('svg');
  expect(svg.getAttribute('class')).toBe(CARET_CLASS);
  for (const [attribute, expected] of Object.entries(CARET_PAINT)) {
    expect(svg.getAttribute(attribute), attribute).toBe(expected);
  }
  const chevron = onlyChild(svg);
  expect(chevron.localName).toBe('path');
  expect(chevron.getAttribute('d')).toBe('M2.5 3.5 5 6.5 7.5 3.5');
});
