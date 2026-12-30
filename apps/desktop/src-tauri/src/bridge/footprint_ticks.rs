//! The trades each chart's bars hold: the chart symbol's ticks, read over the indicator ticks route
//! under reserved keys whose answers never reach the frontend (see `docs/protocol/bridge-v1.md`,
//! "Indicator ticks").
//!
//! A footprint counts the trades inside each bar, which the chart's bars do not carry. Every open
//! chart owns its feed: the host reads the chart's loaded window's ticks newest bar first, groups them
//! by the bar they fall in and keeps every bar it took whole for the chart footprint and, on the active
//! chart alone, for the observer another build may install. A chart that draws a tick-built series
//! computes its footprints from its own ticks, so the window's ticks serve it no longer: the host
//! drops the feed the window read filled once such a series draws, and reads the window's ticks only
//! while an observer of the active chart needs them. The forming bar stays precise the same way: an
//! accepted quote of the chart symbol re-reads the active chart's forming bar's ticks to the
//! broker's time, at most once per `FORMING_REREAD_INTERVAL`, under a reserved key of its own, and
//! only from the last millisecond a whole re-read reached, so an hourly or daily bar costs two pages a
//! second instead of its whole tick history. A bar is either read whole or not at all: a bar a read
//! stopped inside keeps no ticks and reads as no trades. A new session drops every chart's reads, and
//! another chart symbol drops the reads of that chart, with the requests that fill them.
//!
//! Once the handshake negotiated `tick_footprint_counts`, the same two reads ask for MT5's counted
//! pages instead of the raw ticks: one request per run of bars — or per rest of a bar — whose per-price
//! totals become each bar's ticks, so a page of a counted window read covers the run of bars its tick
//! counts fit. A bar the chart leaves keeps the footprint its counted levels already name and is
//! finished from the millisecond they reached, so the chart never loses it while the rest of the bar
//! lands, and the following forming bar's first read goes out the moment that read does. A peer without
//! the capability keeps the raw path above unchanged; the keys, the events, the timing lines and the
//! observer hear the same thing either way.
//!
//! Once the handshake negotiated `tick_stream`, the forming bar's re-reads stay on the raw path even
//! when the EA counts footprint pages: a counted page must come from the EA, while a raw one is
//! answered from the streamed ticks whenever they cover its window, which then ends where the stream's
//! coverage does.
//!
//! The chart footprint publishes over the same reads: the loaded window's complete bars after each
//! answered page — so the newest bars reach the chart after the first page instead of after the whole
//! read — and again when the read finishes, and the forming bar after each whole live re-read, with
//! the window again when the bar the chart left keeps its counted footprint or lands whole. It never
//! starts a read of its own, so a chart that asked for no footprint — and the active chart while no
//! observer needs its ticks — costs nothing, and a chart that draws a tick-built series reads no
//! window's ticks for its footprint, which that series computes from the ticks that built its bars.
//!
//! Every answered window page and every finished window read prints one `[bridge] INFO` timing line
//! (under `MT5_BRIDGE_PROFILE_LOG=1`, like the tick profile's lines): the bars and ticks the page
//! covered and the milliseconds it took, so a slow history read can be measured instead of guessed.
//!
//! Everything here expects the caller to hold `session_work`, which every caller already does: the
//! chart load, the quote and the ticks answer all run inside that gate.

use super::{
    cached_price_basis, draws_tick_bars, log_info, log_warn, queue_indicator_ticks,
    queue_tick_page, BridgeEvents, BridgeState, IndicatorTicksRequest, TickHistorySnapshot,
};
use crate::chart_footprint;
use crate::chart_footprint::events::FootprintChart;
use crate::footprint_feed::{
    footprint_window, forming_bars, BarSpan, CountsOutcome, CountsPage, FootprintFeed, FormingBars,
    FormingStep, PageAnswer, PageOutcome, ReadTiming, TickPage,
};
use std::sync::{Arc, MutexGuard};
use std::time::Instant;
use trading_core::protocol::{MarketCandle, MarketTick, TickFootprintHistorySnapshot};
use trading_core::volume_profile::TICK_FLAG_BID;

