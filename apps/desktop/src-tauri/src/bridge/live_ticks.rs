//! The chart symbol's live tick stream: the ticks the EA pushes as `tick_stream`
//! frames, held as one contiguous covered span so a live tick read can be
//! answered from this buffer instead of asking MT5's single tick-request slot.
//!
//! The buffer claims nothing it does not hold: coverage is exactly the span the
//! chained frames certified, and trimming moves its start with the ticks it
//! drops. The oldest instant any live reader may still ask for bounds the buffer
//! from below, so no reader's range is trimmed away while it is reading, and a
//! buffer no live reader follows keeps no tick at all.
//!
//! A frame may start at the newest millisecond already streamed and repeat that
//! millisecond whole, because MT5 can still deliver more ticks of it later. A
//! frame starting inside the covered span replaces the held ticks its range
//! covers; the ticks past its end stay.

use std::collections::VecDeque;
use std::ops::Range;

use super::{chart_tick_live_edge, footprint_live_edge, profile_live_edge, BridgeState};
use trading_core::protocol::{MarketTick, TickHistoryRequest, TickHistorySnapshot, TickStream};

/// Request id of an answer served from the stream, so a caller can tell a
/// streamed read from a page the EA answered.
pub(crate) const STREAMED_ANSWER_ID: &str = "host-tick-stream";

/// The room the buffer may hold before a trim that left it mostly empty gives the rest back: a
/// burst of a few thousand ticks is no reason to hold its room for the stream's whole life.
const TICK_BUFFER_SHRINK_THRESHOLD: usize = 4_096;

/// The spare room the buffer may hold over the ticks a trim left, as a multiple: past it the trim
/// shrinks, so a buffer the burst left holding a handful of ticks gives the burst's room back.
const TICK_BUFFER_SPARE_FACTOR: usize = 4;

/// The ticks a shrunk buffer keeps room for at least, so a stream trimmed to no tick does not
/// allocate again on its next frame.
const TICK_BUFFER_KEEP_CAPACITY: usize = 1_024;

/// Hard ceiling on streamed ticks held in memory: matches one chart-read page so a pinned
/// retention bound can never grow the live stream without limit.
pub(crate) const MAX_STREAM_TICKS: usize = 50_000;

/// The ticks the EA streamed for one symbol, ordered oldest first. Every tick of
/// `symbol` in `[covered_from_ms, covered_to_ms)` is held, and none is held
/// outside the span the live readers still need.
#[derive(Debug, Default)]
pub(crate) struct LiveTickStream {
    symbol: Option<String>,
    tick_size: String,
    covered_from_ms: i64,
    covered_to_ms: i64,
    /// The streamed ticks, ordered oldest first, held from the front: a trim drops the ticks no
    /// reader needs any more without moving the ones it keeps, and gives the room they took back
    /// once the burst that took it is gone.
    ticks: VecDeque<MarketTick>,
    /// The oldest instant any live reader may still ask for; `None` while no
    /// reader is live.
    retain_from_ms: Option<i64>,
}

impl LiveTickStream {
    /// Takes the next streamed frame. A continuing frame replaces the held ticks
    /// inside `[frame.from_ms, frame.to_ms)` with the frame's own — a frame may
    /// start at the newest millisecond already streamed and repeat that
    /// millisecond whole, because MT5 can still deliver more ticks of it later —
    /// and extends coverage to the later of the two ends, so the ticks past the
    /// frame's end stay. A frame that does not continue the span — another
    /// symbol, nothing held yet, or a gap before or after it — restarts coverage
    /// at that frame; the retention bound stays, so a reader asking from before
    /// the new span still finds its range uncovered.
    pub(crate) fn extend(&mut self, frame: &TickStream) {
        self.tick_size.clone_from(&frame.tick_size);
        if self.continues(frame) {
            self.replace_covered_ticks(frame);
            self.covered_to_ms = self.covered_to_ms.max(frame.to_ms);
        } else {
            self.cover(frame);
        }
        self.trim();
    }

    /// Replaces the held ticks inside `[frame.from_ms, frame.to_ms)` with the
    /// frame's ticks, leaving the ticks past its end in place.
    fn replace_covered_ticks(&mut self, frame: &TickStream) {
        let replaced_from = self
            .ticks
            .partition_point(|tick| tick.time_ms < frame.from_ms);
        let replaced_to = self
            .ticks
            .partition_point(|tick| tick.time_ms < frame.to_ms);
        if replaced_to == self.ticks.len() {
            self.ticks.truncate(replaced_from);
            self.ticks.extend(frame.ticks.iter().cloned());
            return;
        }
        let tail = self.ticks.split_off(replaced_to);
        self.ticks.truncate(replaced_from);
        self.ticks.extend(frame.ticks.iter().cloned());
        self.ticks.extend(tail);
    }

