use super::super::profile_live::{profile_tick, LiveSeed};
use super::super::{
    BridgeState, CompactTickProfile, ProfileSource, TickHistorySnapshot, TickProfileBin,
    TickProfileLevels, TickProfileRequest, TickProfileResult,
};
use trading_core::protocol::{BrokerSymbol, PriceBasis};
use trading_core::quote_sessions::{from_sessions, QuoteSchedule};
use trading_core::volume_profile::{
    calculate_fixed_range_profile, infer_tick_size, FixedRangeProfile, Tick as ProfileTick,
};

/// Resolves the profile grid step for `symbol`: the broker tick size from
/// the local symbol cache (upserted from accepted symbol info and search
/// results) when the symbol is known, otherwise the tick-derived heuristic
/// in [`fallback_tick_size`].
#[cfg(test)]
pub(crate) fn resolve_tick_size(
    state: &BridgeState,
    symbol: &str,
    ticks: &[ProfileTick],
) -> rust_decimal::Decimal {
    cached_tick_size(state, symbol).unwrap_or_else(|| fallback_tick_size(ticks))
}

/// Runs `read` on the cached mirror entry of `symbol`, if it holds one.
pub(crate) fn with_cached_symbol<T>(
    state: &BridgeState,
    symbol: &str,
    read: impl FnOnce(&BrokerSymbol) -> Option<T>,
) -> Option<T> {
    let guard = state
        .symbol_cache
        .lock()
        .expect("symbol cache mutex poisoned");
    guard.cache.get(symbol).and_then(read)
}

/// `text` as a decimal when it parses to a positive size, so a zero or negative
/// tick size never becomes a profile grid step.
fn positive_decimal(text: &str) -> Option<rust_decimal::Decimal> {
    text.parse::<rust_decimal::Decimal>()
        .ok()
        .filter(|value| *value > rust_decimal::Decimal::ZERO)
}

/// The positive broker tick size a mirror entry carries, when it parses.
pub(crate) fn mirrored_tick_size(entry: &BrokerSymbol) -> Option<rust_decimal::Decimal> {
    positive_decimal(&entry.tick_size)
}

pub(crate) fn cached_tick_size(state: &BridgeState, symbol: &str) -> Option<rust_decimal::Decimal> {
    with_cached_symbol(state, symbol, mirrored_tick_size)
}

/// The price MT5 builds `symbol`'s bars from, as the symbol mirror remembers it: the bid while the
/// mirror holds no entry for the symbol, which is MT5's default chart mode.
pub(crate) fn cached_price_basis(state: &BridgeState, symbol: &str) -> PriceBasis {
    let cached = with_cached_symbol(state, symbol, |entry| Some(entry.price_basis()));
    cached.unwrap_or(PriceBasis::Bid)
}

/// The quote hours of `symbol`'s cache entry, the schedule its N-tick bars close at each session
/// open. A symbol the mirror holds no entry or no quote hours for — an EA older than 1.025 — gets
/// a schedule with no break, so its N-tick bars are not split.
pub(crate) fn cached_quote_schedule(state: &BridgeState, symbol: &str) -> QuoteSchedule {
    with_cached_symbol(state, symbol, |entry| {
        entry.quote_sessions.as_deref().map(from_sessions)
    })
    .unwrap_or_default()
}

/// Heuristic grid when symbol metadata is unavailable, from the bids and the
/// quotes of `ticks`; see [`infer_tick_size`] for the rule.
pub(crate) fn fallback_tick_size(ticks: &[ProfileTick]) -> rust_decimal::Decimal {
    let low = ticks.iter().flat_map(|tick| [tick.bid, tick.ask]).min();
    let high = ticks.iter().flat_map(|tick| [tick.bid, tick.ask]).max();
    infer_tick_size(ticks.iter().map(|tick| tick.bid), low.zip(high))
}

/// Bundles one histogram's levels; `None` when the mode carries no weight,
/// so the event sends that side as `null`.
pub(crate) fn profile_levels(
    poc: Option<String>,
    vah: Option<String>,
    val: Option<String>,
) -> Option<TickProfileLevels> {
    match (poc, vah, val) {
        (Some(poc), Some(vah), Some(val)) => Some(TickProfileLevels { poc, vah, val }),
        _ => None,
    }
}

#[cfg(test)]
pub(crate) fn build_tick_profile(
    state: &BridgeState,
    snapshot: TickHistorySnapshot,
    request: &TickProfileRequest,
) -> Result<TickProfileResult, &'static str> {
    let cached = cached_tick_size(state, &snapshot.symbol);
    build_tick_profile_with_tick_size(cached, snapshot, request)
}

