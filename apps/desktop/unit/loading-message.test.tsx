// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { LoadingMessage } from '../src/shared/ui/loading/LoadingMessage';

/** The title and hint a workspace shows while its data is still on its way. */
const WAITING = { title: 'Loading EURUSD history', hint: 'Waiting for the broker to stream bars.' };

afterEach(cleanup);

/** The block a rendered message drew, so a message that drew nothing fails naming itself. */
function wrapperOf(container: HTMLElement): Element {
  const wrapper = container.firstElementChild;
  if (!wrapper) {
    throw new Error('the loading message rendered nothing');
  }
  return wrapper;
}

/** Renders the loading message the way a waiting workspace passes it its title and hint. */
function renderMessage(): { container: HTMLElement; wrapper: Element } {
  const { container } = render(<LoadingMessage title={WAITING.title} hint={WAITING.hint} />);
  return { container, wrapper: wrapperOf(container) };
}

test('the loading message renders one block carrying the loading-message class', () => {
  const { container, wrapper } = renderMessage();

  expect(container.children).toHaveLength(1);
  expect(wrapper.className).toBe('loading-message');
});

test('the loading message puts the loader above the title and the hint', () => {
  const { wrapper } = renderMessage();
  const shown = Array.from(wrapper.children, (child) => [child.tagName, child.textContent]);

  expect(shown).toEqual([
    ['CANVAS', ''],
    ['STRONG', WAITING.title],
    ['SPAN', WAITING.hint],
  ]);
});
