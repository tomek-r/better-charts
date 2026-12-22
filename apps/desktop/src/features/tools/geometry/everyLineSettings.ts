import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { settingStyleKey, type SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { EveryLineTarget, EveryLineTargets } from '../chartToolPlugin';
import { LEVELS_LINE_STYLE_ID, LEVELS_WIDTH_ID } from './lineSettingsSchemas';

/** The options an every-line style declaration builds its target lists with. */
export interface EveryLineSettingsOptions {
  /** The rows whose own width and dash stay out of the lists; their colour stays in. */
  readonly keepStrokeOf?: readonly string[];
}

/** One row's own width and dash keys, written as a line row stores them. */
interface RowStrokeTargets {
  readonly width: EveryLineTarget;
  readonly dash: EveryLineTarget;
}

/** The shared thickness choice, stored as the text its options give. */
const SHARED_WIDTH_TARGET: EveryLineTarget = { key: LEVELS_WIDTH_ID, storedAs: 'text' };

/** The shared dash choice, stored as the text its options give. */
const SHARED_DASH_TARGET: EveryLineTarget = { key: LEVELS_LINE_STYLE_ID, storedAs: 'text' };

/** The colour key one row edits, for a line row, a level row or a colour-only row. */
function colorKeyOf(style: SettingStyleDefinition): string | undefined {
  if (style.kind === 'line' || style.kind === 'level' || style.kind === 'color') {
    return settingStyleKey(style.id, 'color');
  }
  return undefined;
}

/** The width and dash targets of one row, for a line row or a level row that draws its own stroke. */
function rowStrokeTargetsOf(style: SettingStyleDefinition): RowStrokeTargets | null {
  if (style.kind === 'line') {
    return rowStrokeTargets(style.id);
  }
  if (style.kind === 'level' && style.defaults.width !== undefined) {
    return rowStrokeTargets(style.id);
  }
  return null;
}

/** One row's own width and dash keys, stored as a line row stores them: a number and a dash text. */
function rowStrokeTargets(id: string): RowStrokeTargets {
  return {
    width: { key: settingStyleKey(id, 'width'), storedAs: 'number' },
    dash: { key: settingStyleKey(id, 'style'), storedAs: 'text' },
  };
}

/** Whether a tool declares the choice row one shared level stroke stores its value in. */
function declaresChoice(styles: readonly SettingStyleDefinition[], id: string): boolean {
  return styles.some((style) => style.kind === 'choice' && style.id === id);
}

/** Adds the shared level stroke choices the tool declares to the width and dash lists. */
function appendSharedStrokeChoices(
  styles: readonly SettingStyleDefinition[],
  widths: EveryLineTarget[],
  dashes: EveryLineTarget[],
): void {
  if (declaresChoice(styles, SHARED_WIDTH_TARGET.key)) {
    widths.push(SHARED_WIDTH_TARGET);
  }
  if (declaresChoice(styles, SHARED_DASH_TARGET.key)) {
    dashes.push(SHARED_DASH_TARGET);
  }
}

/**
 * The rows every-line colour, width and dash buttons edit together, read from a tool's style rows:
 * the colour of every line, level and colour-only row; the width and dash of every line row and every
 * level row that draws its own stroke, apart from the rows `keepStrokeOf` names; and the shared level
 * stroke choices the tool declares.
 */
export function everyLineSettingsOf(
  styles: readonly SettingStyleDefinition[],
  options?: EveryLineSettingsOptions,
): EveryLineTargets {
  const keepStrokeOf = new Set(options?.keepStrokeOf ?? []);
  const colors: string[] = [];
  const widths: EveryLineTarget[] = [];
  const dashes: EveryLineTarget[] = [];
  for (const style of styles) {
    const colorKey = colorKeyOf(style);
    if (colorKey !== undefined) {
      colors.push(colorKey);
    }
    if (keepStrokeOf.has(style.id)) {
      continue;
    }
    const stroke = rowStrokeTargetsOf(style);
    if (stroke !== null) {
      widths.push(stroke.width);
      dashes.push(stroke.dash);
    }
  }
  appendSharedStrokeChoices(styles, widths, dashes);
  return { colors, widths, dashes };
}

/** The settings one colour pick writes: the chosen colour to every key of the list. */
export function everyLineColorUpdatesOf(keys: readonly string[], picked: string): SettingValues {
  return Object.fromEntries(keys.map((key): [string, string] => [key, picked]));
}

/** The settings one width or dash pick writes: the chosen value to every target, in its stored type. */
export function everyLineUpdatesOf(targets: readonly EveryLineTarget[], picked: string | number): SettingValues {
  return Object.fromEntries(
    targets.map((target): [string, string | number] => [
      target.key,
      target.storedAs === 'number' ? Number(picked) : String(picked),
    ]),
  );
}
