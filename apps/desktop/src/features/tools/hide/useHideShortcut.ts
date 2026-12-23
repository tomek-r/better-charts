import { useEffect } from 'react';
import { isControlAltOnly } from '../../../shared/ui/keyboard/shortcutKeys';
import { dialogOrMenuOwnsKeyboard } from '../../../shared/ui/popup/popupKeyboardOwnership';
import { offersTextEditing } from '../../../shared/ui/textEditing/textEditingTarget';

/** The key the hide shortcut presses, as the hide's tooltip spells it. */
export const HIDE_SHORTCUT_KEY = 'H';

/** The physical key the shortcut reads: Option rewrites the typed letter while it is held. */
const HIDE_SHORTCUT_CODE = 'Key' + HIDE_SHORTCUT_KEY;

/** Whether the press is the hide key and belongs to no text field, dialog or open menu. */
function hideKeyPressed(event: KeyboardEvent): boolean {
  if (event.code !== HIDE_SHORTCUT_CODE || event.repeat || !isControlAltOnly(event)) {
    return false;
  }
  return !offersTextEditing(event.target) && !dialogOrMenuOwnsKeyboard();
}

/**
 * The hide shortcut, Ctrl+Alt+H on every platform: Cmd+Option+H belongs to the system on macOS, so every
 * platform answers to Ctrl and Alt. A text field, a dialog or an open menu keeps its keys, and a held key
 * toggles nothing.
 */
export function useHideShortcut(toggle: () => void): void {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!hideKeyPressed(event)) {
        return;
      }
      event.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggle]);
}
