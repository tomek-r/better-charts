//! The tick store served through the bridge's own sockets: an ended broker day
//! is answered from the store on a repeat read, while a running day, an
//! unsynchronized page, an unknown clock, another account, a live feed read and
//! a cleared store keep asking the history reader.
use std::path::PathBuf;
use std::time::Duration;

use super::indicator_ticks_tests::{
    send_ticks_snapshot_as, show_chart_symbol, tick_json, ticks_events, write_ticks_page,
    TicksSynchronization, WAIT,
};
use super::*;
use crate::bridge::chart_tick_bars::CHART_TICK_BARS_LIVE_KEY;
use crate::bridge::indicator_ticks::{queue_indicator_ticks, IndicatorTicksRequest};

const TICKS_PER_PAGE: u32 = 500;
/// The most ticks a page the wire accepts may carry: at least `TICKS_PER_PAGE`.
const PAGE_TICKS_LIMIT: u32 = 1_000;
/// The wait between two looks at the store while an answered page is saved.
const STORE_POLL_MS: u64 = 20;
const TICK_OFFSET_MS: i64 = 1_000;
const TICK_BID: &str = "25000.1";
const TICK_ASK: &str = "25000.3";
const EURUSD: &str = "EURUSD";
const TICKS_ACCOUNT: &str = "001234";
const OTHER_ACCOUNT: &str = "009999";
const SEED_KEY: &str = "seed-key";

const DAY_MS: i64 = 86_400_000;
/// The start of an ended broker day: a whole multiple of `DAY_MS`.
const START_MS: i64 = 1_769_990_400_000;
const END_MS: i64 = START_MS + DAY_MS;
const BROKER_NOW_MS: i64 = END_MS + DAY_MS / 2;
const RUNNING_FROM_MS: i64 = END_MS;
const RUNNING_TO_MS: i64 = END_MS + DAY_MS;

struct StoredTicksHarness {
    attached: Attached,
    store_dir: PathBuf,
}

impl Drop for StoredTicksHarness {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.store_dir);
    }
}

/// The private directory `test_journal_path` creates, which also holds this
/// test's tick store.
fn fresh_store_dir() -> PathBuf {
    test_journal_path()
        .parent()
        .expect("journal path has a test directory")
        .to_path_buf()
}

fn unavailable_adapter() -> ExecutionAdapterState {
    ExecutionAdapterState::new(ExecutionSafetyState::unavailable())
}

fn bridge_state_with_store(store_dir: PathBuf) -> BridgeState {
    BridgeState {
        tick_store: crate::tick_store::TickStoreState::open(Some(store_dir)),
        ..BridgeState::default()
    }
}

async fn stored_bytes(state: &BridgeState) -> u64 {
    state
        .tick_store
        .broker_sizes()
        .await
        .expect("broker sizes")
        .into_iter()
        .map(|broker| broker.bytes)
        .sum()
}

/// Waits until the store holds the page the bridge has just answered: the host
/// publishes the page before it saves it, so the store may still be empty right
/// after the event.
async fn wait_until_stored(state: &BridgeState) {
    let stored = tokio::time::timeout(WAIT, async {
        while stored_bytes(state).await == 0 {
            tokio::time::sleep(Duration::from_millis(STORE_POLL_MS)).await;
        }
    })
    .await;
    assert!(stored.is_ok(), "the answered page must be stored");
}

fn show_eurusd_chart(attached: &Attached) {
    show_chart_symbol(&attached.harness, EURUSD);
}

fn set_broker_clock(attached: &Attached, server_time_ms: i64) {
    attached.harness.state.status.lock().unwrap().market_session = Some(MarketSessionView {
        symbol: EURUSD.into(),
        is_open: true,
        trade_mode: 4,
        server_time_ms,
    });
}

async fn ticks_harness_for_store(store_dir: PathBuf) -> StoredTicksHarness {
    let harness = start_bridge_serving(
        bridge_state_with_store(store_dir.clone()),
        unavailable_adapter(),
        None,
    )
    .await;
    let attached = attach_history_reader_to(harness, valid_hello(None), ServiceOffer::raw()).await;
    show_eurusd_chart(&attached);
    StoredTicksHarness {
        attached,
        store_dir,
    }
}

