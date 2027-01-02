//! Every version of the app database schema, applied in order and never undone. A migration keeps
//! the rows the build before it saved: it adds what the newer schema needs, copies existing rows
//! into the new shape, and drops only what nothing reads any more.
//!
//! Each constant is the schema of one version and stays frozen: a later version adds its own
//! statements instead of editing the ones below it.

use sqlite_store::{
    rusqlite::{self, Transaction},
    Migration,
};

/// "BCA1" in ASCII: the Better Charts app database, so a file of another application is refused.
pub(super) const APPLICATION_ID: i32 = 0x4243_4131;

/// The version of the first drawings schema, applied once to a new file.
const SCHEMA_VERSION: u32 = 1;
/// The version that records whether a drawing is stacked below the price bars.
const BELOW_BARS_VERSION: u32 = 2;
/// The version that records on which timeframes a drawing paints.
const TIMEFRAME_VISIBILITY_VERSION: u32 = 3;
/// The version that recorded the time zone each chart was last shown in.
const CHART_TIME_ZONE_VERSION: u32 = 4;
/// The version that gives every chart an identity, a template and settings of its own.
const CHART_SETTINGS_VERSION: u32 = 5;
/// The version that names a drawing's stored values for what they are: its settings, inputs and
/// styles together.
const DRAWING_SETTINGS_VERSION: u32 = 6;

/// The version that stores each drawing's own place in the paint order it shares with the
/// indicators and the price bars.
const DRAWING_Z_ORDER_VERSION: u32 = 7;

/// The version that records which indicator pane a drawing belongs to.
const DRAWING_PANE_VERSION: u32 = 8;

/// The version that lays charts out in tabs: a group of charts is one tab with its own layout,
/// the chart it shows and the settings it syncs on, and every chart remembers the selection of
/// each account.
const CHART_LAYOUT_VERSION: u32 = 9;

/// The version that stores the watchlists: the named lists of symbols and section headings each
/// trading account keeps.
const WATCHLISTS_VERSION: u32 = 10;

/// The schema of the first version: one drawing, then its ordered points.
const CREATE_SCHEMA: &str = "\
CREATE TABLE chart_drawings (
  drawing_id  TEXT PRIMARY KEY,
  account_key TEXT NOT NULL,
  symbol      TEXT NOT NULL,
  position    INTEGER NOT NULL,
  tool_id     TEXT NOT NULL,
  is_locked   INTEGER NOT NULL CHECK (is_locked IN (0,1)),
  is_visible  INTEGER NOT NULL CHECK (is_visible IN (0,1)),
  inputs      TEXT NOT NULL,
  UNIQUE (account_key, symbol, position)
) STRICT;
CREATE TABLE chart_drawing_points (
  drawing_id  TEXT NOT NULL REFERENCES chart_drawings(drawing_id) ON DELETE CASCADE,
  point_index INTEGER NOT NULL,
  time_ms     INTEGER,
  price       TEXT,
  CHECK (time_ms IS NOT NULL OR price IS NOT NULL),
  PRIMARY KEY (drawing_id, point_index)
) STRICT, WITHOUT ROWID;";

/// The stacking flag as a column of its own; a drawing stored before it stands above the bars.
const ADD_BELOW_BARS_COLUMN: &str = "\
ALTER TABLE chart_drawings
  ADD COLUMN is_below_bars INTEGER NOT NULL DEFAULT 0 CHECK (is_below_bars IN (0,1))";

/// The timeframe setting as the JSON text the frontend sends; a drawing stored before it was kept
/// shows on every timeframe, which is exactly the default below (a test pins the two together).
const ADD_TIMEFRAME_VISIBILITY_COLUMN: &str = "\
ALTER TABLE chart_drawings
  ADD COLUMN timeframe_visibility TEXT NOT NULL DEFAULT
  '{\"minutes\":{\"shown\":true,\"from\":1,\"to\":30},\"hours\":{\"shown\":true,\"from\":1,\"to\":12},\"days\":true,\"weeks\":true,\"months\":true}'";

