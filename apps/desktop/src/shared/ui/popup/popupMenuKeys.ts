import type { KeyboardEvent } from 'react';

/** The rows of a menu the keys walk, in the order it draws them: its commands, radio and checkbox items. */
const ROW_SELECTOR = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]';

/** The row a menu opens on: the radio it has checked, never a switch row, which names no choice. */
const CHECKED_ROW_SELECTOR = '[role="menuitemradio"][aria-checked="true"]';

/** Whether a row can take the focus: a disabled row cannot, so it never receives it and the keys step over it. */
function isEnabledRow(row: HTMLElement): boolean {
  if (row.hasAttribute('disabled')) {
    return false;
  }
  return row.getAttribute('aria-disabled') !== 'true';
}

/** The menu's rows that a selector picks out, in the order they are drawn. */
function matchingRows(menu: HTMLElement | null, selector: string): HTMLElement[] {
  return menu === null ? [] : Array.from(menu.querySelectorAll<HTMLElement>(selector));
}

/** The rows a key may land on, in the order they are drawn; a menu of disabled rows leaves the focus alone. */
function menuRows(menu: HTMLElement | null): HTMLElement[] {
  return matchingRows(menu, ROW_SELECTOR).filter(isEnabledRow);
}

/** Which row a key moves the focus to: the one beside the focused row, or the menu's first or last. */
type RowTarget = 'next' | 'previous' | 'first' | 'last';

/** The row each key a menu answers to moves the focus to. */
const KEY_TARGETS = new Map<string, RowTarget>([
  ['ArrowDown', 'next'],
  ['ArrowUp', 'previous'],
  ['Home', 'first'],
  ['End', 'last'],
]);

/** Focuses one row of the menu: its first or its last, or the one beside the focused row, wrapping at the ends. */
function focusRow(menu: HTMLElement | null, target: RowTarget): void {
  const rows = menuRows(menu);
  if (rows.length === 0) {
    return;
  }
  if (target === 'first' || target === 'last') {
    rows.at(target === 'first' ? 0 : -1)?.focus();
    return;
  }
  const step = target === 'next' ? 1 : -1;
  const focused = rows.findIndex((row) => row === document.activeElement);
  rows.at(focused < 0 ? 0 : (focused + step + rows.length) % rows.length)?.focus();
}

/** Takes the focus as a menu opens, on the row it has chosen, so the keys walk on from there. */
export function focusCheckedRow(menu: HTMLElement | null): void {
  matchingRows(menu, CHECKED_ROW_SELECTOR).find(isEnabledRow)?.focus();
}

/** Takes the focus as a menu of commands opens, on its first row, so the keys walk it straight away. */
export function focusFirstRow(menu: HTMLElement | null): void {
  focusRow(menu, 'first');
}

/** Runs the key the menu answers to; Enter and Space are the rows' own, and every other key is the page's. */
export function handleMenuKey(event: KeyboardEvent<HTMLElement>, menu: HTMLElement | null, onClose: () => void): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    onClose();
    return;
  }
  const target = KEY_TARGETS.get(event.key);
  if (target === undefined) {
    return;
  }
  event.preventDefault();
  focusRow(menu, target);
}
