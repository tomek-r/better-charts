use std::fs;
use std::path::PathBuf;
use std::process;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use sqlite_store::{rusqlite, SqliteDatabase};
use trading_core::protocol::{MarketTick, TickHistoryRequest, TickHistorySnapshot};

use super::{TickStore, TickStoreError, APPLICATION_ID, INSERT_BLOCK_SQL, MIGRATIONS, REQUEST_ID};
use crate::tick_store::block::{encode, TickBlockError};

const ACCOUNT_KEY: &str = "account-1";
const OTHER_ACCOUNT_KEY: &str = "account-2";
const SYMBOL: &str = "EURUSD";
const OTHER_SYMBOL: &str = "GBPUSD";
const TICK_SIZE: &str = "0.0001";
const OTHER_TICK_SIZE: &str = "0.01";
const MAX_TICKS: u32 = 1_000;
const SETTLED_BEFORE_MS: i64 = 10_000;
const UPDATE_BLOCK_SQL: &str = "\
UPDATE tick_blocks SET ticks = ?1
WHERE account_key = ?2 AND symbol = ?3 AND from_ms = ?4";

fn in_memory_store() -> TickStore {
    TickStore {
        database: SqliteDatabase::in_memory(APPLICATION_ID, MIGRATIONS)
            .expect("create in-memory database"),
    }
}

fn tick(time_ms: i64) -> MarketTick {
    MarketTick {
        time_ms,
        bid: "1.1000".to_owned(),
        ask: "1.1002".to_owned(),
        last: "1.1001".to_owned(),
        volume: 9,
        volume_real: "4.75".to_owned(),
        flags: 1,
    }
}

fn page(times: &[i64], range: (i64, i64)) -> TickHistorySnapshot {
    TickHistorySnapshot {
        request_id: "request".to_owned(),
        symbol: SYMBOL.to_owned(),
        from_ms: range.0,
        to_ms: range.1,
        tick_size: TICK_SIZE.to_owned(),
        complete: true,
        synchronized: true,
        ticks: times.iter().copied().map(tick).collect(),
    }
}

fn request(range: (i64, i64), max_ticks: u32) -> TickHistoryRequest {
    TickHistoryRequest {
        symbol: SYMBOL.to_owned(),
        from_ms: range.0,
        to_ms: range.1,
        max_ticks,
    }
}

fn save(store: &TickStore, snapshot: &TickHistorySnapshot, settled_before_ms: i64) {
    store
        .save(ACCOUNT_KEY, snapshot, settled_before_ms)
        .expect("save page");
}

fn answer(store: &TickStore, range: (i64, i64), max_ticks: u32) -> Option<TickHistorySnapshot> {
    store
        .answer(ACCOUNT_KEY, &request(range, max_ticks))
        .expect("answer request")
}

fn tick_times(snapshot: &TickHistorySnapshot) -> Vec<i64> {
    snapshot.ticks.iter().map(|stored| stored.time_ms).collect()
}

fn overwrite_block(store: &TickStore, from_ms: i64, block_bytes: &[u8]) {
    store
        .database
        .write(|connection| {
            connection.execute(
                UPDATE_BLOCK_SQL,
                rusqlite::params![block_bytes, ACCOUNT_KEY, SYMBOL, from_ms],
            )?;
            Ok(())
        })
        .expect("overwrite block");
}

fn temporary_path() -> PathBuf {
    static NEXT_SEQUENCE: AtomicU64 = AtomicU64::new(0);
    let sequence = NEXT_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or_default();
    std::env::temp_dir().join(format!(
        "tick-store-{}-{stamp}-{sequence}.sqlite",
        process::id()
    ))
}

#[test]
fn saved_complete_page_answers_same_request() {
    let store = in_memory_store();
    let saved = page(&[1_000, 2_000], (1_000, 3_000));
    save(&store, &saved, SETTLED_BEFORE_MS);
    let answered = answer(&store, (1_000, 3_000), MAX_TICKS).expect("covered range");
    assert_eq!(answered.ticks, saved.ticks);
    assert_eq!(answered.tick_size, TICK_SIZE);
    assert_eq!(answered.request_id, REQUEST_ID);
    assert_eq!((answered.from_ms, answered.to_ms), (1_000, 3_000));
    assert!(answered.complete);
    assert!(answered
        .validate(&request((1_000, 3_000), MAX_TICKS))
        .is_ok());
}

#[test]
fn sub_range_answers_its_own_ticks() {
    let store = in_memory_store();
    save(
        &store,
        &page(&[1_000, 2_000, 3_000], (1_000, 4_000)),
        SETTLED_BEFORE_MS,
    );
    let answered = answer(&store, (1_500, 3_000), MAX_TICKS).expect("covered range");
    assert_eq!(tick_times(&answered), vec![2_000]);
    assert!(answered.complete);
}

