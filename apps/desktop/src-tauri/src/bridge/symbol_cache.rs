use super::chart_registry::{ChartId, ChartRegistry};
use super::{app_data_dir, BridgeState, BridgeStatus, ChartSelectionMemory, ReconciliationStatus};
use crate::tick_store::TickStoreState;
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{atomic::AtomicU64, Arc, Mutex, OnceLock},
};
use tokio::sync::watch;
use trading_core::{
    protocol::BrokerSymbol,
    symbol_cache::{SymbolCache, SymbolCacheFile},
};

/// Filename of the persistent symbol mirror; the `-v1` suffix tracks the
/// `SymbolCacheFile` version.
pub(crate) const SYMBOL_CACHE_FILE_NAME: &str = "symbol-cache-v1.json";

/// Prefix of the per-account mirror files written next to the base cache path
/// once a session is bound to a broker account: two accounts or brokers never
/// share a file.
const ACCOUNT_CACHE_FILE_PREFIX: &str = "symbol-cache";

/// Longest sanitized account fragment kept in a per-account cache filename.
const ACCOUNT_CACHE_SLUG_MAX_CHARS: usize = 48;

/// FNV-1a 64-bit offset basis and prime: a stable hash is required because the
/// filename is persisted across restarts (unlike `DefaultHasher`, whose output
/// may change between releases).
const FNV1A_64_OFFSET_BASIS: u64 = 0xcbf2_9ce4_8422_2325;
const FNV1A_64_PRIME: u64 = 0x0000_0100_0000_01b3;

/// The local symbol mirror plus the file it persists to (`None` disables
/// persistence for this state).
pub(crate) struct SymbolCacheState {
    pub(super) path: Option<PathBuf>,
    /// `login@server` of the session that owns the cached symbols; the cache
    /// switches files whenever the bridge binds another account.
    account_key: Option<String>,
    pub(crate) cache: SymbolCache,
}

/// Path of `symbol-cache-v1.json` inside the shared app data directory
/// ([`execution_journal::app_data_dir`]); returns `None` when that directory
/// cannot be resolved.
pub(crate) fn symbol_cache_path() -> Option<PathBuf> {
    Some(app_data_dir()?.join(SYMBOL_CACHE_FILE_NAME))
}

/// FNV-1a 64-bit hash, used to keep the per-account cache filenames short and
/// filesystem-safe without losing account identity.
fn fnv1a_64(input: &str) -> u64 {
    let mut hash = FNV1A_64_OFFSET_BASIS;
    for byte in input.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(FNV1A_64_PRIME);
    }
    hash
}

/// Filesystem-safe view of a `login@server` key: characters that could escape
/// the app data directory are replaced with `_` and the result is capped.
fn account_cache_slug(account_key: &str) -> String {
    account_key
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '@' | '.') {
                c
            } else {
                '_'
            }
        })
        .take(ACCOUNT_CACHE_SLUG_MAX_CHARS)
        .collect()
}

/// Cache path of one `login@server` account: a sibling of `base` whose name
/// carries the sanitized slug plus a stable hash, so two keys with the same slug
/// still get separate files. Exposed to the test suite so it can clean up the
/// files it created.
pub(crate) fn account_symbol_cache_path(base: &Path, account_key: &str) -> PathBuf {
    let slug = account_cache_slug(account_key);
    base.with_file_name(format!(
        "{ACCOUNT_CACHE_FILE_PREFIX}-{slug}-{:016x}-v2.json",
        fnv1a_64(account_key)
    ))
}

/// File the state currently persists to: the base path until a session binds an
/// account, the account-specific file afterwards.
fn active_cache_path(state: &SymbolCacheState) -> Option<PathBuf> {
    state
        .path
        .as_ref()
        .map(|base| match state.account_key.as_deref() {
            Some(key) => account_symbol_cache_path(base, key),
            None => base.clone(),
        })
}

