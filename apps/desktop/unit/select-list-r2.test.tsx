// @vitest-environment jsdom
import { fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SelectOption } from '../src/shared/ui/select/SelectList';
import {
  doNothing,
  mountSelectList,
  reportedPageErrors,
  setUpSelectListPage,
  tearDownSelectListPage,
} from './helpers/selectListHarness';

/** The sides a ticket offers: two a user can pick, and one closed with the reason it is closed. */
const SIDES: readonly SelectOption[] = [
  { value: 'buy', label: 'Buy' },
  { value: 'sell', label: 'Sell', title: 'Takes the other side of the position' },
  { value: 'closeBy', label: 'Close by', disabled: true, title: 'Not offered on this account' },
];

/** Mounts the list on the page body it is portalled to, beside the button that opened it, with `sell` chosen. */
function mountList(options: readonly SelectOption[] = SIDES) {
  return mountSelectList({ options, value: 'sell' });
}

beforeEach(() => {
  Element.prototype.scrollIntoView = doNothing;
  setUpSelectListPage();
});

afterEach(tearDownSelectListPage);

test('the list holds the focus from the moment it is on the page', () => {
  const rig = mountList();

  expect(document.activeElement).toBe(rig.list);
});

test('a re-render leaves the focus where the user put it', () => {
  const rig = mountList();
  rig.anchor.focus();

  rig.rerender({ options: SIDES.slice(0, 2) });

  expect(document.activeElement).toBe(rig.anchor);
});

test('a press on the list itself is not a press outside it', () => {
  const rig = mountList();

  fireEvent.pointerDown(rig.list);

  expect(rig.onClose).not.toHaveBeenCalled();
});

test('the list lets go of its element as it leaves the page, reaching for no focus it no longer has', async () => {
  const rig = mountList();
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

  expect(() => rig.unmount()).not.toThrow();
  await Promise.resolve();

  expect(logged.mock.calls).toEqual([]);
  expect(reportedPageErrors()).toEqual([]);
  expect(document.activeElement).toBe(document.body);
});