async fn clocked_ticks_harness_for_store(store_dir: PathBuf) -> StoredTicksHarness {
    let harness = ticks_harness_for_store(store_dir).await;
    set_broker_clock(&harness.attached, BROKER_NOW_MS);
    harness
}

async fn ticks_harness() -> StoredTicksHarness {
    clocked_ticks_harness_for_store(fresh_store_dir()).await
}

async fn ticks_harness_without_clock() -> StoredTicksHarness {
    ticks_harness_for_store(fresh_store_dir()).await
}

/// Saves one ended-day ticks window through a bridge whose task, state and
/// store clones all end with the bridge's own runtime.
async fn save_ticks_on_isolated_bridge(
    store_dir: PathBuf,
    account_login: &'static str,
    from_ms: i64,
    to_ms: i64,
) {
    let saved_dir = store_dir.clone();
    tokio::task::spawn_blocking(move || {
        std::thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .expect("build isolated bridge runtime");
            runtime.block_on(async move {
                let harness = start_bridge_serving(
                    bridge_state_with_store(store_dir),
                    unavailable_adapter(),
                    None,
                )
                .await;
                let mut ea_hello = valid_hello(None);
                ea_hello.payload["account_login"] = serde_json::json!(account_login);
                let mut attached = attach_history_reader_with_hello(
                    harness,
                    ea_hello,
                    history_hello_for_account(account_login, ServiceOffer::raw()),
                )
                .await;
                show_eurusd_chart(&attached);
                set_broker_clock(&attached, BROKER_NOW_MS);
                answer_ticks_page(&mut attached, SEED_KEY, from_ms, to_ms).await;
                wait_until_stored(&attached.harness.state).await;
            });
            drop(runtime);
        })
        .join()
        .expect("isolated bridge thread");
    })
    .await
    .expect("isolated bridge task");
    // The save runs on the app's own runtime, so it can hold the store a moment after its rows show.
    let released = tokio::time::timeout(WAIT, async {
        while crate::tick_store::TickStoreState::open(Some(saved_dir.clone()))
            .broker_sizes()
            .await
            .is_err()
        {
            tokio::time::sleep(Duration::from_millis(STORE_POLL_MS)).await;
        }
    });
    assert!(released.await.is_ok(), "the bridge must release its store");
}

async fn wait_for_ticks_events(attached: &Attached, count: usize) -> Vec<serde_json::Value> {
    assert!(
        wait_until(WAIT, || ticks_events(&attached.harness).len() >= count).await,
        "the ticks pages must be published"
    );
    ticks_events(&attached.harness)
}

async fn wait_for_ticks_event(attached: &Attached, before: usize) -> serde_json::Value {
    let events = wait_for_ticks_events(attached, before + 1).await;
    events.into_iter().nth(before).expect("published ticks")
}

async fn assert_stored_read_is_quiet(attached: &mut Attached) {
    assert!(
        attached.service.recv(QUIET_DEADLINE).await.is_none(),
        "a stored ticks read must not ask the history reader"
    );
}

fn has_ticks_key(events: &[serde_json::Value], key: &str) -> bool {
    events.iter().any(|event| event["key"] == key)
}

fn queue_ticks_read(attached: &Attached, key: &str, from_ms: i64, to_ms: i64) {
    request_indicator_ticks_inner(
        &attached.harness.state,
        key.to_owned(),
        EURUSD.into(),
        from_ms,
        to_ms,
        TICKS_PER_PAGE,
    )
    .expect("ticks read queued");
}

/// The live feed's tick request over the stored ended-day window.
fn live_feed_ticks_request() -> IndicatorTicksRequest {
    IndicatorTicksRequest::build(
        CHART_TICK_BARS_LIVE_KEY.to_owned(),
        EURUSD.to_owned(),
        START_MS,
        END_MS,
        TICKS_PER_PAGE,
        PAGE_TICKS_LIMIT,
    )
    .expect("a live feed tick request the wire accepts")
}