    /// The end of the span the stream covers, while it holds `symbol`.
    pub(crate) fn covered_end(&self, symbol: &str) -> Option<i64> {
        (self.symbol.as_deref() == Some(symbol)).then_some(self.covered_to_ms)
    }

    /// Bounds the buffer from below: no tick before `oldest_needed_ms`, the
    /// oldest instant any live reader may still ask for, is kept; `None` while
    /// no reader is live, so a frame keeps no tick.
    pub(crate) fn retain_from(&mut self, oldest_needed_ms: Option<i64>) {
        self.retain_from_ms = oldest_needed_ms;
        self.trim();
    }

    /// Forgets the stream, the retention bound included: a new session or chart
    /// symbol keeps nothing of the previous one.
    pub(crate) fn reset(&mut self) {
        *self = Self::default();
    }

    /// The ticks `request` covers, as the place they stand in the buffer, when the covered span
    /// holds the whole range and no more ticks than one page may.
    fn covered_range(&self, request: &TickHistoryRequest) -> Option<Range<usize>> {
        if request.validate().is_err()
            || self.symbol.as_deref() != Some(request.symbol.as_str())
            || self.covered_from_ms > request.from_ms
            || self.covered_to_ms < request.to_ms
        {
            return None;
        }
        let range = self.ticks_range(request.from_ms, request.to_ms);
        u32::try_from(range.len())
            .is_ok_and(|count| count <= request.max_ticks)
            .then_some(range)
    }

    /// Whether the stream can answer `request` from its buffer, so the read
    /// never reaches the EA.
    pub(crate) fn covers(&self, request: &TickHistoryRequest) -> bool {
        self.covered_range(request).is_some()
    }

    /// The stream's ticks for `request` when the covered span holds the whole
    /// range and no more ticks than one page may: the answer is then complete,
    /// and the read never reaches the EA.
    pub(crate) fn answer(&self, request: &TickHistoryRequest) -> Option<TickHistorySnapshot> {
        let range = self.covered_range(request)?;
        Some(TickHistorySnapshot {
            request_id: STREAMED_ANSWER_ID.to_owned(),
            symbol: request.symbol.clone(),
            from_ms: request.from_ms,
            to_ms: request.to_ms,
            tick_size: self.tick_size.clone(),
            complete: true,
            synchronized: false,
            // Only the ticks the request covers are copied out of the buffer, which the ring this
            // holds them in keeps in two runs rather than one slice.
            ticks: self.ticks.range(range).cloned().collect(),
        })
    }

    /// Whether `frame` carries on from the span the stream covers: the same
    /// symbol and a start inside the covered range, so a frame repeating the
    /// newest millisecond already streamed continues it as a frame starting
    /// exactly at its end does.
    fn continues(&self, frame: &TickStream) -> bool {
        self.symbol.as_deref() == Some(frame.symbol.as_str())
            && (self.covered_from_ms..=self.covered_to_ms).contains(&frame.from_ms)
    }

    /// Restarts coverage at `frame`, replacing the symbol, the span and the ticks.
    fn cover(&mut self, frame: &TickStream) {
        self.symbol = Some(frame.symbol.clone());
        self.covered_from_ms = frame.from_ms;
        self.covered_to_ms = frame.to_ms;
        self.ticks = frame.ticks.iter().cloned().collect();
    }

