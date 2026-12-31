// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { RefObject } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { ColorPickerPopover } from '../src/shared/ui/colorPicker/ColorPickerPopover';
import { spyPopoverCallbacks } from './helpers/colorPickerPopoverSpies';

/** The key the picker keeps the user's own colours under, so a case can seed and read what it saved. */
const CUSTOM_COLORS_KEY = 'better-charts.custom-colors.v1';
const LABEL = 'Fill';
const POPOVER_ID = 'fill-color';
/** An anchor that is not laid out: placement stays out of what a case watches. */
const ANCHOR: RefObject<HTMLElement | null> = { current: null };
const ADD_BUTTON = 'Add custom colour';
const HEX_FIELD = 'Hex colour';

interface PopoverRig {
  /** The colour the panel handed to the line. */
  readonly onColorChange: (color: string) => void;
  /** How the panel asked to be closed, and whether focus should come back to the anchor. */
  readonly onClose: (returnFocus: boolean) => void;
  /** Renders the panel again on another colour, with a fresh colour sink when a case wants one. */
  rerender(color: string, onColorChange?: (color: string) => void): void;
}

/** The panel as a line's colour popover shows it: named by `label` and portalled to the page body. */
function panel(color: string, onColorChange: (color: string) => void, onClose: (returnFocus: boolean) => void) {
  return (
    <ColorPickerPopover
      label={LABEL}
      color={color}
      onColorChange={onColorChange}
      id={POPOVER_ID}
      anchorRef={ANCHOR}
      onClose={onClose}
    />
  );
}

/** Mounts the panel on `color` with both of its callbacks spied on. */
function renderPopover(color: string): PopoverRig {
  const { onColorChange, onClose } = spyPopoverCallbacks();
  const view = (nextColor: string, nextSink: (color: string) => void) => panel(nextColor, nextSink, onClose);
  const { rerender } = render(view(color, onColorChange));
  return {
    onColorChange,
    onClose,
    rerender: (nextColor, nextSink) => rerender(view(nextColor, nextSink ?? onColorChange)),
  };
}

/** The swatches of the group named `groupName` as `hex=pressed`, in row order, without the "+" button. */
function swatchesOf(groupName: string): string[] {
  const group = screen.getByRole('group', { name: groupName });
  const swatches = group.querySelectorAll<HTMLElement>('.color-swatch:not(.color-add)');
  return Array.from(
    swatches,
    (swatch) => `${swatch.getAttribute('aria-label') ?? ''}=${swatch.getAttribute('aria-pressed')}`,
  );
}

/** Presses `key` on `target` as the keyboard does; true when the panel cancelled the browser's default. */
function pressKey(target: Element, key: string): boolean {
  const press = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  act(() => {
    target.dispatchEvent(press);
  });
  return press.defaultPrevented;
}

/** Opens the custom editor with "+" and adds the colour it opens on, which is the panel's current one. */
function addShownColor(): void {
  fireEvent.click(screen.getByRole('button', { name: ADD_BUTTON }));
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

test('the preset swatch of the colour in use is the only preset reported as pressed', () => {
  renderPopover('#F23645');

  const pressed = swatchesOf('Preset colours').filter((swatch) => swatch.endsWith('=true'));
  expect(pressed).toEqual(['#f23645=true']);
});

test('the preset grid is laid out in ten equal columns', () => {
  renderPopover('#123456');

  expect(screen.getByRole('group', { name: 'Preset colours' }).style.gridTemplateColumns).toBe('repeat(10, 1fr)');
});

test('the custom swatch of the colour in use is pressed and the other saved colours are not', () => {
  localStorage.setItem(CUSTOM_COLORS_KEY, JSON.stringify(['#123456', '#654321']));
  renderPopover('#123456');

  expect(swatchesOf('Custom colours')).toEqual(['#123456=true', '#654321=false']);
});

test('"+" opens the custom editor and a second press closes it again', () => {
  renderPopover('#123456');
  const add = screen.getByRole('button', { name: ADD_BUTTON });

  fireEvent.click(add);
  expect(screen.getByLabelText(HEX_FIELD)).toBeTruthy();

  fireEvent.click(add);
  expect(screen.queryByLabelText(HEX_FIELD)).toBeNull();
});

test('Escape in the custom editor closes the editor alone and puts focus back on "+"', () => {
  const rig = renderPopover('#123456');
  fireEvent.click(screen.getByRole('button', { name: ADD_BUTTON }));

  pressKey(screen.getByLabelText(HEX_FIELD), 'Escape');

  expect(screen.queryByLabelText(HEX_FIELD)).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: ADD_BUTTON }));
  expect(rig.onClose).not.toHaveBeenCalled();
});

test('Add saves the colour, offers it in the custom row and recolours the line at the opacity in use', () => {
  const rig = renderPopover('#12345680');

  addShownColor();

  expect(screen.queryByLabelText(HEX_FIELD)).toBeNull();
  expect(swatchesOf('Custom colours')).toEqual(['#123456=true']);
  expect(localStorage.getItem(CUSTOM_COLORS_KEY)).toBe('["#123456"]');
  expect(rig.onColorChange).toHaveBeenCalledTimes(1);
  expect(rig.onColorChange).toHaveBeenCalledWith('#12345680');
});

test('Escape closes the panel asking for focus back, while another key does neither', () => {
  const rig = renderPopover('#123456');
  const dialog = screen.getByRole('dialog', { name: 'Fill options' });

  expect(pressKey(dialog, 'a')).toBe(false);
  expect(rig.onClose).not.toHaveBeenCalled();

  expect(pressKey(dialog, 'Escape')).toBe(true);
  expect(rig.onClose).toHaveBeenCalledTimes(1);
  expect(rig.onClose).toHaveBeenCalledWith(true);
});

test('Tab on the last field wraps to the first preset swatch and another key leaves focus alone', () => {
  renderPopover('#123456');
  const dialog = screen.getByRole('dialog', { name: 'Fill options' });
  const percent = screen.getByLabelText('Opacity percent');
  const firstSwatch = screen.getByRole('button', { name: '#ffffff' });

  percent.focus();
  expect(pressKey(dialog, 'a')).toBe(false);
  expect(document.activeElement).toBe(percent);

  expect(pressKey(dialog, 'Tab')).toBe(true);
  expect(document.activeElement).toBe(firstSwatch);
});

test('a colour added after the colour and the sink change takes the current colour, list and sink', () => {
  const rig = renderPopover('#123456');
  addShownColor();
  const sink = vi.fn<(color: string) => void>();

  rig.rerender('#44556680', sink);
  addShownColor();

  expect(sink).toHaveBeenCalledTimes(1);
  expect(sink).toHaveBeenCalledWith('#44556680');
  expect(rig.onColorChange).toHaveBeenCalledTimes(1);
  expect(swatchesOf('Custom colours')).toEqual(['#445566=true', '#123456=false']);
  expect(localStorage.getItem(CUSTOM_COLORS_KEY)).toBe('["#445566","#123456"]');
});