/// The time zone of one chart: at most one row per account and symbol. Dropped by the version
/// that moved the time zone into the chart settings the frontend owns.
const CREATE_CHART_TIME_ZONE_TABLE: &str = "\
CREATE TABLE chart_time_zones (
  account_key TEXT NOT NULL,
  symbol      TEXT NOT NULL,
  time_zone   TEXT NOT NULL,
  PRIMARY KEY (account_key, symbol)
) STRICT, WITHOUT ROWID;";

/// The tables that give the database its charts: groups to lay charts out in, the templates a
/// chart starts from, the charts themselves and the settings one chart keeps per account and
/// symbol. One group and one chart are seeded so the app always has a chart to draw; the seeded
/// chart is the one the drawings of the versions before this one belong to.
const CREATE_CHART_SETTINGS_TABLES: &str = "\
CREATE TABLE chart_groups (
  group_id TEXT PRIMARY KEY,
  position INTEGER NOT NULL UNIQUE
) STRICT;
CREATE TABLE chart_templates (
  template_id TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  settings    TEXT NOT NULL
) STRICT;
INSERT INTO chart_templates (template_id, name, settings) VALUES ('default', 'Default', '{}');
CREATE TABLE charts (
  chart_id    TEXT PRIMARY KEY,
  group_id    TEXT NOT NULL REFERENCES chart_groups(group_id),
  template_id TEXT NOT NULL REFERENCES chart_templates(template_id),
  position    INTEGER NOT NULL,
  UNIQUE (group_id, position)
) STRICT;
INSERT INTO chart_groups (group_id, position) VALUES (lower(hex(randomblob(16))), 0);
INSERT INTO charts (chart_id, group_id, template_id, position)
SELECT lower(hex(randomblob(16))), groups.group_id, 'default', 0 FROM chart_groups AS groups;
CREATE TABLE chart_setting_overrides (
  chart_id    TEXT NOT NULL REFERENCES charts(chart_id) ON DELETE CASCADE,
  account_key TEXT NOT NULL,
  symbol      TEXT NOT NULL,
  settings    TEXT NOT NULL,
  PRIMARY KEY (chart_id, account_key, symbol)
) STRICT, WITHOUT ROWID;";

/// The drawings with the chart they belong to. Every saved drawing moves to the seeded chart, so
/// nothing the user drew is lost. The points are dropped before their drawings, so no cascade
/// deletes a point that was already copied.
const REBUILD_DRAWINGS_WITH_CHART: &str = "\
CREATE TABLE chart_drawings_next (
  drawing_id  TEXT PRIMARY KEY,
  chart_id    TEXT NOT NULL REFERENCES charts(chart_id) ON DELETE CASCADE,
  account_key TEXT NOT NULL,
  symbol      TEXT NOT NULL,
  position    INTEGER NOT NULL,
  tool_id     TEXT NOT NULL,
  is_locked   INTEGER NOT NULL CHECK (is_locked IN (0,1)),
  is_visible  INTEGER NOT NULL CHECK (is_visible IN (0,1)),
  inputs      TEXT NOT NULL,
  is_below_bars        INTEGER NOT NULL CHECK (is_below_bars IN (0,1)),
  timeframe_visibility TEXT NOT NULL,
  UNIQUE (chart_id, account_key, symbol, position)
) STRICT;
CREATE TABLE chart_drawing_points_next (
  drawing_id  TEXT NOT NULL REFERENCES chart_drawings_next(drawing_id) ON DELETE CASCADE,
  point_index INTEGER NOT NULL,
  time_ms     INTEGER,
  price       TEXT,
  CHECK (time_ms IS NOT NULL OR price IS NOT NULL),
  PRIMARY KEY (drawing_id, point_index)
) STRICT, WITHOUT ROWID;
INSERT INTO chart_drawings_next
  (drawing_id, chart_id, account_key, symbol, position, tool_id, is_locked, is_visible, inputs,
   is_below_bars, timeframe_visibility)
SELECT drawings.drawing_id, (SELECT chart_id FROM charts), drawings.account_key, drawings.symbol,
       drawings.position, drawings.tool_id, drawings.is_locked, drawings.is_visible,
       drawings.inputs, drawings.is_below_bars, drawings.timeframe_visibility
