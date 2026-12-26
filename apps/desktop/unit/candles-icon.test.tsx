// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { CandlesIcon } from '../src/features/object-tree/CandlesIcon';

/** The class object-tree.css sizes the row glyph by, shared with the tool icons of the same row. */
const ROW_ICON_CLASS = 'object-tree-row-icon';

/** The glyph's three shapes, in the order the component writes them: wicks first, then both bodies. */
const GLYPH_SHAPES = [
  { tag: 'path', attributes: { d: 'M8 3v3M8 15v6M16 3v6M16 18v3' } },
  { tag: 'rect', attributes: { x: '5.5', y: '6', width: '5', height: '9', rx: '1' } },
  { tag: 'rect', attributes: { x: '13.5', y: '9', width: '5', height: '9', rx: '1' } },
];

afterEach(cleanup);

/** The frame of a rendered row icon; an icon that drew nothing has no frame to inspect. */
function renderedFrame(container: HTMLElement): SVGSVGElement {
  const frame = container.querySelector('svg');
  if (frame === null) {
    throw new Error('CandlesIcon rendered no svg frame');
  }
  return frame;
}

test('the row icon draws the outline frame under the object-tree row icon class', () => {
  const { container } = render(<CandlesIcon />);

  expect(renderedFrame(container).getAttribute('class')).toBe(ROW_ICON_CLASS);
});

test('the row icon draws the candle wicks and both candle bodies inside the frame', () => {
  const { container } = render(<CandlesIcon />);
  const frame = renderedFrame(container);

  const shapes = Array.from(frame.children, (shape) => ({
    tag: shape.tagName.toLowerCase(),
    attributes: Object.fromEntries(Array.from(shape.attributes, (attribute) => [attribute.name, attribute.value])),
  }));

  expect(shapes).toEqual(GLYPH_SHAPES);
});

test('unmounting the row icon takes its frame off the page', () => {
  const { container, unmount } = render(<CandlesIcon />);
  expect(container.querySelector('svg')).not.toBeNull();

  unmount();

  expect(container.querySelector('svg')).toBeNull();
});
