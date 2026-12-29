//! Raw ticks of ended broker days the desktop reads from disk instead of asking
//! MT5 again. Disposable: a missing answer only costs a fetch from the terminal.

use super::{BridgeState, IndicatorTicksRequest, KeyedRoute, OutboundSlot};
use crate::tick_store::PricedTickPage;
use trading_core::footprint::TradeRule;
use trading_core::protocol::TickHistorySnapshot;

/// Milliseconds in one broker day.
const MS_PER_DAY: i64 = 24 * 60 * 60 * 1_000;

/// The account and the settled bound a page answered from MT5 is kept under.
pub(crate) struct TickSaveScope {
    pub(crate) account_key: String,
    /// Start of the broker's running day: ticks of that day may still arrive late,
    /// so the running day is never kept.
    pub(crate) settled_before_ms: i64,
}

/// The account and settled bound to save an answered page under, or `None` while
/// no account is bound or no heartbeat reported the broker's clock. The running
/// day is never kept, its ticks may still arrive late.
pub(crate) fn tick_save_scope(state: &BridgeState) -> Option<TickSaveScope> {
    let account_key = state.bound_account_key()?;
    let server_time_ms = state
        .status
        .lock()
        .expect("bridge status mutex poisoned")
        .market_session
        .as_ref()?
        .server_time_ms;
    Some(TickSaveScope {
        account_key,
        settled_before_ms: server_time_ms.div_euclid(MS_PER_DAY) * MS_PER_DAY,
    })
}

/// The stored page answering `slot`, or `None` when the read follows the feed,
/// asks a counted page, has no account key or the store leaves a hole. The page
/// carries the id the slot claimed, so the read is answered under the id it
/// awaits.
pub(crate) async fn stored_answer(
    state: &BridgeState,
    account_key: Option<String>,
    slot: &OutboundSlot<IndicatorTicksRequest>,
) -> Option<TickHistorySnapshot> {
    if slot.request.follows_feed() || slot.request.footprint_counts.is_some() {
        return None;
    }
    let account_key = account_key?;
    let mut snapshot = state
        .tick_store
        .answer(account_key, slot.request.page.clone())
        .await?;
    snapshot.request_id = slot.request_id.clone();
    Some(snapshot)
}

