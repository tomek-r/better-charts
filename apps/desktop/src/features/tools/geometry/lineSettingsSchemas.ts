import type { LineDashKind } from '../../../shared/canvas/dashPatterns';
import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { palette } from '../../../shared/theme/palette';
import {
  isColorText,
  isFiniteInteger,
  settingInput,
  type SettingInputBool,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import {
  SETTING_STYLE_LINE_STYLES,
  SETTING_STYLE_LINE_WIDTHS,
  settingStyleKey,
  type SettingStyleColor,
  type SettingStyleLevel,
  type SettingStyleLevelOf,
  type SettingStyleLine,
} from '../../chart/engine/settings/settingStyles';

/**
 * The settings the line drawings share: the `line`, `level` and `color` rows of the Style tab and the
 * Inputs of a text label. A tool declares them and reads them back through `readLineStyle`, so one dash,
 * width and colour rule holds for every drawing instead of being copied into each tool.
 */

/** How one line of a drawing is painted, read from the flattened style values. */
export interface LineDrawStyle {
  visible: boolean;
  color: string;
  width: number;
  style: LineDashKind;
}

/** How one fill of a drawing is painted, read from the flattened style values. */
export interface FillDrawStyle {
  visible: boolean;
  color: string;
}

/**
 * The default size of a drawing's text, in pane CSS px. The inline text editor types at the same size
 * (`.drawing-text-editor`), so a drawing's text does not jump when its edit ends.
 */
export const DEFAULT_TEXT_FONT_SIZE = 14;

/** The text sizes the quick-style menu offers, in pane CSS px: the same steps for every drawing's text. */
export const TEXT_FONT_SIZE_OPTIONS: readonly number[] = [10, 12, 14, 16, 20, 24, 28, 32, 40];

/** Where a drawing's text sits against its anchor, vertically: the same three choices for every drawing. */
export const TEXT_VERTICAL_ALIGNMENTS = ['top', 'middle', 'bottom'] as const;
export type TextVerticalAlign = (typeof TEXT_VERTICAL_ALIGNMENTS)[number];

/** Where a drawing's text sits against its anchor, horizontally: the same three choices for every drawing. */
export const TEXT_HORIZONTAL_ALIGNMENTS = ['left', 'center', 'right'] as const;
export type TextHorizontalAlign = (typeof TEXT_HORIZONTAL_ALIGNMENTS)[number];

/** What a `line` style reads as when a stored key is absent or invalid: the narrowest solid line. */
const FALLBACK_LINE_WIDTH = SETTING_STYLE_LINE_WIDTHS[0];
const FALLBACK_LINE_STYLE: LineDashKind = 'solid';

const LINE_WIDTHS: ReadonlySet<number> = new Set<number>(SETTING_STYLE_LINE_WIDTHS);
const LINE_STYLES: ReadonlySet<string> = new Set<string>(SETTING_STYLE_LINE_STYLES);

/** A line row: a checkbox, a colour, and a width and dash pattern to choose from. */
export function lineStyleDef(id: string, title: string, defaults: LineDrawStyle): SettingStyleLine {
  return { kind: 'line', id, title, defaults };
}

/** A default colour: fixed, or read from the active theme each time the default is asked for. */
export type DefaultColor = string | (() => string);

/** The colour a default asks for now: the fixed string, or what the theme-reading function answers. */
function defaultColorNow(defaultColor: DefaultColor): string {
  return typeof defaultColor === 'function' ? defaultColor() : defaultColor;
}

/** A fill row: a colour, shown with a checkbox of its own unless the fill is always painted. */
export function fillColorDef(id: string, title: string, defaultColor: DefaultColor, visible = true): SettingStyleColor {
  return {
    kind: 'color',
    id,
    title,
    defaults: {
      visible,
      get color() {
        return defaultColorNow(defaultColor);
      },
    },
  };
}

/** The bounds and the step a `level` row offers; each is optional, so a row may sit at any number. */
type LevelBounds = Pick<SettingStyleLevel, 'minValue' | 'maxValue' | 'step'>;

/**
 * A level row: a line's checkbox, colour, width and dash pattern, plus the value its line sits at. The row
 * keeps the kind of level its defaults declare, so a level given a width and a dash pattern is known to
 * draw a stroke of its own.
 */
export function levelStyleDef<Defaults extends SettingStyleLevel['defaults']>(
  id: string,
  title: string,
  defaults: Defaults,
  bounds?: LevelBounds,
): SettingStyleLevelOf<Defaults> {
  return { kind: 'level', id, title, ...bounds, defaults };
}

/** The id of the choice row that stores the thickness every level shares. */
export const LEVELS_WIDTH_ID = 'levelsWidth';

/** The id of the choice row that stores the dash pattern every level shares. */
export const LEVELS_LINE_STYLE_ID = 'levelsLineStyle';

/** The Extend Left and Extend Right switches, in that order, off unless the tool says otherwise. */
export function extendInputs(leftDefault = false, rightDefault = false): SettingInputBool[] {
  return [
    { kind: 'bool', id: 'extendLeft', title: 'Extend Left', defaultValue: leftDefault },
    { kind: 'bool', id: 'extendRight', title: 'Extend Right', defaultValue: rightDefault },
  ];
}

/** The text defaults a drawing may override: where its label starts and how it is painted. */
export interface TextInputDefaults {
  readonly color?: string;
  readonly fontSize?: number;
  readonly vAlign?: TextVerticalAlign;
  readonly hAlign?: TextHorizontalAlign;
}

/** How a text starts in the five rows that say what it is and how it looks. */
export interface TextLookDefaults {
  readonly color?: string;
  readonly fontSize?: number;
  readonly bold?: boolean;
}

/** How the two rows that place a text against its anchor start; `middleLabel` renames the middle choice. */
interface TextAlignDefaults {
  readonly vAlign?: TextVerticalAlign;
  readonly hAlign?: TextHorizontalAlign;
  readonly middleLabel?: string;
}

/**
 * The five rows that say what a text is and how it looks: what it says, in which colour, at which size, and
 * whether it is written bold or italic. A drawing whose own geometry places its text declares these rows
 * alone, so it offers no alignment row it would ignore.
 */
export function textLookInputs(options?: TextLookDefaults): SettingInputDefinition[] {
  return [
    { kind: 'textArea', id: 'text', title: 'Text', defaultValue: '' },
    {
      kind: 'color',
      id: 'textColor',
      title: 'Text Color',
      get defaultValue() {
        return options?.color ?? palette.text;
      },
    },
    settingInput('int', 'fontSize', 'Font Size', options?.fontSize ?? DEFAULT_TEXT_FONT_SIZE, {
      options: TEXT_FONT_SIZE_OPTIONS.map((size) => ({ value: size, title: `${size}px` })),
    }),
    { kind: 'bool', id: 'textBold', title: 'Bold', defaultValue: options?.bold ?? false },
    { kind: 'bool', id: 'textItalic', title: 'Italic', defaultValue: false },
  ];
}

/** The two rows that place a text against its anchor: how far up or down it sits, and how far along it. */
function textAlignInputs(options?: TextAlignDefaults): SettingInputDefinition[] {
  return [
    settingInput('enum', 'textVAlign', 'Vertical Alignment', options?.vAlign ?? 'middle', {
      options: [
        { value: 'top', title: 'Top' },
        { value: 'middle', title: options?.middleLabel ?? 'Middle' },
        { value: 'bottom', title: 'Bottom' },
      ],
    }),
    settingInput('enum', 'textHAlign', 'Horizontal Alignment', options?.hAlign ?? 'center', {
      options: [
        { value: 'left', title: 'Left' },
        { value: 'center', title: 'Center' },
        { value: 'right', title: 'Right' },
      ],
    }),
  ];
}

/**
 * The Inputs of a text label: the five rows of what it says and how it looks, then the two that place it.
 * `middleLabel` renames the `textVAlign` choice a drawing calls something else, so the drop-down names the
 * middle where the drawing puts it instead of carrying a second list of choices.
 */
export function textSettingsInputs(
  options?: TextInputDefaults & { readonly middleLabel?: string },
): SettingInputDefinition[] {
  return [...textLookInputs(options), ...textAlignInputs(options)];
}

/**
 * One `line` style as a painter reads it: the resolved values of the drawing, with a missing or invalid
 * key falling back to the style's own default. A style with no readable checkbox paints nothing, which
 * is the safe answer for values that never went through the collection's resolution.
 */
export function readLineStyle(settings: SettingValues, id: string): LineDrawStyle {
  const visible = settings[settingStyleKey(id, 'visible')];
  const color = settings[settingStyleKey(id, 'color')];
  const width = settings[settingStyleKey(id, 'width')];
  const style = settings[settingStyleKey(id, 'style')];
  return {
    visible: typeof visible === 'boolean' ? visible : false,
    color: isColorText(color) ? color : palette.text,
    width: isLineWidth(width) ? width : FALLBACK_LINE_WIDTH,
    style: isLineStyle(style) ? style : FALLBACK_LINE_STYLE,
  };
}

/**
 * One `color` style as a painter reads it: the fill's colour, and whether its own checkbox shows it. A
 * style the values do not name paints, because a fill without a checkbox is always painted; a colour the
 * values cannot resolve paints nothing, which is the safe answer for values that never went through the
 * collection's resolution.
 */
export function readFillStyle(settings: SettingValues, id: string): FillDrawStyle {
  const visible = settings[settingStyleKey(id, 'visible')];
  const color = settings[settingStyleKey(id, 'color')];
  return {
    visible: typeof visible === 'boolean' ? visible : true,
    color: isColorText(color) ? color : withOpacityPercent(palette.text, 0),
  };
}

/** Whether the value is one of the widths a `line` style offers. */
function isLineWidth(value: unknown): value is number {
  return isFiniteInteger(value) && LINE_WIDTHS.has(value);
}

/** Whether the value is one of the dash patterns a `line` style offers. */
function isLineStyle(value: unknown): value is LineDashKind {
  return typeof value === 'string' && LINE_STYLES.has(value);
}
