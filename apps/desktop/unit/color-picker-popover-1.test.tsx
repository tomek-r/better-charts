// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { RefObject } from 'react';
import { afterEach, expect, test } from 'vitest';
import { ColorPickerPopover } from '../src/shared/ui/colorPicker/ColorPickerPopover';
import { spyPopoverCallbacks } from './helpers/colorPickerPopoverSpies';

/** jsdom has no ResizeObserver, and no case here resizes the popover, so watching its size reports nothing. */
class SimulatedResizeObserver implements ResizeObserver {
  observe(): void {
    // The page has no layout, so the popover's box never changes in a case.
  }

  unobserve(): void {
    // Nothing was observed.
  }

  disconnect(): void {
    // Nothing was observed.
  }
}

globalThis.ResizeObserver = SimulatedResizeObserver;

afterEach(cleanup);

/** The popover the page shows, the callbacks it reports to and the way to take it down again. */
interface PopoverRig {
  readonly popover: HTMLElement;
  readonly onColorChange: (color: string) => void;
  readonly onClose: (returnFocus: boolean) => void;
  unmount(): void;
}

function renderPopover(color: string): PopoverRig {
  const { onColorChange, onClose } = spyPopoverCallbacks();
  const anchorRef: RefObject<HTMLElement | null> = { current: document.createElement('button') };
  const rendered = render(
    <ColorPickerPopover
      label="EMA 20"
      color={color}
      onColorChange={onColorChange}
      id="ema-colour"
      anchorRef={anchorRef}
      onClose={onClose}
    />,
  );
  return {
    popover: screen.getByRole('dialog', { name: 'EMA 20 options' }),
    onColorChange,
    onClose,
    unmount: rendered.unmount,
  };
}

/** Presses Tab with or without Shift, answering with the event so a case sees whether it was consumed. */
function pressTab(target: HTMLElement, shiftKey: boolean): KeyboardEvent {
  const press = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
  fireEvent(target, press);
  return press;
}

/** The background the page writes for a hex code, so a case compares hex codes in the page's own spelling. */
function inlineBackground(hex: string): string {
  const probe = document.createElement('div');
  probe.style.backgroundColor = hex;
  return probe.style.backgroundColor;
}

test('the popover shows the preset grid, no colour editor, and sits under its anchor', () => {
  const { popover, unmount } = renderPopover('#ffffff');

  expect(popover.querySelectorAll('.color-grid .color-swatch').length).toBe(80);
  expect(screen.queryByLabelText('Hex colour')).toBeNull();
  expect(screen.getByLabelText('Add custom colour').getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByLabelText('#ffffff').style.backgroundColor).toBe(inlineBackground('#ffffff'));
  expect(popover.style.top).toBe('8px');
  expect(popover.style.left).toBe('8px');
  expect(popover.dataset.placement).toBe('below');

  unmount();
  expect(document.querySelector('.color-popover')).toBeNull();
});

/** The swatch the popover takes the focus to, for the colour it opens on. */
interface MountFocusCase {
  readonly name: string;
  readonly color: string;
  /** The swatch that must hold the focus, named by its hex code. */
  readonly swatch: string;
  /** Whether that swatch is the colour in use, so the picker reports it pressed. */
  readonly pressed: boolean;
}

const MOUNT_FOCUS_CASES: readonly MountFocusCase[] = [
  { name: 'a preset colour written in upper case', color: '#F23645', swatch: '#f23645', pressed: true },
  { name: 'a colour that is no preset', color: '#12345680', swatch: '#ffffff', pressed: false },
];

for (const mountCase of MOUNT_FOCUS_CASES) {
  test(`the popover opens with the focus on one swatch: ${mountCase.name}`, () => {
    renderPopover(mountCase.color);
    const focused = screen.getByLabelText(mountCase.swatch);

    expect(document.activeElement).toBe(focused);
    expect(focused.getAttribute('aria-pressed')).toBe(String(mountCase.pressed));
  });
}

/** Which control of the popover the focus starts on or must end up on. */
type FocusSpot = 'first' | 'middle' | 'last';

interface TrapCase {
  readonly name: string;
  readonly shiftKey: boolean;
  readonly from: FocusSpot;
  readonly to: FocusSpot;
  readonly prevented: boolean;
}

const TRAP_CASES: readonly TrapCase[] = [
  { name: 'Shift+Tab on the first swatch', shiftKey: true, from: 'first', to: 'last', prevented: true },
  { name: 'Tab on a middle control', shiftKey: false, from: 'middle', to: 'middle', prevented: false },
  { name: 'Shift+Tab on a middle control', shiftKey: true, from: 'middle', to: 'middle', prevented: false },
  { name: 'Tab on the last field', shiftKey: false, from: 'last', to: 'first', prevented: true },
];

for (const trapCase of TRAP_CASES) {
  test(`Tab never leaves the popover: ${trapCase.name}`, () => {
    const { popover } = renderPopover('#ffffff');
    const spot: Record<FocusSpot, HTMLElement> = {
      first: screen.getByLabelText('#ffffff'),
      middle: screen.getByLabelText('Add custom colour'),
      last: screen.getByLabelText('Opacity percent'),
    };
    spot[trapCase.from].focus();

    const press = pressTab(popover, trapCase.shiftKey);

    expect(press.defaultPrevented).toBe(trapCase.prevented);
    expect(document.activeElement).toBe(spot[trapCase.to]);
  });
}

test('picking a swatch reports its colour at the opacity already chosen', () => {
  const { onColorChange } = renderPopover('#2962ff80');

  fireEvent.click(screen.getByLabelText('#f23645'));

  expect(onColorChange).toHaveBeenCalledTimes(1);
  expect(onColorChange).toHaveBeenLastCalledWith('#f2364580');
});

test('a press outside the popover closes it without taking the focus back', () => {
  const { onClose } = renderPopover('#ffffff');
  const elsewhere = document.createElement('div');
  document.body.append(elsewhere);

  fireEvent.pointerDown(elsewhere);

  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenLastCalledWith(false);
});
