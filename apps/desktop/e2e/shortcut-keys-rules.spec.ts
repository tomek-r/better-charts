import { expect, test } from '@playwright/test';
import {
  commandShortcutLabel,
  controlAltShortcutLabel,
  isAltOnly,
  isCommandHeld,
  isControlAltOnly,
  isToolShortcut,
  toolShortcutLabel,
  type ShortcutKeyPress,
  type ToolShortcut,
} from '../src/shared/ui/keyboard/shortcutKeys';

/**
 * The shortcut matchers on their own: the text each platform prints for a binding, the presses the Alt alone matcher
 * accepts, the presses a declared binding claims, the command key each platform holds and the Ctrl plus Alt press the
 * hide shortcut answers to. Pure Node, no browser: every case hands the exported matcher a key press the test builds
 * from the modifiers it names, and the hide shortcut's cases also build the modifier state a keyboard event reports,
 * so nothing stands between a case and the answer it asserts.
 */

/** A press carrying the modifiers a case names, with every other one released. */
function keyPress(held: Partial<ShortcutKeyPress>): ShortcutKeyPress {
  const released: ShortcutKeyPress = { code: '', altKey: false, shiftKey: false, ctrlKey: false, metaKey: false };
  return { ...released, ...held };
}

/** A binding that asks for Shift as well as Alt, the way a tool whose letter is free only with Shift declares one. */
const SHIFTED_BINDING: ToolShortcut = { code: 'KeyR', key: 'R', shift: true };

/** A binding that asks for Alt alone, leaving Shift out. */
const ALT_ALONE_BINDING: ToolShortcut = { code: 'KeyR', key: 'R' };

/** One binding and the text each platform prints for it. */
interface ShortcutLabelCase {
  readonly name: string;
  readonly label: (macos: boolean) => string;
  readonly macos: string;
  readonly elsewhere: string;
}

const SHORTCUT_LABEL_CASES: readonly ShortcutLabelCase[] = [
  {
    name: 'a binding that holds Alt and Shift',
    label: (macos) => toolShortcutLabel(SHIFTED_BINDING, macos),
    macos: '⌥⇧R',
    elsewhere: 'Alt+Shift+R',
  },
  {
    name: 'a binding that holds Alt alone',
    label: (macos) => toolShortcutLabel(ALT_ALONE_BINDING, macos),
    macos: '⌥R',
    elsewhere: 'Alt+R',
  },
  {
    name: 'the command key',
    label: (macos) => commandShortcutLabel('K', macos),
    macos: '⌘K',
    elsewhere: 'Ctrl+K',
  },
  {
    name: 'the hide shortcut with Ctrl and Alt',
    label: (macos) => controlAltShortcutLabel('H', macos),
    macos: '⌃⌥H',
    elsewhere: 'Ctrl+Alt+H',
  },
];

for (const labelCase of SHORTCUT_LABEL_CASES) {
  test(`${labelCase.name} is labelled the way each platform writes it`, () => {
    expect(labelCase.label(true)).toBe(labelCase.macos);
    expect(labelCase.label(false)).toBe(labelCase.elsewhere);
  });
}

/** One press and the answer isAltOnly owes it. */
interface AltOnlyCase {
  readonly name: string;
  readonly held: Partial<ShortcutKeyPress>;
  readonly altOnly: boolean;
}

const ALT_ONLY_CASES: readonly AltOnlyCase[] = [
  { name: 'Alt alone', held: { code: 'KeyR', altKey: true }, altOnly: true },
  { name: 'no modifier held', held: { code: 'KeyR' }, altOnly: false },
  { name: 'Ctrl alone', held: { code: 'KeyR', ctrlKey: true }, altOnly: false },
  { name: 'Alt with Ctrl', held: { code: 'KeyR', altKey: true, ctrlKey: true }, altOnly: false },
  { name: 'Alt with Cmd', held: { code: 'KeyR', altKey: true, metaKey: true }, altOnly: false },
  { name: 'Alt with Shift', held: { code: 'KeyR', altKey: true, shiftKey: true }, altOnly: false },
];

