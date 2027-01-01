// `:not(:disabled)` (not `[disabled]`) so controls inside a disabled fieldset are skipped too.
const FOCUSABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** The controls inside `container` the Tab key stops at, in document order. */
export function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

/**
 * Moves the focus one Tab stop inside `container`, wrapping at both ends: forwards, or backwards for Shift+Tab
 * (`backwards`). A container that holds nothing focusable takes the focus itself, so the keys still land inside it.
 */
export function cycleFocusInside(container: HTMLElement, backwards: boolean): void {
  const focusable = focusableElements(container);
  if (focusable.length === 0) {
    container.focus();
    return;
  }
  const current = focusable.findIndex((element) => element === document.activeElement);
  const step = backwards ? -1 : 1;
  const entry = backwards ? focusable.length - 1 : 0;
  const next = current === -1 ? entry : (current + step + focusable.length) % focusable.length;
  focusable[next]?.focus();
}