    /// The place the ticks inside `[from_ms, to_ms)` stand at; the stream is ordered, so they are
    /// one contiguous run.
    fn ticks_range(&self, from_ms: i64, to_ms: i64) -> Range<usize> {
        let oldest = self.ticks.partition_point(|tick| tick.time_ms < from_ms);
        let end = self.ticks.partition_point(|tick| tick.time_ms < to_ms);
        oldest..end
    }

    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.ticks.len()
    }

    #[cfg(test)]
    pub(crate) fn capacity(&self) -> usize {
        self.ticks.capacity()
    }

    /// Drops the ticks no reader can still ask for: from the retention bound on,
    /// or from the end of the coverage while no reader is live. Coverage starts
    /// where the kept ticks do, so the span never outruns the buffer.
    fn trim(&mut self) {
        // Frames are validated and chained before they extend the stream, so the
        // coverage is always ordered.
        let keep_from = self
            .retain_from_ms
            .unwrap_or(self.covered_to_ms)
            .clamp(self.covered_from_ms, self.covered_to_ms);
        let dropped = self.ticks.partition_point(|tick| tick.time_ms < keep_from);
        self.ticks.drain(..dropped);
        self.covered_from_ms = keep_from;
        // A pinned retention bound keeps every tick the pages asked for, so the stream caps itself
        // at one page's worth and never splits a millisecond to get there.
        if self.ticks.len() > MAX_STREAM_TICKS {
            let excess = self.ticks.len() - MAX_STREAM_TICKS;
            let cut_ms = self.ticks[excess - 1]
                .time_ms
                .saturating_add(1)
                .min(self.covered_to_ms);
            let cut = self.ticks.partition_point(|tick| tick.time_ms < cut_ms);
            self.ticks.drain(..cut);
            self.covered_from_ms = self.covered_from_ms.max(cut_ms);
        }
        // A burst that took a page's worth of room and was then trimmed away is no reason to hold
        // that room for the life of the stream, and a capped stream gives back the room it no
        // longer needs.
        let spare_room = self.ticks.capacity() > TICK_BUFFER_SHRINK_THRESHOLD
            && self.ticks.capacity() > self.ticks.len().saturating_mul(TICK_BUFFER_SPARE_FACTOR);
        let over_ceiling = self.ticks.capacity() > MAX_STREAM_TICKS.saturating_mul(2);
        if spare_room || over_ceiling {
            self.ticks
                .shrink_to(self.ticks.len().max(TICK_BUFFER_KEEP_CAPACITY));
        }
    }
}

/// Keeps every tick a live reader may still ask for: the oldest instant the chart's tick tail, the
/// chart footprint and the open price profile ask from bounds the buffer from below, and a reader
/// that let go of the feed leaves nothing pinned. One reader's slot at a time, so no reader is ever
/// locked together with the stream.
pub(crate) fn retain_live_reads(state: &BridgeState) {
    let oldest_needed_ms = [
        chart_tick_live_edge(state),
        footprint_live_edge(state),
        profile_live_edge(state),
    ]
    .into_iter()
    .flatten()
    .min();
    state
        .live_ticks
        .lock()
        .expect("live ticks mutex poisoned")
        .retain_from(oldest_needed_ms);
}

#[cfg(test)]
mod tests {
    use super::super::{
        drop_live_profile, start_live_profile, FootprintObserver, LiveSeed, LiveTarget,
        ProfileSettings, TickProfileRequest,
    };
    use super::*;
    use crate::bridge::profile_live::replace_live_window;
    use crate::footprint_feed::{footprint_window, forming_bars};
    use std::collections::BTreeMap;
    use std::sync::Arc;
    use std::time::Instant;
    use trading_core::footprint::FootprintTick;
    use trading_core::protocol::{MarketCandle, PriceBasis};

    const SYMBOL: &str = "NAS100";
    /// The page bound these tests read with: wider than any bar of theirs.
    const PAGE_BOUND: u32 = 262_144;
    /// The first instant of the ticks these tests stream.
    const STREAM_FROM_MS: i64 = 100;
    /// The end of the ticks these tests stream.
    const STREAM_TO_MS: i64 = 1_000;
    /// The open of the bar the chart shows.
    const BAR_OPEN_MS: i64 = 100;
    /// The edge of the open price profile: later than the bar the footprint follows.
    const PROFILE_EDGE_MS: i64 = 500;
    /// Where the profile's own window starts, before its edge.
    const PROFILE_FROM_MS: i64 = 400;
    /// The end the profile follows its range to, past its edge.
    const PROFILE_LIVE_UNTIL_MS: i64 = 5_000;
    /// The key the open price profile's live window is kept under.
    const PROFILE_WINDOW_KEY: &str = "rust-ticks-profile";

    /// One tick of `SYMBOL` at `time_ms`.
    fn tick(time_ms: i64) -> MarketTick {
        MarketTick {
            time_ms,
            bid: "25001.75".to_owned(),
            ask: "25002.25".to_owned(),
            last: "25002.00".to_owned(),
            volume: 1,
            volume_real: "1".to_owned(),
            flags: 0,
        }
    }

    /// A frame of `symbol` over `[from_ms, to_ms)` with a tick at each of
    /// `tick_times_ms`.
    fn frame(symbol: &str, from_ms: i64, to_ms: i64, tick_times_ms: &[i64]) -> TickStream {
        TickStream {
            symbol: symbol.to_owned(),
            from_ms,
            to_ms,
            tick_size: "0.1".to_owned(),
            ticks: tick_times_ms.iter().copied().map(tick).collect(),
        }
    }

    /// A live tick read of `symbol` over `[from_ms, to_ms)`.
    fn request(symbol: &str, from_ms: i64, to_ms: i64, max_ticks: u32) -> TickHistoryRequest {
        TickHistoryRequest {
            symbol: symbol.to_owned(),
            from_ms,
            to_ms,
            max_ticks,
        }
    }

