import { palette } from '../../../shared/theme/palette';
import { settingField, type ChartSettingField, type SettingsSectionFields } from './settingFields';

type CanvasSettingsSection = SettingsSectionFields;

const BACKGROUND_FIELD = settingField('backgroundFill', 'background', 'Background', {
  mode: 'solid',
  color: palette.overlay,
  bottomColor: palette.overlay,
});

const VERTICAL_GRID_FIELD = settingField('toggledLine', 'verticalGrid', 'Vertical grid lines', {
  visible: true,
  color: palette.borderSubtle,
  style: 'solid',
});

const HORIZONTAL_GRID_FIELD = settingField('toggledLine', 'horizontalGrid', 'Horizontal grid lines', {
  visible: true,
  color: palette.borderSubtle,
  style: 'solid',
});

/** The app draws the crosshair itself, so it is the one canvas line whose thickness the settings set. */
const CROSSHAIR_FIELD = settingField('sizedLine', 'crosshair', 'Crosshair', {
  color: palette.textLabel,
  style: 'solid',
  width: 1,
});

const SCALE_TEXT_FIELD = settingField('textStyle', 'scaleText', 'Text', {
  color: palette.mutedStrong,
  fontSize: 11,
});

const SCALE_LINES_FIELD = settingField('color', 'scaleLines', 'Lines', palette.border);

const TOP_MARGIN_FIELD = settingField('percent', 'topMargin', 'Top', 12, { unit: '%' });

const BOTTOM_MARGIN_FIELD = settingField('percent', 'bottomMargin', 'Bottom', 18, { unit: '%' });

const RIGHT_MARGIN_FIELD = settingField('barCount', 'rightMargin', 'Right', 5, { unit: 'bars' });

const CHART_BASIC_FIELDS: readonly ChartSettingField[] = [
  BACKGROUND_FIELD,
  VERTICAL_GRID_FIELD,
  HORIZONTAL_GRID_FIELD,
  CROSSHAIR_FIELD,
];

const SCALES_FIELDS: readonly ChartSettingField[] = [SCALE_TEXT_FIELD, SCALE_LINES_FIELD];

const MARGIN_FIELDS: readonly ChartSettingField[] = [TOP_MARGIN_FIELD, BOTTOM_MARGIN_FIELD, RIGHT_MARGIN_FIELD];

/** What the Canvas tab draws: the chart's own colours, grid lines, text and margins, in the dialog's order. */
export const CANVAS_SETTINGS: readonly CanvasSettingsSection[] = [
  { title: 'Chart basic styles', fields: CHART_BASIC_FIELDS },
  { title: 'Scales', fields: SCALES_FIELDS },
  { title: 'Margins', fields: MARGIN_FIELDS },
];

/** Every canvas field, the section boundaries dropped, in the order the dialog draws them. */
export function canvasFields(): readonly ChartSettingField[] {
  return CANVAS_SETTINGS.flatMap((section) => section.fields);
}
