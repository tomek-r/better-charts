import { palette } from '../../../shared/theme/palette';
import { settingField, type ChartSettingField, type SettingsSectionFields } from './settingFields';

type CanvasSettingsSection = SettingsSectionFields;

function canvasBasicFields(): readonly ChartSettingField[] {
  return [
    settingField('backgroundFill', 'background', 'Background', {
      mode: 'solid',
      color: palette.overlay,
      bottomColor: palette.overlay,
    }),
    settingField('toggledLine', 'verticalGrid', 'Vertical grid lines', {
      visible: true,
      color: palette.borderSubtle,
      style: 'solid',
    }),
    settingField('toggledLine', 'horizontalGrid', 'Horizontal grid lines', {
      visible: true,
      color: palette.borderSubtle,
      style: 'solid',
    }),
    // The app draws the crosshair itself, so it is the one canvas line whose thickness the settings set.
    settingField('sizedLine', 'crosshair', 'Crosshair', {
      color: palette.textLabel,
      style: 'solid',
      width: 1,
    }),
  ];
}

function canvasScalesFields(): readonly ChartSettingField[] {
  return [
    settingField('textStyle', 'scaleText', 'Text', {
      color: palette.mutedStrong,
      fontSize: 11,
    }),
    settingField('color', 'scaleLines', 'Lines', palette.border),
  ];
}

const TOP_MARGIN_FIELD = settingField('percent', 'topMargin', 'Top', 12, { unit: '%' });

const BOTTOM_MARGIN_FIELD = settingField('percent', 'bottomMargin', 'Bottom', 18, { unit: '%' });

const RIGHT_MARGIN_FIELD = settingField('barCount', 'rightMargin', 'Right', 5, { unit: 'bars' });

const MARGIN_FIELDS: readonly ChartSettingField[] = [TOP_MARGIN_FIELD, BOTTOM_MARGIN_FIELD, RIGHT_MARGIN_FIELD];

/** Returns the Canvas tab sections with defaults resolved against the active theme palette. */
export function canvasSettingsSections(): readonly CanvasSettingsSection[] {
  return [
    { title: 'Chart basic styles', fields: canvasBasicFields() },
    { title: 'Scales', fields: canvasScalesFields() },
    { title: 'Margins', fields: MARGIN_FIELDS },
  ];
}

/** What the Canvas tab draws: the chart's own colours, grid lines, text and margins, in the dialog's order. */
export const CANVAS_SETTINGS: readonly CanvasSettingsSection[] = canvasSettingsSections();

/** Every canvas field, the section boundaries dropped, in the order the dialog draws them. */
export function canvasFields(): readonly ChartSettingField[] {
  return canvasSettingsSections().flatMap((section) => section.fields);
}
