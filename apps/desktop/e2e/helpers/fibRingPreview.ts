import { settingStyleKey, type SettingStyleLevel } from '../../src/features/chart/engine/settings/settingStyles';
import type { PanePoint } from '../../src/features/tools/geometry/lineGeometry';
import {
  ANCHOR_A_PRESS,
  ANCHOR_B_PRESS,
  paneDistance,
  panePointOf,
  shownRatios,
  type PressPoint,
  type StoredSettings,
} from './toolPreview';

/**
 * The preview setup the Fibonacci ring tools share: the standard A-B anchor pair their specs place, the
 * stored ids of the rows and the choice they keep in a record, and the settings that leave only curves
 * answering a press.
 */

/** The stored id of the background row every ring tool keeps in its record. */
export const BACKGROUND_ID = 'background';

/** The stored id of the choice that picks the format a ring tool's labels write. */
export const LEVELS_FORMAT_ID = 'levelsFormat';

/** The two presses that place a ring drawing on the preview host: A first, B second. */
export const ANCHOR_PRESSES: readonly PressPoint[] = [ANCHOR_A_PRESS, ANCHOR_B_PRESS];

/** The pane point anchor A sits at, the middle of the box a level is measured from being read off the two. */
export const POINT_A: PanePoint = panePointOf(ANCHOR_A_PRESS);

/** The pane point anchor B sits at, one bar to the right of A and a hundred px below it. */
export const POINT_B: PanePoint = panePointOf(ANCHOR_B_PRESS);

/** The pane distance from A to B, which every arc's radius is a multiple of. */
export const DISTANCE_AB = paneDistance(POINT_A, POINT_B);

/** The settings that show only the named coefficients with the bands switched off, so only curves are hit. */
export function curveOnlySettings(
  levelStyles: readonly SettingStyleLevel[],
  ratios: readonly number[],
): StoredSettings {
  return {
    ...shownRatios(levelStyles, ratios),
    [settingStyleKey(BACKGROUND_ID, 'visible')]: false,
  };
}
