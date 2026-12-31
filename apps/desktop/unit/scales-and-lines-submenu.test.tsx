// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, expect, it, test, vi } from 'vitest';
import { ScalesAndLinesSubmenu } from '../src/features/chart/scalesAndLinesMenu/ScalesAndLinesSubmenu';
import { MENU_ROW_CLASS, type SubmenuOpening } from '../src/features/chart/scalesAndLinesMenu/scalesAndLinesMenuRows';
import { InertResizeObserver } from './helpers/inertResizeObserver';

/** The menu the opening row sits in, named so the role query tells it apart from the submenu it opens. */
const MENU_LABEL = 'Scales and lines';

/** The opening row's own text, which names its button for the focus checks. */
const OPENING_ROW_LABEL = 'Labels';

/** The submenu is named by the row that opens it, so the keyboard and assistive tech see the row's label. */
const SUBMENU_LABEL = OPENING_ROW_LABEL;

/** The two rows the submenu holds, named so the focus checks can tell them apart. */
const FIRST_ROW_LABEL = 'Symbol name label';
const SECOND_ROW_LABEL = 'Bid and ask labels';

/** What the harness hands the submenu, with the menu's own key handler that must not see the submenu's keys. */
interface HarnessProps {
  readonly opening: SubmenuOpening;
  readonly onClose: () => void;
  readonly onMenuKeyDown: () => void;
}

/** What the submenu needs to hang: its row, how it was opened, and who hears about a close. */
interface SubmenuUnderTestProps {
  readonly row: HTMLButtonElement;
  readonly opening: SubmenuOpening;
  readonly onClose: () => void;
}

/** The submenu as every test draws it: named by its row's label, holding the same two rows. */
function SubmenuUnderTest({ row, opening, onClose }: SubmenuUnderTestProps) {
  return (
    <ScalesAndLinesSubmenu label={SUBMENU_LABEL} row={row} opening={opening} onClose={onClose}>
      <button type="button" className={MENU_ROW_CLASS}>
        {FIRST_ROW_LABEL}
      </button>
      <button type="button" className={MENU_ROW_CLASS}>
        {SECOND_ROW_LABEL}
      </button>
    </ScalesAndLinesSubmenu>
  );
}

/** The page the submenu really hangs in: the panel, the menu inside it, and the submenu its row opens. */
function SubmenuHarness({ opening, onClose, onMenuKeyDown }: HarnessProps) {
  const rowRef = useRef<HTMLButtonElement>(null);
  const [row, setRow] = useState<HTMLButtonElement | null>(null);

  // The row exists only once the menu has rendered it; a hover comes from the pointer on a row that keeps the
  // focus, so the harness focuses the row before the submenu opens.
  useEffect(() => {
    const element = rowRef.current;
    if (element === null) {
      return;
    }
    if (opening === 'hover') {
      element.focus();
    }
    setRow(element);
  }, [opening]);

  return (
    <div>
      <div role="menu" aria-label={MENU_LABEL} onKeyDown={onMenuKeyDown}>
        <button ref={rowRef} type="button">
          {OPENING_ROW_LABEL}
        </button>
        {row === null ? null : <SubmenuUnderTest row={row} opening={opening} onClose={onClose} />}
      </div>
    </div>
  );
}

/** Renders the harness for an opening and hands back the spies it wired into the menu and the submenu. */
function renderHarness(opening: SubmenuOpening) {
  const onClose = vi.fn();
  const onMenuKeyDown = vi.fn();
  render(<SubmenuHarness opening={opening} onClose={onClose} onMenuKeyDown={onMenuKeyDown} />);
  return { onClose, onMenuKeyDown };
}

/** The button a role query finds by its text, so the focus checks read as label comparisons. */
function buttonNamed(label: string): HTMLElement {
  return screen.getByRole('button', { name: label });
}

/** The submenu measures its panel when it mounts, so every case gets an observer that never reports. */
function stubInertResizeObserver(): void {
  vi.stubGlobal('ResizeObserver', InertResizeObserver);
}

/** A case must not inherit the DOM or the globals of the case before it. */
function restoreTestEnvironment(): void {
  cleanup();
  vi.unstubAllGlobals();
}

beforeEach(stubInertResizeObserver);

afterEach(restoreTestEnvironment);

test('the submenu hangs from the panel, outside the menu', () => {
  renderHarness('hover');
  const menu = screen.getByRole('menu', { name: MENU_LABEL });
  const submenu = screen.getByRole('menu', { name: SUBMENU_LABEL });
  // The panel is the menu's parent, and the submenu is drawn into it rather than into the menu.
  expect(submenu.parentElement).toBe(menu.parentElement);
  expect(menu.contains(submenu)).toBe(false);
});

test('the submenu is a menu named by its label', () => {
  renderHarness('hover');
  const submenu = screen.getByRole('menu', { name: SUBMENU_LABEL });
  expect(submenu.getAttribute('aria-label')).toBe(SUBMENU_LABEL);
});

test('an activated row puts the focus on the first submenu row', () => {
  renderHarness('activate');
  expect(document.activeElement).toBe(buttonNamed(FIRST_ROW_LABEL));
});

test('a hovered row leaves the focus on the row that opened the submenu', () => {
  renderHarness('hover');
  expect(document.activeElement).toBe(buttonNamed(OPENING_ROW_LABEL));
});

it.each(['Escape', 'ArrowLeft'])('%s on a submenu row closes the submenu back to its row', (key) => {
  const { onClose, onMenuKeyDown } = renderHarness('activate');
  fireEvent.keyDown(buttonNamed(FIRST_ROW_LABEL), { key });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(buttonNamed(OPENING_ROW_LABEL));
  expect(onMenuKeyDown).not.toHaveBeenCalled();
});

test('ArrowDown on the last submenu row moves the focus to the first row', () => {
  renderHarness('activate');
  const firstRow = buttonNamed(FIRST_ROW_LABEL);
  const lastRow = buttonNamed(SECOND_ROW_LABEL);
  lastRow.focus();
  fireEvent.keyDown(lastRow, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(firstRow);
});

test('a row outside any panel draws no submenu', () => {
  const detachedRow = document.createElement('button');
  const draw = () => render(<SubmenuUnderTest row={detachedRow} opening="hover" onClose={vi.fn()} />);
  expect(draw).not.toThrow();
  expect(screen.queryByRole('menu', { name: SUBMENU_LABEL })).toBeNull();
});