/// The key the host's window footprint read is routed under. The frontend never asks for it, and an
/// answer under it fills the feed instead of being published as `indicator-ticks`.
pub(crate) const CHART_FOOTPRINT_KEY: &str = "chart-footprint";
/// The key the forming bar's live re-reads are routed under, apart from the window read so that the
/// two never replace each other's answer.
pub(crate) const CHART_FOOTPRINT_LIVE_KEY: &str = "chart-footprint-live";

/// The host's own reads, kept apart only by the key their pages are routed under.
enum FootprintRead {
    Window,
    Live,
}

/// The host's own read `key` names, and `None` for a key that is not one of them.
fn footprint_read(key: &str) -> Option<FootprintRead> {
    match key {
        CHART_FOOTPRINT_KEY => Some(FootprintRead::Window),
        CHART_FOOTPRINT_LIVE_KEY => Some(FootprintRead::Live),
        _ => None,
    }
}

/// Whether the chart's ticks are read at all: the chart asked for a footprint of the MT5 window its
/// bars draw, which the window's ticks serve only while no tick-built series is on screen — such a
/// series computes its own — or, only on the active chart, an observer of its ticks needs them.
pub(crate) fn footprint_needed(state: &BridgeState) -> bool {
    if chart_footprint::is_on(state) && !draws_tick_bars(state) {
        return true;
    }
    observer_needs_ticks(state)
}

/// Whether an observer another build installed reads the active chart's ticks.
fn observer_needs_ticks(state: &BridgeState) -> bool {
    state.is_active_chart()
        && state
            .footprint_observer
            .get()
            .is_some_and(|observer| observer.needs_ticks())
}

/// Whether the EA answers footprint reads with its counted pages: the capability both peers
/// negotiated in the handshake.
fn reads_footprint_counts(state: &BridgeState) -> bool {
    *state
        .tick_footprint_counts
        .lock()
        .expect("footprint capability mutex poisoned")
}

/// Whether the EA pushes the chart symbol's live ticks, as the handshake negotiated: the host then
/// answers the live reads out of that buffer itself.
fn streams_live_ticks(state: &BridgeState) -> bool {
    *state
        .tick_stream
        .lock()
        .expect("tick stream mutex poisoned")
}

/// Whether the forming bar's live re-reads ask for counted pages: a counted page must come from the
/// EA, so a negotiated tick stream follows the forming bar on the raw path, whose page the stream
/// answers.
fn live_reads_footprint_counts(state: &BridgeState) -> bool {
    reads_footprint_counts(state) && !streams_live_ticks(state)
}

/// The oldest instant the chart footprint's live reads may still ask for, while the chart reads its
/// ticks at all: the earlier of the forming bar's open and the bar a live read is of.
pub(crate) fn footprint_live_edge(state: &BridgeState) -> Option<i64> {
    if !footprint_needed(state) {
        return None;
    }
    footprint_feed(state).live_edge_ms()
}

/// Replaces the feed with a read of `candles`' window of `symbol` and queues its first page.
pub(crate) fn start_footprint_read(state: &BridgeState, symbol: &str, candles: &[MarketCandle]) {
    let bars = footprint_window(candles, read_end_ms(state));
    if reads_footprint_counts(state) {
        start_counts_read(state, symbol, bars);
    } else {
        start_ticks_read(state, symbol, bars);
    }
}

/// Queues the first page of the raw window read, its ticks trading at the price MT5 builds the chart
/// symbol's bars from.
fn start_ticks_read(state: &BridgeState, symbol: &str, bars: Vec<BarSpan>) {
    let page_bound = page_bound(state);
    let basis = cached_price_basis(state, symbol);
    let Some(page) = footprint_feed(state).start(bars, basis, page_bound) else {
        return;
    };
    queue_footprint_page(state, CHART_FOOTPRINT_KEY, symbol, page, page_bound);
}

