/**
 * Marker on the surface that holds the window. The lock covers the rest of the page by layer: the surfaces that
 * stay above it — the update screen, the locked guide and the locked title bar strip — take it from the layer
 * tokens in tokens.css.
 */
export const WINDOW_LOCK_ATTRIBUTE = 'data-window-lock';

/**
 * Whether a lock holds the window and does not hold `panel`, so the panel is covered and takes no key. At most
 * one lock exists; a dialog opened before the lock runs its key listener first, so without this check Escape
 * would close the dialog under the lock.
 */
export function panelIsBehindWindowLock(panel: Element | null): boolean {
  if (panel === null) {
    return false;
  }
  const lock = document.querySelector(`[${WINDOW_LOCK_ATTRIBUTE}]`);
  return lock !== null && !lock.contains(panel);
}

/**
 * The element a popup opened from `anchor` is portalled into: the lock that holds the anchor, whose layer carries
 * the popup up with it, else the page body. Read as the popup opens, never while rendering.
 */
export function windowLockHost(anchor: Element | null): Element {
  return anchor?.closest(`[${WINDOW_LOCK_ATTRIBUTE}]`) ?? document.body;
}