    /// The timestamps a snapshot holds, in order.
    fn times(snapshot: &TickHistorySnapshot) -> Vec<i64> {
        snapshot.ticks.iter().map(|tick| tick.time_ms).collect()
    }

    /// The bar the chart shows, opening at [`BAR_OPEN_MS`].
    fn bar() -> MarketCandle {
        MarketCandle {
            time_ms: BAR_OPEN_MS,
            open: "25001.75".to_owned(),
            high: "25001.75".to_owned(),
            low: "25001.75".to_owned(),
            close: "25001.75".to_owned(),
            tick_volume: 1,
            spread: 0,
            real_volume: 0,
        }
    }

    /// An observer that keeps the chart's ticks coming, so the chart footprint's
    /// live reads count as live readers of the stream.
    struct TickObserver;

    impl FootprintObserver for TickObserver {
        fn needs_ticks(&self) -> bool {
            true
        }

        fn ticks_changed(&self, _ticks: &BTreeMap<i64, Vec<FootprintTick>>) {}
    }

    /// A bridge whose footprint feed follows the forming bar, with an observer keeping the ticks
    /// coming.
    fn footprint_state() -> BridgeState {
        let state = BridgeState::with_symbol_cache_path(None);
        assert!(
            state.footprint_observer.set(Arc::new(TickObserver)).is_ok(),
            "no observer stands yet"
        );
        let window = [bar()];
        let mut feed = state
            .footprint_feed
            .lock()
            .expect("footprint feed mutex poisoned");
        let forming = forming_bars(&window, BAR_OPEN_MS + 1).expect("the bar is forming");
        feed.start(
            footprint_window(&window, BAR_OPEN_MS + 1),
            PriceBasis::Bid,
            PAGE_BOUND,
        );
        feed.follow_forming_bar(forming, Instant::now(), PAGE_BOUND);
        drop(feed);
        state
    }

    /// The open price profile of [`footprint_state`], its edge at [`PROFILE_EDGE_MS`].
    fn start_profile(state: &BridgeState) {
        let profile = TickProfileRequest {
            wire: request(SYMBOL, PROFILE_FROM_MS, PROFILE_EDGE_MS, 500),
            settings: ProfileSettings::default(),
        };
        replace_live_window(
            state,
            PROFILE_WINDOW_KEY,
            Some(LiveTarget {
                key: PROFILE_WINDOW_KEY.to_owned(),
                request: profile.clone(),
                live_until_ms: PROFILE_LIVE_UNTIL_MS,
            }),
        );
        let seed = TickHistorySnapshot {
            request_id: "rust-ticks-seed".to_owned(),
            symbol: SYMBOL.to_owned(),
            from_ms: PROFILE_FROM_MS,
            to_ms: PROFILE_EDGE_MS,
            tick_size: "0.1".to_owned(),
            complete: true,
            synchronized: false,
            ticks: vec![tick(PROFILE_FROM_MS)],
        };
        start_live_profile(state, &profile, LiveSeed::from_snapshot(&seed));
    }