#[test]
fn neighbouring_pages_answer_range_across_both() {
    let store = in_memory_store();
    save(&store, &page(&[1_000], (1_000, 2_000)), SETTLED_BEFORE_MS);
    save(&store, &page(&[2_500], (2_000, 3_000)), SETTLED_BEFORE_MS);
    let answered = answer(&store, (1_000, 3_000), MAX_TICKS).expect("covered range");
    assert_eq!(tick_times(&answered), vec![1_000, 2_500]);
    assert!(answered.complete);
}

#[test]
fn hole_answers_none() {
    let store = in_memory_store();
    save(&store, &page(&[1_000], (1_000, 2_000)), SETTLED_BEFORE_MS);
    assert!(answer(&store, (1_000, 3_000), MAX_TICKS).is_none());
}

#[test]
fn overlapping_pages_never_duplicate_a_tick() {
    let store = in_memory_store();
    save(
        &store,
        &page(&[1_000, 2_000], (1_000, 3_000)),
        SETTLED_BEFORE_MS,
    );
    save(
        &store,
        &page(&[2_000, 3_000], (2_000, 4_000)),
        SETTLED_BEFORE_MS,
    );
    let answered = answer(&store, (1_000, 4_000), MAX_TICKS).expect("covered range");
    assert_eq!(tick_times(&answered), vec![1_000, 2_000, 3_000]);
}

#[test]
fn cut_page_certifies_nothing_from_its_last_millisecond() {
    let store = in_memory_store();
    let mut saved = page(&[1_000, 2_000], (1_000, 3_000));
    saved.complete = false;
    save(&store, &saved, SETTLED_BEFORE_MS);
    let covered = answer(&store, (1_000, 2_000), MAX_TICKS).expect("covered range");
    assert_eq!(tick_times(&covered), vec![1_000]);
    assert!(answer(&store, (1_000, 3_000), MAX_TICKS).is_none());
}

#[test]
fn page_without_ticks_saves_nothing() {
    let store = in_memory_store();
    for complete in [true, false] {
        let mut saved = page(&[], (1_000, 3_000));
        saved.complete = complete;
        save(&store, &saved, SETTLED_BEFORE_MS);
        assert!(answer(&store, (1_000, 3_000), MAX_TICKS).is_none());
        assert_eq!(store.stored_bytes().expect("stored bytes"), 0);
    }
}

#[test]
fn unsynchronized_page_saves_nothing() {
    let store = in_memory_store();
    let mut saved = page(&[1_000, 2_000], (1_000, 3_000));
    saved.synchronized = false;
    save(&store, &saved, SETTLED_BEFORE_MS);
    assert!(answer(&store, (1_000, 3_000), MAX_TICKS).is_none());
    assert_eq!(store.stored_bytes().expect("stored bytes"), 0);
}

#[test]
fn ticks_at_or_after_settled_time_are_not_kept() {
    let store = in_memory_store();
    save(&store, &page(&[1_000, 2_000, 2_500], (1_000, 3_000)), 2_000);
    let covered = answer(&store, (1_000, 2_000), MAX_TICKS).expect("covered range");
    assert_eq!(tick_times(&covered), vec![1_000]);
    assert!(answer(&store, (1_000, 3_000), MAX_TICKS).is_none());
}

#[test]
fn silent_stretch_answers_complete_without_ticks() {
    let store = in_memory_store();
    save(
        &store,
        &page(&[1_000, 4_000], (1_000, 5_000)),
        SETTLED_BEFORE_MS,
    );
    let answered = answer(&store, (2_000, 4_000), MAX_TICKS).expect("covered silent stretch");
    assert!(answered.complete);
    assert!(answered.ticks.is_empty());
    assert_eq!(answered.tick_size, TICK_SIZE);
}

#[test]
fn max_ticks_keeps_oldest_ticks_and_marks_incomplete() {
    let store = in_memory_store();
    save(
        &store,
        &page(&[1_000, 1_500, 2_000, 2_500], (1_000, 3_000)),
        SETTLED_BEFORE_MS,
    );
    let cut = answer(&store, (1_000, 3_000), 2).expect("covered range");
    assert_eq!(tick_times(&cut), vec![1_000, 1_500]);
    assert!(!cut.complete);
    let whole = answer(&store, (1_000, 3_000), 4).expect("covered range");
    assert!(whole.complete);
    assert_eq!(tick_times(&whole).len(), 4);
}

#[test]
fn other_account_or_symbol_answers_none() {
    let store = in_memory_store();
    save(&store, &page(&[1_000], (1_000, 2_000)), SETTLED_BEFORE_MS);
    let other_account = store
        .answer(OTHER_ACCOUNT_KEY, &request((1_000, 2_000), MAX_TICKS))
        .expect("answer request");
    assert!(other_account.is_none());
    let other_symbol = TickHistoryRequest {
        symbol: OTHER_SYMBOL.to_owned(),
        ..request((1_000, 2_000), MAX_TICKS)
    };
    let answered = store
        .answer(ACCOUNT_KEY, &other_symbol)
        .expect("answer request");
    assert!(answered.is_none());
}

