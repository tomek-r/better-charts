import type { LineDashKind } from '../../../shared/canvas/dashPatterns';
import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { palette } from '../../../shared/theme/palette';
import {
  isColorText,
  isFiniteInteger,
  type SettingInputBool,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import {
  SETTING_STYLE_LINE_STYLES,
  SETTING_STYLE_LINE_WIDTHS,
  settingStyleKey,
  type SettingStyleColor,
  type SettingStyleLine,
} from '../../chart/engine/settings/settingStyles';

/**
 * The settings the line drawings share: the `line` and `color` rows of the Style tab and the Inputs of
 * a text label. A tool declares them and reads them back through `readLineStyle`, so one dash, width
 * and colour rule holds for every drawing instead of being copied into each tool.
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

/** The default size of a drawing's text, in pane CSS px, matching the chart's own label size. */
export const DEFAULT_TEXT_FONT_SIZE = 11;
const MIN_TEXT_FONT_SIZE = 8;
const MAX_TEXT_FONT_SIZE = 48;

/** What a `line` style reads as when a stored key is absent or invalid: the narrowest solid line. */
const FALLBACK_LINE_WIDTH = SETTING_STYLE_LINE_WIDTHS[0];
const FALLBACK_LINE_COLOR = palette.text;
const FALLBACK_LINE_STYLE: LineDashKind = 'solid';

const LINE_WIDTHS: ReadonlySet<number> = new Set<number>(SETTING_STYLE_LINE_WIDTHS);
const LINE_STYLES: ReadonlySet<string> = new Set<string>(SETTING_STYLE_LINE_STYLES);

/** The fill a `color` style paints when its stored colour is unreadable: nothing at all, the safe answer. */
const FALLBACK_FILL_COLOR = withOpacityPercent(palette.text, 0);

/** A line row: a checkbox, a colour, and a width and dash pattern to choose from. */
export function lineStyleDef(id: string, title: string, defaults: LineDrawStyle): SettingStyleLine {
  return { kind: 'line', id, title, defaults };
}

/** A fill row: a colour, shown with a checkbox of its own unless the fill is always painted. */
export function fillColorDef(id: string, title: string, defaultColor: string, visible = true): SettingStyleColor {
  return { kind: 'color', id, title, defaults: { visible, color: defaultColor } };
}

/** The Extend Left and Extend Right switches, in that order, off unless the tool says otherwise. */
export function extendInputs(leftDefault = false, rightDefault = false): SettingInputBool[] {
  return [
    { kind: 'bool', id: 'extendLeft', title: 'Extend Left', defaultValue: leftDefault },
    { kind: 'bool', id: 'extendRight', title: 'Extend Right', defaultValue: rightDefault },
  ];
}

/** The Inputs of a text label: what it says, in which colour, at which size. */
export function textSettingsInputs(): SettingInputDefinition[] {
  return [
    { kind: 'string', id: 'text', title: 'Text', defaultValue: '' },
    { kind: 'color', id: 'textColor', title: 'Text Color', defaultValue: palette.text },
    {
      kind: 'int',
      id: 'fontSize',
      title: 'Font Size',
      defaultValue: DEFAULT_TEXT_FONT_SIZE,
      minValue: MIN_TEXT_FONT_SIZE,
      maxValue: MAX_TEXT_FONT_SIZE,
      step: 1,
    },
  ];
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
    color: isColorText(color) ? color : FALLBACK_LINE_COLOR,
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
    color: isColorText(color) ? color : FALLBACK_FILL_COLOR,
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
