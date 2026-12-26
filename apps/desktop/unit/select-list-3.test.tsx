// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { RefObject } from 'react';
import { afterEach, expect, test, vi, type Mock } from 'vitest';
import { SelectList, type SelectOption } from '../src/shared/ui/select/SelectList';

/** The id the list and its rows are named from. */
const LIST_ID = 'order-side';

/** The button that opened the list, which names it. */
const BUTTON_ID = 'order-side-button';

/** The choices the list shows: the chosen open one, a closed one, and a second open one. */
const OPTIONS: readonly SelectOption[] = [
  { value: 'buy', label: 'Buy', title: 'Buy at market' },
  { value: 'sell', label: 'Sell', disabled: true, title: 'Closed for the session' },
  { value: 'stop', label: 'Stop' },
];

/** What one row of `OPTIONS` shows while `buy` is chosen and the list has just opened. */
interface RowState {
  readonly label: string;
  /** The `aria-selected` attribute. */
  readonly selected: string;
  /** The `aria-disabled` attribute; null when the choice is open and carries none. */
  readonly disabled: string | null;
  /** The `data-active` attribute. */
  readonly active: string;
}

const ROW_STATES: readonly RowState[] = [
  { label: 'Buy', selected: 'true', disabled: null, active: 'true' },
  { label: 'Sell', selected: 'false', disabled: 'true', active: 'false' },
  { label: 'Stop', selected: 'false', disabled: null, active: 'false' },
];

/** The list is portalled to the page body, so in these cases no anchor stands beside it. */
const NO_ANCHOR: RefObject<HTMLElement | null> = { current: null };

// jsdom lays nothing out, so the row the list scrolls to stands in a no-op for the method jsdom lacks.
Element.prototype.scrollIntoView = () => undefined;

afterEach(cleanup);

interface ListRig {
  /** The portalled list. */
  readonly list: HTMLElement;
  /** Its rows, in the order of `OPTIONS`. */
  readonly rows: readonly HTMLElement[];
  /** The choices the list picked, one call per pick. */
  readonly onChoose: Mock<(value: string) => void>;
}

/** Renders the open list of `OPTIONS` with `buy` chosen, under `listClassName` when one is passed. */
function renderList(listClassName?: string): ListRig {
  const onChoose = vi.fn<(value: string) => void>();
  render(
    <SelectList
      id={LIST_ID}
      buttonId={BUTTON_ID}
      options={OPTIONS}
      value="buy"
      anchorRef={NO_ANCHOR}
      onChoose={onChoose}
      onClose={vi.fn<(returnFocus: boolean) => void>()}
      listClassName={listClassName}
    />,
  );
  return { list: screen.getByRole('listbox'), rows: screen.getAllByRole('option'), onChoose };
}

test('the rows carry selection, disability and activity one choice at a time', () => {
  const { list, rows } = renderList('select-compact');

  expect(list.getAttribute('class')).toBe('select-list popup-surface select-compact');
  expect(list.getAttribute('tabindex')).toBe('-1');
  expect(rows).toHaveLength(ROW_STATES.length);
  ROW_STATES.forEach((expected, index) => {
    const row = rows[index];
    expect(row.textContent, expected.label).toBe(`${expected.label}✓`);
    expect(row.getAttribute('aria-selected'), expected.label).toBe(expected.selected);
    expect(row.getAttribute('aria-disabled'), expected.label).toBe(expected.disabled);
    expect(row.getAttribute('data-active'), expected.label).toBe(expected.active);
  });
});

test('the list adds no class of its own when it is given none', () => {
  const { list } = renderList();

  expect(list.getAttribute('class')).toBe('select-list popup-surface');
});

test('typing a letter highlights the next open choice whose label starts with it', () => {
  const { list } = renderList();

  fireEvent.keyDown(list, { key: 's' });

  expect(list.getAttribute('aria-activedescendant')).toBe(`${LIST_ID}-option-2`);
});

test('typing a letter no choice starts with leaves the highlight alone', () => {
  const { list } = renderList();

  fireEvent.keyDown(list, { key: 'z' });

  expect(list.getAttribute('aria-activedescendant')).toBe(`${LIST_ID}-option-0`);
});

test('releasing the space bar picks the highlighted choice and cancels the key', () => {
  const { list, onChoose } = renderList();

  const notCancelled = fireEvent.keyUp(list, { key: ' ' });

  expect(onChoose.mock.calls).toEqual([['buy']]);
  expect(notCancelled).toBe(false);
});

test('releasing any other key picks nothing and is not cancelled', () => {
  const { list, onChoose } = renderList();

  const notCancelled = fireEvent.keyUp(list, { key: 'ArrowDown' });

  expect(onChoose).not.toHaveBeenCalled();
  expect(notCancelled).toBe(true);
});

test('moving the pointer onto an open row highlights it', () => {
  const { list, rows } = renderList();

  fireEvent.mouseMove(rows[2]);

  expect(list.getAttribute('aria-activedescendant')).toBe(`${LIST_ID}-option-2`);
});

test('clicking an open row picks its value', () => {
  const { rows, onChoose } = renderList();

  fireEvent.click(rows[2]);

  expect(onChoose.mock.calls).toEqual([['stop']]);
});
