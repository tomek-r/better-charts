// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { Select, type SelectOption } from '../src/shared/ui/select/Select';

/** The choices on offer; every label differs from its value, so neither can stand for the other. */
const OPTIONS: readonly SelectOption[] = [
  { value: 'limit', label: 'Limit' },
  { value: 'market', label: 'Market' },
];

/** The change callback of a case that asserts on the rendered select alone. */
const noop = (): void => undefined;

/** The simulated page lays nothing out, so the placement effect watches this observer and never places. */
class PageResizeObserver implements ResizeObserver {
  observe = vi.fn<ResizeObserver['observe']>();
  unobserve = vi.fn<ResizeObserver['unobserve']>();
  disconnect = vi.fn<ResizeObserver['disconnect']>();
}

// The list scrolls the highlighted option into view, which the simulated page cannot do.
Element.prototype.scrollIntoView = (): void => undefined;
globalThis.ResizeObserver = PageResizeObserver;

afterEach(cleanup);

/** Renders the select with the shared props and opens its list with a click on the button that toggles it. */
function renderOpenSelect(): { readonly button: HTMLElement; readonly list: HTMLElement } {
  render(<Select options={OPTIONS} value="limit" onChange={noop} />);
  const button = screen.getByRole('button');
  fireEvent.click(button);
  return { button, list: screen.getByRole('listbox') };
}

/** The label the button shows, which is empty when no option holds the chosen value. */
function shownLabel(container: HTMLElement): string {
  return container.querySelector('.select-value')?.textContent ?? '';
}

const SHOWN_CASES: readonly { readonly name: string; readonly value: string; readonly label: string }[] = [
  { name: 'the chosen option', value: 'market', label: 'Market' },
  { name: 'a value that no option holds', value: 'twap', label: '' },
];

for (const shownCase of SHOWN_CASES) {
  test(`the button shows the label of ${shownCase.name}`, () => {
    const { container } = render(<Select options={OPTIONS} value={shownCase.value} onChange={noop} />);

    expect(shownLabel(container)).toBe(shownCase.label);
  });
}

type ClassCase = { readonly name: string; readonly className: string | undefined; readonly expected: string };

const CLASS_CASES: readonly ClassCase[] = [
  { name: 'no extra class', className: undefined, expected: 'select-button' },
  { name: 'an extra class', className: 'ticket-select', expected: 'select-button ticket-select' },
];

for (const classCase of CLASS_CASES) {
  test(`the button with ${classCase.name} is classed ${classCase.expected}`, () => {
    render(<Select className={classCase.className} options={OPTIONS} value="limit" onChange={noop} />);

    expect(screen.getByRole('button').className).toBe(classCase.expected);
  });
}

test('the button takes the id given, which names its list', () => {
  render(<Select id="ticket-symbol" options={OPTIONS} value="limit" onChange={noop} />);
  const button = screen.getByRole('button');

  fireEvent.click(button);

  expect(button.id).toBe('ticket-symbol');
  expect(screen.getByRole('listbox').getAttribute('aria-labelledby')).toBe('ticket-symbol');
});

test('without an id the button generates one and the list id extends it', () => {
  const { button, list } = renderOpenSelect();

  expect(button.id).not.toBe('');
  expect(list.id).toBe(`${button.id}-list`);
  expect(button.getAttribute('aria-controls')).toBe(list.id);
});

test('a click opens the list and a second click closes it again', () => {
  render(<Select options={OPTIONS} value="limit" onChange={noop} />);
  const button = screen.getByRole('button');

  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('listbox')).toBeNull();

  fireEvent.click(button);
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(button.getAttribute('aria-controls')).toBe(screen.getByRole('listbox').id);

  fireEvent.click(button);
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('listbox')).toBeNull();
});

const KEY_CASES: readonly { readonly key: string; readonly opens: boolean }[] = [
  { key: 'ArrowDown', opens: true },
  { key: 'ArrowUp', opens: true },
  { key: 'Enter', opens: false },
  { key: 'a', opens: false },
];

for (const keyCase of KEY_CASES) {
  test(`a ${keyCase.key} press ${keyCase.opens ? 'opens' : 'does not open'} the closed list`, () => {
    render(<Select options={OPTIONS} value="limit" onChange={noop} />);
    const button = screen.getByRole('button');

    const notPrevented = fireEvent.keyDown(button, { key: keyCase.key });

    expect(notPrevented).toBe(!keyCase.opens);
    expect(button.getAttribute('aria-expanded')).toBe(String(keyCase.opens));
    expect(screen.queryAllByRole('listbox')).toHaveLength(keyCase.opens ? 1 : 0);
  });
}

test('choosing an option reports its value, closes the list and hands the focus back', () => {
  const onChange = vi.fn<(value: string) => void>();
  render(<Select options={OPTIONS} value="limit" onChange={onChange} />);
  const button = screen.getByRole('button');
  fireEvent.click(button);

  fireEvent.click(screen.getAllByRole('option')[1]);

  expect(onChange.mock.calls).toEqual([['market']]);
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(button);
});

test('a press outside the open list closes it and leaves the focus off the button', () => {
  const { button } = renderOpenSelect();

  fireEvent.pointerDown(document.body);

  expect(screen.queryByRole('listbox')).toBeNull();
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).not.toBe(button);
});

/** A select its own change callback takes away, as a ticket that closes on any change would. */
function VanishingSelect(): ReactElement | null {
  const [shown, setShown] = useState(true);
  const vanish = (): void => flushSync(() => setShown(false));
  return shown ? <Select options={OPTIONS} value="limit" onChange={vanish} /> : null;
}

test('a select taken away by its own change callback still closes without a throw', () => {
  const thrown: unknown[] = [];
  const record = (event: ErrorEvent): void => {
    thrown.push(event.error);
    event.preventDefault();
  };
  window.addEventListener('error', record);
  render(<VanishingSelect />);
  fireEvent.click(screen.getByRole('button'));

  fireEvent.click(screen.getAllByRole('option')[0]);

  window.removeEventListener('error', record);
  expect(thrown).toEqual([]);
});
