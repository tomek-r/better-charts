import type { KeyboardEvent } from 'react';
import { handleMenuKey } from '../../../shared/ui/popup/popupMenuKeys';

const LAYOUT_ROW_SELECTOR = '[data-layout-row]';
const LAYOUT_CHOICE_SELECTOR = '[role="menuitemradio"]';

const HORIZONTAL_STEPS = new Map<string, number>([
  ['ArrowLeft', -1],
  ['ArrowRight', 1],
]);

const VERTICAL_STEPS = new Map<string, number>([
  ['ArrowUp', -1],
  ['ArrowDown', 1],
]);

interface ChoiceSlot {
  readonly rowIndex: number;
  readonly columnIndex: number;
}

function layoutRows(menu: HTMLElement | null): HTMLElement[][] {
  if (menu === null) {
    return [];
  }
  return Array.from(menu.querySelectorAll<HTMLElement>(LAYOUT_ROW_SELECTOR))
    .map((row) => Array.from(row.querySelectorAll<HTMLElement>(LAYOUT_CHOICE_SELECTOR)))
    .filter((choices) => choices.length > 0);
}

function wrapIndex(index: number, length: number): number {
  return ((index % length) + length) % length;
}

function focusedSlot(rows: readonly (readonly HTMLElement[])[]): ChoiceSlot | undefined {
  for (const [rowIndex, choices] of rows.entries()) {
    const columnIndex = choices.findIndex((choice) => choice === document.activeElement);
    if (columnIndex >= 0) {
      return { rowIndex, columnIndex };
    }
  }
  return undefined;
}

function focusHorizontal(rows: readonly (readonly HTMLElement[])[], step: number): void {
  const choices = rows.flat();
  if (choices.length === 0) {
    return;
  }
  const currentIndex = choices.findIndex((choice) => choice === document.activeElement);
  if (currentIndex < 0) {
    choices[0]?.focus();
    return;
  }
  choices[wrapIndex(currentIndex + step, choices.length)]?.focus();
}

function focusVertical(rows: readonly (readonly HTMLElement[])[], step: number): void {
  if (rows.length === 0) {
    return;
  }
  const slot = focusedSlot(rows);
  if (slot === undefined) {
    rows[0]?.[0]?.focus();
    return;
  }
  const targetRow = rows[wrapIndex(slot.rowIndex + step, rows.length)];
  if (targetRow === undefined || targetRow.length === 0) {
    return;
  }
  const columnIndex = Math.min(slot.columnIndex, targetRow.length - 1);
  targetRow[columnIndex]?.focus();
}

/** Walks the layout grid by arrow keys, and hands Home, End and Escape to the shared menu keys. */
export function handleLayoutMenuKey(
  event: KeyboardEvent<HTMLElement>,
  menu: HTMLElement | null,
  onClose: () => void,
): void {
  const horizontalStep = HORIZONTAL_STEPS.get(event.key);
  if (horizontalStep !== undefined) {
    event.preventDefault();
    focusHorizontal(layoutRows(menu), horizontalStep);
    return;
  }
  const verticalStep = VERTICAL_STEPS.get(event.key);
  if (verticalStep !== undefined) {
    event.preventDefault();
    focusVertical(layoutRows(menu), verticalStep);
    return;
  }
  handleMenuKey(event, menu, onClose);
}
