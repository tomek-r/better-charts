use std::fs;
use std::path::{Path, PathBuf};

use super::block::{decode, encode, BlockError, CachedBar};
use crate::chart_database::limits::is_present_within;
use crate::chart_database::ChartScope;
use sqlite_store::{rusqlite, Migration, SqliteDatabase, StoreError};

const APPLICATION_ID: i32 = 0x4243_4231;
const MAX_INTERVAL_BYTES: usize = 32;
const SCHEMA_VERSION: u32 = 1;
const WAL_SUFFIX: &str = "-wal";
const SHM_SUFFIX: &str = "-shm";

const SCHEMA_SQL: &str = "\
CREATE TABLE cached_bars (
    chart_id TEXT NOT NULL,
    account_key TEXT NOT NULL,
    symbol TEXT NOT NULL,
    interval TEXT NOT NULL,
    bars BLOB NOT NULL,
    PRIMARY KEY (chart_id, account_key)
) STRICT";

const UPSERT_BARS_SQL: &str = "\
INSERT INTO cached_bars (chart_id, account_key, symbol, interval, bars)
VALUES (?1, ?2, ?3, ?4, ?5)
ON CONFLICT (chart_id, account_key) DO UPDATE SET
    symbol = excluded.symbol,
    interval = excluded.interval,
    bars = excluded.bars";

const SELECT_BARS_SQL: &str = "\
SELECT bars FROM cached_bars
WHERE chart_id = ?1 AND account_key = ?2 AND symbol = ?3 AND interval = ?4";

const DELETE_DAMAGED_BARS_SQL: &str = "\
DELETE FROM cached_bars
WHERE chart_id = ?1 AND account_key = ?2 AND symbol = ?3 AND interval = ?4 AND bars = ?5";

const DELETE_ALL_BARS_SQL: &str = "DELETE FROM cached_bars";
const DELETE_OTHER_BARS_PREFIX: &str = "DELETE FROM cached_bars WHERE chart_id NOT IN (";

const MIGRATIONS: &[Migration] = &[Migration {
    target_version: SCHEMA_VERSION,
    apply: create_schema,
}];

