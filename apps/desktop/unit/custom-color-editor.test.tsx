// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, test, vi, type Mock } from 'vitest';
import { CustomColorEditor } from '../src/shared/ui/colorPicker/CustomColorEditor';

/** The colour the editor opens on: hue 20 at full saturation and brightness, which is this hex. */
const OPENING_COLOR = '#ff5500';

/** The same colour as the preview element spells it. */
const OPENING_PREVIEW = 'rgb(255, 85, 0)';

interface EditorRig {
  readonly field: HTMLInputElement;
  readonly preview: HTMLElement;
  readonly hueSlider: HTMLElement;
  readonly square: HTMLElement;
  readonly addButton: HTMLButtonElement;
  readonly onAdd: Mock<(color: string) => void>;
  readonly onClose: Mock<() => void>;
  readonly parentKeys: Mock<() => void>;
}

/** The one element the editor rendered under a class name. */
function part<T extends HTMLElement>(container: HTMLElement, className: string): T {
  const element = container.querySelector<T>(`.${className}`);
  if (element === null) {
    throw new Error(`the editor rendered no .${className}`);
  }
  return element;
}

/** Mounts the editor inside a parent that watches the keys the editor lets through. */
function renderEditor(): EditorRig {
  const onAdd = vi.fn<(color: string) => void>();
  const onClose = vi.fn<() => void>();
  const parentKeys = vi.fn<() => void>();
  const { container } = render(
    <div onKeyDown={parentKeys}>
      <CustomColorEditor initialColor={OPENING_COLOR} onAdd={onAdd} onClose={onClose} />
    </div>,
  );
  return {
    field: part<HTMLInputElement>(container, 'color-editor-hex'),
    preview: part<HTMLElement>(container, 'color-editor-preview'),
    hueSlider: part<HTMLElement>(container, 'color-editor-hue'),
    square: part<HTMLElement>(container, 'color-editor-square'),
    addButton: part<HTMLButtonElement>(container, 'color-editor-add'),
    onAdd,
    onClose,
    parentKeys,
  };
}

afterEach(cleanup);

test('the editor opens on the colour it was given', () => {
  const rig = renderEditor();

  expect(rig.field.value).toBe(OPENING_COLOR);
  expect(rig.preview.style.backgroundColor).toBe(OPENING_PREVIEW);
  expect(rig.hueSlider.getAttribute('aria-valuenow')).toBe('20');
  expect(rig.square.getAttribute('aria-valuetext')).toBe('saturation 100%, brightness 100%');
  expect(rig.field.getAttribute('aria-invalid')).toBe('false');
  expect(rig.field.getAttribute('spellcheck')).toBe('false');
  expect(rig.addButton.disabled).toBe(false);
});

test('the hex field takes the focus with its hex selected as the editor opens', () => {
  const rig = renderEditor();

  expect(document.activeElement).toBe(rig.field);
  expect(rig.field.selectionStart).toBe(0);
  expect(rig.field.selectionEnd).toBe(OPENING_COLOR.length);
});

interface TypedCase {
  readonly name: string;
  readonly text: string;
  readonly preview: string;
  readonly hue: string;
  readonly invalid: string;
}

/** What typing into the hex field leaves: the colour of the text, or the colour the editor already showed. */
const TYPED_CASES: readonly TypedCase[] = [
  { name: 'a full hex colour', text: '#00ff00', preview: 'rgb(0, 255, 0)', hue: '120', invalid: 'false' },
  { name: 'hex shorthand', text: '#0f0', preview: 'rgb(0, 255, 0)', hue: '120', invalid: 'false' },
  { name: 'text that is no colour', text: 'zz', preview: OPENING_PREVIEW, hue: '20', invalid: 'true' },
  { name: 'an empty field', text: '', preview: OPENING_PREVIEW, hue: '20', invalid: 'true' },
];

for (const typed of TYPED_CASES) {
  test(`typing ${typed.name} leaves the editor on ${typed.preview}`, () => {
    const rig = renderEditor();

    fireEvent.change(rig.field, { target: { value: typed.text } });

    expect(rig.field.value).toBe(typed.text);
    expect(rig.field.getAttribute('aria-invalid')).toBe(typed.invalid);
    expect(rig.addButton.disabled).toBe(typed.invalid === 'true');
    expect(rig.preview.style.backgroundColor).toBe(typed.preview);
    expect(rig.hueSlider.getAttribute('aria-valuenow')).toBe(typed.hue);
  });
}

test('picking a hue clears the typed text and keeps saturation and brightness', () => {
  const rig = renderEditor();

  fireEvent.change(rig.field, { target: { value: 'zz' } });
  fireEvent.keyDown(rig.hueSlider, { key: 'ArrowUp', shiftKey: true });

  expect(rig.hueSlider.getAttribute('aria-valuenow')).toBe('30');
  expect(rig.field.value).toBe('#ff8000');
  expect(rig.field.getAttribute('aria-invalid')).toBe('false');
  expect(rig.preview.style.backgroundColor).toBe('rgb(255, 128, 0)');
});

test('picking saturation and brightness clears the typed text and keeps the hue', () => {
  const rig = renderEditor();

  fireEvent.change(rig.field, { target: { value: 'zz' } });
  fireEvent.keyDown(rig.square, { key: 'ArrowDown' });

  expect(rig.square.getAttribute('aria-valuetext')).toBe('saturation 100%, brightness 99%');
  expect(rig.hueSlider.getAttribute('aria-valuenow')).toBe('20');
  expect(rig.field.value).toBe('#fc5400');
  expect(rig.field.getAttribute('aria-invalid')).toBe('false');
});

test('Add hands the colour on, and hands nothing on while the typed text is no colour', () => {
  const rig = renderEditor();

  fireEvent.click(rig.addButton);
  expect(rig.onAdd.mock.calls).toEqual([[OPENING_COLOR]]);

  fireEvent.change(rig.field, { target: { value: 'zz' } });
  fireEvent.click(rig.addButton);
  expect(rig.onAdd.mock.calls).toEqual([[OPENING_COLOR]]);
});

test('Enter in the hex field adds the typed colour and swallows the keystroke', () => {
  const rig = renderEditor();

  fireEvent.change(rig.field, { target: { value: '#00ff00' } });
  expect(fireEvent.keyDown(rig.field, { key: 'Enter' })).toBe(false);
  expect(rig.onAdd.mock.calls).toEqual([['#00ff00']]);

  fireEvent.change(rig.field, { target: { value: 'zz' } });
  expect(fireEvent.keyDown(rig.field, { key: 'Enter' })).toBe(false);
  expect(rig.onAdd.mock.calls).toEqual([['#00ff00']]);
});

test('a key other than Enter in the hex field neither adds nor swallows the keystroke', () => {
  const rig = renderEditor();

  expect(fireEvent.keyDown(rig.field, { key: 'a' })).toBe(true);
  expect(rig.onAdd).not.toHaveBeenCalled();
});

test('Escape closes the editor and keeps the key from the parent', () => {
  const rig = renderEditor();

  fireEvent.keyDown(rig.field, { key: 'a' });
  expect(rig.onClose).not.toHaveBeenCalled();
  expect(rig.parentKeys).toHaveBeenCalledTimes(1);

  fireEvent.keyDown(rig.field, { key: 'Escape' });
  expect(rig.onClose).toHaveBeenCalledTimes(1);
  expect(rig.parentKeys).toHaveBeenCalledTimes(1);
});
