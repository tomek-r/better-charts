// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { TicketExitRow } from '../src/features/order-ticket/exits/TicketExitRow';

type RowProps = ComponentProps<typeof TicketExitRow>;

afterEach(cleanup);

/** The props an exit row starts with: the stop loss enabled, its price typed and its swap open. */
function stopLossRow(overrides: Partial<RowProps> = {}): RowProps {
  const defaults: RowProps = {
    label: 'Stop loss',
    ticksMode: false,
    on: true,
    onToggle: () => undefined,
    price: '1.08500',
    ticks: '25',
    onTicks: () => undefined,
    onPrice: () => undefined,
    onSwap: () => undefined,
    swapDisabled: false,
    priceInvalid: false,
  };
  return Object.assign(defaults, overrides);
}

/** Renders one exit row on the simulated page and hands back the container the row lives in. */
function renderRow(overrides: Partial<RowProps> = {}): HTMLElement {
  const { container } = render(<TicketExitRow {...stopLossRow(overrides)} />);
  return container;
}

/** The row's own element, the one that wears the enabled or off class. */
function rowRoot(container: HTMLElement): HTMLElement {
  const root = container.firstElementChild;
  if (!(root instanceof HTMLElement)) {
    throw new Error('the row rendered no root element');
  }
  return root;
}

/** The field around the value input, the swap button and the readout. */
function fieldOf(): HTMLElement {
  const field = screen.getByRole('button').parentElement;
  if (field === null) {
    throw new Error('the swap button sits outside a field');
  }
  return field;
}

/** The value input the row names after the exit and the unit it shows. */
function valueInput(name: string): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>(name);
}

/** Renders a price row whose edits go to the callback a case hands in, and focuses its value input. */
function focusPriceInput(onEditingChange?: (editing: boolean) => void): HTMLInputElement {
  renderRow({ onEditingChange });
  const input = valueInput('Stop loss price');
  act(() => {
    input.focus();
  });
  return input;
}

/** The two switch positions, with the classes they earn on the row and on its field. */
const SWITCH_POSITIONS: readonly { name: string; on: boolean; rowClass: string; fieldClass: string }[] = [
  { name: 'an enabled row', on: true, rowClass: 'ticket-exit', fieldClass: 'ticket-field' },
  { name: 'an off row', on: false, rowClass: 'ticket-exit off', fieldClass: 'ticket-field off' },
];

/** The two switch positions, and the state a flip of each reports back. */
const SWITCH_FLIPS: readonly { position: string; on: boolean; flipped: boolean }[] = [
  { position: 'an enabled row', on: true, flipped: false },
  { position: 'an off row', on: false, flipped: true },
];

/** What each unit mode shows: the named field, the unit it edits and the one the swap button offers. */
const UNIT_MODES: readonly {
  name: string;
  ticksMode: boolean;
  shown: string;
  placeholder: string;
  offers: string;
}[] = [
  { name: 'the price field', ticksMode: false, shown: 'price', placeholder: 'Price', offers: 'ticks' },
  { name: 'the ticks field', ticksMode: true, shown: 'ticks', placeholder: 'Ticks', offers: 'price' },
];

/** The price input's class with and without the invalid flag. */
const PRICE_SHAPES: readonly { name: string; priceInvalid: boolean; className: string }[] = [
  { name: 'a valid price', priceInvalid: false, className: 'ticket-value' },
  { name: 'an invalid price', priceInvalid: true, className: 'ticket-value invalid' },
];

/** The four ways the row's switch and the tick size fall out for the swap button. */
const SWAP_AVAILABILITY: readonly { name: string; swapDisabled: boolean; on: boolean; disabled: boolean }[] = [
  { name: 'on row, tick size known', swapDisabled: false, on: true, disabled: false },
  { name: 'off row, tick size known', swapDisabled: false, on: false, disabled: true },
  { name: 'on row, tick size unknown', swapDisabled: true, on: true, disabled: true },
  { name: 'off row, tick size unknown', swapDisabled: true, on: false, disabled: true },
];

/** What the readout shows in each unit mode, with the mirrored value typed and with it empty. */
const READOUTS: readonly { name: string; ticksMode: boolean; price: string; ticks: string; text: string }[] = [
  { name: 'a typed price', ticksMode: true, price: '1.08500', ticks: '25', text: '1.08500 price' },
  { name: 'an empty price', ticksMode: true, price: '', ticks: '25', text: '— price' },
  { name: 'typed ticks', ticksMode: false, price: '1.08500', ticks: '25', text: '25 ticks' },
  { name: 'empty ticks', ticksMode: false, price: '1.08500', ticks: '', text: '— ticks' },
];

for (const position of SWITCH_POSITIONS) {
  test(`${position.name} wears ${position.rowClass} and ${position.fieldClass}`, () => {
    const container = renderRow({ on: position.on });

    expect(rowRoot(container).className).toBe(position.rowClass);
    expect(fieldOf().className).toBe(position.fieldClass);
  });
}

for (const flip of SWITCH_FLIPS) {
  test(`flipping the switch of ${flip.position} reports ${flip.flipped}`, () => {
    const onToggle = vi.fn<(checked: boolean) => void>();
    renderRow({ on: flip.on, onToggle });
    const toggle = screen.getByRole<HTMLInputElement>('switch');

    expect(toggle.checked).toBe(flip.on);
    fireEvent.click(toggle);
    expect(onToggle.mock.calls).toEqual([[flip.flipped]]);
  });
}

