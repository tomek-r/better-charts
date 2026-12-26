// @vitest-environment jsdom
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PartialCloseVolumePopover } from '../src/features/partial-close/PartialCloseVolumePopover';
import type { PartialCloseLimits } from '../src/shared/trading/partialCloseVolume';

/** A 1.00 lot position: a quarter, a half and three quarters of it are all valid partial volumes. */
const WHOLE_LOT: PartialCloseLimits = { volume: '1.00', min: '0.10000000', step: '0.10000000' };

/** A 0.30 lot position: a quarter of it snaps to nothing, so that chip has no volume to offer. */
const THREE_STEPS: PartialCloseLimits = { volume: '0.30', min: '0.10000000', step: '0.10000000' };

/** A single minimum lot: half of it snaps to zero, below the minimum, so the field falls back to its minimum. */
const ONE_LOT: PartialCloseLimits = { volume: '0.10000000', min: '0.10000000', step: '0.10000000' };

/** A 0.2 minimum on a 0.1 step: closing 0.9 of it would leave less than the minimum behind. */
const WIDE_MINIMUM: PartialCloseLimits = { volume: '1.00', min: '0.20000000', step: '0.10000000' };

const TITLE = 'Close part of EURUSD BUY';

/** The simulated page has no layout, so scrolling into view is the one DOM call a case has to fake. */
const scrollIntoView = vi.fn<(options?: boolean | ScrollIntoViewOptions) => void>();

beforeEach(() => {
  scrollIntoView.mockClear();
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

/** Mounts the popover on one position's limits and records what it asks its caller to do. */
function mountPopover(limits: PartialCloseLimits) {
  const onConfirm = vi.fn<(volume: string | null) => void>();
  const onDismiss = vi.fn<() => void>();
  render(<PartialCloseVolumePopover title={TITLE} limits={limits} onConfirm={onConfirm} onDismiss={onDismiss} />);
  return { onConfirm, onDismiss };
}

/** The volume field as the input it is, so a case can read and type the text it holds. */
function volumeField(): HTMLInputElement {
  return screen.getByLabelText('Volume to close') as HTMLInputElement;
}

/** A button of the popover as the element it is, so a case can read whether it is disabled. */
function buttonNamed(name: string): HTMLButtonElement {
  return screen.getByRole('button', { name }) as HTMLButtonElement;
}

/** The popover's form, found by the title it carries as its accessible name. */
function popoverForm(): HTMLFormElement {
  return screen.getByRole('form', { name: TITLE }) as HTMLFormElement;
}

test('the form opens on the half preset of the position under its title, not on the minimum', () => {
  mountPopover(WHOLE_LOT);

  expect(screen.getByText(TITLE).tagName).toBe('STRONG');
  expect(volumeField().value).toBe('0.5');
});

test('a position whose half is not a valid partial volume opens on its formatted minimum', () => {
  mountPopover(ONE_LOT);

  expect(volumeField().value).toBe('0.1');
});

/** Each shortcut chip of a 1.00 lot position and the volume it writes into the field. */
const CHIP_VOLUMES: readonly { label: string; volume: string }[] = [
  { label: '25%', volume: '0.2' },
  { label: '50%', volume: '0.5' },
  { label: '75%', volume: '0.7' },
];

for (const chip of CHIP_VOLUMES) {
  test(`the ${chip.label} chip fills the volume field with ${chip.volume}`, () => {
    mountPopover(WHOLE_LOT);

    fireEvent.click(buttonNamed(chip.label));

    expect(volumeField().value).toBe(chip.volume);
  });
}

/** The chips of a 0.30 lot position: a quarter rounds below the 0.1 minimum, the other two are valid. */
const CHIP_DISABLED: readonly { label: string; disabled: boolean }[] = [
  { label: '25%', disabled: true },
  { label: '50%', disabled: false },
  { label: '75%', disabled: false },
];

for (const chip of CHIP_DISABLED) {
  test(`the ${chip.label} chip of a 0.30 lot position is ${chip.disabled ? 'disabled' : 'enabled'}`, () => {
    mountPopover(THREE_STEPS);

    expect(buttonNamed(chip.label).disabled).toBe(chip.disabled);
  });
}

test('the All chip writes the whole position volume and confirming then asks to close it all', () => {
  const { onConfirm } = mountPopover(WHOLE_LOT);

  fireEvent.click(buttonNamed('All'));
  expect(volumeField().value).toBe('1');

  fireEvent.submit(popoverForm());

  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onConfirm).toHaveBeenCalledWith(null);
});

test('Close is available on a valid volume and submitting confirms that exact volume', () => {
  const { onConfirm } = mountPopover(WHOLE_LOT);

  expect(buttonNamed('Close').disabled).toBe(false);

  fireEvent.submit(popoverForm());

  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onConfirm).toHaveBeenCalledWith('0.5');
});