/// The stored page answering `slot` with its ticks priced and traded for `rule`, or `None` when the
/// read follows the feed, asks a counted page, has no account key or the store leaves a hole. The
/// page carries the id the slot claimed, so the read is answered under the id it awaits, and no tick
/// is turned back into wire text on the way.
pub(crate) async fn stored_priced_answer(
    state: &BridgeState,
    account_key: Option<String>,
    slot: &OutboundSlot<IndicatorTicksRequest>,
    rule: TradeRule,
) -> Option<PricedTickPage> {
    if slot.request.follows_feed() || slot.request.footprint_counts.is_some() {
        return None;
    }
    let account_key = account_key?;
    let mut page = state
        .tick_store
        .answer_priced(account_key, slot.request.page.clone(), rule)
        .await?;
    page.request_id = slot.request_id.clone();
    Some(page)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bridge::chart_tick_bars::CHART_TICK_BARS_KEY;
    use crate::tick_store::TickStoreState;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::time::{SystemTime, UNIX_EPOCH};
    use trading_core::footprint::TradeWeighting;
    use trading_core::protocol::{MarketTick, PriceBasis, TickHistoryRequest};

    const SYMBOL: &str = "EURUSD";
    /// The account the stored page is kept under.
    const ACCOUNT_KEY: &str = "broker-1|12345678";
    /// The id the slots of these tests claim their page under.
    const REQUEST_ID: &str = "rust-ticks-1";
    /// The tick size the stored page carries.
    const TICK_SIZE: &str = "0.00001";
    /// The first instant of the stored ticks.
    const FROM_MS: i64 = 0;
    /// The end of the stored ticks.
    const TO_MS: i64 = 10_000;
    /// The start of the broker's running day the page is saved under: past every stored tick, so all
    /// of them settled.
    const SETTLED_BEFORE_MS: i64 = 24 * 60 * 60 * 1_000;

    /// The rule the stored page is priced and traded for.
    fn rule() -> TradeRule {
        TradeRule {
            weighting: TradeWeighting::TradeCount,
            basis: PriceBasis::Bid,
        }
    }

    /// One tick of [`SYMBOL`] at `time_ms`, bidding `price`.
    fn tick(time_ms: i64, price: &str) -> MarketTick {
        MarketTick {
            time_ms,
            bid: price.to_owned(),
            ask: price.to_owned(),
            last: price.to_owned(),
            volume: 1,
            volume_real: "1".to_owned(),
            flags: 0,
        }
    }

    /// A fresh temporary folder for one test's store, which the test itself removes.
    fn temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("the clock is past the epoch")
            .as_nanos();
        let name = format!("stored-ticks-{label}-{}-{nanos}", std::process::id());
        let directory = std::env::temp_dir().join(name);
        fs::create_dir_all(&directory).expect("the temporary folder should be creatable");
        directory
    }

    /// The state whose store holds one synchronized page of [`SYMBOL`], kept under `directory`.
    async fn state_keeping_page(directory: &Path) -> BridgeState {
        let state = BridgeState {
            tick_store: TickStoreState::open(Some(directory.to_path_buf())),
            ..Default::default()
        };
        state
            .tick_store
            .save(
                ACCOUNT_KEY.to_owned(),
                TickHistorySnapshot {
                    request_id: REQUEST_ID.to_owned(),
                    symbol: SYMBOL.to_owned(),
                    from_ms: FROM_MS,
                    to_ms: TO_MS,
                    tick_size: TICK_SIZE.to_owned(),
                    complete: true,
                    synchronized: true,
                    ticks: vec![tick(1_000, "1.5"), tick(2_000, "1.6")],
                },
                SETTLED_BEFORE_MS,
            )
            .await;
        state
    }

    /// A tick read of [`SYMBOL`], which either waits for one page of the past or follows the feed,
    /// and which asks either the raw ticks or the footprint's counted trades.
    fn tick_request(follows_feed: bool, footprint_counts: Option<u32>) -> IndicatorTicksRequest {
        let page = TickHistoryRequest {
            symbol: SYMBOL.to_owned(),
            from_ms: FROM_MS,
            to_ms: TO_MS,
            max_ticks: 100,
        };
        let counts =
            footprint_counts.map(|_| trading_core::protocol::TickFootprintHistoryRequest {
                history: page.clone(),
                footprint_counts: true,
                real_volume: false,
                price_basis: trading_core::protocol::PriceBasis::Bid,
                carry: None,
                bar_opens: vec![FROM_MS],
                first_open_ms: Some(FROM_MS),
            });
        IndicatorTicksRequest {
            key: if follows_feed {
                crate::bridge::chart_tick_bars::CHART_TICK_BARS_LIVE_KEY.to_owned()
            } else {
                CHART_TICK_BARS_KEY.to_owned()
            },
            page,
            footprint_counts: counts,
        }
    }

    /// The slot the chart awaits `request` under, claimed as [`REQUEST_ID`].
    fn slot_awaiting(request: IndicatorTicksRequest) -> OutboundSlot<IndicatorTicksRequest> {
        OutboundSlot {
            request_id: REQUEST_ID.to_owned(),
            request,
        }
    }

    #[tokio::test]
    async fn a_walk_page_is_answered_under_the_id_its_slot_claimed() {
        let directory = temp_dir("walk");
        let state = state_keeping_page(&directory).await;
        let slot = slot_awaiting(tick_request(false, None));

        let page = stored_priced_answer(&state, Some(ACCOUNT_KEY.to_owned()), &slot, rule())
            .await
            .expect("the store answers the walk's page");

        assert_eq!(
            page.request_id, slot.request_id,
            "the page carries the id the slot awaits it under"
        );

        drop(state);
        fs::remove_dir_all(&directory).expect("the temporary folder should be removable");
    }

    #[tokio::test]
    async fn a_read_following_the_feed_is_never_answered_from_the_store() {
        let directory = temp_dir("feed");
        let state = state_keeping_page(&directory).await;
        let slot = slot_awaiting(tick_request(true, None));

        let answered =
            stored_priced_answer(&state, Some(ACCOUNT_KEY.to_owned()), &slot, rule()).await;

        assert!(
            answered.is_none(),
            "a read of the feed's own ticks never comes from the store"
        );

        drop(state);
        fs::remove_dir_all(&directory).expect("the temporary folder should be removable");
    }

    #[tokio::test]
    async fn a_counted_page_is_never_answered_from_the_store() {
        let directory = temp_dir("counted");
        let state = state_keeping_page(&directory).await;
        let slot = slot_awaiting(tick_request(false, Some(4)));

        let answered =
            stored_priced_answer(&state, Some(ACCOUNT_KEY.to_owned()), &slot, rule()).await;

        assert!(
            answered.is_none(),
            "a page of counted trades never comes from the store"
        );

        drop(state);
        fs::remove_dir_all(&directory).expect("the temporary folder should be removable");
    }
}