/// The next tick request the bound service receives, past the chart window
/// frames the bridge writes on the same socket.
async fn next_ticks_request(attached: &mut Attached) -> Envelope {
    loop {
        let frame = attached
            .service
            .recv(FRAME_DEADLINE)
            .await
            .expect("a request on the history socket");
        if frame.message_type == MessageType::TickHistoryRequest {
            return frame;
        }
    }
}

async fn queue_ticks_page(
    attached: &mut Attached,
    key: &str,
    from_ms: i64,
    to_ms: i64,
) -> (String, TickHistoryRequest) {
    write_ticks_page(
        &attached.harness.state,
        &mut attached.service,
        key,
        from_ms,
        to_ms,
        TICKS_PER_PAGE,
    )
    .await
}

async fn answer_ticks_page_as(
    attached: &mut Attached,
    key: &str,
    from_ms: i64,
    to_ms: i64,
    synchronization: TicksSynchronization,
) -> serde_json::Value {
    let before = ticks_events(&attached.harness).len();
    let (request_id, request) = queue_ticks_page(attached, key, from_ms, to_ms).await;
    send_ticks_snapshot_as(
        &mut attached.service,
        &attached.handshake.session,
        &request_id,
        &request,
        true,
        vec![tick_json(from_ms + TICK_OFFSET_MS, TICK_BID, TICK_ASK)],
        synchronization,
    )
    .await;
    wait_for_ticks_event(attached, before).await
}

async fn answer_ticks_page(
    attached: &mut Attached,
    key: &str,
    from_ms: i64,
    to_ms: i64,
) -> serde_json::Value {
    answer_ticks_page_as(
        attached,
        key,
        from_ms,
        to_ms,
        TicksSynchronization::Synchronized,
    )
    .await
}

async fn read_stored_ticks(
    attached: &mut Attached,
    key: &str,
    from_ms: i64,
    to_ms: i64,
) -> serde_json::Value {
    let before = ticks_events(&attached.harness).len();
    queue_ticks_read(attached, key, from_ms, to_ms);
    let event = wait_for_ticks_event(attached, before).await;
    assert_stored_read_is_quiet(attached).await;
    event
}

async fn expect_ticks_page_on_wire(attached: &mut Attached, key: &str, from_ms: i64, to_ms: i64) {
    let (_, request) = queue_ticks_page(attached, key, from_ms, to_ms).await;
    assert_eq!(request.from_ms, from_ms);
    assert_eq!(request.to_ms, to_ms);
}

fn without_key(payload: &serde_json::Value) -> serde_json::Value {
    let mut object = payload.as_object().expect("ticks payload object").clone();
    object.remove("key");
    serde_json::Value::Object(object)
}

#[tokio::test]
async fn an_ended_day_window_is_answered_from_the_store_on_the_second_ask() {
    let mut harness = ticks_harness().await;
    let first = answer_ticks_page(&mut harness.attached, "first-ask", START_MS, END_MS).await;
    wait_until_stored(&harness.attached.harness.state).await;
    let second = read_stored_ticks(&mut harness.attached, "second-ask", START_MS, END_MS).await;
    assert_eq!(first["key"], "first-ask");
    assert_eq!(second["key"], "second-ask");
    assert_eq!(without_key(&second), without_key(&first));
}

#[tokio::test]
async fn stored_ticks_survive_a_restart() {
    let store_dir = fresh_store_dir();
    save_ticks_on_isolated_bridge(store_dir.clone(), TICKS_ACCOUNT, START_MS, END_MS).await;
    let mut restarted = clocked_ticks_harness_for_store(store_dir).await;
    let event = read_stored_ticks(&mut restarted.attached, "restarted", START_MS, END_MS).await;
    assert_eq!(event["fromMs"], START_MS);
    assert_eq!(event["toMs"], END_MS);
    assert_eq!(event["ticks"][0]["timeMs"], START_MS + TICK_OFFSET_MS);
}

