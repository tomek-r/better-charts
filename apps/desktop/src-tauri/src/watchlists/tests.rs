//! The watchlist store: the lists an account keeps, the entries they hold, what it refuses, and
//! how it reads a database written before the watchlists existed.

use super::{
    error::WatchlistError,
    store::{Watchlist, WatchlistEntry, WatchlistStore},
    validate::MAX_NAME_BYTES,
};
use crate::chart_database::{self, MAX_ACCOUNT_KEY_BYTES, MAX_SYMBOL_BYTES};
use serde_json::json;
use sqlite_store::{rusqlite::params, Outcome, SqliteDatabase, StoreError};
use std::fmt::Debug;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

/// The account one bridge reports, spelled the way the frontend scopes it.
const ACCOUNT_KEY: &str = "50123456@Broker-Demo";
const OTHER_ACCOUNT_KEY: &str = "50123457@Broker-Demo";
/// The schema version before the watchlists were added.
const BEFORE_WATCHLISTS_VERSION: u32 = 9;
/// The chart the database seeded, which a database written before the watchlists still holds.
const SELECT_SEEDED_CHART: &str = "SELECT chart_id FROM charts";

static TEMP_COUNT: AtomicU32 = AtomicU32::new(0);

/// A store over a database of its own in memory, never the user's chart database.
fn store() -> WatchlistStore {
    WatchlistStore::from_database(chart_database::in_memory())
}

fn symbol(symbol: &str) -> WatchlistEntry {
    WatchlistEntry::Symbol {
        symbol: symbol.to_owned(),
    }
}

fn section(title: &str, is_collapsed: bool) -> WatchlistEntry {
    WatchlistEntry::Section {
        title: title.to_owned(),
        is_collapsed,
    }
}

fn create_list(
    store: &WatchlistStore,
    account_key: &str,
    name: &str,
    entries: &[WatchlistEntry],
) -> Watchlist {
    store
        .create(account_key, name, entries)
        .expect("the list saves")
}

/// The list `account_key` starts with, the one the store seeds.
fn seeded_list(store: &WatchlistStore, account_key: &str) -> Watchlist {
    let lists = store.load(account_key).expect("the lists load");
    lists[0].clone()
}

fn names(lists: &[Watchlist]) -> Vec<&str> {
    lists.iter().map(|list| list.name.as_str()).collect()
}

/// The id of the one list the window shows; a test fails unless exactly one list is shown.
fn shown_id(lists: &[Watchlist]) -> &str {
    let shown: Vec<&str> = lists
        .iter()
        .filter(|list| list.is_active)
        .map(|list| list.watchlist_id.as_str())
        .collect();
    assert_eq!(shown.len(), 1, "exactly one list is shown");
    shown[0]
}

fn assert_unknown(result: Result<(), WatchlistError>) {
    let error = result.expect_err("the list is refused");
    let unknown = matches!(error, WatchlistError::UnknownWatchlist);
    assert!(unknown, "{error:?}");
}

fn assert_last_list_stays(result: Result<(), WatchlistError>) {
    let error = result.expect_err("the last list stays");
    let stays = matches!(error, WatchlistError::LastWatchlistStays);
    assert!(stays, "{error:?}");
}

fn assert_invalid<T: Debug>(result: Result<T, WatchlistError>) {
    let error = result.expect_err("the value is refused");
    let invalid = matches!(error, WatchlistError::Invalid(_));
    assert!(invalid, "{error:?}");
}

/// Saves a drawing on the seeded chart, the way the build before the watchlists did.
fn insert_saved_drawing(database: &SqliteDatabase) {
    let chart_id = seeded_chart_id(database);
    let saved = database.write(|connection| -> Outcome<()> {
        connection.execute(
            "INSERT INTO chart_drawings
               (drawing_id, chart_id, account_key, symbol, position, tool_id, is_locked,
                is_visible, settings, is_below_bars, timeframe_visibility)
             VALUES ('profile-1', ?1, ?2, 'EURUSD', 0, 'trend-line', 0, 1, '{\"rows\":128}',
                     0, '{}')",
            params![chart_id, ACCOUNT_KEY],
        )?;
        Ok(())
    });
    saved.expect("the drawing is saved");
}