for (const altOnlyCase of ALT_ONLY_CASES) {
  test(`isAltOnly answers ${altOnlyCase.altOnly} for ${altOnlyCase.name}`, () => {
    expect(isAltOnly(keyPress(altOnlyCase.held))).toBe(altOnlyCase.altOnly);
  });
}

/** One press of a declared binding and the answer isToolShortcut owes it. */
interface ToolShortcutCase {
  readonly name: string;
  readonly shortcut: ToolShortcut;
  readonly held: Partial<ShortcutKeyPress>;
  readonly matched: boolean;
}

const TOOL_SHORTCUT_CASES: readonly ToolShortcutCase[] = [
  {
    name: 'a binding that asks for Shift, pressed with Alt and Shift',
    shortcut: SHIFTED_BINDING,
    held: { code: 'KeyR', altKey: true, shiftKey: true },
    matched: true,
  },
  {
    name: 'a binding that asks for Shift, pressed with Alt alone',
    shortcut: SHIFTED_BINDING,
    held: { code: 'KeyR', altKey: true },
    matched: false,
  },
  {
    name: 'a binding that asks for Shift, pressed on another key',
    shortcut: SHIFTED_BINDING,
    held: { code: 'KeyE', altKey: true, shiftKey: true },
    matched: false,
  },
  {
    name: 'a binding that asks for Shift, pressed with Ctrl as well',
    shortcut: SHIFTED_BINDING,
    held: { code: 'KeyR', altKey: true, shiftKey: true, ctrlKey: true },
    matched: false,
  },
  {
    name: 'a binding that asks for Shift, pressed with Cmd as well',
    shortcut: SHIFTED_BINDING,
    held: { code: 'KeyR', altKey: true, shiftKey: true, metaKey: true },
    matched: false,
  },
  {
    name: 'a binding that holds Alt alone, pressed with Alt alone',
    shortcut: ALT_ALONE_BINDING,
    held: { code: 'KeyR', altKey: true },
    matched: true,
  },
  {
    name: 'a binding that holds Alt alone, pressed with Alt and Shift',
    shortcut: ALT_ALONE_BINDING,
    held: { code: 'KeyR', altKey: true, shiftKey: true },
    matched: false,
  },
  {
    name: 'a binding that holds Alt alone, pressed with Ctrl as well',
    shortcut: ALT_ALONE_BINDING,
    held: { code: 'KeyR', altKey: true, ctrlKey: true },
    matched: false,
  },
  {
    name: 'a binding that holds Alt alone, pressed with Cmd as well',
    shortcut: ALT_ALONE_BINDING,
    held: { code: 'KeyR', altKey: true, metaKey: true },
    matched: false,
  },
  {
    name: 'a binding that holds Alt alone, pressed on another key',
    shortcut: ALT_ALONE_BINDING,
    held: { code: 'KeyE', altKey: true },
    matched: false,
  },
  {
    name: 'a binding that holds Alt alone, pressed with no modifier',
    shortcut: ALT_ALONE_BINDING,
    held: { code: 'KeyR' },
    matched: false,
  },
];

for (const shortcutCase of TOOL_SHORTCUT_CASES) {
  test(`isToolShortcut answers ${shortcutCase.matched} for ${shortcutCase.name}`, () => {
    expect(isToolShortcut(keyPress(shortcutCase.held), shortcutCase.shortcut)).toBe(shortcutCase.matched);
  });
}

/** One press and the answer isCommandHeld owes it on the platform the case runs on. */
interface CommandHeldCase {
  readonly name: string;
  readonly macos: boolean;
  readonly held: Partial<ShortcutKeyPress>;
  readonly commandHeld: boolean;
}

