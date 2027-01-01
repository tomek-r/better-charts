import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { palette } from '../../../shared/theme/palette';
import {
  isFiniteInteger,
  settingInput,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import { fillColorDef, readFillStyle } from '../geometry/lineSettingsSchemas';
import { paintBlockBox, type TextBlockBox, type TextBlockBoxPaint } from './textBlock';

/**
 * What the text notes share: the rows that say how a note's text wraps, the rows that give its block a
 * background and a border, the readings of those rows as a paint reads them, and the outline the block
 * wears while it is selected or edited. One row id and one reading per fact, so several text notes wrap
 * their text, fill their block and outline it the same way.
 */

/** The input id of the switch that wraps a text note's text. */
export const TEXT_NOTE_WRAP_INPUT_ID = 'wrapText';

/** The input id of the width a wrapped text note wraps its text at, in pane CSS px. */
export const TEXT_NOTE_WRAP_WIDTH_INPUT_ID = 'wrapWidth';

/** The style id of a text note's background. */
export const TEXT_NOTE_BACKGROUND_STYLE_ID = 'background';

/** The style id of a text note's border. */
export const TEXT_NOTE_BORDER_STYLE_ID = 'border';

/** The narrowest wrap width a text note offers, in pane CSS px: the wrap-width row stops there. */
export const MIN_TEXT_NOTE_WRAP_WIDTH = 100;

/** The wrap width a text note starts at, in pane CSS px. */
const DEFAULT_TEXT_NOTE_WRAP_WIDTH = 200;

/** The corner radius of a text note's block, in pane CSS px. */
const TEXT_NOTE_BOX_RADIUS = 3;

/** How thick the outline of a selected or edited text note is, in pane CSS px. */
const OUTLINE_WIDTH = 1.5;

/** The opacity the outline of a selected or edited text note is drawn at, in percent. */
const OUTLINE_OPACITY_PERCENT = 40;

/** The opacity the background a text note starts with carries. */
const BACKGROUND_OPACITY_PERCENT = 30;

/** The background a text note starts with: the selection blue at 30% opacity. */
const BACKGROUND_COLOR = withOpacityPercent(palette.selection, BACKGROUND_OPACITY_PERCENT);

/** The rows that say how a text note's text wraps: the switch, and the width the text alone wraps at. */
export const TEXT_NOTE_WRAP_INPUTS: readonly SettingInputDefinition[] = [
  { kind: 'bool', id: TEXT_NOTE_WRAP_INPUT_ID, title: 'Text wrap', defaultValue: false },
  settingInput('int', TEXT_NOTE_WRAP_WIDTH_INPUT_ID, 'Wrap width', DEFAULT_TEXT_NOTE_WRAP_WIDTH, {
    minValue: MIN_TEXT_NOTE_WRAP_WIDTH,
  }),
];

/** The Style tab rows of a text note: a background in the selection blue at 30%, and a muted border, both off. */
export const TEXT_NOTE_STYLES: readonly SettingStyleDefinition[] = [
  fillColorDef(TEXT_NOTE_BACKGROUND_STYLE_ID, 'Background', BACKGROUND_COLOR, false),
  fillColorDef(TEXT_NOTE_BORDER_STYLE_ID, 'Border', () => palette.muted, false),
];

/** The rows of a note drawn as a card: raised background and strong border in the active theme's colours, both on. */
export const RAISED_CARD_STYLES: readonly SettingStyleDefinition[] = [
  fillColorDef(TEXT_NOTE_BACKGROUND_STYLE_ID, 'Background', () => palette.raised, true),
  fillColorDef(TEXT_NOTE_BORDER_STYLE_ID, 'Border', () => palette.borderStrong, true),
];

/**
 * The width a text note wraps its text at, or undefined while its wrap switch is off. A width the settings
 * cannot read falls back to the default, and one below the floor the wrap-width row keeps is raised to it.
 */
export function readTextNoteWrap(settings: SettingValues): number | undefined {
  if (settings[TEXT_NOTE_WRAP_INPUT_ID] !== true) {
    return undefined;
  }
  const width = settings[TEXT_NOTE_WRAP_WIDTH_INPUT_ID];
  return isFiniteInteger(width) ? Math.max(MIN_TEXT_NOTE_WRAP_WIDTH, width) : DEFAULT_TEXT_NOTE_WRAP_WIDTH;
}

/** The box a text note paints behind its text: its background while that is on, and its border while that is on. */
export function readTextNoteBoxPaint(settings: SettingValues): TextBlockBoxPaint {
  const background = readFillStyle(settings, TEXT_NOTE_BACKGROUND_STYLE_ID);
  const border = readFillStyle(settings, TEXT_NOTE_BORDER_STYLE_ID);
  return {
    radius: TEXT_NOTE_BOX_RADIUS,
    ...(background.visible ? { fill: background.color } : {}),
    ...(border.visible ? { border: border.color } : {}),
  };
}

/** Outlines a text note's block while the drawing is selected or edited, and paints nothing while it is neither. */
export function paintTextNoteOutline(
  ctx: CanvasRenderingContext2D,
  box: TextBlockBox,
  context: GeometricDrawingContext,
): void {
  if (!context.selected && context.editingText !== true) {
    return;
  }
  paintBlockBox(ctx, box, {
    radius: TEXT_NOTE_BOX_RADIUS,
    border: withOpacityPercent(palette.selection, OUTLINE_OPACITY_PERCENT),
    borderWidth: OUTLINE_WIDTH,
  });
}
