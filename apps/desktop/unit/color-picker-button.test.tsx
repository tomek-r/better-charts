// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ColorPickerButton } from '../src/shared/ui/colorPicker/ColorPickerButton';
import type { LineOptions } from '../src/shared/ui/colorPicker/LineOptionsSection';

/**
 * The popover the trigger opens, wrapped so a case can keep the close callback it was handed: once the
 * trigger is gone no click, key or pointer reaches that callback, yet it may still arrive.
 */
const popoverProbe = vi.hoisted(() => ({
  onClose: undefined as ((returnFocus: boolean) => void) | undefined,
}));

vi.mock('../src/shared/ui/colorPicker/ColorPickerPopover', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/shared/ui/colorPicker/ColorPickerPopover')>();
  const RealPopover = actual.ColorPickerPopover;
  return {
    ColorPickerPopover: (props: ComponentProps<typeof RealPopover>) => {
      popoverProbe.onClose = props.onClose;
      return <RealPopover {...props} />;
    },
  };
});

const LABEL = 'POC colour';
const STORED_COLOR = '#0a1b2c';
const FALLBACK_COLOR = '#000000';
const noop = (): void => undefined;

/** jsdom leaves out the observer the popover watches its own size with, though nothing here has a size. */
class SilentResizeObserver {
  observe = noop;
  disconnect = noop;
}

interface FaceCase {
  readonly name: string;
  readonly color: string;
  readonly shown: string;
  readonly invalid: 'false' | 'true';
}

/** A stored colour the picker can read, and one it must show as the fallback colour while flagging it. */
const FACE_CASES: readonly FaceCase[] = [
  { name: 'a colour it can read', color: STORED_COLOR, shown: STORED_COLOR, invalid: 'false' },
  { name: 'a colour it cannot read', color: '#12345', shown: FALLBACK_COLOR, invalid: 'true' },
];

const SHARED_LINE: LineOptions = {
  dashStyles: ['solid', 'dashed', 'dotted'],
  dashStyle: 'dashed',
  onDashStyleChange: noop,
};

interface LineCase {
  readonly name: string;
  readonly line: LineOptions;
  readonly sampleWidth: string;
}

/** A line that sets its own thickness, and one whose chart draws it one pixel wide with no thickness to set. */
const LINE_CASES: readonly LineCase[] = [
  {
    name: 'a line with a thickness to set',
    line: { ...SHARED_LINE, thickness: { width: 3, widths: [1, 3], onWidthChange: noop } },
    sampleWidth: '3',
  },
  { name: 'a line with no thickness to set', line: SHARED_LINE, sampleWidth: '1' },
];

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', SilentResizeObserver);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  popoverProbe.onClose = undefined;
});

/** What jsdom reports for one inline background, so no case leans on how it spells a colour. */
function inlineBackground(color: string): string {
  const sample = document.createElement('span');
  sample.style.backgroundColor = color;
  return sample.style.backgroundColor;
}

/** The one element the selector matches; a case whose element the page lacks fails here. */
function elementOf(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  if (element === null) {
    throw new Error(`no element matches ${selector}`);
  }
  return element;
}

/** Mounts a trigger that no case has opened yet, and hands it back. */
function renderTrigger(color: string, line?: LineOptions): HTMLElement {
  render(<ColorPickerButton label={LABEL} color={color} onColorChange={noop} line={line} />);
  return screen.getByRole('button', { name: LABEL });
}

/**
 * Asserts the trigger reads as closed: collapsed, controlling no dialog, and no dialog on the page. The
 * controls link is dropped on close because the dialog it named is gone.
 */
function expectPickerClosed(trigger: HTMLElement): void {
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(trigger.getAttribute('aria-controls')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
}

/** Clicks the trigger the way a user opens the picker, and hands back the trigger and the dialog. */
function openPicker(): { trigger: HTMLElement; dialog: HTMLElement } {
  const trigger = screen.getByRole('button', { name: LABEL });
  fireEvent.click(trigger);
  return { trigger, dialog: screen.getByRole('dialog', { name: `${LABEL} options` }) };
}

/** The close callback the open popover was handed, which the probe above keeps. */
function capturedClose(): (returnFocus: boolean) => void {
  const close = popoverProbe.onClose;
  if (close === undefined) {
    throw new Error('no popover was opened');
  }
  return close;
}

for (const face of FACE_CASES) {
  test(`the closed trigger fills its face with ${face.name} and reports whether it is readable`, () => {
    const trigger = renderTrigger(face.color);

    expect(elementOf('.color-face-fill').style.backgroundColor).toBe(inlineBackground(face.shown));
    expect(trigger.getAttribute('aria-invalid')).toBe(face.invalid);
    expectPickerClosed(trigger);
  });
}

test('the first click opens the picker on the trigger and the second click closes it', () => {
  const trigger = renderTrigger(STORED_COLOR);

  fireEvent.click(trigger);

  const dialog = screen.getByRole('dialog', { name: `${LABEL} options` });
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  expect(trigger.getAttribute('aria-controls')).toBe(dialog.id);
  expect(dialog.id).not.toBe('');

  fireEvent.click(trigger);

  expectPickerClosed(trigger);
});

test('Escape closes the picker and hands the focus back to the trigger', () => {
  renderTrigger(STORED_COLOR);
  const { trigger, dialog } = openPicker();
  expect(dialog.contains(document.activeElement)).toBe(true);

  fireEvent.keyDown(dialog, { key: 'Escape' });

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

test('a press outside closes the picker and leaves the focus where the press put it', () => {
  render(
    <>
      <ColorPickerButton label={LABEL} color={STORED_COLOR} onColorChange={noop} />
      <button type="button">Elsewhere</button>
    </>,
  );
  openPicker();
  const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
  elsewhere.focus();

  fireEvent.pointerDown(elsewhere);

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(elsewhere);
});

test('a close that arrives once the trigger is gone has no element to give the focus to', () => {
  const page = render(<ColorPickerButton label={LABEL} color={STORED_COLOR} onColorChange={noop} />);
  fireEvent.click(screen.getByRole('button', { name: LABEL }));
  const close = capturedClose();

  page.unmount();

  expect(() => close(true)).not.toThrow();
});

for (const lineCase of LINE_CASES) {
  test(`${lineCase.name} has its face drawn as a sample ${lineCase.sampleWidth} px wide`, () => {
    renderTrigger(STORED_COLOR, lineCase.line);

    expect(elementOf('.line-preview line').getAttribute('stroke-width')).toBe(lineCase.sampleWidth);
  });
}