/// Builds the profile from a fetched snapshot with the symbol's broker tick
/// size already resolved by [`cached_tick_size`]. It borrows no state, so the
/// tick math can run on a blocking thread while the session gate stays free.
pub(crate) fn build_tick_profile_with_tick_size(
    cached: Option<rust_decimal::Decimal>,
    snapshot: TickHistorySnapshot,
    request: &TickProfileRequest,
) -> Result<TickProfileResult, &'static str> {
    snapshot.validate_unbounded(&request.wire)?;
    let ticks = snapshot
        .ticks
        .iter()
        .map(|tick| profile_tick(tick).ok_or("invalid tick price"))
        .collect::<Result<Vec<_>, &'static str>>()?;
    // Same precedence as `resolve_tick_size`: metadata first, heuristic last.
    let config = request.config(cached.unwrap_or_else(|| fallback_tick_size(&ticks)));
    let calculated = calculate_fixed_range_profile(&config, &ticks);
    Ok(profile_result(
        snapshot.symbol,
        snapshot.from_ms,
        snapshot.to_ms,
        snapshot.complete,
        calculated,
    ))
}

#[cfg(test)]
pub(crate) fn build_streamed_tick_profile(
    state: &BridgeState,
    compact: CompactTickProfile,
    request: &TickProfileRequest,
) -> Result<TickProfileResult, &'static str> {
    let cached = cached_tick_size(state, &request.wire.symbol);
    build_streamed_tick_profile_with_tick_size(cached, compact, request)
}

/// Streamed counterpart of [`build_tick_profile_with_tick_size`]: the step is
/// the symbol's cached broker tick size, else the one the controller inferred
/// from the distinct prices it counted.
pub(crate) fn build_streamed_tick_profile_with_tick_size(
    cached: Option<rust_decimal::Decimal>,
    compact: CompactTickProfile,
    request: &TickProfileRequest,
) -> Result<TickProfileResult, &'static str> {
    positive_decimal(&compact.tick_size).ok_or("invalid tick size")?;
    let config = request.config(cached.unwrap_or_else(|| compact.counts.inferred_tick_size()));
    let calculated = compact.counts.calculate(&config);
    Ok(profile_result(
        request.wire.symbol.clone(),
        request.wire.from_ms,
        request.wire.to_ms,
        compact.complete,
        calculated,
    ))
}

/// The ticks a finished profile was built from: every raw tick, or the page set's counts.
pub(crate) enum FinishedTicks {
    Raw(TickHistorySnapshot),
    Streamed(CompactTickProfile),
}

impl FinishedTicks {
    /// Builds the profile of `request`, first taking the live seed when the
    /// window is wanted live (the build consumes the ticks).
    pub(crate) fn build(
        self,
        cached: Option<rust_decimal::Decimal>,
        request: &TickProfileRequest,
        wanted_live: bool,
    ) -> (Result<TickProfileResult, &'static str>, Option<LiveSeed>) {
        match self {
            Self::Raw(snapshot) => {
                let seed = wanted_live
                    .then_some(&snapshot)
                    .and_then(LiveSeed::from_snapshot);
                (
                    build_tick_profile_with_tick_size(cached, snapshot, request),
                    seed,
                )
            }
            Self::Streamed(compact) => {
                // Taken before the build consumes the counts.
                let seed = wanted_live
                    .then(|| LiveSeed::from_counts(compact.counts.clone(), compact.complete));
                (
                    build_streamed_tick_profile_with_tick_size(cached, compact, request),
                    seed,
                )
            }
        }
    }
}

pub(crate) fn profile_result(
    symbol: String,
    from_ms: i64,
    end_ms: i64,
    complete: bool,
    calculated: FixedRangeProfile,
) -> TickProfileResult {
    TickProfileResult {
        source: ProfileSource::Ticks,
        bar_timeframe: None,
        covered_from_ms: None,
        symbol,
        from_ms,
        end_ms,
        complete,
        rejected_ticks: calculated.rejected_ticks,
        actual_rows: calculated.actual_rows,
        total_weight: calculated.total_weight,
        poc: calculated.poc,
        vah: calculated.vah,
        val: calculated.val,
        bid_levels: profile_levels(calculated.bid_poc, calculated.bid_vah, calculated.bid_val),
        ask_levels: profile_levels(calculated.ask_poc, calculated.ask_vah, calculated.ask_val),
        bins: calculated
            .bins
            .into_iter()
            .map(|bin| TickProfileBin {
                low: bin.low,
                high: bin.high,
                total: bin.total,
                bid: bin.bid,
                ask: bin.ask,
            })
            .collect(),
    }
}