/// Fail-open load: a missing, corrupt, or undecodable file starts an empty
/// cache and never panics.
pub(crate) fn load_symbol_cache(path: Option<&Path>) -> SymbolCache {
    let Some(path) = path else {
        return SymbolCache::default();
    };
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<SymbolCacheFile>(&text).ok())
        .map(SymbolCache::from_file_data)
        .unwrap_or_default()
}

/// Atomic best-effort write: serializes to `<path>.tmp` with `0600`
/// permissions on unix, then renames over the destination.
pub(crate) fn persist_symbol_cache(path: &Path, cache: &SymbolCache) {
    let Ok(payload) = serde_json::to_string_pretty(&cache.to_file()) else {
        return;
    };
    if let Some(parent) = path.parent() {
        if fs::create_dir_all(parent).is_err() {
            return;
        }
    }
    let mut tmp_name = path.as_os_str().to_os_string();
    tmp_name.push(".tmp");
    let tmp_path = PathBuf::from(tmp_name);
    if write_symbol_cache_file(&tmp_path, payload.as_bytes()).is_err()
        || fs::rename(&tmp_path, path).is_err()
    {
        let _ = fs::remove_file(&tmp_path);
    }
}

pub(crate) fn write_symbol_cache_file(path: &Path, payload: &[u8]) -> std::io::Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    file.write_all(payload)?;
    file.flush()?;
    file.sync_all()?;
    Ok(())
}

impl Default for BridgeState {
    /// A state that keeps its symbols in memory only. The app starts from
    /// [`BridgeState::with_first_chart`], which uses its symbol file.
    fn default() -> Self {
        Self::with_symbol_cache_path(None)
    }
}

impl BridgeState {
    /// Builds the state, loading the persistent symbol mirror from
    /// `cache_path`; any load failure fails open to an empty cache.
    pub(crate) fn with_symbol_cache_path(cache_path: Option<PathBuf>) -> Self {
        Self::from_symbol_cache(cache_path, ChartId::default(), TickStoreState::default())
    }

    /// Builds the state whose one open chart is `first_chart`, loading the
    /// persistent symbol mirror from the shared app data directory and keeping
    /// raw ticks in `tick_store`; any load failure fails open to an empty cache.
    pub(crate) fn with_first_chart(first_chart: ChartId, tick_store: TickStoreState) -> Self {
        Self::from_symbol_cache(symbol_cache_path(), first_chart, tick_store)
    }