test('an invalid volume leaves Close disabled and submits nothing', () => {
  const { onConfirm } = mountPopover(WHOLE_LOT);

  fireEvent.change(volumeField(), { target: { value: '0.05' } });
  expect(buttonNamed('Close').disabled).toBe(true);

  fireEvent.submit(popoverForm());

  expect(onConfirm).not.toHaveBeenCalled();
});

test('submitting cancels the submit event so the form never navigates', () => {
  const { onConfirm } = mountPopover(WHOLE_LOT);
  const submit = createEvent.submit(popoverForm());

  fireEvent(popoverForm(), submit);

  expect(submit.defaultPrevented).toBe(true);
  expect(onConfirm).toHaveBeenCalledWith('0.5');
});

test('a volume off the lot step is refused silently, with no message and no close/keep bar', () => {
  mountPopover(WHOLE_LOT);

  fireEvent.change(volumeField(), { target: { value: '0.11' } });

  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByLabelText('Close volume')).toBeNull();
  expect(buttonNamed('Close').disabled).toBe(true);
});

/** One invalid volume of a position and the exact sentence the popover puts in place of the close/keep bar. */
const MESSAGE_CASES: readonly { name: string; limits: PartialCloseLimits; typed: string; message: string }[] = [
  { name: 'an emptied field', limits: WHOLE_LOT, typed: '', message: 'Enter at least 0.1 units.' },
  { name: 'below the minimum', limits: WHOLE_LOT, typed: '0.05', message: 'Enter at least 0.1 units.' },
  { name: 'above the position', limits: WHOLE_LOT, typed: '2', message: 'The position is only 1 units.' },
  {
    name: 'a remainder below the minimum',
    limits: WIDE_MINIMUM,
    typed: '0.9',
    message: 'The amount left would be below the 0.2 units minimum. Close all instead.',
  },
];

for (const failure of MESSAGE_CASES) {
  test(`${failure.name} shows its message in place of the close/keep bar`, () => {
    mountPopover(failure.limits);

    fireEvent.change(volumeField(), { target: { value: failure.typed } });

    expect(screen.getByRole('alert').textContent).toBe(failure.message);
    expect(screen.queryByLabelText('Close volume')).toBeNull();
    expect(buttonNamed('Close').disabled).toBe(true);
  });
}

test('the close/keep bar shows the volume it holds and writes a moved position back into the field', () => {
  mountPopover(WHOLE_LOT);
  const slider = screen.getByLabelText('Close volume') as HTMLInputElement;

  expect(slider.getAttribute('aria-valuetext')).toBe('Close 0.5 of 1 units');
  expect(slider.value).toBe('5');
  expect(screen.getByText('Close 0.5')).toBeDefined();
  expect(screen.getByText('Keep 0.5')).toBeDefined();

  fireEvent.change(slider, { target: { value: '8' } });

  expect(volumeField().value).toBe('0.8');
});

test('Escape dismisses while the popover is mounted and stops listening once it is gone', () => {
  const { onDismiss } = mountPopover(WHOLE_LOT);

  fireEvent.keyDown(document, { key: 'Enter' });
  expect(onDismiss).not.toHaveBeenCalled();

  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onDismiss).toHaveBeenCalledTimes(1);

  cleanup();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onDismiss).toHaveBeenCalledTimes(1);
});

test('Cancel and the header dismiss button both ask the caller to dismiss', () => {
  const { onDismiss } = mountPopover(WHOLE_LOT);

  fireEvent.click(buttonNamed('Cancel'));
  fireEvent.click(buttonNamed('Dismiss partial close'));

  expect(onDismiss).toHaveBeenCalledTimes(2);
});

test('opening the popover brings the form into view at its nearest edge', () => {
  mountPopover(WHOLE_LOT);

  expect(scrollIntoView).toHaveBeenCalledTimes(1);
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
});

test('changing the volume leaves the form where it is, without bringing it into view again', () => {
  mountPopover(WHOLE_LOT);

  fireEvent.change(volumeField(), { target: { value: '0.2' } });

  expect(scrollIntoView).toHaveBeenCalledTimes(1);
});
