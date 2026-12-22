import type { ButtonHTMLAttributes } from 'react';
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

/** Whether a quick-style target list has anything to edit. */
function hasTargets(targets: readonly unknown[] | undefined): boolean {
  return targets !== undefined && targets.length > 0;
}

/** The quick-style controls one tool declares, in reading order: its colours and text size, then its line. */
function quickStyleButtons({
  lineStyleId,
  fillColorId,
  textColorId,
  everyLine,
}: ToolbarStyleIds): DrawingToolbarButtonId[] {
  const buttons: DrawingToolbarButtonId[] = [];
  const editsLineRow = lineStyleId !== undefined;
  if (editsLineRow || hasTargets(everyLine?.colors)) {
    buttons.push('lineColor');
  }
  if (fillColorId !== undefined) {
    buttons.push('fillColor');
  }
  if (textColorId !== undefined) {
    buttons.push('textColor', 'textSize');
  }
  if (editsLineRow || hasTargets(everyLine?.widths)) {
    buttons.push('lineWidth');
  }
  if (editsLineRow || hasTargets(everyLine?.dashes)) {
    buttons.push('lineStyle');
  }
  return buttons;
}

/**
 * The buttons of one drawing's toolbar, in reading order. A tool that declares no quick styles keeps the
 * toolbar every drawing has always had: move, settings, lock, visibility and remove, in that order.
 */
export function drawingToolbarButtonOrder(style: ChartToolPlugin['toolbarStyle']): readonly DrawingToolbarButtonId[] {
  if (style === undefined) {
    return ['grip', 'settings', 'lock', 'visibility', 'remove'];
  }
  return ['grip', ...quickStyleButtons(style), 'settings', 'lock', 'visibility', 'remove', 'more'];
}
