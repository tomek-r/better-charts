/** The shortcut as the platform writes it: Option on macOS, Alt elsewhere. */
export function altShortcutLabel(key: string, macos: boolean): string {
  return macos ? '⌥' + key : 'Alt+' + key;
}

/** The command shortcut as the platform writes it: Command on macOS, Ctrl elsewhere. */
export function commandShortcutLabel(key: string, macos: boolean): string {
  return macos ? '⌘' + key : 'Ctrl+' + key;
}

/** Alt alone, with no other modifier held: Option on macOS, Alt everywhere else. */
export function isAltOnly(event: KeyboardEvent): boolean {
  return event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

/** The platform's command key with neither the other one nor Alt: Cmd on macOS, Ctrl elsewhere. Shift is the caller's to read. */
export function isCommandHeld(event: KeyboardEvent, macos: boolean): boolean {
  const otherKeyHeld = macos ? event.ctrlKey : event.metaKey;
  const commandKeyHeld = macos ? event.metaKey : event.ctrlKey;
  return commandKeyHeld && !otherKeyHeld && !event.altKey;
}