    #[test]
    fn chained_frames_extend_the_coverage() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(100));
        stream.extend(&frame(SYMBOL, 100, 200, &[100, 150]));
        stream.extend(&frame(SYMBOL, 200, 300, &[200, 250]));

        assert_eq!(stream.covered_end(SYMBOL), Some(300));
        assert_eq!(
            stream.covered_end("EURUSD"),
            None,
            "another symbol is not covered"
        );
        let read = request(SYMBOL, 100, 300, 10);
        let answer = stream.answer(&read).expect("the whole range is streamed");
        assert_eq!(answer.validate(&read), Ok(()));
        assert_eq!(answer.request_id, STREAMED_ANSWER_ID);
        assert!(answer.complete);
        assert_eq!(times(&answer), [100, 150, 200, 250]);
    }

    #[test]
    fn a_frame_repeating_the_newest_millisecond_holds_each_tick_once_and_in_order() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(100));
        stream.extend(&frame(SYMBOL, 100, 200, &[100, 150, 180]));
        stream.extend(&frame(SYMBOL, 180, 300, &[180, 190, 280]));

        assert_eq!(stream.covered_end(SYMBOL), Some(300));
        let answer = stream
            .answer(&request(SYMBOL, 100, 300, 10))
            .expect("the repeated millisecond continues the span");
        assert_eq!(
            times(&answer),
            [100, 150, 180, 190, 280],
            "each tick is held once and in order"
        );
    }

    #[test]
    fn a_continuing_frame_ending_before_the_coverage_keeps_the_ticks_past_it() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(100));
        stream.extend(&frame(SYMBOL, 100, 300, &[100, 150, 200, 250]));
        stream.extend(&frame(SYMBOL, 150, 200, &[150, 160]));

        assert_eq!(stream.covered_end(SYMBOL), Some(300));
        let answer = stream
            .answer(&request(SYMBOL, 100, 300, 10))
            .expect("the ticks past the frame's end stayed covered");
        assert_eq!(times(&answer), [100, 150, 160, 200, 250]);
    }

    #[test]
    fn a_frame_starting_exactly_at_the_coverage_end_chains_the_span() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(100));
        stream.extend(&frame(SYMBOL, 100, 200, &[100, 150]));
        stream.extend(&frame(SYMBOL, 200, 300, &[250]));

        let answer = stream
            .answer(&request(SYMBOL, 100, 300, 10))
            .expect("the frame from the coverage end on chained instead of restarting it");
        assert_eq!(times(&answer), [100, 150, 250]);
    }

    #[test]
    fn a_frame_starting_before_the_coverage_restarts_it() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(90));
        stream.extend(&frame(SYMBOL, 100, 200, &[100, 150]));
        stream.extend(&frame(SYMBOL, 90, 300, &[120, 250]));

        let restarted = stream
            .answer(&request(SYMBOL, 90, 300, 10))
            .expect("coverage restarted at the earlier frame");
        assert_eq!(times(&restarted), [120, 250]);
    }

    #[test]
    fn a_gap_restarts_the_coverage_at_the_frame_that_follows_it() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(100));
        stream.extend(&frame(SYMBOL, 100, 200, &[100, 150]));
        stream.extend(&frame(SYMBOL, 220, 300, &[230]));

        assert_eq!(stream.covered_end(SYMBOL), Some(300));
        assert!(
            stream.answer(&request(SYMBOL, 100, 300, 10)).is_none(),
            "the ticks of the dropped span are gone with the gap"
        );
        let restarted = stream
            .answer(&request(SYMBOL, 220, 300, 10))
            .expect("the new frame is covered");
        assert_eq!(times(&restarted), [230]);
    }

    #[test]
    fn another_symbol_restarts_the_coverage() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(0));
        stream.extend(&frame(SYMBOL, 100, 200, &[100, 150]));
        stream.extend(&frame("EURUSD", 200, 300, &[250]));

        assert_eq!(stream.covered_end(SYMBOL), None);
        assert_eq!(stream.covered_end("EURUSD"), Some(300));
        assert!(
            stream.answer(&request(SYMBOL, 100, 200, 10)).is_none(),
            "the previous symbol's ticks went with its coverage"
        );
        let answer = stream
            .answer(&request("EURUSD", 200, 300, 10))
            .expect("the new symbol's frame is covered");
        assert_eq!(times(&answer), [250]);
    }

    #[test]
    fn an_answer_needs_the_covered_span_to_hold_the_whole_range() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(100));
        stream.extend(&frame(SYMBOL, 100, 300, &[100, 150, 200, 250]));

        let inside = stream.answer(&request(SYMBOL, 120, 250, 10));
        assert_eq!(
            inside.as_ref().map(times),
            Some(vec![150, 200]),
            "only the ticks of the asked range are answered"
        );
        assert!(
            stream.answer(&request(SYMBOL, 50, 250, 10)).is_none(),
            "the range starts before the covered span"
        );
        assert!(
            stream.answer(&request(SYMBOL, 150, 400, 10)).is_none(),
            "the range ends after the covered span"
        );
        assert!(
            stream.answer(&request(SYMBOL, 100, 300, 3)).is_none(),
            "the range holds more ticks than one page may"
        );
    }

    #[test]
    fn a_frame_no_reader_retains_keeps_no_ticks_and_starts_its_coverage_at_its_end() {
        let mut stream = LiveTickStream::default();
        stream.extend(&frame(SYMBOL, 100, 200, &[100, 150]));

        assert_eq!(stream.covered_end(SYMBOL), Some(200));
        assert!(
            stream.answer(&request(SYMBOL, 100, 200, 10)).is_none(),
            "no reader retained anything, so the stream kept no tick"
        );
    }

    #[test]
    fn a_retention_bound_keeps_the_ticks_from_it_on() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(150));
        stream.extend(&frame(SYMBOL, 100, 200, &[100, 150, 170]));

        let kept = stream
            .answer(&request(SYMBOL, 150, 200, 10))
            .expect("the bound kept the ticks from it on");
        assert_eq!(times(&kept), [150, 170]);
        assert!(
            stream.answer(&request(SYMBOL, 100, 200, 10)).is_none(),
            "coverage starts at the bound"
        );
    }

    #[test]
    fn a_retention_bound_before_the_coverage_keeps_every_tick() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(50));
        stream.extend(&frame(SYMBOL, 100, 200, &[100, 150, 199]));

        let kept = stream
            .answer(&request(SYMBOL, 100, 200, 10))
            .expect("coverage starts at the frame, not at the older bound");
        assert_eq!(times(&kept), [100, 150, 199]);
    }

    #[test]
    fn releasing_a_reader_trims_the_ticks_no_reader_needs() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(100));
        stream.extend(&frame(SYMBOL, 100, 200, &[100, 150, 199]));
        stream.retain_from(Some(150));

        assert!(
            stream.answer(&request(SYMBOL, 100, 200, 10)).is_none(),
            "the ticks before the later bound were dropped"
        );
        let kept = stream
            .answer(&request(SYMBOL, 150, 200, 10))
            .expect("the bound kept the ticks from it on");
        assert_eq!(times(&kept), [150, 199]);
    }

    #[test]
    fn reset_forgets_the_coverage_the_retention_bound_and_the_ticks() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(100));
        stream.extend(&frame(SYMBOL, 100, 200, &[100, 150]));
        stream.reset();

        assert_eq!(
            stream.covered_end(SYMBOL),
            None,
            "the stream holds no symbol"
        );
        stream.extend(&frame(SYMBOL, 100, 200, &[100, 150]));
        assert!(
            stream.answer(&request(SYMBOL, 100, 200, 10)).is_none(),
            "the retention bound went with the reset, so nothing retained the ticks"
        );
    }

    #[test]
    fn retain_live_reads_keeps_the_ticks_from_the_oldest_reader_edge_and_none_without_a_reader() {
        let state = footprint_state();
        start_profile(&state);

        retain_live_reads(&state);
        state
            .live_ticks
            .lock()
            .expect("live ticks mutex poisoned")
            .extend(&frame(
                SYMBOL,
                STREAM_FROM_MS,
                STREAM_TO_MS,
                &[STREAM_FROM_MS, PROFILE_EDGE_MS - 1],
            ));

        let kept = state.live_ticks.lock().expect("live ticks mutex poisoned");
        assert!(
            kept.answer(&request(SYMBOL, STREAM_FROM_MS, STREAM_TO_MS, 10))
                .is_some(),
            "the footprint's forming bar opened first, so its edge bounds the buffer"
        );
        drop(kept);

        // Both readers let go of the feed: no reader is live, so the buffer keeps nothing.
        state
            .footprint_feed
            .lock()
            .expect("footprint feed mutex poisoned")
            .clear();
        drop_live_profile(&state);
        retain_live_reads(&state);

        assert!(
            state
                .live_ticks
                .lock()
                .expect("live ticks mutex poisoned")
                .answer(&request(SYMBOL, STREAM_FROM_MS, STREAM_TO_MS, 10))
                .is_none(),
            "no reader is live, so every tick was dropped"
        );
    }

    #[test]
    fn retain_live_reads_keeps_the_ticks_the_live_profile_alone_asks_for() {
        let state = BridgeState::with_symbol_cache_path(None);
        start_profile(&state);

        retain_live_reads(&state);
        state
            .live_ticks
            .lock()
            .expect("live ticks mutex poisoned")
            .extend(&frame(
                SYMBOL,
                PROFILE_EDGE_MS,
                STREAM_TO_MS,
                &[PROFILE_EDGE_MS, STREAM_TO_MS - 1],
            ));

        let kept = state
            .live_ticks
            .lock()
            .expect("live ticks mutex poisoned")
            .answer(&request(SYMBOL, PROFILE_EDGE_MS, STREAM_TO_MS, 10))
            .expect("the live profile's edge bounds the buffer");
        assert_eq!(times(&kept), [PROFILE_EDGE_MS, STREAM_TO_MS - 1]);
    }

    #[test]
    fn an_answer_holds_as_many_ticks_as_the_request_allows_and_no_more() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(0));
        stream.extend(&frame(SYMBOL, 100, 300, &[150, 200]));
        let answered = stream.answer(&request(SYMBOL, 100, 300, 2));
        assert_eq!(answered.map(|page| times(&page)), Some(vec![150, 200]));
        assert!(stream.answer(&request(SYMBOL, 100, 300, 1)).is_none());
        assert!(
            stream.answer(&request(SYMBOL, 250, 300, 0)).is_none(),
            "a request of no ticks is invalid"
        );
    }

    #[test]
    fn covers_agrees_with_answer_on_every_request() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(100));
        stream.extend(&frame(SYMBOL, 100, 300, &[100, 150, 200, 250]));

        let cases = [
            ("covered", request(SYMBOL, 100, 300, 10), true),
            ("before the span", request(SYMBOL, 50, 300, 10), false),
            ("after the span", request(SYMBOL, 100, 400, 10), false),
            ("wrong symbol", request("EURUSD", 100, 300, 10), false),
            ("invalid", request(SYMBOL, 100, 300, 0), false),
            ("over the page bound", request(SYMBOL, 100, 300, 3), false),
        ];
        for (label, case, expected) in &cases {
            assert_eq!(
                stream.covers(case),
                *expected,
                "covers must report the {label} request as covered only when it is"
            );
            assert_eq!(
                stream.covers(case),
                stream.answer(case).is_some(),
                "covers must agree with answer for the {label} request"
            );
        }
    }

    /// The milliseconds one burst of the trim case streams: enough ticks that the room they take is
    /// worth giving back once the retention bound drops them.
    const BURST_SPAN_MS: i64 = 8_000;

    #[test]
    fn a_pinned_retention_bound_caps_the_stream_without_splitting_a_millisecond() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(1_000));
        let total_ticks = MAX_STREAM_TICKS + 2_000;
        let span_ms = i64::try_from(total_ticks / 4).expect("the tick count fits a span of ms");
        let end_ms = 1_000 + span_ms;
        let mut chunk_from = 1_000;
        while chunk_from < end_ms {
            let chunk_to = (chunk_from + 1_000).min(end_ms);
            let mut tick_times = Vec::new();
            for ms in chunk_from..chunk_to {
                for _ in 0..4 {
                    tick_times.push(ms);
                }
            }
            stream.extend(&frame(SYMBOL, chunk_from, chunk_to, &tick_times));
            chunk_from = chunk_to;
        }
        assert!(stream.len() <= MAX_STREAM_TICKS);
        assert!(stream.capacity() <= MAX_STREAM_TICKS * 2);
        assert_eq!(stream.covered_end(SYMBOL), Some(end_ms));
        assert!(stream
            .answer(&request(SYMBOL, 1_000, end_ms, PAGE_BOUND))
            .is_none());
        let snapshot = stream
            .answer(&request(SYMBOL, stream.covered_from_ms, end_ms, PAGE_BOUND))
            .expect("the capped stream still answers its own coverage");
        let mut expected = Vec::new();
        for ms in stream.covered_from_ms..end_ms {
            for _ in 0..4 {
                expected.push(ms);
            }
        }
        assert_eq!(times(&snapshot), expected);
    }

    #[test]
    fn trimming_a_burst_gives_its_room_back_and_keeps_the_coverage_exact() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(STREAM_FROM_MS));
        let burst_to_ms = STREAM_FROM_MS + BURST_SPAN_MS;
        let burst_times: Vec<i64> = (0..BURST_SPAN_MS)
            .map(|offset| STREAM_FROM_MS + offset)
            .collect();
        stream.extend(&frame(SYMBOL, STREAM_FROM_MS, burst_to_ms, &burst_times));

        let burst = stream
            .answer(&request(SYMBOL, STREAM_FROM_MS, burst_to_ms, PAGE_BOUND))
            .expect("the stream answers the whole burst");
        assert_eq!(times(&burst), burst_times, "the burst is held in order");
        assert!(
            stream.ticks.capacity() > TICK_BUFFER_SHRINK_THRESHOLD,
            "the burst took more room than a trimmed buffer keeps"
        );

        // The bound moves to the newest tick of the burst, so the trim drops every other one.
        stream.retain_from(Some(burst_to_ms - 1));

        assert!(
            stream.ticks.capacity() <= TICK_BUFFER_KEEP_CAPACITY,
            "the trimmed buffer gave the burst's room back, holding {} for {} ticks",
            stream.ticks.capacity(),
            stream.ticks.len()
        );
        assert_eq!(stream.covered_end(SYMBOL), Some(burst_to_ms));
        assert!(
            stream
                .answer(&request(SYMBOL, STREAM_FROM_MS, burst_to_ms, PAGE_BOUND))
                .is_none(),
            "the dropped ticks went with the bound the coverage now starts at"
        );
        let kept = stream
            .answer(&request(SYMBOL, burst_to_ms - 1, burst_to_ms, 10))
            .expect("the newest tick of the burst is kept");
        assert_eq!(times(&kept), [burst_to_ms - 1]);
    }

    #[test]
    fn a_pinned_bound_holding_one_tick_past_the_ceiling_keeps_a_page_of_them() {
        let last_ms =
            i64::try_from(MAX_STREAM_TICKS).expect("a page of ticks fits a span of ms") + 1;
        let tick_times: Vec<i64> = (1..=last_ms).collect();
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(1));

        stream.extend(&frame(SYMBOL, 1, last_ms + 1, &tick_times));

        assert_eq!(
            stream.len(),
            MAX_STREAM_TICKS,
            "the stream holds one page of ticks and no more"
        );
        assert_eq!(
            stream.covered_from_ms, 2,
            "the one tick the ceiling cut leaves the coverage at the instant after it"
        );
    }

    /// Grows the stream's room until the spare factor divides it whole and it holds more room than a
    /// trim keeps, and answers the room the buffer then holds.
    fn reserve_spare_room(stream: &mut LiveTickStream) -> usize {
        let mut room = stream.ticks.capacity();
        while room <= TICK_BUFFER_SHRINK_THRESHOLD || room % TICK_BUFFER_SPARE_FACTOR != 0 {
            stream
                .ticks
                .reserve(room.max(TICK_BUFFER_SHRINK_THRESHOLD) + 1);
            room = stream.ticks.capacity();
        }
        room
    }

    #[test]
    fn a_buffer_holding_exactly_the_spare_factor_of_its_ticks_keeps_its_room() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(1));
        let room = reserve_spare_room(&mut stream);
        let kept_ticks = room / TICK_BUFFER_SPARE_FACTOR;
        let last_ms = i64::try_from(kept_ticks).expect("the room fits a span of milliseconds");
        assert_eq!(
            room,
            kept_ticks * TICK_BUFFER_SPARE_FACTOR,
            "the room is a whole multiple of the spare factor"
        );
        assert!(
            room > TICK_BUFFER_SHRINK_THRESHOLD,
            "the trim only gives room back past the shrink threshold, holding {room}"
        );
        assert!(
            room <= MAX_STREAM_TICKS * 2,
            "the room stays under the ceiling, so only the spare ratio decides, holding {room}"
        );
        stream.covered_from_ms = 1;
        stream.covered_to_ms = last_ms + 1;
        for time_ms in 1..=last_ms {
            stream.ticks.push_back(tick(time_ms));
        }

        stream.trim();

        assert_eq!(stream.len(), kept_ticks, "the trim kept every tick");
        assert_eq!(
            stream.capacity(),
            room,
            "room of exactly the spare factor is no spare room, so the trim keeps it"
        );
    }

    #[test]
    fn a_buffer_at_exactly_the_shrink_threshold_keeps_its_room() {
        let mut stream = LiveTickStream {
            ticks: VecDeque::with_capacity(TICK_BUFFER_SHRINK_THRESHOLD),
            ..LiveTickStream::default()
        };
        assert_eq!(
            stream.capacity(),
            TICK_BUFFER_SHRINK_THRESHOLD,
            "the buffer holds exactly the room the shrink threshold names"
        );
        stream.retain_from(Some(1));
        stream.covered_from_ms = 1;
        stream.covered_to_ms = 2;
        stream.ticks.push_back(tick(1));

        stream.trim();

        assert_eq!(
            stream.capacity(),
            TICK_BUFFER_SHRINK_THRESHOLD,
            "room of exactly the threshold is no spare room, so the trim keeps it"
        );
    }

    #[test]
    fn a_buffer_holding_more_room_than_the_ceiling_gives_it_back() {
        let mut stream = LiveTickStream::default();
        stream.retain_from(Some(1));
        let last_ms = i64::try_from(MAX_STREAM_TICKS).expect("a page of ticks fits a span of ms");
        stream.covered_from_ms = 1;
        stream.covered_to_ms = last_ms + 1;
        stream
            .ticks
            .reserve(MAX_STREAM_TICKS * 2 + TICK_BUFFER_KEEP_CAPACITY);
        for time_ms in 1..=last_ms {
            stream.ticks.push_back(tick(time_ms));
        }
        let room = stream.capacity();
        assert!(
            room > MAX_STREAM_TICKS * 2,
            "the buffer holds more room than the ceiling, holding {room}"
        );
        assert!(
            room <= MAX_STREAM_TICKS * TICK_BUFFER_SPARE_FACTOR,
            "the room is within the spare factor of the ticks it holds, holding {room}"
        );

        stream.trim();

        assert_eq!(stream.len(), MAX_STREAM_TICKS, "the trim kept the page");
        assert!(
            stream.capacity() <= MAX_STREAM_TICKS,
            "the ceiling alone gave the room back, holding {} for {} ticks",
            stream.capacity(),
            stream.len()
        );
    }
}
