// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ModalDialog } from '../src/shared/ui/dialog/ModalDialog';
import { Select, type SelectOption } from '../src/shared/ui/select/Select';
import { doNothing, setUpSelectListPage, tearDownSelectListPage } from './helpers/selectListHarness';

const OPTIONS: readonly SelectOption[] = [
  { value: 'portable', label: 'MetaTrader 5 — portable data folder' },
  { value: 'standard', label: 'MetaTrader 5 — user data folder' },
];

beforeEach(() => {
  setUpSelectListPage();
  // jsdom implements no scrolling, which the list asks for as it moves its highlight.
  Element.prototype.scrollIntoView = doNothing;
});

afterEach(tearDownSelectListPage);

/** A select holding one option, which opens its list on a click. */
function DataFolderSelect() {
  return <Select ariaLabel="Data folder" options={OPTIONS} value="portable" onChange={() => undefined} />;
}

/** Opens the select and returns the list it portalled out of the page. */
function openList(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: 'Data folder' }));
  return screen.getByRole('listbox');
}

test('the list of a select inside the window lock is portalled into the lock', () => {
  const { container } = render(
    <div data-window-lock="">
      <DataFolderSelect />
    </div>,
  );

  expect(openList().parentElement).toBe(container.firstElementChild);
});

test('the list of a select outside the window lock is portalled into the body', () => {
  render(<DataFolderSelect />);

  expect(openList().parentElement).toBe(document.body);
});

test('a dialog the window lock stands over ignores Escape', () => {
  const onDismiss = vi.fn();
  render(
    <>
      <ModalDialog title="Behind the lock" onDismiss={onDismiss} />
      <div data-window-lock="" />
    </>,
  );

  fireEvent.keyDown(window, { key: 'Escape' });

  expect(onDismiss).not.toHaveBeenCalled();
});
