import type { ChartToolPlugin } from '../chartToolPlugin';
import { FORECAST_MEASURE_SECTIONS, forecastMeasureRailGroup } from '../forecastMeasureRailGroup';
import { fixedRangeProfileToolClass } from './fixedRangeProfileTool';
import { FIXED_RANGE_PROFILE_INPUTS, FIXED_RANGE_PROFILE_STYLES } from './settingsSchema';

/** The volume profile tools this builder builds. */
type ProfileToolId = 'anchoredVolumeProfile' | 'fixedRangeProfile';

/** The range kind a volume profile tool measures with. */
type ProfileRangeKind = Parameters<typeof fixedRangeProfileToolClass>[0];

/** The icon descriptor both volume profile tools draw from. */
type ProfileToolIcon = ChartToolPlugin<ProfileToolId>['icon'];

/** What the two volume profile plugins do not share. */
interface ProfileToolDefinition<Id extends ProfileToolId, Kind extends ProfileRangeKind> {
  id: Id;
  label: string;
  iconPaths: ProfileToolIcon['node'];
  kind: Kind;
}

/**
 * Builds a volume profile tool plugin: both tools share their rail group, gestures, settings and
 * tool class, and differ only in id, label, icon paths and the range kind they measure.
 */
export function profileToolPluginOf<Id extends ProfileToolId, Kind extends ProfileRangeKind>(
  definition: ProfileToolDefinition<Id, Kind>,
) {
  return {
    id: definition.id,
    label: definition.label,
    icon: {
      node: definition.iconPaths,
      viewBox: '0 0 26 26',
      strokeWidth: 1,
      linecap: 'butt' as const,
      linejoin: 'miter' as const,
    },
    railGroup: forecastMeasureRailGroup(FORECAST_MEASURE_SECTIONS.volumeBased),
    cursor: 'crosshair' as const,
    placesDrawings: true as const,
    priceBarsOnly: true as const,
    inputs: FIXED_RANGE_PROFILE_INPUTS,
    styles: FIXED_RANGE_PROFILE_STYLES,
    points: definition.kind.points,
    toolClass: fixedRangeProfileToolClass(definition.kind),
  };
}
