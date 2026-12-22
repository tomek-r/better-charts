import { palette } from '../../../shared/theme/palette';
import type { SettingValue, SettingValues } from '../../chart/engine/settings/settingInputs';
import { settingStyleKey, type SettingStyleStrokedLevel } from '../../chart/engine/settings/settingStyles';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { levelStyleDef, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { createChannelPlugin } from './channelPluginFactory';

/**
 * The parallel channel: the line through its first two anchors and a second line parallel to it through the
 * third, the band between them filled, and TradingView's seven levels the Style tab edits — the 0 level on the
 * first edge, the 1 level on the second and a dashed level halfway between them. Six handles on selection: the
 * four corners, and a midpoint on either edge that widens the channel without tilting it or changing its span.
 */

/** The colour every level of the channel is drawn in: the blue TradingView draws a channel in. */
const LEVEL_COLOR = palette.selection;

/** The levels' line thicknesses: the two edges two pixels wide, every other level one. */
const EDGE_LEVEL_WIDTH = 2;
const OTHER_LEVEL_WIDTH = 1;

/** The line an edge level starts as: shown, solid and two pixels wide. */
const EDGE_LEVEL_LINE: LineDrawStyle = { visible: true, color: LEVEL_COLOR, width: EDGE_LEVEL_WIDTH, style: 'solid' };

/** The line the level halfway between the edges starts as: shown, dashed and one pixel wide. */
const MIDDLE_LEVEL_LINE: LineDrawStyle = {
  visible: true,
  color: LEVEL_COLOR,
  width: OTHER_LEVEL_WIDTH,
  style: 'dashed',
};

/** The line every other level starts as: hidden, solid and one pixel wide, as TradingView keeps them. */
const HIDDEN_LEVEL_LINE: LineDrawStyle = {
  visible: false,
  color: LEVEL_COLOR,
  width: OTHER_LEVEL_WIDTH,
  style: 'solid',
};

/** The ids of the levels that draw the two edges and the level halfway between them. */
const FIRST_EDGE_LEVEL_ID = 'level2';
const MIDDLE_LEVEL_ID = 'level4';
const SECOND_EDGE_LEVEL_ID = 'level6';

/**
 * TradingView's seven levels, in the order the Style tab lists them: the coefficients run from a quarter of a
 * band below the first edge to a quarter of a band above the second, and the two edges and the middle one are
 * shown. Every level sits at its coefficient times the shift between the edges, so a level may fall outside
 * the band the fill covers.
 */
const PARALLEL_CHANNEL_LEVELS: readonly SettingStyleStrokedLevel[] = [
  parallelLevel('level1', -0.25, HIDDEN_LEVEL_LINE),
  parallelLevel(FIRST_EDGE_LEVEL_ID, 0, EDGE_LEVEL_LINE),
  parallelLevel('level3', 0.25, HIDDEN_LEVEL_LINE),
  parallelLevel(MIDDLE_LEVEL_ID, 0.5, MIDDLE_LEVEL_LINE),
  parallelLevel('level5', 0.75, HIDDEN_LEVEL_LINE),
  parallelLevel(SECOND_EDGE_LEVEL_ID, 1, EDGE_LEVEL_LINE),
  parallelLevel('level7', 1.25, HIDDEN_LEVEL_LINE),
];

/** The rows and the switch a channel stored before it drew levels: its edge, its midline and Show Midline. */
const LEGACY_EDGE_STYLE_ID = 'edge';
const LEGACY_MIDLINE_STYLE_ID = 'midline';
const LEGACY_SHOW_MIDLINE_INPUT_ID = 'showMidline';
const LEGACY_ROW_STYLE_IDS: readonly string[] = [LEGACY_EDGE_STYLE_ID, LEGACY_MIDLINE_STYLE_ID];

export const parallelChannelPlugin: ChartToolPlugin<'parallelChannel'> = createChannelPlugin({
  id: 'parallelChannel',
  label: 'Parallel channel',
  shape: 'parallel',
  icon: {
    node: (
      <>
        <path d="M3.5 16.5 17 3.5" />
        <path d="M9 22.5 22.5 9.5" />
        <path d="M6.25 19.5 19.75 6.5" strokeDasharray="2 2.5" strokeWidth={1} />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  styles: {
    levels: PARALLEL_CHANNEL_LEVELS,
    fill: '#2962ff33',
  },
  upgradeSettings: upgradeParallelChannelSettings,
});

/** One level row: the coefficient its line sits at, which its title writes, and the line it starts as. */
function parallelLevel(id: string, coefficient: number, line: LineDrawStyle): SettingStyleStrokedLevel {
  return levelStyleDef(id, `Level ${coefficient}`, { ...line, value: coefficient });
}

/**
 * The settings a channel stored before it had levels, in the shape it draws with now: its two edges become the
 * levels at 0 and 1, and its midline the level at a half, which is shown only while both its own box and Show
 * Midline were on. Settings that are already current come back untouched, so a load can upgrade twice.
 */
function upgradeParallelChannelSettings(stored: SettingValues): SettingValues {
  if (!Object.keys(stored).some(storesLegacyKey)) {
    return stored;
  }
  return {
    ...withoutLegacyKeys(stored),
    ...movedRow(stored, LEGACY_EDGE_STYLE_ID, FIRST_EDGE_LEVEL_ID),
    ...movedRow(stored, LEGACY_EDGE_STYLE_ID, SECOND_EDGE_LEVEL_ID),
    ...middleLevelRow(stored),
  };
}

/** Whether the key belongs to an older channel's edge, its midline or the switch that showed that midline. */
function storesLegacyKey(key: string): boolean {
  return LEGACY_ROW_STYLE_IDS.some((id) => key.startsWith(`${id}.`)) || key === LEGACY_SHOW_MIDLINE_INPUT_ID;
}

/** The settings without the keys an older channel stored under rows the levels now draw. */
function withoutLegacyKeys(stored: SettingValues): SettingValues {
  return Object.fromEntries(Object.entries(stored).filter(([key]) => !storesLegacyKey(key)));
}

/** One old row's stored values, under the id of the level that draws its line now. */
function movedRow(stored: SettingValues, from: string, to: string): SettingValues {
  const prefix = `${from}.`;
  return Object.fromEntries(
    Object.entries(stored)
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, value]): [string, SettingValue] => [`${to}.${key.slice(prefix.length)}`, value]),
  );
}

/** The old midline as the half level, shown only while Show Midline and the midline's own box were both on. */
function middleLevelRow(stored: SettingValues): SettingValues {
  const midline = movedRow(stored, LEGACY_MIDLINE_STYLE_ID, MIDDLE_LEVEL_ID);
  const visibleKey = settingStyleKey(MIDDLE_LEVEL_ID, 'visible');
  const showMidline = stored[LEGACY_SHOW_MIDLINE_INPUT_ID];
  if (midline[visibleKey] === undefined && showMidline === undefined) {
    return midline;
  }
  // Both switches defaulted to on, so a key the channel never stored counts as on.
  const shown = showMidline !== false && midline[visibleKey] !== false;
  return { ...midline, [visibleKey]: shown };
}