fn seeded_chart_id(database: &SqliteDatabase) -> String {
    let opened = database.read(|connection| -> Outcome<String> {
        let chart_id = connection.query_row(SELECT_SEEDED_CHART, [], |row| row.get(0))?;
        Ok(chart_id)
    });
    opened.expect("the seeded chart reads")
}

fn count(database: &SqliteDatabase, query: &str) -> i64 {
    let counted = database.read(|connection| -> Outcome<i64> {
        let count = connection.query_row(query, [], |row| row.get(0))?;
        Ok(count)
    });
    counted.expect("the rows count")
}

/// A directory of its own under the temp folder, removed when the test ends.
struct TestDirectory {
    path: PathBuf,
}

impl TestDirectory {
    fn new() -> Self {
        let name = format!(
            "better-charts-watchlists-{}-{}",
            std::process::id(),
            TEMP_COUNT.fetch_add(1, Ordering::Relaxed)
        );
        let path = std::env::temp_dir().join(name);
        std::fs::create_dir_all(&path).expect("the test directory is created");
        Self { path }
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TestDirectory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

#[test]
fn an_account_without_a_list_starts_with_one_empty_active_list() {
    let store = store();

    let lists = store.load(ACCOUNT_KEY).expect("the lists load");

    assert_eq!(lists.len(), 1);
    let seeded = &lists[0];
    assert!(!seeded.watchlist_id.is_empty());
    assert_eq!(seeded.name, "Watchlist");
    assert!(seeded.is_active);
    assert!(seeded.entries.is_empty());
}

#[test]
fn the_list_of_a_new_account_is_seeded_once() {
    let store = store();

    let seeded = store.load(ACCOUNT_KEY).expect("the lists load");
    let again = store.load(ACCOUNT_KEY).expect("the lists load again");

    assert_eq!(again, seeded);
}

#[test]
fn every_account_starts_with_a_list_of_its_own() {
    let store = store();

    let mine = seeded_list(&store, ACCOUNT_KEY);
    let theirs = seeded_list(&store, OTHER_ACCOUNT_KEY);

    assert_eq!(mine.name, "Watchlist");
    assert_eq!(theirs.name, "Watchlist");
    assert_ne!(mine.watchlist_id, theirs.watchlist_id);
}

#[test]
fn another_account_cannot_read_or_change_a_list_it_does_not_own() {
    let store = store();
    let mine = create_list(&store, ACCOUNT_KEY, "Majors", &[symbol("EURUSD")]);
    let before = store.load(ACCOUNT_KEY).expect("the lists load");
    let id = mine.watchlist_id.as_str();

    assert_unknown(store.rename(OTHER_ACCOUNT_KEY, id, "Stolen"));
    assert_unknown(store.activate(OTHER_ACCOUNT_KEY, id));
    let replaced = store.save_entries(OTHER_ACCOUNT_KEY, id, &[symbol("NAS100")]);
    assert_unknown(replaced);
    assert_unknown(store.delete(OTHER_ACCOUNT_KEY, id));

    let after = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(after, before);
    let theirs = store.load(OTHER_ACCOUNT_KEY).expect("the lists load");
    assert_eq!(names(&theirs), vec!["Watchlist"]);
    assert!(theirs[0].entries.is_empty());
    assert_ne!(theirs[0].watchlist_id, mine.watchlist_id);
}

#[test]
fn lists_and_entries_keep_their_order_after_a_reload() {
    let store = store();
    store.load(ACCOUNT_KEY).expect("the lists load");
    let majors = [
        symbol("EURUSD"),
        section("Folded", true),
        symbol("GBPUSD"),
        section("Open", false),
        symbol("USDJPY"),
    ];
    create_list(&store, ACCOUNT_KEY, "Majors", &majors);
    create_list(&store, ACCOUNT_KEY, "Metals", &[symbol("XAUUSD")]);

    let lists = store.load(ACCOUNT_KEY).expect("the lists load");

    assert_eq!(names(&lists), vec!["Watchlist", "Majors", "Metals"]);
    assert_eq!(lists[1].entries, majors);
    assert_eq!(lists[2].entries, [symbol("XAUUSD")]);
}

#[test]
fn a_created_list_is_appended_and_shown() {
    let store = store();
    let seeded = seeded_list(&store, ACCOUNT_KEY);

    let created = create_list(&store, ACCOUNT_KEY, "Majors", &[symbol("EURUSD")]);

    assert_eq!(created.name, "Majors");
    assert_eq!(created.entries, [symbol("EURUSD")]);
    assert!(created.is_active);
    let lists = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(names(&lists), vec!["Watchlist", "Majors"]);
    assert_eq!(lists[1].watchlist_id, created.watchlist_id);
    assert_eq!(shown_id(&lists), created.watchlist_id);
    assert_eq!(lists[0].watchlist_id, seeded.watchlist_id);
    assert!(!lists[0].is_active);
}

#[test]
fn activating_a_list_leaves_exactly_one_shown() {
    let store = store();
    let seeded = seeded_list(&store, ACCOUNT_KEY);
    create_list(&store, ACCOUNT_KEY, "Majors", &[]);

    store
        .activate(ACCOUNT_KEY, &seeded.watchlist_id)
        .expect("the list is shown");

    let lists = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(shown_id(&lists), seeded.watchlist_id);
    assert_eq!(names(&lists), vec!["Watchlist", "Majors"]);
}

#[test]
fn a_list_is_renamed_under_its_trimmed_name() {
    let store = store();
    let seeded = seeded_list(&store, ACCOUNT_KEY);

    store
        .rename(ACCOUNT_KEY, &seeded.watchlist_id, "  Swing trades  ")
        .expect("the list is renamed");

    let lists = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(names(&lists), vec!["Swing trades"]);
}

#[test]
fn renaming_or_activating_an_unknown_list_is_refused() {
    let store = store();
    let before = store.load(ACCOUNT_KEY).expect("the lists load");

    assert_unknown(store.rename(ACCOUNT_KEY, "missing-list", "Renamed"));
    assert_unknown(store.activate(ACCOUNT_KEY, "missing-list"));

    let after = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(after, before);
}

#[test]
fn deleting_the_shown_list_shows_the_next_one() {
    let store = store();
    store.load(ACCOUNT_KEY).expect("the lists load");
    let second = create_list(&store, ACCOUNT_KEY, "Second", &[]);
    let third = create_list(&store, ACCOUNT_KEY, "Third", &[]);
    store
        .activate(ACCOUNT_KEY, &second.watchlist_id)
        .expect("the list is shown");

    store
        .delete(ACCOUNT_KEY, &second.watchlist_id)
        .expect("the list is deleted");

    let lists = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(names(&lists), vec!["Watchlist", "Third"]);
    assert_eq!(shown_id(&lists), third.watchlist_id);
}

#[test]
fn deleting_the_last_shown_list_shows_the_one_before() {
    let store = store();
    let seeded = seeded_list(&store, ACCOUNT_KEY);
    let second = create_list(&store, ACCOUNT_KEY, "Second", &[]);

    store
        .delete(ACCOUNT_KEY, &second.watchlist_id)
        .expect("the list is deleted");

    let lists = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(names(&lists), vec!["Watchlist"]);
    assert_eq!(shown_id(&lists), seeded.watchlist_id);
}

#[test]
fn deleting_an_unshown_list_keeps_the_shown_one() {
    let store = store();
    let seeded = seeded_list(&store, ACCOUNT_KEY);
    create_list(&store, ACCOUNT_KEY, "Second", &[]);
    let third = create_list(&store, ACCOUNT_KEY, "Third", &[]);

    store
        .delete(ACCOUNT_KEY, &seeded.watchlist_id)
        .expect("the list is deleted");

    let lists = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(names(&lists), vec!["Second", "Third"]);
    assert_eq!(shown_id(&lists), third.watchlist_id);
}

#[test]
fn the_last_list_of_an_account_stays() {
    let store = store();
    let seeded = seeded_list(&store, ACCOUNT_KEY);

    assert_last_list_stays(store.delete(ACCOUNT_KEY, &seeded.watchlist_id));

    let lists = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(lists, [seeded]);
}

#[test]
fn deleting_an_unknown_list_is_refused() {
    let store = store();
    let before = store.load(ACCOUNT_KEY).expect("the lists load");

    assert_unknown(store.delete(ACCOUNT_KEY, "missing-list"));

    let after = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(after, before);
}

#[test]
fn saving_entries_replaces_the_whole_list() {
    let store = store();
    store.load(ACCOUNT_KEY).expect("the lists load");
    let list = create_list(&store, ACCOUNT_KEY, "Majors", &[symbol("EURUSD")]);
    let id = list.watchlist_id.as_str();
    let saved = [
        section("Folded", true),
        symbol("USDJPY"),
        section("Open", false),
    ];

    store
        .save_entries(ACCOUNT_KEY, id, &saved)
        .expect("the entries save");

    let lists = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(lists[1].entries, saved);
    assert!(lists[0].entries.is_empty());
}

#[test]
fn refused_entries_leave_the_old_entries() {
    let store = store();
    let list = create_list(&store, ACCOUNT_KEY, "Majors", &[symbol("EURUSD")]);
    let id = list.watchlist_id.as_str();
    let before = store.load(ACCOUNT_KEY).expect("the lists load");
    let assert_refused = |entries: &[WatchlistEntry]| {
        assert_invalid(store.save_entries(ACCOUNT_KEY, id, entries));
        let after = store.load(ACCOUNT_KEY).expect("the lists load");
        assert_eq!(after, before);
    };

    assert_refused(&[symbol("EURUSD"), symbol("EURUSD")]);
    assert_refused(&[symbol("")]);
    assert_refused(&[symbol("   ")]);
    assert_refused(&[symbol(&"s".repeat(MAX_SYMBOL_BYTES + 1))]);
    assert_refused(&[section("", false)]);
    assert_refused(&[section("   ", true)]);
    assert_refused(&[section(&"t".repeat(MAX_NAME_BYTES + 1), false)]);
    assert_refused(&[section("Majors", false), section(" Majors ", true)]);
}

#[test]
fn the_longest_symbol_is_saved() {
    let store = store();
    store.load(ACCOUNT_KEY).expect("the lists load");
    let entries = [symbol(&"s".repeat(MAX_SYMBOL_BYTES))];

    create_list(&store, ACCOUNT_KEY, "Majors", &entries);

    let lists = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(lists[1].entries, entries);
}

#[test]
fn the_same_section_title_in_two_lists_is_accepted() {
    let store = store();
    let majors = [section("Majors", false), symbol("EURUSD")];
    let minors = [section("Majors", true), symbol("GBPUSD")];
    create_list(&store, ACCOUNT_KEY, "Majors", &majors);
    create_list(&store, ACCOUNT_KEY, "Minors", &minors);

    let lists = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(names(&lists), vec!["Majors", "Minors"]);
    assert_eq!(lists[0].entries, majors);
    assert_eq!(lists[1].entries, minors);
}

#[test]
fn a_blank_or_overlong_name_is_refused_and_no_list_is_added() {
    let store = store();
    let before = store.load(ACCOUNT_KEY).expect("the lists load");

    for name in [
        String::new(),
        "   ".to_owned(),
        "n".repeat(MAX_NAME_BYTES + 1),
    ] {
        assert_invalid(store.create(ACCOUNT_KEY, &name, &[]));
    }

    let after = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(after, before);
}

#[test]
fn the_longest_name_is_saved() {
    let store = store();
    store.load(ACCOUNT_KEY).expect("the lists load");
    let name = "n".repeat(MAX_NAME_BYTES);

    create_list(&store, ACCOUNT_KEY, &name, &[]);

    let lists = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(names(&lists), vec!["Watchlist", name.as_str()]);
}

#[test]
fn a_missing_account_key_is_refused() {
    let store = store();

    for account_key in [String::new(), "a".repeat(MAX_ACCOUNT_KEY_BYTES + 1)] {
        assert_invalid(store.load(&account_key));
        assert_invalid(store.create(&account_key, "Majors", &[]));
    }
}

#[test]
fn a_symbol_entry_is_json_with_its_kind() {
    let entry = symbol("EURUSD");
    let json = serde_json::to_value(&entry).expect("it serializes");

    assert_eq!(json, json!({"kind": "symbol", "symbol": "EURUSD"}));
    let read: WatchlistEntry = serde_json::from_value(json).expect("it reads back");
    assert_eq!(read, entry);
}

#[test]
fn a_section_entry_is_json_with_its_kind_and_its_folded_flag() {
    let entry = section("Majors", true);
    let json = serde_json::to_value(&entry).expect("it serializes");

    assert_eq!(json["kind"], "section");
    assert_eq!(json["title"], "Majors");
    assert_eq!(json["isCollapsed"], true);
    let read: WatchlistEntry = serde_json::from_value(json).expect("it reads back");
    assert_eq!(read, entry);
}

#[test]
fn a_watchlist_is_json_with_camel_case_fields() {
    let store = store();
    let list = create_list(&store, ACCOUNT_KEY, "Majors", &[symbol("EURUSD")]);
    let symbols = json!([{"kind": "symbol", "symbol": "EURUSD"}]);

    let json = serde_json::to_value(&list).expect("it serializes");

    assert_eq!(json["watchlistId"], list.watchlist_id);
    assert_eq!(json["name"], "Majors");
    assert_eq!(json["isActive"], true);
    assert_eq!(json["entries"], symbols);
}

#[test]
fn a_store_that_could_not_be_opened_refuses_every_call() {
    let store = WatchlistStore::from_database(Err(StoreError::DirectoryUnavailable));
    let list_id = "missing-list";

    let loaded = store.load(ACCOUNT_KEY).expect_err("still unread");
    let unreadable = matches!(loaded, WatchlistError::Unreadable);
    assert!(unreadable, "{loaded:?}");
    for refused in [
        store.create(ACCOUNT_KEY, "Majors", &[]).map(|_| ()),
        store.rename(ACCOUNT_KEY, list_id, "Majors"),
        store.activate(ACCOUNT_KEY, list_id),
        store.delete(ACCOUNT_KEY, list_id),
        store.save_entries(ACCOUNT_KEY, list_id, &[symbol("EURUSD")]),
    ] {
        let error = refused.expect_err("the write is refused");
        let unwritable = matches!(error, WatchlistError::Unwritable);
        assert!(unwritable, "{error:?}");
    }
}

#[test]
fn a_database_written_before_the_watchlists_keeps_its_charts_and_seeds_a_list() {
    let directory = TestDirectory::new();
    let database_file = chart_database::DATABASE_FILE_NAME;
    let path = directory.path().join(database_file);
    {
        let earlier = chart_database::open_at_version(&path, BEFORE_WATCHLISTS_VERSION);
        insert_saved_drawing(&earlier.expect("the earlier database opens"));
    }

    let opened = chart_database::open_chart_database(Some(directory.path().to_path_buf()));
    let migrated = opened.expect("the database migrates");
    assert_eq!(count(&migrated, "SELECT count(*) FROM charts"), 1);
    assert_eq!(count(&migrated, "SELECT count(*) FROM chart_drawings"), 1);

    let store = WatchlistStore::from_database(Ok(Arc::clone(&migrated)));
    let lists = store.load(ACCOUNT_KEY).expect("the lists load");
    assert_eq!(names(&lists), vec!["Watchlist"]);
    assert_eq!(shown_id(&lists), lists[0].watchlist_id);
    assert!(lists[0].entries.is_empty());
}