/// Queues the first page of the counted window read, its trades trading at the price MT5 builds the
/// chart symbol's bars from.
fn start_counts_read(state: &BridgeState, symbol: &str, bars: Vec<BarSpan>) {
    let page_bound = page_bound(state);
    let basis = cached_price_basis(state, symbol);
    let Some(page) = footprint_feed(state).start_counts(bars, basis, page_bound) else {
        return;
    };
    queue_counts_page(state, CHART_FOOTPRINT_KEY, symbol, page);
}

/// Re-reads the active chart's forming bar's ticks after an accepted quote of the chart symbol at
/// `quote_time_ms`: to the broker's time or past the quote's own millisecond, whichever is later, at
/// most once per interval, from the bar's open or from the last millisecond a whole re-read reached,
/// and once more, to its own end, for the bar the chart just left. Queues the page it asks for, if
/// any, and hands the ticks on when a bar stopped being read whole.
pub(crate) fn follow_footprint_quote(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    quote_time_ms: i64,
) {
    if !footprint_needed(state) {
        return;
    }
    // The window read keeps whichever page kind it has: only the forming bar's re-read is read raw
    // while the stream covers it.
    let counts = live_reads_footprint_counts(state);
    let Some((symbol, forming)) = chart_forming_bars(state, quote_time_ms) else {
        return;
    };
    // Read out before the feed's lock, so the two are never held together.
    let chart = chart_footprint::footprint_chart(state);
    if counts {
        let page = follow_with(state, events, chart.as_ref(), |feed| {
            feed.follow_forming_bar_counts(forming, Instant::now())
        });
        if let Some(page) = page {
            queue_counts_page(state, CHART_FOOTPRINT_LIVE_KEY, &symbol, page);
        }
        return;
    }
    let page_bound = page_bound(state);
    let page = follow_with(state, events, chart.as_ref(), |feed| {
        feed.follow_forming_bar(forming, Instant::now(), page_bound)
    });
    if let Some(page) = page {
        queue_footprint_page(state, CHART_FOOTPRINT_LIVE_KEY, &symbol, page, page_bound);
    }
}

/// Takes the feed's lock for one followed quote and hands the forming bar's ticks on when they left
/// the readable set: the observer recomputes now, and the chart hears the window again when the bars
/// it publishes changed with them. Answers the page the read asks for, whichever kind of page fills
/// it.
fn follow_with<Page>(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    chart: Option<&FootprintChart>,
    follow: impl FnOnce(&mut FootprintFeed) -> FormingStep<Page>,
) -> Option<Page> {
    let mut feed = footprint_feed(state);
    let step = follow(&mut feed);
    if step.ticks_dropped {
        publish_forming_ticks(state, events, &mut feed, chart, step.window_changed);
    }
    step.page
}

/// Folds one answered page of the host's own reads in and answers whether `key` is one of them; a key
/// that is not feeds the frontend's `indicator-ticks` event instead.
pub(crate) fn accept_footprint_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    key: &str,
    snapshot: &TickHistorySnapshot,
) -> bool {
    let Some(read) = footprint_read(key) else {
        return false;
    };
    match read {
        FootprintRead::Window => accept_window_page(state, events, snapshot),
        FootprintRead::Live => accept_live_page(state, events, snapshot),
    }
    true
}

/// Folds one answered counted page of the host's own reads in and answers whether `key` is one of
/// them; a key that is not names no read the host asked for.
pub(crate) fn accept_footprint_counts_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    key: &str,
    snapshot: &TickFootprintHistorySnapshot,
) -> bool {
    let Some(read) = footprint_read(key) else {
        return false;
    };
    match read {
        FootprintRead::Window => accept_counts_window_page(state, events, snapshot),
        FootprintRead::Live => accept_counts_live_page(state, events, snapshot),
    }
    true
}

