import { useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useAppPlatform } from '../../../features/settings/AppSettingsProvider';
import { offersTextEditing } from '../textEditing/textEditingTarget';

/** Runs in its own task, so every key handler has answered before macOS is asked to show the pointer. */
const NEXT_TASK_MS = 0;

/** Keys a keydown reports for a bare modifier: the page handles none of them, so they hide no pointer. */
const MODIFIER_KEYS = new Set(['Alt', 'Control', 'Meta', 'Shift']);

/** Keys that take a character back out of a field. */
const ERASING_KEYS = new Set(['Backspace', 'Delete']);

/** Asks macOS to show the pointer: it returns on the next mouse move, so a refusal needs no report. */
function showMousePointer(): void {
  void invoke('show_mouse_pointer').catch(() => undefined);
}

/**
 * True when the key changes the text of the field its own keydown names: one character typed without Ctrl or
 * Cmd (Option with a letter included, which types a character), Backspace or Delete.
 */
function editsFieldText(event: KeyboardEvent): boolean {
  if (!offersTextEditing(event.target)) {
    return false;
  }
  if (ERASING_KEYS.has(event.key)) {
    return true;
  }
  return event.key.length === 1 && !event.ctrlKey && !event.metaKey;
}

/**
 * True when the keydown asks to show the pointer again: every key the page can consume does, whether a field has
 * the focus or not, except one that edits the text of a field and a bare modifier.
 */
function asksToShowPointer(event: KeyboardEvent): boolean {
  if (MODIFIER_KEYS.has(event.key)) {
    return false;
  }
  return !editsFieldText(event);
}

/**
 * Asks macOS to show the pointer again after every key the page handles, except a key that edits the text of the
 * field its own keydown names: the WebView hides the pointer while it consumes a key, and a held key hides it
 * again on every repeat. The key is judged from that keydown alone, because the field that had the focus may
 * have lost it by the time the task runs; the task asks once every handler has answered, so an Escape that
 * closes an editor or a search field shows the pointer while a letter typed into one leaves it hidden. Off
 * macOS nothing is asked.
 */
export function useKeepMousePointerShown(): void {
  const macos = useAppPlatform() === 'macos';

  useEffect(() => {
    if (!macos) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (!asksToShowPointer(event)) {
        return;
      }
      setTimeout(showMousePointer, NEXT_TASK_MS);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [macos]);
}
