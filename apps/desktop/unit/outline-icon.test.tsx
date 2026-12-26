// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { OutlineIcon } from '../src/shared/ui/icons/OutlineIcon';

/** The class the caller sizes and colours the frame with; the frame itself carries no styling of its own. */
const ICON_CLASS = 'order-ticket__icon';

/** The glyph the caller draws inside the frame. */
const GLYPH_PATH = 'M4 12h16';

/** Every attribute the shared frame must render, with the exact value OutlineIcon hands the svg element. */
const FRAME_ATTRIBUTES: readonly (readonly [string, string])[] = [
  ['aria-hidden', 'true'],
  ['focusable', 'false'],
  ['class', ICON_CLASS],
  ['viewBox', '0 0 24 24'],
  ['fill', 'none'],
  ['stroke', 'currentColor'],
  ['stroke-width', '1.5'],
  ['stroke-linecap', 'round'],
  ['stroke-linejoin', 'round'],
];

afterEach(cleanup);

test('the frame is a 24x24 hidden outline svg stroked in the text colour that draws its children', () => {
  const { container } = render(
    <OutlineIcon className={ICON_CLASS}>
      <path d={GLYPH_PATH} />
    </OutlineIcon>,
  );
  const frame = container.children[0];

  expect(frame.tagName).toBe('svg');
  for (const [name, value] of FRAME_ATTRIBUTES) {
    expect(frame.getAttribute(name), name).toBe(value);
  }
  expect(frame.children[0].getAttribute('d')).toBe(GLYPH_PATH);
});