/// Ends one of the host's own reads where it stands, because the EA could not answer it, and answers
/// whether `key` is one of them. The bars a read took whole keep their footprints; a bar it stopped
/// inside reads as no trades, and the chart footprint publishes the window again so the chart says so.
pub(crate) fn abandon_footprint_read(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    key: &str,
) -> bool {
    let Some(read) = footprint_read(key) else {
        return false;
    };
    let counts = reads_footprint_counts(state);
    // The forming bar is read raw while the EA streams live ticks, so its live read ends as a raw one.
    let live_counts = live_reads_footprint_counts(state);
    let chart = chart_footprint::footprint_chart(state);
    let mut feed = footprint_feed(state);
    match read {
        FootprintRead::Live => {
            // A live read that ends here can leave the forming bar without whole ticks, which whoever
            // reads them hears at once; a closing read that ends here drops the footprint the window held
            // provisionally for the bar the chart left, which it must hear too.
            let closing = live_counts && feed.closing_counts_live_read();
            let dropped = if live_counts {
                feed.abandon_counts_live_read()
            } else {
                feed.abandon_live_read()
            };
            if dropped {
                publish_forming_ticks(state, events, &mut feed, chart.as_ref(), closing);
            }
        }
        FootprintRead::Window => {
            if counts {
                feed.finish_counts_read();
            } else {
                feed.finish_read();
            }
            publish_window_read(state, events, &mut feed, chart.as_ref(), true);
        }
    }
    true
}

/// Forgets both reads of the chart the handle works on: another session or chart symbol computes
/// from here.
pub(crate) fn drop_footprint_feed(state: &BridgeState) {
    footprint_feed(state).clear();
}

/// Hands the bars the window read has taken whole so far to the chart footprint — and the whole set to
/// the observer once the read is over — whichever kind of page filled them.
fn publish_window_read(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    feed: &mut FootprintFeed,
    chart: Option<&FootprintChart>,
    finished: bool,
) {
    if finished {
        notify_observer(state, feed);
    }
    chart_footprint::publish_window(state, events, feed, chart);
}

/// Hands the forming bar's ticks to the observer and to the chart footprint, and the window again when
/// the bars it publishes changed with them: the bar the chart left landed whole, or it kept the
/// footprint its counted levels already had. Either kind of page can fill them.
fn publish_forming_ticks(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    feed: &mut FootprintFeed,
    chart: Option<&FootprintChart>,
    window_changed: bool,
) {
    notify_observer(state, feed);
    chart_footprint::publish_forming(state, events, feed, chart);
    if window_changed {
        chart_footprint::publish_window(state, events, feed, chart);
    }
}

/// Folds one answered page of the window read in, asks for the next, and hands the ticks on once the
/// window is covered, the budget is spent or a bar stopped the read inside itself. Each answered page
/// publishes the bars the read has taken whole so far, so the chart shows its newest bars as soon as
/// the first page lands; a read still going names no bar it has not reached as incomplete.
fn accept_window_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    snapshot: &TickHistorySnapshot,
) {
    let page_bound = page_bound(state);
    let symbol = snapshot.symbol.as_str();
    // Read out before the feed's lock, so the two are never held together.
    let chart = chart_footprint::footprint_chart(state);
    let mut feed = footprint_feed(state);
    let timing = feed.read_timing();
    let mt5_tick_volume = feed.candle_tick_volume(snapshot.from_ms, snapshot.to_ms);
    match feed.accept_page(answer(snapshot), page_bound) {
        PageOutcome::Next(page) => {
            log_window_page(symbol, &timing, snapshot, mt5_tick_volume);
            publish_window_read(state, events, &mut feed, chart.as_ref(), false);
            drop(feed);
            queue_footprint_page(state, CHART_FOOTPRINT_KEY, symbol, page, page_bound);
        }
        PageOutcome::Finished => {
            log_window_page(symbol, &timing, snapshot, mt5_tick_volume);
            log_finished_window(symbol, &timing, snapshot, feed.complete_bar_count());
            publish_window_read(state, events, &mut feed, chart.as_ref(), true);
        }
        PageOutcome::Idle => {}
    }
}

