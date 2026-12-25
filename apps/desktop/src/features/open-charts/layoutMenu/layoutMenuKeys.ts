import type { KeyboardEvent } from 'react';
import { handleMenuKey } from '../../../shared/ui/popup/popupMenuKeys';

const LAYOUT_ROW_SELECTOR = '[data-layout-row]';
const LAYOUT_CHOICE_SELECTOR = '[role="menuitemradio"]';
const SYNC_SWITCH_SELECTOR = '[role="menuitemcheckbox"]';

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

function queryAll(menu: HTMLElement | null, selector: string): HTMLElement[] {
  if (menu === null) {
    return [];
  }
  return Array.from(menu.querySelectorAll<HTMLElement>(selector));
}

function layoutChoiceRows(menu: HTMLElement | null): HTMLElement[][] {
  return queryAll(menu, LAYOUT_ROW_SELECTOR)
    .map((row) => Array.from(row.querySelectorAll<HTMLElement>(LAYOUT_CHOICE_SELECTOR)))
    .filter((choices) => choices.length > 0);
}

function focusedSyncSwitch(menu: HTMLElement | null): HTMLElement | undefined {
  return queryAll(menu, SYNC_SWITCH_SELECTOR).find((syncSwitch) => syncSwitch === document.activeElement);
}

function verticalRows(menu: HTMLElement | null): HTMLElement[][] {
  return [...layoutChoiceRows(menu), ...queryAll(menu, SYNC_SWITCH_SELECTOR).map((syncSwitch) => [syncSwitch])];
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

/** A sync switch is a row of its own, so horizontal keys leave focus where it is. */
function focusHorizontal(menu: HTMLElement | null, step: number): void {
  if (focusedSyncSwitch(menu) !== undefined) {
    return;
  }
  const choices = layoutChoiceRows(menu).flat();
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

/** Space and Enter toggle the switch; consuming them keeps the shared keys from closing the menu. */
function pressSyncSwitch(event: KeyboardEvent<HTMLElement>, menu: HTMLElement | null): boolean {
  if (event.key !== ' ' && event.key !== 'Enter') {
    return false;
  }
  const focusedSwitch = focusedSyncSwitch(menu);
  if (focusedSwitch === undefined) {
    return false;
  }
  event.preventDefault();
  focusedSwitch.click();
  return true;
}

export function handleLayoutMenuKey(
  event: KeyboardEvent<HTMLElement>,
  menu: HTMLElement | null,
  onClose: () => void,
): void {
  if (pressSyncSwitch(event, menu)) {
    return;
  }
  const horizontalStep = HORIZONTAL_STEPS.get(event.key);
  if (horizontalStep !== undefined) {
    event.preventDefault();
    focusHorizontal(menu, horizontalStep);
    return;
  }
  const verticalStep = VERTICAL_STEPS.get(event.key);
  if (verticalStep !== undefined) {
    event.preventDefault();
    focusVertical(verticalRows(menu), verticalStep);
    return;
  }
  handleMenuKey(event, menu, onClose);
}
