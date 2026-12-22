import { withOpacityPercent } from '../../../shared/theme/hexColor';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import type {
  SettingStyleColor,
  SettingStyleDefinition,
  SettingStyleLine,
} from '../../chart/engine/settings/settingStyles';
import {
  fillColorDef,
  lineStyleDef,
  readFillStyle,
  readLineStyle,
  type FillDrawStyle,
  type LineDrawStyle,
} from '../geometry/lineSettingsSchemas';

/**
 * The settings the shape drawings share: the border and the background every rectangle, rotated rectangle
 * and triangle is painted with, and the readers that turn the flattened style values into what their
 * painter draws with. One id and one default per fact, so a shape never copies the rows its siblings declare.
 */

/** The style id every shape stores its border under; the toolbar's colour, width and dash edit it. */
export const SHAPE_BORDER_STYLE_ID = 'line';

/** The style id every shape stores its background under; the toolbar's fill button edits it. */
export const SHAPE_BACKGROUND_STYLE_ID = 'background';

/** The width a shape's border starts at, in CSS px: the two pixels every line drawing starts with. */
const SHAPE_BORDER_WIDTH = 2;

/** The alpha a shape's background starts at, as a whole percent: the shape's own colour, shaded. */
const SHAPE_BACKGROUND_OPACITY_PERCENT = 20;

/** Whether a shape's background starts shown or hidden, so a shape filled only on request says so once. */
export type ShapeBackgroundStart = 'shown' | 'hidden';

/** A shape's border: a solid line in the shape's own colour. */
function shapeBorderStyle(color: string): SettingStyleLine {
  return lineStyleDef(SHAPE_BORDER_STYLE_ID, 'Border', {
    visible: true,
    color,
    width: SHAPE_BORDER_WIDTH,
    style: 'solid',
  });
}

/** A shape's background: the same colour at 20 percent, shown behind the border unless the shape starts hidden. */
function shapeBackgroundStyle(color: string, start: ShapeBackgroundStart): SettingStyleColor {
  const background = withOpacityPercent(color, SHAPE_BACKGROUND_OPACITY_PERCENT);
  return fillColorDef(SHAPE_BACKGROUND_STYLE_ID, 'Background', background, start === 'shown');
}

/** The Style rows every shape carries: its border, then its background, hidden only where the shape asks. */
export function shapeStyles(
  color: string,
  background: ShapeBackgroundStart = 'shown',
): readonly SettingStyleDefinition[] {
  return [shapeBorderStyle(color), shapeBackgroundStyle(color, background)];
}

/** The border a shape paints with, read from its flattened style values. */
export function readShapeBorder(settings: SettingValues): LineDrawStyle {
  return readLineStyle(settings, SHAPE_BORDER_STYLE_ID);
}

/** The background a shape fills with, read from its flattened style values. */
export function readShapeBackground(settings: SettingValues): FillDrawStyle {
  return readFillStyle(settings, SHAPE_BACKGROUND_STYLE_ID);
}
