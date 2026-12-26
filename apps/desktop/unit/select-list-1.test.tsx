// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SelectOption } from '../src/shared/ui/select/SelectList';
import {
  mountSelectList,
  reportedPageErrors,
  setUpSelectListPage,
  tearDownSelectListPage,
  type SelectListChoices,
} from './helpers/selectListHarness';

/** The choices of the list under test: two open, one closed, and one open whose `disabled` is spelled out. */
const CHOICES: readonly SelectOption[] = [
  { value: 'market', label: 'Market' },
  { value: 'limit', label: 'Limit', title: 'Waits for your price' },
  { value: 'stop', label: 'Stop', disabled: true, title: 'Closed on this account' },
  { value: 'stopLimit', label: 'Stop limit', disabled: false },
];

/** One `scrollIntoView` call: the choice it was asked of, and how it was asked to come into view. */
interface ScrollCall {
  readonly id: string;
  readonly options: boolean | ScrollIntoViewOptions | undefined;
}

const scrollCalls: ScrollCall[] = [];

/** jsdom scrolls nothing, so the list's only way of asking for it is recorded here. */
function recordScroll(this: Element, options?: boolean | ScrollIntoViewOptions): void {
  scrollCalls.push({ id: this.id, options });
}

/** Mounts the list on the default choices and value, unless the case overrides them. */
function mountList(overrides: Partial<SelectListChoices> = {}) {
  return mountSelectList({ options: CHOICES, value: 'limit', ...overrides });
}

beforeEach(() => {
  scrollCalls.length = 0;
  Element.prototype.scrollIntoView = recordScroll;
  setUpSelectListPage();
});

afterEach(tearDownSelectListPage);

test('the list shows every choice under an id built from its own, highlighting the chosen one', () => {
  const rig = mountList({ value: 'stop' });
  const choices = screen.getAllByRole('option');
  const ids = choices.map((choice) => choice.id);
  const highlighted = choices.map((choice) => choice.getAttribute('data-active'));

  expect(ids).toEqual(['side-option-0', 'side-option-1', 'side-option-2', 'side-option-3']);
  expect(rig.list.getAttribute('aria-activedescendant')).toBe('side-option-2');
  expect(highlighted).toEqual(['false', 'false', 'true', 'false']);
});

test('the list is at least as wide as the button that opened it', () => {
  const rig = mountList();

  // jsdom lays nothing out, so the button measures 0 wide and the width the list copies is 0px.
  expect(rig.list.style.minWidth).toBe('0px');
});

test('a press outside the list and its button closes it without returning the focus', () => {
  const rig = mountList();

  fireEvent.pointerDown(document.body);

  expect(rig.onClose).toHaveBeenCalledTimes(1);
  expect(rig.onClose).toHaveBeenCalledWith(false);
});

test('the list takes the focus as it opens', () => {
  const rig = mountList();

  expect(document.activeElement).toBe(rig.list);
});

test('the list scrolls its highlighted choice into view, and again when the highlight moves', () => {
  const rig = mountList();

  expect(scrollCalls).toEqual([{ id: 'side-option-1', options: { block: 'nearest' } }]);

  fireEvent.keyDown(rig.list, { key: 'ArrowDown' });

  expect(scrollCalls.map((call) => call.id)).toEqual(['side-option-1', 'side-option-3']);
});

test('a list with no choices opens without a choice to scroll to', () => {
  expect(() => mountList({ options: [] })).not.toThrow();
  expect(scrollCalls).toEqual([]);
});

test('a click chooses an open choice and never a closed one', () => {
  const rig = mountList();
  const choices = screen.getAllByRole('option');

  fireEvent.click(choices[1]);
  fireEvent.click(choices[2]);
  fireEvent.click(choices[3]);

  expect(rig.onChoose.mock.calls).toEqual([['limit'], ['stopLimit']]);
});

test('Enter chooses the highlighted choice', () => {
  const rig = mountList();

  fireEvent.keyDown(rig.list, { key: 'Enter' });

  expect(rig.onChoose.mock.calls).toEqual([['limit']]);
});

test('Enter chooses nothing when the highlight points past the choices', () => {
  const rig = mountList({ options: CHOICES.slice(0, 2) });
  rig.rerender({ options: CHOICES.slice(0, 1) });
  // A handler that threw would be reported to the page instead of reaching the caller.
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

  expect(() => fireEvent.keyDown(rig.list, { key: 'Enter' })).not.toThrow();
  expect(rig.onChoose).not.toHaveBeenCalled();
  expect(reportedPageErrors()).toEqual([]);
  expect(logged).not.toHaveBeenCalled();
});

test('hovering an open choice highlights it, and a closed one leaves the highlight where it was', () => {
  const rig = mountList();
  const choices = screen.getAllByRole('option');

  fireEvent.mouseMove(choices[2]);
  expect(rig.list.getAttribute('aria-activedescendant')).toBe('side-option-1');
  fireEvent.mouseMove(choices[3]);
  expect(rig.list.getAttribute('aria-activedescendant')).toBe('side-option-3');
  fireEvent.mouseMove(choices[0]);
  expect(rig.list.getAttribute('aria-activedescendant')).toBe('side-option-0');
});
