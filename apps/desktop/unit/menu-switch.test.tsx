// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { MenuSwitch } from '../src/shared/ui/popup/MenuSwitch';

afterEach(cleanup);

test('the menu switch renders one decorative mark around a single empty span', () => {
  const { container } = render(<MenuSwitch />);
  const mark = container.firstElementChild;

  expect(container.childNodes).toHaveLength(1);
  if (mark === null) {
    throw new Error('MenuSwitch rendered no mark');
  }
  expect(mark.tagName).toBe('SPAN');
  expect(mark.getAttribute('class')).toBe('menu-switch');
  expect(mark.getAttribute('aria-hidden')).toBe('true');
  expect(mark.childNodes).toHaveLength(1);
  const inner = mark.firstElementChild;
  if (inner === null) {
    throw new Error('MenuSwitch rendered no inner span');
  }
  expect(inner.tagName).toBe('SPAN');
  expect(inner.childNodes).toHaveLength(0);
});
