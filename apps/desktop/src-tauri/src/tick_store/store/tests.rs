use std::fs;
use std::num::NonZeroU64;
use std::path::PathBuf;
use std::process;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use sqlite_store::{rusqlite, SqliteDatabase};
use trading_core::protocol::{MarketTick, TickHistoryRequest, TickHistorySnapshot};

use super::{
    uncovered_gaps, within_range, BrokerTickSize, TickStore, TickStoreError, ACCOUNT_SIZES_SQL,
    APPLICATION_ID, INSERT_BLOCK_SQL, MIGRATIONS, REQUEST_ID,
};
use crate::tick_store::block::{encode, TickBlockError};
use crate::tick_store::size_limit::SizeLimit;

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
        size_limit: SizeLimit::load(temporary_path().with_extension("json")),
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

fn save_for(store: &TickStore, account_key: &str, snapshot: &TickHistorySnapshot) {
    store
        .save(account_key, snapshot, SETTLED_BEFORE_MS)
        .expect("save page");
}

fn answer(store: &TickStore, range: (i64, i64), max_ticks: u32) -> Option<TickHistorySnapshot> {
    answer_for(store, ACCOUNT_KEY, range, max_ticks)
}

fn answer_for(
    store: &TickStore,
    account_key: &str,
    range: (i64, i64),
    max_ticks: u32,
) -> Option<TickHistorySnapshot> {
    store
        .answer(account_key, &request(range, max_ticks))
        .expect("answer request")
}

fn stored_brokers(store: &TickStore) -> Vec<BrokerTickSize> {
    store.broker_sizes().expect("broker sizes")
}

fn broker_servers(store: &TickStore) -> Vec<String> {
    stored_brokers(store)
        .into_iter()
        .map(|size| size.server)
        .collect()
}

fn stored_bytes(store: &TickStore) -> u64 {
    stored_brokers(store)
        .into_iter()
        .map(|size| size.bytes)
        .sum()
}

fn bytes_for_account(account_key: &str, snapshot: &TickHistorySnapshot) -> u64 {
    let store = in_memory_store();
    save_for(&store, account_key, snapshot);
    stored_bytes(&store)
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

fn limit_of(bytes: u64) -> NonZeroU64 {
    NonZeroU64::new(bytes).expect("the limit is above zero")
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
        assert_eq!(stored_bytes(&store), 0);
    }
}

