// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import {
  ObjectTreeRemoveButton,
  ObjectTreeVisibilityButton,
  ROW_ACTION_CLASS,
  ROW_ACTION_ICON_CLASS,
} from '../src/features/object-tree/objectTreeRowActions';
import type { ToggleCommandLabels } from '../src/shared/ui/button/ToggleCommandButton';

/** The class object-tree.css styles on a row's action buttons, spelled out here instead of read from the export. */
const EXPECTED_ACTION_CLASS = 'object-tree-row-action';

/** The class object-tree.css sizes the glyph inside a row's action button with. */
const EXPECTED_ICON_CLASS = 'object-tree-action-icon';

/** What the visibility toggle does while the drawing is shown, and while it is hidden. */
const TOGGLE_LABELS: ToggleCommandLabels = { off: 'Hide EURUSD', on: 'Show EURUSD' };

/** The label the remove button carries as both its accessible name and its tooltip. */
const REMOVE_LABEL = 'Remove EURUSD';

/** How many stroked shapes one glyph draws. */
interface GlyphShape {
  readonly paths: number;
  readonly circles: number;
}

/** The eye: its lens path and its pupil. */
const EYE_SHAPE: GlyphShape = { paths: 1, circles: 1 };

/** The crossed eye: the eye plus the one diagonal cutting it. */
const CROSSED_EYE_SHAPE: GlyphShape = { paths: 2, circles: 1 };

/** The trash can: its four strokes and no circle. */
const TRASH_SHAPE: GlyphShape = { paths: 4, circles: 0 };

interface VisibilityCase {
  readonly name: string;
  readonly hidden: boolean;
  /** The label of the command pressing the toggle performs, which is also its tooltip. */
  readonly expectedLabel: string;
  readonly expectedPressed: 'true' | 'false';
  readonly expectedShape: GlyphShape;
}

/** The two faces of the visibility toggle: a shown drawing offers to hide it, a hidden one to show it. */
const VISIBILITY_CASES: readonly VisibilityCase[] = [
  {
    name: 'a shown drawing',
    hidden: false,
    expectedLabel: TOGGLE_LABELS.off,
    expectedPressed: 'false',
    expectedShape: EYE_SHAPE,
  },
  {
    name: 'a hidden drawing',
    hidden: true,
    expectedLabel: TOGGLE_LABELS.on,
    expectedPressed: 'true',
    expectedShape: CROSSED_EYE_SHAPE,
  },
];

afterEach(cleanup);

/** The single glyph a row action renders inside its button. */
function glyphOf(button: HTMLElement): SVGElement {
  const glyph = button.querySelector('svg');
  if (glyph === null) {
    throw new Error('the row action button rendered no glyph');
  }
  return glyph;
}

/** Asserts the class and the drawn shape of the glyph inside `button`. */
function expectGlyph(button: HTMLElement, shape: GlyphShape): void {
  const glyph = glyphOf(button);
  expect(glyph.getAttribute('class')).toBe(EXPECTED_ICON_CLASS);
  expect(glyph.querySelectorAll('path').length).toBe(shape.paths);
  expect(glyph.querySelectorAll('circle').length).toBe(shape.circles);
}

test('the row action classes are the ones object-tree.css styles', () => {
  expect(ROW_ACTION_CLASS).toBe(EXPECTED_ACTION_CLASS);
  expect(ROW_ACTION_ICON_CLASS).toBe(EXPECTED_ICON_CLASS);
});

for (const visibility of VISIBILITY_CASES) {
  test(`the visibility toggle of ${visibility.name} names the next command and shows its glyph`, () => {
    render(<ObjectTreeVisibilityButton labels={TOGGLE_LABELS} hidden={visibility.hidden} onToggle={vi.fn()} />);

    const button = screen.getByRole('button', { name: visibility.expectedLabel });

    expect(button.getAttribute('aria-label')).toBe(visibility.expectedLabel);
    expect(button.getAttribute('title')).toBe(visibility.expectedLabel);
    expect(button.getAttribute('aria-pressed')).toBe(visibility.expectedPressed);
    expect(button.className).toBe(EXPECTED_ACTION_CLASS);
    expectGlyph(button, visibility.expectedShape);
  });
}

for (const visibility of VISIBILITY_CASES) {
  test(`pressing the visibility toggle of ${visibility.name} asks its owner to flip it`, () => {
    const onToggle = vi.fn();
    render(<ObjectTreeVisibilityButton labels={TOGGLE_LABELS} hidden={visibility.hidden} onToggle={onToggle} />);

    fireEvent.click(screen.getByRole('button', { name: visibility.expectedLabel }));

    // The toggle wires the button straight to onClick={onToggle}, so the one call carries the click event.
    expect(onToggle.mock.calls).toEqual([[expect.objectContaining({ type: 'click' })]]);
    // The toggle is controlled: until the owner renders again, its own face stays as it was.
    expect(screen.getByRole('button').getAttribute('aria-pressed')).toBe(visibility.expectedPressed);
  });
}

test('the remove button carries its label as name and tooltip, the trash glyph and no press state', () => {
  render(<ObjectTreeRemoveButton label={REMOVE_LABEL} onRemove={vi.fn()} />);

  const button = screen.getByRole('button', { name: REMOVE_LABEL });

  expect(button.getAttribute('aria-label')).toBe(REMOVE_LABEL);
  expect(button.getAttribute('title')).toBe(REMOVE_LABEL);
  // A plain command, not a toggle, so it leaves the press state off.
  expect(button.getAttribute('aria-pressed')).toBeNull();
  expect(button.className).toBe(EXPECTED_ACTION_CLASS);
  expectGlyph(button, TRASH_SHAPE);
});

test('the remove button hands its press to its owner', () => {
  const onRemove = vi.fn();
  render(<ObjectTreeRemoveButton label={REMOVE_LABEL} onRemove={onRemove} />);

  fireEvent.click(screen.getByRole('button', { name: REMOVE_LABEL }));

  // The remove command also wires the button straight to onClick={onRemove}, so the call carries the click event.
  expect(onRemove.mock.calls).toEqual([[expect.objectContaining({ type: 'click' })]]);
});
