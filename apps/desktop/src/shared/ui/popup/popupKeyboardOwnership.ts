/**
 * Whether a popup (a drop-down list, a colour picker) is open. Popups are portalled to the body and own the
 * keyboard while open, so a window-level key shortcut cannot tell from the event target that Escape belongs
 * to the popup, and must check this first. The popup itself is looked for, not an expanded trigger: a button
 * that opened a dialog (the setup guide) also stays expanded, and that dialog must keep its own Escape.
 */
export function popupOwnsKeyboard(): boolean {
  return document.querySelector('.popup-surface') !== null;
}

/** Whether a dialog or an open menu owns the keyboard, so the chart's own shortcuts must stay out of the way. */
export function dialogOrMenuOwnsKeyboard(): boolean {
  return document.querySelector('[data-modal-dialog]') !== null || popupOwnsKeyboard() || toolFlyoutOpen();
}

/**
 * The rail's tool flyout, when open, owns Escape: it closes itself and restores focus, and its own
 * document-level handler stops the event from reaching the chart shortcuts. This is the guard for the
 * shortcuts that run BEFORE that handler (a window capture-phase listener), which cannot rely on it.
 */
export function toolFlyoutOpen(): boolean {
  return document.querySelector('.tool-flyout') !== null;
}