/// Errors raised while reading or writing the bar cache.
#[derive(Debug, thiserror::Error)]
pub(super) enum BarCacheError {
    #[error("bar cache interval is outside the allowed range")]
    InvalidInterval,
    #[error(transparent)]
    Encode(#[from] BlockError),
    #[error("bar cache storage failed: {0}")]
    Store(#[from] StoreError),
}

/// Bar cache backed by a disposable SQLite file.
///
/// The file holds only data that can be fetched again, so an unusable file may be replaced.
pub(super) struct BarCacheStore {
    database: SqliteDatabase,
}

impl BarCacheStore {
    /// Opens the cache, replacing the file when SQLite cannot use it.
    ///
    /// The cache contains nothing the user created, so corrupt, foreign, unreadable and
    /// unsupported files are deleted together with their SQLite sidecars and opened again.
    pub(super) fn open(path: &Path) -> Result<Self, StoreError> {
        let database = match open_database(path) {
            Ok(database) => database,
            Err(error) if may_recreate(&error) => {
                remove_database(path);
                open_database(path)?
            }
            Err(error) => return Err(error),
        };
        Ok(Self { database })
    }

    /// Stores bars for the chart and account in the scope, replacing an existing entry.
    pub(super) fn save(
        &self,
        scope: &ChartScope,
        interval: &str,
        bars: &[CachedBar],
    ) -> Result<(), BarCacheError> {
        ensure_interval(interval)?;
        let encoded = encode(bars)?;
        execute_bars_statement(&self.database, UPSERT_BARS_SQL, scope, interval, &encoded)?;
        Ok(())
    }

    /// Returns cached bars when the stored symbol and interval match the request.
    ///
    /// A row that cannot be decoded is removed and treated as a cache miss.
    pub(super) fn load(
        &self,
        scope: &ChartScope,
        interval: &str,
    ) -> Result<Option<Vec<CachedBar>>, BarCacheError> {
        ensure_interval(interval)?;
        let stored = self.database.read(|connection| {
            let mut statement = connection.prepare(SELECT_BARS_SQL)?;
            let mut rows = statement.query(rusqlite::params![
                scope.chart_id(),
                scope.account_key(),
                scope.symbol(),
                interval,
            ])?;
            let Some(row) = rows.next()? else {
                return Ok(None);
            };
            let bytes: Vec<u8> = row.get(0)?;
            Ok(Some(bytes))
        })?;
        let Some(bytes) = stored else {
            return Ok(None);
        };
        let Some(bars) = decode(&bytes) else {
            // Only remove the bytes that failed to decode so a newer save is preserved.
            execute_bars_statement(
                &self.database,
                DELETE_DAMAGED_BARS_SQL,
                scope,
                interval,
                &bytes,
            )?;
            return Ok(None);
        };
        Ok(Some(bars))
    }

    /// Removes cached bars for every chart that is not in the list.
    pub(super) fn keep_charts(&self, chart_ids: &[String]) -> Result<(), BarCacheError> {
        let statement = keep_charts_sql(chart_ids.len());
        self.database.write(|connection| {
            connection.execute(
                &statement,
                rusqlite::params_from_iter(chart_ids.iter().map(String::as_str)),
            )?;
            Ok(())
        })?;
        Ok(())
    }
}

fn create_schema(transaction: &rusqlite::Transaction<'_>) -> rusqlite::Result<()> {
    transaction.execute_batch(SCHEMA_SQL)?;
    Ok(())
}

fn open_database(path: &Path) -> Result<SqliteDatabase, StoreError> {
    SqliteDatabase::open(path, APPLICATION_ID, MIGRATIONS)
}

fn may_recreate(error: &StoreError) -> bool {
    matches!(
        error,
        StoreError::Corrupt
            | StoreError::ForeignFile
            | StoreError::UnsupportedSchema { .. }
            | StoreError::Unreadable
    )
}

fn remove_database(path: &Path) {
    remove_if_present(&sidecar_path(path, WAL_SUFFIX));
    remove_if_present(&sidecar_path(path, SHM_SUFFIX));
    remove_if_present(path);
}

fn sidecar_path(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(suffix);
    PathBuf::from(name)
}

fn remove_if_present(path: &Path) {
    // A failed removal leaves the file for the next open to report.
    let _ = fs::remove_file(path);
}

fn ensure_interval(interval: &str) -> Result<(), BarCacheError> {
    if !is_present_within(interval, MAX_INTERVAL_BYTES) {
        return Err(BarCacheError::InvalidInterval);
    }
    Ok(())
}

fn execute_bars_statement(
    database: &SqliteDatabase,
    statement: &str,
    scope: &ChartScope,
    interval: &str,
    bars: &[u8],
) -> Result<(), StoreError> {
    database.write(|connection| {
        connection.execute(
            statement,
            rusqlite::params![
                scope.chart_id(),
                scope.account_key(),
                scope.symbol(),
                interval,
                bars,
            ],
        )?;
        Ok(())
    })
}

fn keep_charts_sql(chart_count: usize) -> String {
    if chart_count == 0 {
        return DELETE_ALL_BARS_SQL.to_owned();
    }
    let placeholders = vec!["?"; chart_count].join(", ");
    format!("{DELETE_OTHER_BARS_PREFIX}{placeholders})")
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::process;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    use crate::bar_cache::block::CachedBar;
    use crate::chart_database::ChartScope;
    use sqlite_store::{rusqlite, SqliteDatabase, StoreError};

    use super::{BarCacheStore, APPLICATION_ID, MIGRATIONS};

    const CHART_ID: &str = "chart-1";
    const OTHER_CHART_ID: &str = "chart-2";
    const ACCOUNT_KEY: &str = "account-1";
    const OTHER_ACCOUNT_KEY: &str = "account-2";
    const SYMBOL: &str = "EURUSD";
    const OTHER_SYMBOL: &str = "GBPUSD";
    const INTERVAL: &str = "M1";
    const OTHER_INTERVAL: &str = "H1";
    const FIRST_TIME_MS: i64 = 1_000;
    const SECOND_TIME_MS: i64 = 2_000;
    const OPEN_PRICE: &str = "1.0850";
    const HIGH_PRICE: &str = "1.0900";
    const LOW_PRICE: &str = "1.0800";
    const CLOSE_PRICE: &str = "1.0870";
    const TICK_VOLUME: u64 = 100;
    const SPREAD: u32 = 10;
    const REAL_VOLUME: u64 = 200;
    const FOREIGN_APPLICATION_ID: i32 = 0x4243_4232;
    const TEST_FILE_NAME: &str = "bars.sqlite";
    const UPDATE_BARS_SQL: &str = "\
UPDATE cached_bars SET bars = ?1
WHERE chart_id = ?2 AND account_key = ?3 AND symbol = ?4 AND interval = ?5";

    struct TestDirectory {
        path: PathBuf,
    }

    impl TestDirectory {
        fn new() -> Self {
            static NEXT_SEQUENCE: AtomicU64 = AtomicU64::new(0);
            let sequence = NEXT_SEQUENCE.fetch_add(1, Ordering::Relaxed);
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock after Unix epoch")
                .as_nanos();
            let process_id = process::id();
            let path =
                std::env::temp_dir().join(format!("bar-cache-{process_id}-{nanos}-{sequence}"));
            fs::create_dir_all(&path).expect("create test directory");
            Self { path }
        }

        fn file(&self) -> PathBuf {
            self.path.join(TEST_FILE_NAME)
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    fn primary_scope() -> ChartScope {
        scope(CHART_ID, ACCOUNT_KEY, SYMBOL)
    }

    fn scope(chart_id: &str, account_key: &str, symbol: &str) -> ChartScope {
        ChartScope::new(
            chart_id.to_owned(),
            account_key.to_owned(),
            symbol.to_owned(),
        )
        .expect("valid chart scope")
    }

    fn in_memory_store() -> BarCacheStore {
        BarCacheStore {
            database: SqliteDatabase::in_memory(APPLICATION_ID, MIGRATIONS)
                .expect("create in-memory database"),
        }
    }

    fn bar(time_ms: i64) -> CachedBar {
        CachedBar {
            time_ms,
            open: OPEN_PRICE.to_owned(),
            high: HIGH_PRICE.to_owned(),
            low: LOW_PRICE.to_owned(),
            close: CLOSE_PRICE.to_owned(),
            tick_volume: TICK_VOLUME,
            spread: SPREAD,
            real_volume: REAL_VOLUME,
        }
    }

    fn bars(times: &[i64]) -> Vec<CachedBar> {
        times.iter().copied().map(bar).collect()
    }

    fn save_bars(store: &BarCacheStore, chart: &ChartScope, interval: &str, bars: &[CachedBar]) {
        store.save(chart, interval, bars).expect("save bars");
    }

    fn assert_loaded(
        store: &BarCacheStore,
        chart: &ChartScope,
        interval: &str,
        expected: &[CachedBar],
    ) {
        assert_eq!(
            store.load(chart, interval).expect("load bars"),
            Some(expected.to_vec())
        );
    }

    fn assert_round_trip(
        store: &BarCacheStore,
        chart: &ChartScope,
        interval: &str,
        expected: &[CachedBar],
    ) {
        save_bars(store, chart, interval, expected);
        assert_loaded(store, chart, interval, expected);
    }

    fn assert_no_bars(store: &BarCacheStore, chart: &ChartScope, interval: &str) {
        assert_eq!(store.load(chart, interval).expect("load bars"), None);
    }

    fn row_count(store: &BarCacheStore, chart: &ChartScope) -> i64 {
        store
            .database
            .read(|connection| {
                let count: i64 = connection.query_row(
                    "SELECT COUNT(*) FROM cached_bars WHERE chart_id = ?1 AND account_key = ?2",
                    rusqlite::params![chart.chart_id(), chart.account_key()],
                    |row| row.get(0),
                )?;
                Ok(count)
            })
            .expect("read row count")
    }

    fn overwrite_stored_bars(
        store: &BarCacheStore,
        chart: &ChartScope,
        interval: &str,
        bytes: &[u8],
    ) {
        store
            .database
            .write(|connection| {
                connection.execute(
                    UPDATE_BARS_SQL,
                    rusqlite::params![
                        bytes,
                        chart.chart_id(),
                        chart.account_key(),
                        chart.symbol(),
                        interval,
                    ],
                )?;
                Ok(())
            })
            .expect("overwrite stored bars");
    }

    fn open_and_verify_usable(path: &Path) {
        let store = BarCacheStore::open(path).expect("open cache");
        let chart = primary_scope();
        let expected = bars(&[FIRST_TIME_MS, SECOND_TIME_MS]);
        assert_round_trip(&store, &chart, INTERVAL, &expected);
    }

    #[test]
    fn save_and_load_round_trips_bars() {
        let store = in_memory_store();
        let chart = primary_scope();
        let expected = bars(&[FIRST_TIME_MS, SECOND_TIME_MS]);

        assert_round_trip(&store, &chart, INTERVAL, &expected);
    }

    #[test]
    fn load_requires_matching_symbol_interval_account_and_chart() {
        let store = in_memory_store();
        let chart = primary_scope();
        let expected = bars(&[FIRST_TIME_MS]);
        save_bars(&store, &chart, INTERVAL, &expected);

        assert_no_bars(&store, &chart, OTHER_INTERVAL);
        assert_no_bars(
            &store,
            &scope(CHART_ID, ACCOUNT_KEY, OTHER_SYMBOL),
            INTERVAL,
        );
        assert_no_bars(
            &store,
            &scope(CHART_ID, OTHER_ACCOUNT_KEY, SYMBOL),
            INTERVAL,
        );
        assert_no_bars(
            &store,
            &scope(OTHER_CHART_ID, ACCOUNT_KEY, SYMBOL),
            INTERVAL,
        );
        assert_loaded(&store, &chart, INTERVAL, &expected);
    }

    #[test]
    fn second_save_replaces_existing_bars() {
        let store = in_memory_store();
        let chart = primary_scope();
        let first = bars(&[FIRST_TIME_MS]);
        let replacement = bars(&[SECOND_TIME_MS]);

        save_bars(&store, &chart, INTERVAL, &first);
        save_bars(&store, &chart, INTERVAL, &replacement);

        assert_loaded(&store, &chart, INTERVAL, &replacement);
        assert_eq!(row_count(&store, &chart), 1);
    }

    #[test]
    fn damaged_row_is_deleted() {
        let store = in_memory_store();
        let chart = primary_scope();
        save_bars(&store, &chart, INTERVAL, &bars(&[FIRST_TIME_MS]));
        overwrite_stored_bars(&store, &chart, INTERVAL, b"not a block");

        assert_no_bars(&store, &chart, INTERVAL);
        assert_eq!(row_count(&store, &chart), 0);
    }

    #[test]
    fn keep_charts_deletes_other_charts() {
        let store = in_memory_store();
        let kept = primary_scope();
        let kept_other_account = scope(CHART_ID, OTHER_ACCOUNT_KEY, SYMBOL);
        let removed = scope(OTHER_CHART_ID, ACCOUNT_KEY, SYMBOL);
        save_bars(&store, &kept, INTERVAL, &bars(&[FIRST_TIME_MS]));
        save_bars(
            &store,
            &kept_other_account,
            INTERVAL,
            &bars(&[FIRST_TIME_MS]),
        );
        save_bars(&store, &removed, INTERVAL, &bars(&[SECOND_TIME_MS]));

        store
            .keep_charts(&[CHART_ID.to_owned()])
            .expect("keep charts");

        assert_eq!(row_count(&store, &kept), 1);
        assert_eq!(row_count(&store, &kept_other_account), 1);
        assert_eq!(row_count(&store, &removed), 0);
        assert_no_bars(&store, &removed, INTERVAL);
    }

    #[test]
    fn keep_charts_with_empty_list_deletes_everything() {
        let store = in_memory_store();
        let chart = primary_scope();
        save_bars(&store, &chart, INTERVAL, &bars(&[FIRST_TIME_MS]));

        store.keep_charts(&[]).expect("keep no charts");

        assert_eq!(row_count(&store, &chart), 0);
        assert_no_bars(&store, &chart, INTERVAL);
    }

    #[test]
    fn open_replaces_file_with_foreign_bytes() {
        let directory = TestDirectory::new();
        let path = directory.file();
        fs::write(&path, b"not a sqlite database").expect("write foreign bytes");

        open_and_verify_usable(&path);
    }

    #[test]
    fn open_replaces_file_with_foreign_application_id() {
        let directory = TestDirectory::new();
        let path = directory.file();
        let foreign_database = SqliteDatabase::open(&path, FOREIGN_APPLICATION_ID, MIGRATIONS)
            .expect("create foreign database");
        drop(foreign_database);

        open_and_verify_usable(&path);
    }

    #[test]
    fn locked_file_is_not_deleted() {
        let directory = TestDirectory::new();
        let path = directory.file();
        let lock_holder =
            SqliteDatabase::open(&path, APPLICATION_ID, MIGRATIONS).expect("lock database");

        assert!(matches!(
            BarCacheStore::open(&path),
            Err(StoreError::Locked)
        ));
        assert!(path.exists());
        drop(lock_holder);
    }

    #[test]
    fn bars_survive_reopening_file() {
        let directory = TestDirectory::new();
        let path = directory.file();
        let chart = primary_scope();
        let expected = bars(&[FIRST_TIME_MS, SECOND_TIME_MS]);

        {
            let store = BarCacheStore::open(&path).expect("open cache");
            save_bars(&store, &chart, INTERVAL, &expected);
        }

        let reopened = BarCacheStore::open(&path).expect("reopen cache");
        assert_loaded(&reopened, &chart, INTERVAL, &expected);
    }
}