test('the switch is named after the exit it enables', () => {
  renderRow();

  expect(screen.getByRole('switch').getAttribute('aria-label')).toBe('Stop loss enabled');
});

for (const mode of UNIT_MODES) {
  test(`the row label names the exit and the unit of ${mode.name}`, () => {
    renderRow({ ticksMode: mode.ticksMode });

    expect(screen.getByText(`Stop loss, ${mode.shown}`).className).toBe('ticket-row-label');
  });

  test(`${mode.name} is named for the exit and stays unspelled and enabled while the row is on`, () => {
    renderRow({ ticksMode: mode.ticksMode });
    const input = valueInput(`Stop loss ${mode.shown}`);

    expect(input.placeholder).toBe(mode.placeholder);
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(input.disabled).toBe(false);
  });

  test(`${mode.name} is disabled while the row is off`, () => {
    renderRow({ ticksMode: mode.ticksMode, on: false });

    expect(valueInput(`Stop loss ${mode.shown}`).disabled).toBe(true);
  });

  test(`the swap button offers ${mode.offers} while ${mode.name} shows`, () => {
    renderRow({ ticksMode: mode.ticksMode });
    const swap = screen.getByRole<HTMLButtonElement>('button');

    expect(swap.getAttribute('aria-label')).toBe(`Swap Stop loss input to ${mode.offers}`);
    expect(swap.getAttribute('title')).toBe(`Edit Stop loss in ${mode.offers}`);
  });
}

for (const shape of PRICE_SHAPES) {
  test(`the price input of ${shape.name} wears ${shape.className}`, () => {
    renderRow({ priceInvalid: shape.priceInvalid });

    expect(valueInput('Stop loss price').className).toBe(shape.className);
  });
}

for (const availability of SWAP_AVAILABILITY) {
  test(`${availability.name} leaves the swap button ${availability.disabled ? 'disabled' : 'enabled'}`, () => {
    renderRow({ swapDisabled: availability.swapDisabled, on: availability.on });

    expect(screen.getByRole<HTMLButtonElement>('button').disabled).toBe(availability.disabled);
  });
}

for (const readout of READOUTS) {
  test(`the readout shows ${readout.text} for ${readout.name}`, () => {
    renderRow({ ticksMode: readout.ticksMode, price: readout.price, ticks: readout.ticks });

    expect(screen.getByText(readout.text).className).toBe('ticket-unit ticket-unit-readout');
  });
}

test('the ticks input hands the typed value to onTicks', () => {
  const onTicks = vi.fn<(value: string) => void>();
  renderRow({ ticksMode: true, onTicks });

  fireEvent.change(valueInput('Stop loss ticks'), { target: { value: '40' } });

  expect(onTicks.mock.calls).toEqual([['40']]);
});

test('the price input hands the typed value to onPrice', () => {
  const onPrice = vi.fn<(value: string) => void>();
  renderRow({ ticksMode: false, onPrice });

  fireEvent.change(valueInput('Stop loss price'), { target: { value: '1.09000' } });

  expect(onPrice.mock.calls).toEqual([['1.09000']]);
});

test('clicking the swap button asks for the swap', () => {
  const onSwap = vi.fn<() => void>();
  renderRow({ onSwap });

  fireEvent.click(screen.getByRole<HTMLButtonElement>('button'));

  // The row wires the swap button straight to onClick={onSwap}, so the one call carries the click event.
  expect(onSwap.mock.calls).toEqual([[expect.objectContaining({ type: 'click' })]]);
});

test('an unknown tick size says in the title why the swap is off', () => {
  renderRow({ swapDisabled: true });

  expect(screen.getByRole('button').getAttribute('title')).toBe('Tick size unknown — conversion disabled');
});

test('focusing the value input reports the edit and leaving it reports the end', () => {
  const onEditingChange = vi.fn<(editing: boolean) => void>();
  const input = focusPriceInput(onEditingChange);

  act(() => {
    input.blur();
  });

  expect(onEditingChange.mock.calls).toEqual([[true], [false]]);
});

test('Enter leaves the value input and so ends the edit', () => {
  const onEditingChange = vi.fn<(editing: boolean) => void>();
  const input = focusPriceInput(onEditingChange);

  fireEvent.keyDown(input, { key: 'Enter' });

  expect(document.activeElement).not.toBe(input);
  expect(onEditingChange.mock.calls).toEqual([[true], [false]]);
});

test('a key that is not Enter keeps the value input focused and the edit open', () => {
  const onEditingChange = vi.fn<(editing: boolean) => void>();
  const input = focusPriceInput(onEditingChange);

  fireEvent.keyDown(input, { key: 'a' });

  expect(document.activeElement).toBe(input);
  expect(onEditingChange.mock.calls).toEqual([[true]]);
});

test('without an editing callback focus, keys and blur leave the row quiet', () => {
  const input = focusPriceInput();

  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.keyDown(input, { key: 'a' });
  expect(document.activeElement).toBe(input);

  act(() => {
    input.blur();
  });
  expect(document.activeElement).not.toBe(input);
});
