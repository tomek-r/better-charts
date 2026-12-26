// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { InfoIcon } from '../src/shared/ui/icons/InfoIcon';

afterEach(cleanup);

/** One attribute the icon sets: its name and the exact value the current code gives it. */
type Attribute = readonly [name: string, value: string];

/** The root svg: hidden from assistive technology, drawn on the 24-unit grid in the inherited stroke colour. */
const SVG_ATTRIBUTES: readonly Attribute[] = [
  ['aria-hidden', 'true'],
  ['focusable', 'false'],
  ['viewBox', '0 0 24 24'],
  ['fill', 'none'],
  ['stroke', 'currentColor'],
  ['stroke-width', '1.5'],
  ['stroke-linecap', 'round'],
];

/** The shapes of the mark in document order: the ring, the dot of the i and its stem. */
const MARKS: readonly { readonly tag: string; readonly attributes: readonly Attribute[] }[] = [
  {
    tag: 'circle',
    attributes: [
      ['cx', '12'],
      ['cy', '12'],
      ['r', '10.25'],
    ],
  },
  {
    tag: 'circle',
    attributes: [
      ['cx', '12'],
      ['cy', '7.5'],
      ['r', '1'],
      ['fill', 'currentColor'],
      ['stroke', 'none'],
    ],
  },
  { tag: 'path', attributes: [['d', 'M12 11v6.5']] },
];

/** Checks every attribute of one element, so an attribute added, dropped or changed fails the case. */
function expectAttributes(element: Element, expected: readonly Attribute[]): void {
  expect(element.attributes.length, `${element.tagName} attribute count`).toBe(expected.length);
  for (const [name, value] of expected) {
    expect(element.getAttribute(name), `${element.tagName} ${name}`).toBe(value);
  }
}

test('the info mark draws its ring, dot and stem inside the svg hidden from assistive technology', () => {
  const { container } = render(<InfoIcon />);
  const svg = container.querySelector('svg');
  if (!(svg instanceof SVGSVGElement)) {
    throw new Error('the info mark rendered no svg');
  }

  expectAttributes(svg, SVG_ATTRIBUTES);
  const shapes = Array.from(svg.children);
  expect(shapes.length, 'mark count').toBe(MARKS.length);
  shapes.forEach((shape, index) => {
    expect(shape.tagName.toLowerCase(), `mark ${index} tag`).toBe(MARKS[index].tag);
    expectAttributes(shape, MARKS[index].attributes);
  });
});