FROM chart_drawings AS drawings;
INSERT INTO chart_drawing_points_next (drawing_id, point_index, time_ms, price)
SELECT drawing_id, point_index, time_ms, price FROM chart_drawing_points;
DROP TABLE chart_drawing_points;
DROP TABLE chart_drawings;
ALTER TABLE chart_drawings_next RENAME TO chart_drawings;
ALTER TABLE chart_drawing_points_next RENAME TO chart_drawing_points;";

/// The per-symbol time zone is now a chart setting the frontend keeps, so its table is dropped
/// rather than carried over.
const DROP_CHART_TIME_ZONE_TABLE: &str = "DROP TABLE chart_time_zones";

/// The values of a drawing under the name the frontend sends them by now. A rename keeps every
/// saved value in its row: nothing is copied, converted or dropped.
const RENAME_DRAWING_INPUTS_TO_SETTINGS: &str =
    "ALTER TABLE chart_drawings RENAME COLUMN inputs TO settings";

/// The place of one drawing in the paint order it shares with the indicators and the price bars:
/// above the bars when positive, under them when negative, never 0. A drawing saved before this
/// order existed keeps NULL, so the build reads the place its list position and stacking flag give
/// it.
const ADD_Z_ORDER_COLUMN: &str = "\
ALTER TABLE chart_drawings
  ADD COLUMN z_order INTEGER";

/// The indicator pane a drawing belongs to. A drawing saved before panes existed keeps NULL,
/// which is the price pane, as does a drawing on it today.
const ADD_PANE_ID_COLUMN: &str = "\
ALTER TABLE chart_drawings
  ADD COLUMN pane_id TEXT";

/// The tab a chart group is and the selection each chart keeps per account. Only columns and one
/// table are added: dropping or rebuilding a group or a chart would cascade to the drawings and
/// the settings already saved against them.
///
/// `name` names the tab, or is NULL for the symbol of the chart the tab shows. `layout_id` is
/// 'single' until the user picks another layout; `layout_sizes` holds the sizes of the layout's
/// charts, or is NULL while they share the space evenly. `sync_symbol`, `sync_interval`,
/// `sync_time` and `sync_date_range` start off, and `sync_crosshair` starts on. `active_chart_id`
/// is NULL while the tab shows its first chart and names no chart row, so a chart removed from
/// under it neither blocks nor cascades. `is_active` marks the tab the window shows, which this
/// upgrade gives to the group of the lowest position; `closed_order` is NULL while the tab is
/// open, and the highest value was closed last. `chart_selections` keeps the symbol and the
/// timeframe a chart last showed an account.
const ADD_CHART_LAYOUT_COLUMNS: &str = "\
ALTER TABLE chart_groups ADD COLUMN name TEXT;
ALTER TABLE chart_groups ADD COLUMN layout_id TEXT NOT NULL DEFAULT 'single';
ALTER TABLE chart_groups ADD COLUMN layout_sizes TEXT;
ALTER TABLE chart_groups
  ADD COLUMN sync_symbol INTEGER NOT NULL DEFAULT 0 CHECK (sync_symbol IN (0,1));
ALTER TABLE chart_groups
  ADD COLUMN sync_interval INTEGER NOT NULL DEFAULT 0 CHECK (sync_interval IN (0,1));
ALTER TABLE chart_groups
  ADD COLUMN sync_time INTEGER NOT NULL DEFAULT 0 CHECK (sync_time IN (0,1));
ALTER TABLE chart_groups
  ADD COLUMN sync_date_range INTEGER NOT NULL DEFAULT 0 CHECK (sync_date_range IN (0,1));
ALTER TABLE chart_groups
  ADD COLUMN sync_crosshair INTEGER NOT NULL DEFAULT 1 CHECK (sync_crosshair IN (0,1));
ALTER TABLE chart_groups ADD COLUMN active_chart_id TEXT;
ALTER TABLE chart_groups
  ADD COLUMN is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0,1));
