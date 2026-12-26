// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps, ReactElement, RefObject } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { ColorPickerPopover } from '../src/shared/ui/colorPicker/ColorPickerPopover';

/** The callbacks the open colour editor was handed, which a case may still call once the panel is gone. */
const editorProbe = vi.hoisted(() => ({
  close: undefined as (() => void) | undefined,
  add: undefined as ((color: string) => void) | undefined,
}));

/** The editor module the panel imports, so the wrapper below keeps the editor's own prop types. */
type EditorModule = typeof import('../src/shared/ui/colorPicker/CustomColorEditor');

vi.mock('../src/shared/ui/colorPicker/CustomColorEditor', async (importOriginal) => {
  const { CustomColorEditor: Editor } = await importOriginal<EditorModule>();
  return {
    CustomColorEditor: (props: ComponentProps<typeof Editor>) => {
      editorProbe.close = props.onClose;
      editorProbe.add = props.onAdd;
      return <Editor {...props} />;
    },
  };
});

/** The key the picker keeps the user's own colours under, so a case can seed one saved earlier. */
const SAVED_COLOURS_KEY = 'better-charts.custom-colors.v1';
const PANEL_LABEL = 'Line colour';
const ADD_BUTTON = 'Add custom colour';
/** An anchor with no box: placement stays out of what these cases watch. */
const NO_ANCHOR: RefObject<HTMLElement | null> = { current: null };
const noop = (): void => undefined;

/** The panel as a line's colour picker shows it, portalled to the page body. */
function colourPanel(color: string): ReactElement {
  return (
    <ColorPickerPopover
      label={PANEL_LABEL}
      color={color}
      onColorChange={noop}
      id="line-colour"
      anchorRef={NO_ANCHOR}
      onClose={noop}
    />
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  editorProbe.close = undefined;
  editorProbe.add = undefined;
});

/** Which control of the panel holds the focus once it has attached, for the colour it opened on. */
interface OpenFocusCase {
  readonly name: string;
  /** The colours the user saved before the panel opened. */
  readonly saved: readonly string[];
  readonly color: string;
  /** The control that must hold the focus, named by its hex code. */
  readonly focused: string;
}

const OPEN_FOCUS_CASES: readonly OpenFocusCase[] = [
  { name: 'the preset of a palette colour', saved: [], color: '#F23645', focused: '#f23645' },
  { name: 'the saved swatch of the colour in use', saved: ['#0a0b0c'], color: '#0a0b0c', focused: '#0a0b0c' },
  { name: 'the first control, no swatch in use', saved: [], color: '#44556680', focused: '#ffffff' },
];

for (const openCase of OPEN_FOCUS_CASES) {
  test(`the panel takes the focus into ${openCase.name}`, () => {
    localStorage.setItem(SAVED_COLOURS_KEY, JSON.stringify(openCase.saved));
    render(colourPanel(openCase.color));

    expect(document.activeElement).toBe(screen.getByRole('button', { name: openCase.focused }));
  });
}

test('a render after the attach leaves the focus where the user moved it', () => {
  const view = render(colourPanel('#f23645'));
  const add = screen.getByRole('button', { name: ADD_BUTTON });
  add.focus();

  view.rerender(colourPanel('#2962ff'));

  expect(document.activeElement).toBe(add);
});

test('unmounting the panel leaves no popover behind and nothing it holds throws', () => {
  const view = render(colourPanel('#f23645'));

  expect(() => view.unmount()).not.toThrow();
  expect(document.querySelector('.color-popover')).toBeNull();
});

/** The callbacks the open editor was handed; a case that opened no editor fails here. */
function editorCallbacks(): { close: () => void; add: (color: string) => void } {
  const close = editorProbe.close;
  const add = editorProbe.add;
  if (close === undefined || add === undefined) {
    throw new Error('no colour editor is open');
  }
  return { close, add };
}

test('an editor callback that arrives once the panel is gone has no add button to focus', () => {
  const view = render(colourPanel('#0a0b0c'));
  fireEvent.click(screen.getByRole('button', { name: ADD_BUTTON }));
  const { close, add } = editorCallbacks();

  view.unmount();

  expect(() => close()).not.toThrow();
  expect(() => add('#778899')).not.toThrow();
});