#[tokio::test]
async fn a_running_day_window_is_asked_again() {
    let mut harness = ticks_harness().await;
    answer_ticks_page(
        &mut harness.attached,
        "running-day",
        RUNNING_FROM_MS,
        RUNNING_TO_MS,
    )
    .await;
    expect_ticks_page_on_wire(
        &mut harness.attached,
        "running-day-again",
        RUNNING_FROM_MS,
        RUNNING_TO_MS,
    )
    .await;
}

#[tokio::test]
async fn a_read_that_follows_the_live_feed_is_asked_again() {
    let mut harness = ticks_harness().await;
    answer_ticks_page(
        &mut harness.attached,
        "stored-live-feed-day",
        START_MS,
        END_MS,
    )
    .await;
    wait_until_stored(&harness.attached.harness.state).await;
    queue_indicator_ticks(&harness.attached.harness.state, live_feed_ticks_request());
    let live = next_ticks_request(&mut harness.attached).await;
    assert_eq!(live.payload["from_ms"], START_MS);
    assert_eq!(live.payload["to_ms"], END_MS);
}

#[tokio::test]
async fn an_unsynchronized_page_is_asked_again() {
    let mut harness = ticks_harness().await;
    answer_ticks_page_as(
        &mut harness.attached,
        "unsynced",
        START_MS,
        END_MS,
        TicksSynchronization::Unsynchronized,
    )
    .await;
    expect_ticks_page_on_wire(&mut harness.attached, "unsynced-again", START_MS, END_MS).await;
}

#[tokio::test]
async fn another_account_does_not_get_the_ticks() {
    let store_dir = fresh_store_dir();
    save_ticks_on_isolated_bridge(store_dir.clone(), OTHER_ACCOUNT, START_MS, END_MS).await;
    let mut harness = clocked_ticks_harness_for_store(store_dir).await;
    expect_ticks_page_on_wire(&mut harness.attached, "other-account", START_MS, END_MS).await;
}

#[tokio::test]
async fn nothing_is_saved_while_the_broker_clock_is_unknown() {
    let mut harness = ticks_harness_without_clock().await;
    answer_ticks_page(&mut harness.attached, "unknown-clock", START_MS, END_MS).await;
    expect_ticks_page_on_wire(
        &mut harness.attached,
        "unknown-clock-again",
        START_MS,
        END_MS,
    )
    .await;
    // The host saves a page before it reads the next frame, so the second ask
    // has run after any save the first answer would have made.
    assert_eq!(stored_bytes(&harness.attached.harness.state).await, 0);
}

#[tokio::test]
async fn two_stored_reads_queued_together_are_answered_without_a_frame() {
    let mut harness = ticks_harness().await;
    answer_ticks_page(&mut harness.attached, "stored-window", START_MS, END_MS).await;
    wait_until_stored(&harness.attached.harness.state).await;
    let before = ticks_events(&harness.attached.harness).len();
    queue_ticks_read(&harness.attached, "stored-queued-first", START_MS, END_MS);
    queue_ticks_read(&harness.attached, "stored-queued-second", START_MS, END_MS);
    let events = wait_for_ticks_events(&harness.attached, before + 2).await;
    assert_stored_read_is_quiet(&mut harness.attached).await;
    let queued: Vec<_> = events.into_iter().skip(before).collect();
    assert_eq!(queued.len(), 2);
    assert!(has_ticks_key(&queued, "stored-queued-first"));
    assert!(has_ticks_key(&queued, "stored-queued-second"));
}

#[tokio::test]
async fn clearing_the_store_asks_the_window_from_the_terminal_again() {
    let mut harness = ticks_harness().await;
    answer_ticks_page(
        &mut harness.attached,
        "stored-before-clear",
        START_MS,
        END_MS,
    )
    .await;
    wait_until_stored(&harness.attached.harness.state).await;
    harness
        .attached
        .harness
        .state
        .tick_store
        .clear()
        .await
        .expect("the store clears");
    assert_eq!(stored_bytes(&harness.attached.harness.state).await, 0);
    expect_ticks_page_on_wire(&mut harness.attached, "after-clear", START_MS, END_MS).await;
}