ALTER TABLE chart_groups ADD COLUMN closed_order INTEGER;
CREATE TABLE chart_selections (
  chart_id    TEXT NOT NULL REFERENCES charts(chart_id) ON DELETE CASCADE,
  account_key TEXT NOT NULL,
  symbol      TEXT NOT NULL,
  timeframe   TEXT NOT NULL,
  PRIMARY KEY (chart_id, account_key)
) STRICT, WITHOUT ROWID;
UPDATE chart_groups SET is_active = 1
  WHERE position = (SELECT min(position) FROM chart_groups)";

/// The watchlists and the entries they hold: one list belongs to one account, stands at one
/// position of that account and is the shown one while it carries the flag, which the partial
/// index keeps to one list per account. An entry is either a symbol, which a list holds once, or a
/// section heading with its folded flag, never both. The entries go with their list.
const CREATE_WATCHLIST_TABLES: &str = "\
CREATE TABLE watchlists (
  watchlist_id TEXT PRIMARY KEY,
  account_key  TEXT NOT NULL,
  name         TEXT NOT NULL,
  position     INTEGER NOT NULL,
  is_active    INTEGER NOT NULL CHECK (is_active IN (0,1)),
  UNIQUE (account_key, position)
) STRICT;
CREATE UNIQUE INDEX watchlists_one_active_per_account
  ON watchlists (account_key) WHERE is_active = 1;
CREATE TABLE watchlist_entries (
  watchlist_id  TEXT NOT NULL REFERENCES watchlists(watchlist_id) ON DELETE CASCADE,
  position      INTEGER NOT NULL,
  symbol        TEXT,
  section_title TEXT,
  is_collapsed  INTEGER NOT NULL CHECK (is_collapsed IN (0,1)),
  CHECK ((symbol IS NULL) <> (section_title IS NULL)),
  PRIMARY KEY (watchlist_id, position),
  UNIQUE (watchlist_id, symbol)
) STRICT, WITHOUT ROWID;";

/// The migrations of the app database, applied in order and never undone.
pub(super) const MIGRATIONS: &[Migration] = &[
    Migration {
        target_version: SCHEMA_VERSION,
        apply: |transaction| transaction.execute_batch(CREATE_SCHEMA),
    },
    Migration {
        target_version: BELOW_BARS_VERSION,
        apply: |transaction| transaction.execute_batch(ADD_BELOW_BARS_COLUMN),
    },
    Migration {
        target_version: TIMEFRAME_VISIBILITY_VERSION,
        apply: |transaction| transaction.execute_batch(ADD_TIMEFRAME_VISIBILITY_COLUMN),
    },
    Migration {
        target_version: CHART_TIME_ZONE_VERSION,
        apply: |transaction| transaction.execute_batch(CREATE_CHART_TIME_ZONE_TABLE),
    },
    Migration {
        target_version: CHART_SETTINGS_VERSION,
        apply: create_chart_settings_schema,
    },
    Migration {
        target_version: DRAWING_SETTINGS_VERSION,
        apply: |transaction| transaction.execute_batch(RENAME_DRAWING_INPUTS_TO_SETTINGS),
    },
    Migration {
        target_version: DRAWING_Z_ORDER_VERSION,
        apply: |transaction| transaction.execute_batch(ADD_Z_ORDER_COLUMN),
    },
    Migration {
        target_version: DRAWING_PANE_VERSION,
        apply: |transaction| transaction.execute_batch(ADD_PANE_ID_COLUMN),
    },
    Migration {
        target_version: CHART_LAYOUT_VERSION,
        apply: |transaction| transaction.execute_batch(ADD_CHART_LAYOUT_COLUMNS),
    },
    Migration {
        target_version: WATCHLISTS_VERSION,
        apply: |transaction| transaction.execute_batch(CREATE_WATCHLIST_TABLES),
    },
];

/// The charts, the templates and the overrides first, then the drawings that point at them: the
/// order the seeded chart must exist in before a drawing can name it.
fn create_chart_settings_schema(transaction: &Transaction<'_>) -> rusqlite::Result<()> {
    transaction.execute_batch(CREATE_CHART_SETTINGS_TABLES)?;
    transaction.execute_batch(REBUILD_DRAWINGS_WITH_CHART)?;
    transaction.execute_batch(DROP_CHART_TIME_ZONE_TABLE)
}
