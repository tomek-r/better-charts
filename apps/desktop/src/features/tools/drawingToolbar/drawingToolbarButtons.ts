import type { ButtonHTMLAttributes } from 'react';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { settingStyleKey } from '../../chart/engine/settings/settingStyles';
import type { ChartToolPlugin } from '../chartToolPlugin';

/** Every control the floating toolbar can show, in the order it shows them and the arrow keys walk them. */
export type DrawingToolbarButtonId =
  | 'grip'
  | 'lineColor'
  | 'fillColor'
  | 'textColor'
  | 'textSize'
  | 'lineWidth'
  | 'lineStyle'
  | 'settings'
  | 'lock'
  | 'visibility'
  | 'remove'
  | 'more';

/** What the toolbar hands each of its buttons: exactly one of them carries the tab stop. */
export type ToolbarTabStop = Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'tabIndex' | 'onFocus'>;

/** The settings keys a tool's quick-style toolbar edits: the ids it declares for them. */
type ToolbarStyleIds = NonNullable<ChartToolPlugin['toolbarStyle']>;

/**
 * Whether the toolbar shows the fill colour button: a tool with a fill row always shows it, unless it shows
 * the fill button only while that row's own `visible` value is on. The button order and the buttons the
 * toolbar renders both ask this, so the arrow keys and the one tab stop always count the buttons on screen.
 */
export function fillButtonShown(ids: ToolbarStyleIds, settings: SettingValues): boolean {
  if (ids.fillColorId === undefined) {
    return false;
  }
  if (ids.fillShownWhileOn !== true) {
    return true;
  }
  return settings[settingStyleKey(ids.fillColorId, 'visible')] === true;
}

/** Whether the tool declares its line as a row, which its line colour button then edits. */
function hasLineRow({ lineStyleId, strokeColorId }: ToolbarStyleIds): boolean {
  return lineStyleId !== undefined || strokeColorId !== undefined;
}

/** The line buttons: a line row offers its width beside its dash pattern, a width input its width alone. */
function lineButtons({ lineStyleId, widthInputId }: ToolbarStyleIds): DrawingToolbarButtonId[] {
  if (lineStyleId !== undefined) {
    return ['lineWidth', 'lineStyle'];
  }
  return widthInputId === undefined ? [] : ['lineWidth'];
}

/** The quick-style controls one tool declares, in reading order: its colours and text size, then its line. */
function quickStyleButtons(ids: ToolbarStyleIds, settings: SettingValues): DrawingToolbarButtonId[] {
  const buttons: DrawingToolbarButtonId[] = [];
  if (hasLineRow(ids)) {
    buttons.push('lineColor');
  }
  if (fillButtonShown(ids, settings)) {
    buttons.push('fillColor');
  }
  if (ids.textColorId !== undefined) {
    buttons.push('textColor', 'textSize');
  }
  buttons.push(...lineButtons(ids));
  return buttons;
}

/**
 * The buttons of one drawing's toolbar, in reading order. The settings are read for the buttons a tool shows
 * only while one of its styles is on, so the order the arrow keys walk is the order the toolbar renders. A
 * tool that declares no quick styles keeps the toolbar every drawing has always had: move, settings, lock,
 * visibility and remove, in that order.
 */
export function drawingToolbarButtonOrder(
  style: ChartToolPlugin['toolbarStyle'],
  settings: SettingValues,
): readonly DrawingToolbarButtonId[] {
  if (style === undefined) {
    return ['grip', 'settings', 'lock', 'visibility', 'remove'];
  }
  return ['grip', ...quickStyleButtons(style, settings), 'settings', 'lock', 'visibility', 'remove', 'more'];
}
