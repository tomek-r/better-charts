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

/** Each chart count's layout choices, in the order the rows come in. */
function layoutChoiceRows(menu: HTMLElement | null): HTMLElement[][] {
  if (menu === null) {
    return [];
  }
  return Array.from(menu.querySelectorAll<HTMLElement>(LAYOUT_ROW_SELECTOR))
    .map((row) => Array.from(row.querySelectorAll<HTMLElement>(LAYOUT_CHOICE_SELECTOR)))
    .filter((choices) => choices.length > 0);
}

/** The sync switches under the layouts, in the order they come in. */
function syncSwitches(menu: HTMLElement | null): HTMLElement[] {
  if (menu === null) {
    return [];
  }
  return Array.from(menu.querySelectorAll<HTMLElement>(SYNC_SWITCH_SELECTOR));
}

/** Every row the vertical keys walk: the layouts first, then each switch on a row of its own. */
function menuRows(menu: HTMLElement | null): HTMLElement[][] {
  return [...layoutChoiceRows(menu), ...syncSwitches(menu).map((syncSwitch) => [syncSwitch])];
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

/** Walks the layouts left and right, and stays on a sync switch, which is a row of its own. */
function focusHorizontal(menu: HTMLElement | null, step: number): void {
  if (syncSwitches(menu).some((syncSwitch) => syncSwitch === document.activeElement)) {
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

/** Presses the sync switch the keyboard is on: Space and Enter turn it and never close the menu. */
function pressSyncSwitch(event: KeyboardEvent<HTMLElement>, menu: HTMLElement | null): boolean {
  if (event.key !== ' ' && event.key !== 'Enter') {
    return false;
  }
  const focused = syncSwitches(menu).find((syncSwitch) => syncSwitch === document.activeElement);
  if (focused === undefined) {
    return false;
  }
  event.preventDefault();
  focused.click();
  return true;
}

/** Walks the layout grid and the sync switches by arrow keys, and hands Home, End and Escape to the shared keys. */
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
    focusVertical(menuRows(menu), verticalStep);
    return;
  }
  handleMenuKey(event, menu, onClose);
}