/// Folds one answered counted page of the window read in, asks for the next, and hands the ticks on
/// exactly as the raw pages do: every page publishes the bars the read has taken whole so far.
fn accept_counts_window_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    snapshot: &TickFootprintHistorySnapshot,
) {
    let page_bound = page_bound(state);
    let symbol = snapshot.symbol.as_str();
    // Read out before the feed's lock, so the two are never held together.
    let chart = chart_footprint::footprint_chart(state);
    let mut feed = footprint_feed(state);
    let timing = feed.read_timing();
    match feed.accept_counts_page(snapshot, page_bound) {
        CountsOutcome::Next(page) => {
            log_counts_page(symbol, &timing, snapshot);
            publish_window_read(state, events, &mut feed, chart.as_ref(), false);
            drop(feed);
            queue_counts_page(state, CHART_FOOTPRINT_KEY, symbol, page);
        }
        CountsOutcome::Finished => {
            log_counts_page(symbol, &timing, snapshot);
            publish_window_read(state, events, &mut feed, chart.as_ref(), true);
        }
        CountsOutcome::Idle => {}
    }
}

/// Logs one answered window page: the bars it covered, the ticks it brought, whether it held its whole
/// range, the milliseconds it took the EA to answer it, how many of its ticks report MT5's bid flag and
/// how many ticks MT5 counted in the bars the range covers, so the footprint's tick count can be
/// compared with MT5's Tick Volume.
fn log_window_page(
    symbol: &str,
    timing: &ReadTiming,
    snapshot: &TickHistorySnapshot,
    mt5_tick_volume: u64,
) {
    log_info(&format!(
        "footprint ticks {symbol} page {}..{} bars={} ticks={} complete={} waited_ms={} bid_changes={} mt5_tick_volume={}",
        snapshot.from_ms,
        snapshot.to_ms,
        timing.page_bars,
        snapshot.ticks.len(),
        snapshot.complete,
        elapsed_ms(timing.page_queued),
        bid_changes(&snapshot.ticks),
        mt5_tick_volume,
    ));
}

/// Logs one answered counted page: the range it counted, the records it read behind the counted
/// trades, whether it reached the range's end and the milliseconds it took the EA to answer it. `bars`
/// is the bars the page covers, so a page that counted a whole run of them says so.
fn log_counts_page(symbol: &str, timing: &ReadTiming, snapshot: &TickFootprintHistorySnapshot) {
    log_info(&format!(
        "footprint counts {symbol} page {}..{} bars={} ticks={} trades={} complete={} waited_ms={}",
        snapshot.from_ms,
        snapshot.to_ms,
        timing.page_bars,
        snapshot.loaded_ticks,
        snapshot.trade_ticks,
        snapshot.complete,
        elapsed_ms(timing.page_queued),
    ));
}

/// How many of `ticks` report MT5's bid flag (flag `2`, the bid changed).
fn bid_changes(ticks: &[MarketTick]) -> usize {
    ticks
        .iter()
        .filter(|tick| tick.flags & TICK_FLAG_BID != 0)
        .count()
}

/// Logs the finished window read: the bars it took whole, the ticks it read and the milliseconds it
/// took from the page that started it.
fn log_finished_window(
    symbol: &str,
    timing: &ReadTiming,
    snapshot: &TickHistorySnapshot,
    bars: usize,
) {
    log_info(&format!(
        "footprint ticks {symbol} read finished bars={bars} ticks={} pages={} elapsed_ms={}",
        timing.ticks + snapshot.ticks.len(),
        timing.pages + 1,
        elapsed_ms(timing.started),
    ));
}