#[test]
fn unsynchronized_page_saves_nothing() {
    let store = in_memory_store();
    let mut saved = page(&[1_000, 2_000], (1_000, 3_000));
    saved.synchronized = false;
    save(&store, &saved, SETTLED_BEFORE_MS);
    assert!(answer(&store, (1_000, 3_000), MAX_TICKS).is_none());
    assert_eq!(stored_bytes(&store), 0);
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
fn max_ticks_caps_ticks_across_neighbouring_blocks() {
    let store = in_memory_store();
    save(
        &store,
        &page(&[1_000, 1_500], (1_000, 2_000)),
        SETTLED_BEFORE_MS,
    );
    save(
        &store,
        &page(&[2_000, 2_500], (2_000, 3_000)),
        SETTLED_BEFORE_MS,
    );
    let answered = answer(&store, (1_000, 3_000), 3).expect("covered range");
    assert_eq!(answered.ticks.len(), 3);
    assert!(!answered.complete);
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
    assert_eq!(stored_bytes(&store), 0);
}

#[test]
fn block_holding_tick_outside_its_range_is_deleted() {
    let store = in_memory_store();
    save(&store, &page(&[1_000], (1_000, 2_000)), SETTLED_BEFORE_MS);
    let misplaced = encode(&[tick(5_000)]).expect("encode block");
    overwrite_block(&store, 1_000, &misplaced);
    assert!(answer(&store, (1_000, 2_000), MAX_TICKS).is_none());
    assert_eq!(stored_bytes(&store), 0);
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
    assert_eq!(stored_bytes(&store), 0);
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
    assert!(stored_bytes(&store) > 0);
    store.clear().expect("clear store");
    assert_eq!(stored_bytes(&store), 0);
    assert!(answer(&store, (1_000, 2_000), MAX_TICKS).is_none());
}

#[test]
fn empty_store_lists_no_broker() {
    let store = in_memory_store();
    assert!(stored_brokers(&store).is_empty());
}

#[test]
fn broker_sizes_lists_each_server_with_its_bytes_summed() {
    let store = in_memory_store();
    let first_page = page(&[1_000], (1_000, 2_000));
    let second_page = page(&[3_000, 4_000], (3_000, 5_000));
    let mut second_symbol_page = page(&[5_000], (5_000, 6_000));
    second_symbol_page.symbol = OTHER_SYMBOL.to_owned();
    let other_page = page(&[7_000], (7_000, 8_000));
    save_for(&store, "001@Broker", &first_page);
    save_for(&store, "002@Broker", &second_page);
    save_for(&store, "002@Broker", &second_symbol_page);
    save_for(&store, "003@Other", &other_page);
    assert_eq!(
        stored_brokers(&store),
        vec![
            BrokerTickSize {
                server: "Broker".to_owned(),
                bytes: bytes_for_account("001@Broker", &first_page)
                    + bytes_for_account("002@Broker", &second_page)
                    + bytes_for_account("002@Broker", &second_symbol_page),
            },
            BrokerTickSize {
                server: "Other".to_owned(),
                bytes: bytes_for_account("003@Other", &other_page),
            },
        ]
    );
}

#[test]
fn the_size_query_never_sorts_the_stored_ticks() {
    const PLAN_DETAIL_COLUMN: usize = 3;
    let store = in_memory_store();
    let plan = store
        .database
        .read(|connection| {
            let explain_sql = format!("EXPLAIN QUERY PLAN {ACCOUNT_SIZES_SQL}");
            let mut statement = connection.prepare(&explain_sql)?;
            let mut rows = statement.query([])?;
            let mut steps = Vec::new();
            while let Some(row) = rows.next()? {
                steps.push(row.get::<_, String>(PLAN_DETAIL_COLUMN)?);
            }
            Ok(steps)
        })
        .expect("explain the size query");
    assert!(!plan.is_empty(), "the plan holds no step");
    assert!(
        plan.iter().all(|step| !step.contains("TEMP B-TREE")),
        "the size query sorts whole rows: {plan:?}"
    );
}

#[test]
fn key_without_at_sign_is_its_own_server() {
    let store = in_memory_store();
    save_for(&store, "plain-account", &page(&[1_000], (1_000, 2_000)));
    assert_eq!(broker_servers(&store), vec!["plain-account"]);
    store.clear_broker("plain-account").expect("clear broker");
    assert!(stored_brokers(&store).is_empty());
}

#[test]
fn clear_broker_removes_every_account_of_its_server_and_keeps_the_rest() {
    let store = in_memory_store();
    save_for(&store, "001@Broker", &page(&[1_000], (1_000, 2_000)));
    save_for(&store, "002@Broker", &page(&[2_000], (2_000, 3_000)));
    save_for(&store, "003@Other", &page(&[4_000], (4_000, 5_000)));
    store.clear_broker("Broker").expect("clear broker");
    assert_eq!(broker_servers(&store), vec!["Other"]);
    assert!(answer_for(&store, "001@Broker", (1_000, 2_000), MAX_TICKS).is_none());
    assert!(answer_for(&store, "002@Broker", (2_000, 3_000), MAX_TICKS).is_none());
    assert!(answer_for(&store, "003@Other", (4_000, 5_000), MAX_TICKS).is_some());
}

#[test]
fn clear_broker_matches_a_prefix_server_exactly() {
    let store = in_memory_store();
    save_for(&store, "001@Broker", &page(&[1_000], (1_000, 2_000)));
    save_for(&store, "002@Broker-Demo", &page(&[2_000], (2_000, 3_000)));
    store.clear_broker("Broker").expect("clear broker");
    assert_eq!(broker_servers(&store), vec!["Broker-Demo"]);
    assert!(answer_for(&store, "001@Broker", (1_000, 2_000), MAX_TICKS).is_none());
    assert!(answer_for(&store, "002@Broker-Demo", (2_000, 3_000), MAX_TICKS).is_some());
}

#[test]
fn clear_broker_treats_percent_and_underscore_literally() {
    let store = in_memory_store();
    save_for(&store, "001@Bro_ker", &page(&[1_000], (1_000, 2_000)));
    save_for(&store, "002@BroXker", &page(&[2_000], (2_000, 3_000)));
    save_for(&store, "003@Bro%ker", &page(&[3_000], (3_000, 4_000)));
    save_for(&store, "004@BroZZker", &page(&[4_000], (4_000, 5_000)));
    store.clear_broker("Bro_ker").expect("clear broker");
    store.clear_broker("Bro%ker").expect("clear broker");
    assert_eq!(broker_servers(&store), vec!["BroXker", "BroZZker"]);
    assert!(answer_for(&store, "001@Bro_ker", (1_000, 2_000), MAX_TICKS).is_none());
    assert!(answer_for(&store, "003@Bro%ker", (3_000, 4_000), MAX_TICKS).is_none());
    assert!(answer_for(&store, "002@BroXker", (2_000, 3_000), MAX_TICKS).is_some());
    assert!(answer_for(&store, "004@BroZZker", (4_000, 5_000), MAX_TICKS).is_some());
}

#[test]
fn clear_broker_keeps_everything_after_the_first_at_sign() {
    let store = in_memory_store();
    save_for(&store, "001@Broker@Demo", &page(&[1_000], (1_000, 2_000)));
    save_for(&store, "002@Broker", &page(&[2_000], (2_000, 3_000)));
    assert_eq!(broker_servers(&store), vec!["Broker", "Broker@Demo"]);
    store.clear_broker("Broker@Demo").expect("clear broker");
    assert_eq!(broker_servers(&store), vec!["Broker"]);
    assert!(answer_for(&store, "001@Broker@Demo", (1_000, 2_000), MAX_TICKS).is_none());
    assert!(answer_for(&store, "002@Broker", (2_000, 3_000), MAX_TICKS).is_some());
}

#[test]
fn clear_unknown_broker_keeps_every_block() {
    let store = in_memory_store();
    save_for(&store, "001@Broker", &page(&[1_000], (1_000, 2_000)));
    let sizes_before = stored_brokers(&store);
    store.clear_broker("Unknown").expect("clear broker");
    assert_eq!(stored_brokers(&store), sizes_before);
    assert!(answer_for(&store, "001@Broker", (1_000, 2_000), MAX_TICKS).is_some());
}

#[test]
fn an_overlapping_page_stores_only_what_was_missing() {
    let store = in_memory_store();
    for range in [(1_000, 3_000), (2_000, 5_000), (0, 6_000)] {
        save(&store, &page(&[range.0], range), SETTLED_BEFORE_MS);
    }
    let ranges = store
        .database
        .read(|connection| {
            let mut statement =
                connection.prepare("SELECT from_ms, to_ms FROM tick_blocks ORDER BY from_ms")?;
            let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
            Ok(rows.collect::<rusqlite::Result<Vec<(i64, i64)>>>()?)
        })
        .expect("read stored ranges");
    assert_eq!(
        ranges,
        [(0, 1_000), (1_000, 3_000), (3_000, 5_000), (5_000, 6_000)]
    );
}

#[test]
fn gaps_are_the_parts_no_stored_range_covers() {
    type Ranges = &'static [(i64, i64)];
    let cases: [(Ranges, Ranges); 5] = [
        (&[], &[(0, 10)]),
        (&[(0, 4)], &[(4, 10)]),
        (&[(2, 4), (6, 8)], &[(0, 2), (4, 6), (8, 10)]),
        (&[(0, 10)], &[]),
        (&[(-5, 20)], &[]),
    ];
    for (covered, gaps) in cases {
        assert_eq!(uncovered_gaps((0, 10), covered), gaps, "{covered:?}");
    }
}

#[test]
fn a_range_holds_its_start_and_not_its_end() {
    assert!(within_range(&[tick(1_000), tick(1_999)], (1_000, 2_000)));
    assert!(!within_range(&[tick(999)], (1_000, 2_000)));
    assert!(!within_range(&[tick(2_000)], (1_000, 2_000)));
}

#[test]
fn saving_without_a_limit_never_deletes() {
    let store = in_memory_store();
    let pages = [
        page(&[1_000, 2_000], (1_000, 3_000)),
        page(&[4_000], (4_000, 5_000)),
        page(&[6_000], (6_000, 7_000)),
    ];
    for saved in &pages {
        save(&store, saved, SETTLED_BEFORE_MS);
    }
    for saved in &pages {
        let answered = answer(&store, (saved.from_ms, saved.to_ms), MAX_TICKS)
            .expect("every page is kept without a limit");
        assert_eq!(tick_times(&answered), tick_times(saved));
    }
}

#[test]
fn a_save_over_the_limit_deletes_the_oldest_ticks_of_any_account_and_symbol() {
    let store = in_memory_store();
    let mut oldest = page(&[1_000, 2_000], (1_000, 3_000));
    oldest.symbol = OTHER_SYMBOL.to_owned();
    let middle = page(&[4_000, 5_000], (4_000, 6_000));
    let newest = page(&[7_000, 8_000], (7_000, 9_000));
    let oldest_bytes = bytes_for_account(OTHER_ACCOUNT_KEY, &oldest);
    let middle_bytes = bytes_for_account(ACCOUNT_KEY, &middle);
    let newest_bytes = bytes_for_account(ACCOUNT_KEY, &newest);
    let limit_bytes = oldest_bytes + middle_bytes + newest_bytes - 1;
    store
        .set_size_limit(Some(limit_of(limit_bytes)))
        .expect("set the size limit");

    save_for(&store, OTHER_ACCOUNT_KEY, &oldest);
    save(&store, &middle, SETTLED_BEFORE_MS);
    let oldest_request = TickHistoryRequest {
        symbol: OTHER_SYMBOL.to_owned(),
        ..request((1_000, 3_000), MAX_TICKS)
    };
    assert!(store
        .answer(OTHER_ACCOUNT_KEY, &oldest_request)
        .expect("answer the oldest page")
        .is_some());

    save(&store, &newest, SETTLED_BEFORE_MS);

    assert!(store
        .answer(OTHER_ACCOUNT_KEY, &oldest_request)
        .expect("answer the oldest page")
        .is_none());
    assert!(answer(&store, (4_000, 6_000), MAX_TICKS).is_some());
    assert!(answer(&store, (7_000, 9_000), MAX_TICKS).is_some());
    let remaining_bytes = stored_bytes(&store);
    assert_eq!(remaining_bytes, middle_bytes + newest_bytes);
    assert!(remaining_bytes * 10 <= limit_bytes * 9);
}

#[test]
fn a_store_at_the_limit_deletes_nothing() {
    let store = in_memory_store();
    let saved = page(&[1_000, 2_000], (1_000, 3_000));
    let saved_bytes = bytes_for_account(ACCOUNT_KEY, &saved);
    store
        .set_size_limit(Some(limit_of(saved_bytes)))
        .expect("set the size limit");

    save(&store, &saved, SETTLED_BEFORE_MS);

    assert_eq!(stored_bytes(&store), saved_bytes);
    assert!(answer(&store, (1_000, 3_000), MAX_TICKS).is_some());
}

#[test]
fn setting_a_limit_below_the_stored_size_deletes_at_once() {
    let store = in_memory_store();
    let oldest = page(&[1_000, 2_000], (1_000, 3_000));
    let middle = page(&[4_000], (4_000, 5_000));
    let newest = page(&[6_000, 7_000], (6_000, 8_000));
    save(&store, &oldest, SETTLED_BEFORE_MS);
    save(&store, &middle, SETTLED_BEFORE_MS);
    save(&store, &newest, SETTLED_BEFORE_MS);
    let stored = stored_bytes(&store);
    let limit_bytes = stored - 1;

    store
        .set_size_limit(Some(limit_of(limit_bytes)))
        .expect("set the size limit");

    assert!(answer(&store, (1_000, 3_000), MAX_TICKS).is_none());
    assert!(answer(&store, (6_000, 8_000), MAX_TICKS).is_some());
    let remaining_bytes = stored_bytes(&store);
    assert!(remaining_bytes < stored);
    assert!(remaining_bytes * 10 <= limit_bytes * 9);
}

#[test]
fn removing_the_limit_deletes_nothing() {
    let store = in_memory_store();
    let saved = page(&[1_000, 2_000], (1_000, 3_000));
    let saved_bytes = bytes_for_account(ACCOUNT_KEY, &saved);
    store
        .set_size_limit(Some(limit_of(saved_bytes)))
        .expect("set the size limit");
    save(&store, &saved, SETTLED_BEFORE_MS);
    let stored = stored_bytes(&store);

    store.set_size_limit(None).expect("remove the size limit");

    assert_eq!(stored_bytes(&store), stored);
    assert!(answer(&store, (1_000, 3_000), MAX_TICKS).is_some());
    assert!(store.size_limit().is_none());
}

#[test]
fn an_older_page_saved_into_a_full_store_is_itself_deleted() {
    let store = in_memory_store();
    let newer = page(&[5_000, 6_000], (5_000, 7_000));
    let older = page(&[1_000, 2_000], (1_000, 3_000));
    let newer_bytes = bytes_for_account(ACCOUNT_KEY, &newer);
    let older_bytes = bytes_for_account(ACCOUNT_KEY, &older);
    store
        .set_size_limit(Some(limit_of(newer_bytes + older_bytes - 1)))
        .expect("set the size limit");

    save(&store, &newer, SETTLED_BEFORE_MS);
    save(&store, &older, SETTLED_BEFORE_MS);

    assert!(answer(&store, (1_000, 3_000), MAX_TICKS).is_none());
    assert!(answer(&store, (5_000, 7_000), MAX_TICKS).is_some());
    assert_eq!(stored_bytes(&store), newer_bytes);
}

#[test]
fn size_limit_survives_reopening_a_store_on_disk() {
    let folder = temporary_path().with_extension("folder");
    fs::create_dir_all(&folder).expect("create the store folder");
    let path = folder.join("tick-store.sqlite3");
    let older = page(&[1_000, 2_000], (1_000, 3_000));
    let newer = page(&[5_000, 6_000], (5_000, 7_000));
    let limit_bytes =
        bytes_for_account(ACCOUNT_KEY, &older) + bytes_for_account(ACCOUNT_KEY, &newer) - 1;
    let limit = limit_of(limit_bytes);
    {
        let store = TickStore::open(&path).expect("open the store");
        store
            .set_size_limit(Some(limit))
            .expect("set the size limit");
        save(&store, &older, SETTLED_BEFORE_MS);
    }
    let reopened = TickStore::open(&path).expect("reopen the store");
    assert_eq!(reopened.size_limit(), Some(limit));

    save(&reopened, &newer, SETTLED_BEFORE_MS);

    assert!(answer(&reopened, (1_000, 3_000), MAX_TICKS).is_none());
    assert!(answer(&reopened, (5_000, 7_000), MAX_TICKS).is_some());
    drop(reopened);
    fs::remove_dir_all(&folder).expect("remove the store folder");
}