#[test]
fn changed_tick_size_drops_old_rows() {
    let store = in_memory_store();
    save(&store, &page(&[1_000], (1_000, 2_000)), SETTLED_BEFORE_MS);
    let mut replacement = page(&[3_500], (3_000, 4_000));
    replacement.tick_size = OTHER_TICK_SIZE.to_owned();
    save(&store, &replacement, SETTLED_BEFORE_MS);
    assert!(answer(&store, (1_000, 2_000), MAX_TICKS).is_none());
    let answered = answer(&store, (3_000, 4_000), MAX_TICKS).expect("covered range");
    assert_eq!(answered.tick_size, OTHER_TICK_SIZE);
    assert_eq!(tick_times(&answered), vec![3_500]);
}

#[test]
fn damaged_block_answers_none_once_and_is_deleted() {
    let store = in_memory_store();
    save(&store, &page(&[1_000], (1_000, 2_000)), SETTLED_BEFORE_MS);
    overwrite_block(&store, 1_000, b"damaged block");
    assert!(answer(&store, (1_000, 2_000), MAX_TICKS).is_none());
    assert!(answer(&store, (1_000, 2_000), MAX_TICKS).is_none());
    assert_eq!(store.stored_bytes().expect("stored bytes"), 0);
}

#[test]
fn block_holding_tick_outside_its_range_is_deleted() {
    let store = in_memory_store();
    save(&store, &page(&[1_000], (1_000, 2_000)), SETTLED_BEFORE_MS);
    let misplaced = encode(&[tick(5_000)]).expect("encode block");
    overwrite_block(&store, 1_000, &misplaced);
    assert!(answer(&store, (1_000, 2_000), MAX_TICKS).is_none());
    assert_eq!(store.stored_bytes().expect("stored bytes"), 0);
}

#[test]
fn inexact_tick_saves_nothing() {
    let store = in_memory_store();
    let mut saved = page(&[1_000], (1_000, 2_000));
    saved.ticks[0].bid = "1.2345678901234567890123456789012".to_owned();
    let failed = store.save(ACCOUNT_KEY, &saved, SETTLED_BEFORE_MS);
    assert!(matches!(
        failed,
        Err(TickStoreError::Block(TickBlockError::InexactDecimal))
    ));
    assert_eq!(store.stored_bytes().expect("stored bytes"), 0);
}

#[test]
fn rows_of_two_tick_sizes_answer_none() {
    let store = in_memory_store();
    save(&store, &page(&[1_000], (1_000, 2_000)), SETTLED_BEFORE_MS);
    let block = encode(&[tick(2_500)]).expect("encode block");
    store
        .database
        .write(|connection| {
            connection.execute(
                INSERT_BLOCK_SQL,
                rusqlite::params![
                    ACCOUNT_KEY,
                    SYMBOL,
                    2_000_i64,
                    3_000_i64,
                    OTHER_TICK_SIZE,
                    block.as_slice(),
                ],
            )?;
            Ok(())
        })
        .expect("insert block");
    assert!(answer(&store, (1_000, 3_000), MAX_TICKS).is_none());
}

#[test]
fn reopening_file_keeps_ticks() {
    let path = temporary_path();
    let saved = page(&[1_000, 2_000], (1_000, 3_000));
    {
        let store = TickStore::open(&path).expect("open store");
        save(&store, &saved, SETTLED_BEFORE_MS);
    }
    let reopened = TickStore::open(&path).expect("reopen store");
    let answered = answer(&reopened, (1_000, 3_000), MAX_TICKS).expect("covered range");
    assert_eq!(answered.ticks, saved.ticks);
    drop(reopened);
    let _ = fs::remove_file(&path);
}

#[test]
fn open_replaces_file_that_is_not_a_database() {
    let path = temporary_path();
    fs::write(&path, b"not a sqlite database").expect("write foreign bytes");
    let store = TickStore::open(&path).expect("open store");
    let saved = page(&[1_000], (1_000, 2_000));
    save(&store, &saved, SETTLED_BEFORE_MS);
    let answered = answer(&store, (1_000, 2_000), MAX_TICKS).expect("covered range");
    assert_eq!(answered.ticks, saved.ticks);
    drop(store);
    let _ = fs::remove_file(&path);
}

#[test]
fn clear_removes_every_block() {
    let store = in_memory_store();
    save(&store, &page(&[1_000], (1_000, 2_000)), SETTLED_BEFORE_MS);
    assert!(store.stored_bytes().expect("stored bytes") > 0);
    store.clear().expect("clear store");
    assert_eq!(store.stored_bytes().expect("stored bytes"), 0);
    assert!(answer(&store, (1_000, 2_000), MAX_TICKS).is_none());
}