/// The milliseconds since `then`, and `0` when the feed timed nothing.
fn elapsed_ms(then: Option<Instant>) -> u64 {
    then.map_or(0, |then| {
        u64::try_from(then.elapsed().as_millis()).unwrap_or(u64::MAX)
    })
}

/// Folds one answered page of the forming bar's live read in; a whole re-read replaces the forming
/// bar's ticks, which the chart footprint then publishes. A bar the chart left behind lands complete
/// here, so the window is published again when the count of complete bars grew.
fn accept_live_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    snapshot: &TickHistorySnapshot,
) {
    let page_bound = page_bound(state);
    let symbol = snapshot.symbol.as_str();
    let chart = chart_footprint::footprint_chart(state);
    let mut feed = footprint_feed(state);
    let complete_before = feed.complete_bar_count();
    match feed.accept_live_page(answer(snapshot), page_bound) {
        PageOutcome::Next(page) => {
            drop(feed);
            queue_footprint_page(state, CHART_FOOTPRINT_LIVE_KEY, symbol, page, page_bound);
        }
        PageOutcome::Finished => {
            let landed = feed.complete_bar_count() > complete_before;
            publish_forming_ticks(state, events, &mut feed, chart.as_ref(), landed);
            // The feed guard has to be released before the live reads are retained, or the
            // retention would wait on the very feed it trims.
            drop(feed);
            super::retain_live_reads(state);
        }
        PageOutcome::Idle => {}
    }
}

/// Folds one answered counted page of the forming bar's read in, exactly as the raw live pages do: a
/// closing read that lands hands the window its finished bar and starts the following forming bar's
/// first page, which is queued at once under the live key.
fn accept_counts_live_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    snapshot: &TickFootprintHistorySnapshot,
) {
    let symbol = snapshot.symbol.as_str();
    let chart = chart_footprint::footprint_chart(state);
    let mut feed = footprint_feed(state);
    let closing = feed.closing_counts_live_read();
    let complete_before = feed.complete_bar_count();
    match feed.accept_counts_live_page(snapshot) {
        CountsOutcome::Next(page) => {
            // A closing read leaves no complete read to count: it replaced the footprint the window
            // held provisionally, so the window hears its finished bar from the page it started.
            if closing && !feed.closing_counts_live_read() {
                publish_forming_ticks(state, events, &mut feed, chart.as_ref(), true);
            }
            drop(feed);
            queue_counts_page(state, CHART_FOOTPRINT_LIVE_KEY, symbol, page);
        }
        CountsOutcome::Finished => {
            let landed = closing || feed.complete_bar_count() > complete_before;
            publish_forming_ticks(state, events, &mut feed, chart.as_ref(), landed);
        }
        CountsOutcome::Idle => {}
    }
}

/// The answered page as the read folds it in.
fn answer(snapshot: &TickHistorySnapshot) -> PageAnswer<'_> {
    PageAnswer {
        ticks: &snapshot.ticks,
        complete: snapshot.complete,
    }
}

/// Hands every tick read whole so far to the observer another build installed, if any, while `state`
/// is the active chart: the observer hears the active chart only. This build publishes the chart
/// footprint itself, so without an observer nothing else consumes them.
fn notify_observer(state: &BridgeState, feed: &FootprintFeed) {
    if !state.is_active_chart() {
        return;
    }
    if let Some(observer) = state.footprint_observer.get() {
        observer.ticks_changed(&feed.complete_ticks());
    }
}

/// The feed of the chart symbol's ticks: the single place naming the poisoned-mutex expectation.
fn footprint_feed(state: &BridgeState) -> MutexGuard<'_, FootprintFeed> {
    state
        .footprint_feed
        .lock()
        .expect("footprint feed mutex poisoned")
}

