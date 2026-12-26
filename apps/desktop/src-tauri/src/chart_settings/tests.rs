//! The settings store behind the commands: the settings of the chart the store seeds first, the
//! overrides it keeps per chart, account and symbol, and what it refuses.

use super::{
    error::ChartSettingsError,
    settings_document::{SettingsDocument, MAX_SETTINGS_BYTES},
    sqlite_settings_store::{seed_first_chart, SqliteChartSettingsStore},
    store::{ChartSettingsStore, UnavailableChartSettingsStore},
};
use crate::chart_database::{self, ChartScope};
use serde_json::{json, Value};
use sqlite_store::{rusqlite::params, Outcome, SqliteDatabase, StoreError};
use std::sync::Arc;

/// The account the stub's bridge reports, spelled the way the frontend scopes it.
const ACCOUNT_KEY: &str = "50123456@Broker-Demo";

/// The one chart a seeded database holds.
const SELECT_CHART_ID: &str = "SELECT chart_id FROM charts";

/// A store of its own over an in-memory database seeded with the one chart the app creates first,
/// held together with that database so a test reads the chart id from the same place the chart was
/// saved; the tests never touch the user's chart database.
struct SeededStore {
    database: Arc<SqliteDatabase>,
    store: SqliteChartSettingsStore,
}

/// The store a test works on, seeded with the one first chart in one write.
fn store() -> SeededStore {
    let database = chart_database::in_memory().expect("the in-memory database opens");
    database
        .write(seed_first_chart)
        .expect("the first chart is seeded");
    let store = SqliteChartSettingsStore::from_database(Arc::clone(&database));
    SeededStore { database, store }
}

/// The scope of the account and symbol on the seeded chart.
fn seeded_scope(seeded: &SeededStore, account_key: &str, symbol: &str) -> ChartScope {
    let chart_id = seeded
        .database
        .read(|connection| -> Outcome<String> {
            Ok(connection.query_row(SELECT_CHART_ID, params![], |row| row.get(0))?)
        })
        .expect("the seeded chart is saved");
    ChartScope::new(chart_id, account_key.to_owned(), symbol.to_owned())
        .expect("the scope is valid")
}

/// The document the frontend would send for `settings`.
fn document(settings: Value) -> SettingsDocument {
    let object = settings.as_object().expect("a document is an object");
    SettingsDocument::new(object.clone()).expect("the document is within the limits")
}

#[test]
fn the_default_template_holds_no_settings() {
    let seeded = store();
    let scope = seeded_scope(&seeded, ACCOUNT_KEY, "EURUSD");

    let loaded = seeded
        .store
        .load_settings(&scope)
        .expect("the settings load");

    assert_eq!(loaded.template_id, "default");
    assert!(loaded.template_settings.is_empty());
    assert!(loaded.overrides.is_empty());
}

#[test]
fn the_overrides_of_one_chart_round_trip() {
    let seeded = store();
    let scope = seeded_scope(&seeded, ACCOUNT_KEY, "EURUSD");
    let overrides = document(json!({"theme": "dark", "bars": {"up": "#0f0"}}));

    seeded
        .store
        .save_overrides(&scope, &overrides)
        .expect("the overrides save");

    let loaded = seeded
        .store
        .load_settings(&scope)
        .expect("the settings load");
    assert_eq!(loaded.overrides.to_text(), overrides.to_text());
    assert!(!loaded.overrides.is_empty());
}

#[test]
fn saving_an_empty_document_removes_the_overrides() {
    let seeded = store();
    let scope = seeded_scope(&seeded, ACCOUNT_KEY, "EURUSD");
    seeded
        .store
        .save_overrides(&scope, &document(json!({"theme": "dark"})))
        .expect("the overrides save");

    seeded
        .store
        .save_overrides(&scope, &SettingsDocument::default())
        .expect("the overrides are removed");

    let loaded = seeded
        .store
        .load_settings(&scope)
        .expect("the settings load");
    assert!(loaded.overrides.is_empty());
}

#[test]
fn the_overrides_of_one_scope_never_reach_another() {
    let seeded = store();
    let eurusd = seeded_scope(&seeded, ACCOUNT_KEY, "EURUSD");
    let nas100 = seeded_scope(&seeded, ACCOUNT_KEY, "NAS100");
    seeded
        .store
        .save_overrides(&eurusd, &document(json!({"theme": "dark"})))
        .expect("the overrides save");

    let loaded = seeded
        .store
        .load_settings(&nas100)
        .expect("the settings load");

    assert!(loaded.overrides.is_empty());
}

#[test]
fn an_unknown_chart_is_refused_for_load_and_save() {
    let seeded = store();
    let removed = ChartScope::new(
        "no-such-chart".to_owned(),
        ACCOUNT_KEY.to_owned(),
        "EURUSD".to_owned(),
    )
    .expect("the scope is valid");

    assert!(matches!(
        seeded.store.load_settings(&removed),
        Err(ChartSettingsError::UnknownChart)
    ));
    assert!(matches!(
        seeded
            .store
            .save_overrides(&removed, &document(json!({"theme": "dark"}))),
        Err(ChartSettingsError::UnknownChart)
    ));
}

#[test]
fn a_document_larger_than_the_limit_is_refused() {
    let crowded = json!({ "payload": "x".repeat(MAX_SETTINGS_BYTES) });
    let settings = crowded
        .as_object()
        .expect("a document is an object")
        .clone();

    let refused = SettingsDocument::new(settings).expect_err("the document is too large");

    assert!(
        matches!(&refused, ChartSettingsError::Invalid(_)),
        "{refused:?}"
    );
    assert!(refused.to_string().contains("32 KiB"), "{refused}");
}

#[test]
fn a_settings_document_is_one_json_object() {
    assert!(SettingsDocument::parse("{}")
        .expect("the empty object parses")
        .is_empty());
    assert_eq!(
        SettingsDocument::parse(r#"{"theme":"dark"}"#)
            .expect("the object parses")
            .to_text(),
        r#"{"theme":"dark"}"#
    );
    for refused in ["[]", "null", "3", "\"text\"", "not json"] {
        assert!(
            matches!(
                SettingsDocument::parse(refused),
                Err(ChartSettingsError::Unreadable)
            ),
            "{refused} is refused"
        );
    }
}

#[test]
fn a_document_of_exactly_32_kib_is_accepted() {
    let full = document(json!({ "payload": "x".repeat(32 * 1024 - 14) }));
    assert_eq!(full.to_text().len(), 32_768);
}

#[test]
fn a_store_that_could_not_be_opened_refuses_every_call() {
    let scope = seeded_scope(&store(), ACCOUNT_KEY, "EURUSD");
    let store = UnavailableChartSettingsStore::for_failure(StoreError::Corrupt);
    assert!(store.load_settings(&scope).is_err());
    assert!(store
        .save_overrides(&scope, &document(json!({"theme": "dark"})))
        .is_err());
}
