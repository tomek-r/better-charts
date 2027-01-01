import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { palette } from '../../../shared/theme/palette';
import { settingInput, type SettingInputDefinition } from '../../chart/engine/settings/settingInputs';
import {
  settingStyle,
  type SettingStyleDefinition,
  type SettingStyleLine,
} from '../../chart/engine/settings/settingStyles';
import { lineStyleDef } from '../geometry/lineSettingsSchemas';
import {
  DEFAULT_ROW_COUNT,
  DEFAULT_TICKS_PER_ROW,
  DEFAULT_VALUE_AREA_PERCENT,
  MAX_TICKS_PER_ROW,
} from './requests/profileRequestLimits';

/**
 * What the fixed range volume profile lets the user set. The defaults give mirrored down/up bars from the
 * range start, a solid POC line, dashed VAH and VAL lines to the pane's right edge, one tick per row (the
 * backend coarsens a range that would need too many rows) and a 70% value area. A saved drawing keeps the
 * rows layout it stored, because the collection stores every input resolved.
 */

export const ROWS_BY_COUNT = 'Number Of Rows';
export const ROWS_BY_TICKS = 'Ticks Per Row';
export const VOLUME_UP_DOWN = 'Up/Down';
export const VOLUME_TOTAL = 'Total';
export const VOLUME_DELTA = 'Delta';
export const PLACEMENT_LEFT = 'Left';
export const PLACEMENT_RIGHT = 'Right';
export const VALUES_LEFT_OF_LINE = 'Left';
export const VALUES_CENTERED_ON_LINE = 'Center';
export const VALUES_RIGHT_OF_LINE = 'Right';

/**
 * The Inputs tab. Rows layout, row size and value area feed the request and
 * ask for the profile again; volume and Extend Right only repaint.
 */
export const FIXED_RANGE_PROFILE_INPUTS: readonly SettingInputDefinition[] = [
  settingInput('string', 'rowsLayout', 'Rows Layout', ROWS_BY_TICKS, { options: [ROWS_BY_TICKS, ROWS_BY_COUNT] }),
  settingInput('int', 'rowCount', 'Row Size', DEFAULT_ROW_COUNT, {
    minValue: 1,
    maxValue: 128,
    step: 1,
    activeWhen: { inputId: 'rowsLayout', equals: ROWS_BY_COUNT },
  }),
  settingInput('int', 'ticksPerRow', 'Ticks Per Row', DEFAULT_TICKS_PER_ROW, {
    minValue: 1,
    maxValue: MAX_TICKS_PER_ROW,
    step: 1,
    activeWhen: { inputId: 'rowsLayout', equals: ROWS_BY_TICKS },
  }),
  settingInput('string', 'volume', 'Volume', VOLUME_UP_DOWN, { options: [VOLUME_UP_DOWN, VOLUME_TOTAL, VOLUME_DELTA] }),
  settingInput('int', 'valueAreaPercent', 'Value Area Volume %', DEFAULT_VALUE_AREA_PERCENT, {
    minValue: 1,
    maxValue: 100,
    step: 1,
  }),
  { kind: 'bool', id: 'extendRight', title: 'Extend Right', defaultValue: true },
];

// Fully transparent, so drawings saved before the boxes existed look unchanged.
function transparentBoxDefaultColor(): string {
  return withOpacityPercent(palette.raised, 0);
}

/** The VAH and VAL rows: a 1 px dashed line in the bright text colour, shown, whichever level it names. */
function valueAreaLineDef(id: string, title: string): SettingStyleLine {
  return lineStyleDef(id, title, {
    visible: true,
    get color() {
      return palette.textBright;
    },
    width: 1,
    style: 'dashed',
  });
}

/** The settings that only change how the computed profile is painted: changing one repaints. */
export const FIXED_RANGE_PROFILE_STYLES: readonly SettingStyleDefinition[] = [
  {
    kind: 'color',
    id: 'upVolume',
    title: 'Up Volume',
    defaults: {
      get color() {
        return palette.up;
      },
    },
  },
  {
    kind: 'color',
    id: 'downVolume',
    title: 'Down Volume',
    defaults: {
      get color() {
        return palette.down;
      },
    },
  },
  // Off by default so drawings saved before the labels existed look unchanged.
  {
    kind: 'color',
    id: 'values',
    title: 'Values',
    defaults: {
      visible: false,
      get color() {
        return palette.text;
      },
    },
  },
  settingStyle('choice', 'valuesPosition', 'Values Position', {
    defaultValue: VALUES_CENTERED_ON_LINE,
    options: [
      { value: VALUES_LEFT_OF_LINE, title: VALUES_LEFT_OF_LINE },
      { value: VALUES_CENTERED_ON_LINE, title: VALUES_CENTERED_ON_LINE },
      { value: VALUES_RIGHT_OF_LINE, title: VALUES_RIGHT_OF_LINE },
    ],
    parentId: 'values',
  }),
  settingStyle('color', 'valuesBackground', 'Values Background', {
    defaults: {
      get color() {
        return transparentBoxDefaultColor();
      },
    },
    parentId: 'values',
  }),
  lineStyleDef('poc', 'POC', {
    visible: true,
    get color() {
      return palette.profilePoc;
    },
    width: 1,
    style: 'solid',
  }),
  valueAreaLineDef('vah', 'VAH'),
  valueAreaLineDef('val', 'VAL'),
  settingStyle('number', 'widthPercent', 'Width (% of range)', {
    defaultValue: 20,
    minValue: 1,
    maxValue: 100,
    step: 1,
  }),
  settingStyle('choice', 'placement', 'Placement', {
    defaultValue: PLACEMENT_LEFT,
    options: [
      { value: PLACEMENT_LEFT, title: PLACEMENT_LEFT },
      { value: PLACEMENT_RIGHT, title: PLACEMENT_RIGHT },
    ],
  }),
  // Listed last but painted first, under the bars and level lines. Transparent until the user picks an opacity,
  // so drawings saved before the box existed look unchanged.
  {
    kind: 'color',
    id: 'histogramBox',
    title: 'Histogram Box',
    defaults: {
      get color() {
        return transparentBoxDefaultColor();
      },
    },
  },
];
