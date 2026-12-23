/**
 * The parts of a key press the shortcut matchers read: the key the browser reports and the modifiers
 * held. The letter beside them is left out, since Option rewrites it on macOS, so a shortcut matches
 * the physical `code` alone.
 */
export interface ShortcutKeyPress {
  readonly code: string;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}

/** A tool's keyboard binding as the plugin that declares it carries it. */
export interface ToolShortcut {
  /** The key the browser reports, so the layout the user types on does not matter. */
  readonly code: string;
  /** The letter the flyout shows for it. */
  readonly key: string;
  /** Shift held with Alt as well; a binding that leaves it out answers to Alt alone. */
  readonly shift?: true;
}

/** The shortcut as the platform writes it: Option on macOS, Alt elsewhere. */
export function altShortcutLabel(key: string, macos: boolean): string {
  return macos ? '⌥' + key : 'Alt+' + key;
}

/** A tool's shortcut as the platform writes it: ⌥⇧R on macOS, Alt+Shift+R elsewhere. */
export function toolShortcutLabel(shortcut: ToolShortcut, macos: boolean): string {
  return altShortcutLabel(shiftPrefix(shortcut, macos) + shortcut.key, macos);
}

/** Shift as the platform writes it, and nothing at all for a binding that holds Alt alone. */
function shiftPrefix(shortcut: ToolShortcut, macos: boolean): string {
  if (shortcut.shift !== true) {
    return '';
  }
  return macos ? '⇧' : 'Shift+';
}

/** The command shortcut as the platform writes it: Command on macOS, Ctrl elsewhere. */
export function commandShortcutLabel(key: string, macos: boolean): string {
  return macos ? '⌘' + key : 'Ctrl+' + key;
}

/** Alt alone, with no other modifier held: Option on macOS, Alt everywhere else. */
export function isAltOnly(press: ShortcutKeyPress): boolean {
  return press.altKey && !press.ctrlKey && !press.metaKey && !press.shiftKey;
}

/**
 * Whether a press is the declared tool shortcut: its own key with Alt alone, or with Alt and Shift
 * where the binding asks for Shift. Ctrl or Cmd held as well matches nothing.
 */
export function isToolShortcut(press: ShortcutKeyPress, shortcut: ToolShortcut): boolean {
  if (press.code !== shortcut.code || press.ctrlKey || press.metaKey) {
    return false;
  }
  if (shortcut.shift === true) {
    return press.altKey && press.shiftKey;
  }
  return isAltOnly(press);
}

/** The platform's command key with neither the other one nor Alt: Cmd on macOS, Ctrl elsewhere. Shift is the caller's to read. */
export function isCommandHeld(press: ShortcutKeyPress, macos: boolean): boolean {
  const otherKeyHeld = macos ? press.ctrlKey : press.metaKey;
  const commandKeyHeld = macos ? press.metaKey : press.ctrlKey;
  return commandKeyHeld && !otherKeyHeld && !press.altKey;
}

/**
 * Ctrl and Alt held with nothing else: the hide shortcut's modifiers. A layout's AltGr key types a
 * character, and the system reports that press as Ctrl plus Alt, so a press holding AltGraph is no
 * shortcut of ours.
 */
export function isControlAltOnly(event: KeyboardEvent): boolean {
  if (!event.ctrlKey || !event.altKey || event.metaKey || event.shiftKey) {
    return false;
  }
  return !event.getModifierState('AltGraph');
}

/** The Ctrl+Alt shortcut as the platform writes it: ⌃⌥ on macOS, Ctrl+Alt+ elsewhere. */
export function controlAltShortcutLabel(key: string, macos: boolean): string {
  return macos ? '⌃⌥' + key : 'Ctrl+Alt+' + key;
}