/// Queues one page of a reserved read on the indicator ticks route, on the chart the handle works
/// on: every open chart owns its feed and the page queues on its own slots.
fn queue_footprint_page(
    state: &BridgeState,
    key: &str,
    symbol: &str,
    page: TickPage,
    page_bound: u32,
) {
    queue_tick_page(
        state,
        key,
        symbol.to_owned(),
        page.from_ms..page.to_ms,
        page.max_ticks,
        page_bound,
        format!("footprint ticks {symbol}"),
    );
}

/// Queues one counted page of a reserved read on the indicator ticks route, on the chart the handle
/// works on: every open chart owns its feed and the page queues on its own slots.
fn queue_counts_page(state: &BridgeState, key: &str, symbol: &str, page: CountsPage) {
    let page_bound = page_bound(state);
    let request = IndicatorTicksRequest::build_footprint_counts(
        key.to_owned(),
        page.request(symbol, page_bound),
        page_bound,
    );
    match request {
        Ok(request) => queue_indicator_ticks(state, request),
        Err(error) => log_warn(&format!(
            "footprint counts {symbol} bars={} {}..{} were not asked for: {error}",
            page.bars.len(),
            page.from_ms,
            page.to_ms(),
        )),
    }
}

/// The chart's forming bar, the bar before it and the symbol they belong to, as the stored window
/// holds them, read as far as [`quote_read_end_ms`] reaches.
fn chart_forming_bars(state: &BridgeState, quote_time_ms: i64) -> Option<(String, FormingBars)> {
    let read_end_ms = quote_read_end_ms(state, quote_time_ms);
    let market = state.market.lock().expect("market mutex poisoned");
    let symbol = market.symbol.clone()?;
    let forming = forming_bars(&market.candles, read_end_ms)?;
    Some((symbol, forming))
}

/// How far past the newest bar a read reaches: the broker's own clock, so the ticks of the bar in
/// progress are covered before its end comes. Zero while no heartbeat has reported one, and the newest
/// bar's own span then ends the read.
fn read_end_ms(state: &BridgeState) -> i64 {
    let status = state.status.lock().expect("bridge status mutex poisoned");
    status
        .market_session
        .as_ref()
        .map_or(0, |session| session.server_time_ms)
}

/// The instant a read of the feed's tick history ends for the quote at `quote_time_ms`: the broker's
/// own clock, or past the quote's own millisecond when that is later, so a read covers the quote that
/// just arrived even while the heartbeat's clock still lags behind it. A bar that opened on such a
/// quote reads the trades that opened it instead of its opening millisecond alone.
///
/// While the EA streams the chart symbol's ticks past that instant, the read ends where the stream's
/// coverage does: the stream holds every tick before its end, so the live windows end there and the
/// host answers them from the buffer instead of asking the EA for them.
pub(crate) fn quote_read_end_ms(state: &BridgeState, quote_time_ms: i64) -> i64 {
    match streamed_end_past_quote(state, quote_time_ms) {
        Some(end_ms) => end_ms,
        None => read_end_ms(state).max(quote_time_ms.saturating_add(1)),
    }
}

/// The end of the streamed ticks the EA pushed for the chart symbol, while that coverage reaches past
/// the quote at `quote_time_ms`.
fn streamed_end_past_quote(state: &BridgeState, quote_time_ms: i64) -> Option<i64> {
    let symbol = market_symbol(state)?;
    let end_ms = state
        .live_ticks
        .lock()
        .expect("live ticks mutex poisoned")
        .covered_end(&symbol)?;
    (end_ms > quote_time_ms).then_some(end_ms)
}

/// The symbol the chart the handle works on shows: the live reads follow no other.
fn market_symbol(state: &BridgeState) -> Option<String> {
    state
        .market
        .lock()
        .expect("market mutex poisoned")
        .symbol
        .clone()
}

/// The largest tick page the connected EA accepts.
fn page_bound(state: &BridgeState) -> u32 {
    state
        .transfer_limits
        .lock()
        .expect("transfer limits mutex poisoned")
        .max_ticks_per_page
}
