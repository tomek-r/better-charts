/** The shortcut as the platform writes it: Option on macOS, Alt elsewhere. */
export function altShortcutLabel(key: string, macos: boolean): string {
  return macos ? '⌥' + key : 'Alt+' + key;
}

/** Alt alone, with no other modifier held: Option on macOS, Alt everywhere else. */
export function isAltOnly(event: KeyboardEvent): boolean {
  return event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}
