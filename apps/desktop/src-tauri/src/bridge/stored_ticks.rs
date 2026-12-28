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
