//! Raw ticks of ended broker days, kept as binary blocks so the terminal is asked once.
//! Disposable: never an input to an order.

mod block;
mod size_limit;
mod store;

use crate::chart_database::run_blocking;
use std::num::NonZeroU64;
use std::path::PathBuf;
use std::sync::Arc;
use store::{BrokerTickSize, TickStore};
use trading_core::footprint::TradeRule;
use trading_core::protocol::{TickHistoryRequest, TickHistorySnapshot};

pub(crate) use store::PricedTickPage;

/// The file the stored ticks live in, inside the app data folder.
pub(crate) const TICK_STORE_FILE_NAME: &str = "tick-store.sqlite3";

/// The sentence a failed store call reports when its blocking thread fails.
const UNAVAILABLE_MESSAGE: &str = "Stored ticks are unavailable";

/// The store the bridge reads ended-day ticks through. The store is absent when
/// its file could not be opened, so every read asks MT5 as before.
#[derive(Clone, Default)]
pub(crate) struct TickStoreState(Option<Arc<TickStore>>);

impl TickStoreState {
    /// Opens the store under `app_data`. Without a folder or an openable file the
    /// store stays unavailable, and this warning is the only one: later calls skip
    /// it without complaining again.
    pub(crate) fn open(app_data: Option<PathBuf>) -> Self {
        let Some(directory) = app_data else {
            eprintln!("[tick store] WARN no app data folder, so raw ticks will not be kept");
            return Self(None);
        };
        match TickStore::open(&directory.join(TICK_STORE_FILE_NAME)) {
            Ok(store) => Self(Some(Arc::new(store))),
            Err(error) => {
                eprintln!("[tick store] WARN raw ticks will not be kept: {error}");
                Self(None)
            }
        }
    }

    /// Answers `request` for `account_key` from disk. A failed lookup is logged
    /// and never returned, so the read goes to MT5 as before.
    pub(crate) async fn answer(
        &self,
        account_key: String,
        request: TickHistoryRequest,
    ) -> Option<TickHistorySnapshot> {
        let store = self.0.clone()?;
        match run_blocking(UNAVAILABLE_MESSAGE, move || {
            store.answer(&account_key, &request)
        })
        .await
        {
            Ok(snapshot) => snapshot,
            Err(error) => {
                eprintln!("[tick store] WARN reading stored ticks failed: {error}");
                None
            }
        }
    }

    /// Answers `request` for `account_key` from disk with the ticks priced and traded for `rule`,
    /// without turning their decimals back into wire text. A failed lookup is logged and never
    /// returned, so the read goes to MT5 as before.
    pub(crate) async fn answer_priced(
        &self,
        account_key: String,
        request: TickHistoryRequest,
        rule: TradeRule,
    ) -> Option<PricedTickPage> {
        let store = self.0.clone()?;
        match run_blocking(UNAVAILABLE_MESSAGE, move || {
            store.answer_priced(&account_key, &request, rule)
        })
        .await
        {
            Ok(page) => page,
            Err(error) => {
                eprintln!("[tick store] WARN reading stored ticks failed: {error}");
                None
            }
        }
    }

    /// Keeps the ticks of `page` for `account_key`, or logs the failure and keeps
    /// going.
    pub(crate) async fn save(
        &self,
        account_key: String,
        page: TickHistorySnapshot,
        settled_before_ms: i64,
    ) {
        let Some(store) = self.0.clone() else {
            return;
        };
        if let Err(error) = run_blocking(UNAVAILABLE_MESSAGE, move || {
            store.save(&account_key, &page, settled_before_ms)
        })
        .await
        {
            eprintln!("[tick store] WARN saving ticks failed: {error}");
        }
    }

    /// Answers the bytes each broker server holds, or that the store is unavailable.
    pub(crate) async fn broker_sizes(&self) -> Result<Vec<BrokerTickSize>, String> {
        let store = self.store_or_unavailable()?;
        run_blocking(UNAVAILABLE_MESSAGE, move || store.broker_sizes()).await
    }

    /// Deletes the stored ticks of `server` and reclaims their disk space, or
    /// reports that the store is unavailable.
    pub(crate) async fn clear_broker(&self, server: String) -> Result<(), String> {
        let store = self.store_or_unavailable()?;
        run_blocking(UNAVAILABLE_MESSAGE, move || store.clear_broker(&server)).await
    }

    /// Deletes the stored ticks and reclaims their disk space, or reports that the
    /// store is unavailable.
    pub(crate) async fn clear(&self) -> Result<(), String> {
        let store = self.store_or_unavailable()?;
        run_blocking(UNAVAILABLE_MESSAGE, move || store.clear()).await
    }

    /// Answers the maximum bytes the stored ticks may hold, or that the store is
    /// unavailable.
    pub(crate) fn size_limit(&self) -> Result<Option<NonZeroU64>, String> {
        Ok(self.store_or_unavailable()?.size_limit())
    }

    /// Stores the maximum bytes the stored ticks may hold, or removes the limit
    /// for None, trimming the stored ticks at once, or reports that the store is
    /// unavailable.
    pub(crate) async fn set_size_limit(&self, max_bytes: Option<NonZeroU64>) -> Result<(), String> {
        let store = self.store_or_unavailable()?;
        run_blocking(UNAVAILABLE_MESSAGE, move || store.set_size_limit(max_bytes)).await
    }

    fn store_or_unavailable(&self) -> Result<Arc<TickStore>, String> {
        self.0
            .clone()
            .ok_or_else(|| UNAVAILABLE_MESSAGE.to_string())
    }
}