    /// Builds the state with `cache_path` as its symbol mirror, `first_chart`
    /// as the one chart open and active and `tick_store` as its tick store; any
    /// load failure fails open to an empty cache.
    fn from_symbol_cache(
        cache_path: Option<PathBuf>,
        first_chart: ChartId,
        tick_store: TickStoreState,
    ) -> Self {
        let cache = load_symbol_cache(cache_path.as_deref());
        let (outbound_signal, _) = watch::channel(0);
        let (history_signal, _) = watch::channel(0);
        let charts = ChartRegistry::with_first_chart(first_chart);
        let (chart_id, chart) = charts.active_chart();
        Self {
            status: Arc::new(Mutex::new(BridgeStatus::default())),
            current_session: Arc::new(Mutex::new(None)),
            history_link: Arc::new(Mutex::new(None)),
            session_work: Arc::new(Mutex::new(())),
            transfer_limits: Arc::new(Mutex::new(Default::default())),
            tick_price_counts: Arc::new(Mutex::new(false)),
            tick_footprint_counts: Arc::new(Mutex::new(false)),
            tick_stream: Arc::new(Mutex::new(false)),
            chart_feeds: Arc::new(Mutex::new(false)),
            watch_quotes: Arc::new(Mutex::new(false)),
            charts: Arc::new(Mutex::new(charts)),
            tick_turns: Arc::new(Mutex::new(super::tick_turns::TickTurns::default())),
            chart_id,
            chart,
            footprint_observer: Arc::new(OnceLock::new()),
            chart_selection: Arc::new(Mutex::new(ChartSelectionMemory::default())),
            pending_chart_feed: Arc::new(Mutex::new(None)),
            pending_chart_feeds: Arc::new(Mutex::new(None)),
            pending_watch_quotes: Arc::new(Mutex::new(None)),
            watched_symbols: Arc::new(Mutex::new(Vec::new())),
            watch_daily: Arc::new(Mutex::new(super::watch_daily::WatchDailyCloses::default())),
            unavailable_other_symbols: Arc::new(Mutex::new(HashSet::new())),
            pending_symbol_search: Arc::new(Mutex::new(None)),
            expected_symbol_search: Arc::new(Mutex::new(None)),
            account: Arc::new(Mutex::new(None)),
            portfolio: Arc::new(Mutex::new(None)),
            last_risk_quote: Arc::new(Mutex::new(None)),
            pending_risk: Arc::new(Mutex::new(None)),
            expected_risk: Arc::new(Mutex::new(None)),
            pending_order_check: Arc::new(Mutex::new(None)),
            expected_order_check: Arc::new(Mutex::new(None)),
            validated_order_check: Arc::new(Mutex::new(None)),
            pending_reconciliation: Arc::new(Mutex::new(None)),
            expected_reconciliation: Arc::new(Mutex::new(None)),
            reconciliation_status: Arc::new(Mutex::new(ReconciliationStatus::unavailable(
                "bridge not connected",
            ))),
            next_request_id: Arc::new(AtomicU64::new(1)),
            outbound_signal,
            history_signal,
            symbol_cache: Arc::new(Mutex::new(SymbolCacheState {
                path: cache_path,
                account_key: None,
                cache,
            })),
            tick_store,
        }
    }

    pub(crate) fn wake_history(&self) {
        self.history_signal
            .send_modify(|generation| *generation = generation.wrapping_add(1));
    }

    pub(crate) fn wake_outbound(&self) {
        self.outbound_signal
            .send_modify(|generation| *generation = generation.wrapping_add(1));
        self.wake_history();
    }

    /// The `login@server` key the symbol mirror is bound to while a session
    /// bound one.
    pub(crate) fn bound_account_key(&self) -> Option<String> {
        self.symbol_cache
            .lock()
            .expect("symbol cache mutex poisoned")
            .account_key
            .clone()
    }

    /// Pins the symbol mirror to `login@server`, so symbols and broker metadata
    /// (`tick_size`, `stops_level`, ...) of one account or broker never leak
    /// into another. Binding a new key swaps in that key's file; binding a key
    /// already seen restores its own symbols. Rebinding the same key is a no-op
    /// and keeps the in-memory cache.
    pub(crate) fn bind_symbol_cache_account(&self, account_login: &str, broker_server: &str) {
        let next_key = format!("{account_login}@{broker_server}");
        let mut guard = self
            .symbol_cache
            .lock()
            .expect("symbol cache mutex poisoned");
        if guard.account_key.as_deref() == Some(next_key.as_str()) {
            return;
        }
        guard.account_key = Some(next_key);
        let cache_path = active_cache_path(&guard);
        guard.cache = load_symbol_cache(cache_path.as_deref());
    }

    /// Mirrors accepted MT5 symbols into the local cache and persists the
    /// file only after at least one entry was accepted.
    pub(crate) fn remember_symbols(&self, symbols: impl IntoIterator<Item = BrokerSymbol>) {
        let mut guard = self
            .symbol_cache
            .lock()
            .expect("symbol cache mutex poisoned");
        let mut accepted = false;
        for symbol in symbols {
            if guard.cache.upsert(symbol).is_ok() {
                accepted = true;
            }
        }
        if !accepted {
            return;
        }
        if let Some(path) = active_cache_path(&guard) {
            persist_symbol_cache(&path, &guard.cache);
        }
    }
}
