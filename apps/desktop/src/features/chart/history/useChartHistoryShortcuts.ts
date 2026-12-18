import { useEffect } from 'react';
import { isCommandHeld } from '../../../shared/ui/keyboard/shortcutKeys';
import { dialogOrMenuOwnsKeyboard } from '../../../shared/ui/popup/popupKeyboardOwnership';
import { offersTextEditing } from '../../../shared/ui/textEditing/textEditingTarget';
import { useChartHistoryCommands } from './ChartHistoryProvider';

const LATIN_LETTER = /^[a-z]$/;

/**
 * The letter a key event types, from the character the layout prints on the key; only a key that types
 * no Latin letter falls back to its physical key, which layouts swapping Y and Z leave in place.
 */
function shortcutLetter(event: KeyboardEvent): string | null {
  const typed = event.key.toLowerCase();
  if (LATIN_LETTER.test(typed)) {
    return typed;
  }
  if (event.code === 'KeyZ') {
    return 'z';
  }
  if (event.code === 'KeyY') {
    return 'y';
  }
  return null;
}

/**
 * What a key event asks of the history: Cmd+Z and Cmd+Shift+Z on macOS, Ctrl+Z and Ctrl+Y or Ctrl+Shift+Z
 * elsewhere, and null for every other key.
 */
function historyCommandOf(event: KeyboardEvent, macos: boolean): 'undo' | 'redo' | null {
  if (!isCommandHeld(event, macos)) {
    return null;
  }
  const letter = shortcutLetter(event);
  if (letter === 'z') {
    return event.shiftKey ? 'redo' : 'undo';
  }
  return letter === 'y' && !event.shiftKey && !macos ? 'redo' : null;
}

/** The undo and redo keys of the platform the app runs on; a text field, a dialog or an open menu keeps its keys. */
export function useChartHistoryShortcuts(macos: boolean): void {
  const commands = useChartHistoryCommands();

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const command = historyCommandOf(event, macos);
      if (command === null || offersTextEditing(event.target) || dialogOrMenuOwnsKeyboard()) {
        return;
      }
      event.preventDefault();
      commands[command]();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [commands, macos]);
}