/// Answers the bytes each broker server holds, or that the store is unavailable.
#[tauri::command]
pub(crate) async fn get_tick_store_brokers(
    state: tauri::State<'_, TickStoreState>,
) -> Result<Vec<BrokerTickSize>, String> {
    state.broker_sizes().await
}

/// Deletes the stored ticks of one broker server and gives their disk space back.
#[tauri::command]
pub(crate) async fn clear_broker_ticks(
    state: tauri::State<'_, TickStoreState>,
    server: String,
) -> Result<(), String> {
    state.clear_broker(server).await
}

/// Deletes the stored ticks and gives their disk space back.
#[tauri::command]
pub(crate) async fn clear_tick_store(
    state: tauri::State<'_, TickStoreState>,
) -> Result<(), String> {
    state.clear().await
}

/// Answers the maximum bytes the stored ticks may hold, or None when no limit is set.
#[tauri::command]
pub(crate) async fn get_tick_store_limit(
    state: tauri::State<'_, TickStoreState>,
) -> Result<Option<NonZeroU64>, String> {
    state.size_limit()
}

/// Sets the maximum bytes the stored ticks may hold, or removes the limit for None.
#[tauri::command]
pub(crate) async fn set_tick_store_limit(
    state: tauri::State<'_, TickStoreState>,
    max_bytes: Option<NonZeroU64>,
) -> Result<(), String> {
    state.set_size_limit(max_bytes).await
}

#[cfg(all(test, not(windows)))]
mod command_tests;

/// The tick block codec, forwarded for the profiling tests that measure it: `block` stays private
/// to the store, so no product path holds a tick block of its own.
#[cfg(test)]
pub(crate) mod profiled_blocks {
    use trading_core::footprint::TradeRule;
    use trading_core::protocol::MarketTick;
    use trading_core::tick_bars::PricedTick;

    /// The block of `ticks` as the store writes it, or `None` when a tick cannot be encoded.
    pub(crate) fn encode(ticks: &[MarketTick]) -> Option<Vec<u8>> {
        super::block::encode(ticks).ok()
    }

    /// The ticks of `block` inside `valid_range` that fall in `query_range`, up to `max_ticks` of
    /// them, and whether the query held a tick past that limit.
    pub(crate) fn decode_range(
        block: &[u8],
        valid_range: (i64, i64),
        query_range: (i64, i64),
        max_ticks: usize,
    ) -> Option<(Vec<MarketTick>, bool)> {
        super::block::decode_range(block, valid_range, query_range, max_ticks)
    }

    /// The priced ticks of `block` inside `valid_range` that fall in `query_range`, up to `max_ticks`
    /// raw ticks of them, the raw ticks the query answered, and whether the query held a tick past
    /// that limit.
    pub(crate) fn decode_priced_range(
        block: &[u8],
        valid_range: (i64, i64),
        query_range: (i64, i64),
        max_ticks: usize,
        rule: TradeRule,
    ) -> Option<(Vec<PricedTick>, usize, bool)> {
        super::block::decode_priced_range(block, valid_range, query_range, max_ticks, rule)
    }
}

#[cfg(test)]
mod priced_tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};
    use trading_core::footprint::TradeWeighting;
    use trading_core::protocol::{MarketTick, PriceBasis};

    const SYMBOL: &str = "EURUSD";
    /// The account the page is kept under.
    const ACCOUNT_KEY: &str = "broker-1|12345678";
    /// The tick size the kept ticks carry.
    const TICK_SIZE: &str = "0.00001";
    /// The first instant of the kept ticks.
    const FROM_MS: i64 = 0;
    /// The end of the kept ticks, a broker day in.
    const TO_MS: i64 = 10_000;
    /// The start of the broker's running day the page is saved under: past every kept tick, so all
    /// of them settled.
    const SETTLED_BEFORE_MS: i64 = 24 * 60 * 60 * 1_000;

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
        let name = format!("tick-store-{label}-{}-{nanos}", std::process::id());
        let directory = std::env::temp_dir().join(name);
        fs::create_dir_all(&directory).expect("the temporary folder should be creatable");
        directory
    }

    #[tokio::test]
    async fn a_synchronized_page_is_answered_with_its_priced_ticks() {
        let directory = temp_dir("priced");
        let store = TickStoreState::open(Some(directory.clone()));
        let page = TickHistorySnapshot {
            request_id: "rust-ticks-1".to_owned(),
            symbol: SYMBOL.to_owned(),
            from_ms: FROM_MS,
            to_ms: TO_MS,
            tick_size: TICK_SIZE.to_owned(),
            complete: true,
            synchronized: true,
            ticks: vec![tick(1_000, "1.5"), tick(2_000, "1.6")],
        };
        store
            .save(ACCOUNT_KEY.to_owned(), page, SETTLED_BEFORE_MS)
            .await;

        let answered = store
            .answer_priced(
                ACCOUNT_KEY.to_owned(),
                TickHistoryRequest {
                    symbol: SYMBOL.to_owned(),
                    from_ms: FROM_MS,
                    to_ms: TO_MS,
                    max_ticks: 100,
                },
                TradeRule {
                    weighting: TradeWeighting::TradeCount,
                    basis: PriceBasis::Bid,
                },
            )
            .await;

        let page = answered.expect("the store answers the read it kept the page for");
        assert_eq!(page.priced.len(), 2, "every kept tick is priced");

        drop(store);
        fs::remove_dir_all(&directory).expect("the temporary folder should be removable");
    }
}