const COMMAND_HELD_CASES: readonly CommandHeldCase[] = [
  { name: 'Cmd alone on macOS', macos: true, held: { metaKey: true }, commandHeld: true },
  { name: 'Cmd with Shift on macOS', macos: true, held: { metaKey: true, shiftKey: true }, commandHeld: true },
  { name: 'Ctrl alone elsewhere', macos: false, held: { ctrlKey: true }, commandHeld: true },
  { name: 'Ctrl with Shift elsewhere', macos: false, held: { ctrlKey: true, shiftKey: true }, commandHeld: true },
  { name: 'Ctrl alone on macOS', macos: true, held: { ctrlKey: true }, commandHeld: false },
  { name: 'Cmd alone elsewhere', macos: false, held: { metaKey: true }, commandHeld: false },
  { name: 'Cmd and Ctrl on macOS', macos: true, held: { metaKey: true, ctrlKey: true }, commandHeld: false },
  { name: 'Ctrl and Cmd elsewhere', macos: false, held: { ctrlKey: true, metaKey: true }, commandHeld: false },
  { name: 'Cmd with Alt on macOS', macos: true, held: { metaKey: true, altKey: true }, commandHeld: false },
  { name: 'Ctrl with Alt elsewhere', macos: false, held: { ctrlKey: true, altKey: true }, commandHeld: false },
  { name: 'no modifier held on macOS', macos: true, held: {}, commandHeld: false },
  { name: 'no modifier held elsewhere', macos: false, held: {}, commandHeld: false },
];

for (const commandCase of COMMAND_HELD_CASES) {
  test(`isCommandHeld answers ${commandCase.commandHeld} for ${commandCase.name}`, () => {
    expect(isCommandHeld(keyPress(commandCase.held), commandCase.macos)).toBe(commandCase.commandHeld);
  });
}

/** The modifiers one keyboard event carries, and whether an AltGr key is the one that types its character. */
interface ControlAltHold {
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
  readonly altGraph?: boolean;
}

/** A keyboard event carrying the modifiers a case names: the only members isControlAltOnly reads. */
function keyboardEvent(held: ControlAltHold): KeyboardEvent {
  const altGraphHeld = held.altGraph === true;
  const event = {
    ctrlKey: held.ctrlKey === true,
    altKey: held.altKey === true,
    metaKey: held.metaKey === true,
    shiftKey: held.shiftKey === true,
    getModifierState: (modifier: string) => altGraphHeld && modifier === 'AltGraph',
  };
  // Node ships no KeyboardEvent constructor, so the fake holds only the members the matcher reads.
  return event as unknown as KeyboardEvent;
}

/** One keyboard event and the answer isControlAltOnly owes it. */
interface ControlAltCase {
  readonly name: string;
  readonly held: ControlAltHold;
  readonly controlAltOnly: boolean;
}

const CONTROL_ALT_CASES: readonly ControlAltCase[] = [
  { name: 'Ctrl and Alt alone', held: { ctrlKey: true, altKey: true }, controlAltOnly: true },
  { name: 'Ctrl alone', held: { ctrlKey: true }, controlAltOnly: false },
  { name: 'Alt alone', held: { altKey: true }, controlAltOnly: false },
  { name: 'no modifier held', held: {}, controlAltOnly: false },
  {
    name: 'Ctrl and Alt with Shift',
    held: { ctrlKey: true, altKey: true, shiftKey: true },
    controlAltOnly: false,
  },
  {
    name: 'Ctrl and Alt with Cmd',
    held: { ctrlKey: true, altKey: true, metaKey: true },
    controlAltOnly: false,
  },
  {
    name: 'Ctrl and Alt an AltGr key typed',
    held: { ctrlKey: true, altKey: true, altGraph: true },
    controlAltOnly: false,
  },
];

for (const controlAltCase of CONTROL_ALT_CASES) {
  test(`isControlAltOnly answers ${controlAltCase.controlAltOnly} for ${controlAltCase.name}`, () => {
    expect(isControlAltOnly(keyboardEvent(controlAltCase.held))).toBe(controlAltCase.controlAltOnly);
  });
}
