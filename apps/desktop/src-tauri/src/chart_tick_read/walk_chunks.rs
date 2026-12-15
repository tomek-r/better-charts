//! A walk window read from MT5 in chunks of ticks: the window the read asks for is asked a chunk at a
//! time, the chunks' ticks are gathered here, and the whole page is handed to the read once every
//! chunk of it answered — so the read takes a walk window as it always did, while MT5 serves it one
//! short request at a time and a live tail page waits behind at most one of them.

use super::{answered_prefix_end, ticks_before, TickWindow, CHART_WALK_CHUNK_TICKS};
use trading_core::tick_bars::PricedTick;

/// The window's page as the read takes it: the whole window the read asked for, the ticks the chunks
/// answered, oldest first, and whether they are all of it.
pub(crate) struct WalkPage {
    pub(crate) from_ms: i64,
    pub(crate) to_ms: i64,
    pub(crate) complete: bool,
    pub(crate) answered_ticks: usize,
    pub(crate) priced: Vec<PricedTick>,
}

/// What one answered chunk asks next: the chunk of the window MT5 is to read, or the whole page the
/// read takes.
pub(crate) enum ChunkStep {
    Ask(TickWindow),
    Whole(WalkPage),
}

/// The chunks of one walk window in flight: the window the read asked for, the chunk of it MT5 reads
/// now, the ticks the chunks before it answered, and how many ticks those chunks answered in all — a
/// window holding more ticks than the read asked for ends at that count, as a cut page would say.
pub(crate) struct WalkChunks {
    window: TickWindow,
    chunk: TickWindow,
    priced: Vec<PricedTick>,
    answered_ticks: usize,
}

impl WalkChunks {
    /// The chunks of `window` and the chunk it asks first: the whole window, no more ticks than one
    /// chunk carries.
    pub(crate) fn start(window: TickWindow) -> (Self, TickWindow) {
        let chunk = chunk_of(window, window.from_ms);
        (
            Self {
                window,
                chunk,
                priced: Vec::new(),
                answered_ticks: 0,
            },
            chunk,
        )
    }

    /// Folds one answered chunk of the window in and names what it asks next. A page whose range is
    /// not the chunk in flight — a walk this one replaced asked for it — changes nothing.
    pub(crate) fn accept(
        &mut self,
        from_ms: i64,
        to_ms: i64,
        complete: bool,
        newest_answered_ms: Option<i64>,
        answered_ticks: usize,
        priced: &[PricedTick],
    ) -> Option<ChunkStep> {
        if !self.chunk.answers(from_ms, to_ms) {
            return None;
        }
        self.answered_ticks = self.answered_ticks.saturating_add(answered_ticks);
        let Some(end_ms) = answered_prefix_end(self.chunk, complete, newest_answered_ms) else {
            // The chunk was cut inside its first millisecond, so the ticks it hands over may hide the
            // one that cut it: the read narrows the window itself, as it does for a cut page.
            self.priced.extend_from_slice(priced);
            return Some(ChunkStep::Whole(self.whole_page(false)));
        };
        self.priced.extend_from_slice(ticks_before(priced, end_ms));
        if end_ms == self.window.to_ms {
            return Some(ChunkStep::Whole(self.whole_page(true)));
        }
        if self.answered_whole_page() {
            return Some(ChunkStep::Whole(self.whole_page(false)));
        }
        Some(ChunkStep::Ask(self.ask_after(end_ms)))
    }

    /// Whether the chunks answered as many ticks as the window asked for: the window holds more than
    /// one page, which a cut page would have said.
    fn answered_whole_page(&self) -> bool {
        let asked_ticks = usize::try_from(self.window.max_ticks).unwrap_or(usize::MAX);
        self.answered_ticks >= asked_ticks
    }

    /// The chunk the window asks for after chunks answering up to `end_ms`, and remembers it as the
    /// one in flight: the rest of the window, no more ticks than one chunk carries.
    fn ask_after(&mut self, end_ms: i64) -> TickWindow {
        self.chunk = chunk_of(self.window, end_ms);
        self.chunk
    }

    /// The window's page as the read takes it, the ticks gathered so far moved out.
    fn whole_page(&mut self, complete: bool) -> WalkPage {
        WalkPage {
            from_ms: self.window.from_ms,
            to_ms: self.window.to_ms,
            complete,
            answered_ticks: self.answered_ticks,
            priced: std::mem::take(&mut self.priced),
        }
    }
}

/// The chunk of `window` read from `from_ms` on: no more ticks than one chunk carries.
fn chunk_of(window: TickWindow, from_ms: i64) -> TickWindow {
    TickWindow {
        from_ms,
        to_ms: window.to_ms,
        max_ticks: window.max_ticks.min(CHART_WALK_CHUNK_TICKS),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::Decimal;

    /// The ticks the walk window the tests chunk asks for: more than one chunk carries, so the window
    /// is read in several chunks.
    const WALK_WINDOW_TICKS: u32 = 25_000;

    /// The ticks a window asks for while one chunk carries more than all of them.
    const FEW_TICKS: u32 = 500;

    /// The instant the first chunk of the walk window is cut at: the newest millisecond that page
    /// answered, whose own ticks a cut page may have split.
    const CUT_MS: i64 = 1_400;

    /// The tick times the first chunk of the walk window answers when MT5 cuts it at [`CUT_MS`]: two
    /// of them stamped at that millisecond, which the read takes only from the chunk that read it
    /// whole.
    const CUT_CHUNK_TICK_MS: [i64; 4] = [1_000, 1_200, CUT_MS, CUT_MS];

    /// The price these hand-computed ticks quote: one price for all of them, so the chunking alone
    /// decides where a tick lands in the page.
    const TICK_PRICE: i64 = 100;

    /// The walk window the tests read: two seconds of history, asking for more ticks than one chunk
    /// carries.
    fn walk_window() -> TickWindow {
        TickWindow {
            from_ms: 1_000,
            to_ms: 3_000,
            max_ticks: WALK_WINDOW_TICKS,
        }
    }

    /// One priced tick stamped `time_ms`: these tests read nothing of a tick but where it is timed.
    fn priced_at(time_ms: i64) -> PricedTick {
        PricedTick {
            time_ms,
            price: Decimal::from(TICK_PRICE),
            trade: None,
        }
    }

    /// The priced ticks stamped at `times`, in the order they are given.
    fn priced_at_all(times: &[i64]) -> Vec<PricedTick> {
        times.iter().copied().map(priced_at).collect()
    }

    /// The times `ticks` are stamped at, in the order they hold them.
    fn times_of(ticks: &[PricedTick]) -> Vec<i64> {
        ticks.iter().map(|tick| tick.time_ms).collect()
    }

    /// The chunk an answered chunk asks next.
    fn asked_chunk(step: Option<ChunkStep>) -> TickWindow {
        match step {
            Some(ChunkStep::Ask(chunk)) => chunk,
            Some(ChunkStep::Whole(_)) => {
                panic!("the window handed over a whole page instead of asking a chunk")
            }
            None => panic!("the page answered the chunk in flight"),
        }
    }

    /// The whole page an answered chunk hands over to the read.
    fn whole_page(step: Option<ChunkStep>) -> WalkPage {
        match step {
            Some(ChunkStep::Whole(page)) => page,
            Some(ChunkStep::Ask(_)) => {
                panic!("the window asked another chunk instead of handing over a page")
            }
            None => panic!("the page answered the chunk in flight"),
        }
    }

    /// Answers the first chunk of `walk_window` with a page cut at [`CUT_MS`], and the step it asks
    /// next.
    fn answer_cut_chunk(chunks: &mut WalkChunks, first: TickWindow) -> Option<ChunkStep> {
        let answered = priced_at_all(&CUT_CHUNK_TICK_MS);
        chunks.accept(
            first.from_ms,
            first.to_ms,
            false,
            Some(CUT_MS),
            answered.len(),
            &answered,
        )
    }

    #[test]
    fn a_window_wider_than_a_chunk_asks_its_whole_range_a_chunk_of_ticks_at_a_time() {
        let (_chunks, first) = WalkChunks::start(walk_window());

        assert_eq!(
            first,
            TickWindow {
                from_ms: 1_000,
                to_ms: 3_000,
                max_ticks: CHART_WALK_CHUNK_TICKS,
            },
            "the whole window, no more ticks than one chunk carries"
        );
    }

    #[test]
    fn a_window_of_fewer_ticks_than_a_chunk_asks_itself() {
        let window = TickWindow {
            from_ms: 1_000,
            to_ms: 3_000,
            max_ticks: FEW_TICKS,
        };

        let (_chunks, first) = WalkChunks::start(window);

        assert_eq!(
            first, window,
            "the window asks no more ticks than it asked for"
        );
    }

    #[test]
    fn a_chunk_cut_at_a_millisecond_asks_the_rest_of_the_window_from_it() {
        let (mut chunks, first) = WalkChunks::start(walk_window());

        let next = asked_chunk(answer_cut_chunk(&mut chunks, first));

        assert_eq!(
            next,
            TickWindow {
                from_ms: CUT_MS,
                to_ms: 3_000,
                max_ticks: CHART_WALK_CHUNK_TICKS,
            },
            "the rest of the window, from the newest millisecond the chunk answered"
        );
    }

    #[test]
    fn a_complete_chunk_hands_over_the_whole_window_the_chunks_gathered() {
        let (mut chunks, first) = WalkChunks::start(walk_window());
        let next = asked_chunk(answer_cut_chunk(&mut chunks, first));
        let rest = priced_at_all(&[CUT_MS, 2_500]);

        let page =
            whole_page(chunks.accept(next.from_ms, next.to_ms, true, None, rest.len(), &rest));

        assert!(page.complete, "the last chunk read the window whole");
        assert_eq!(
            (page.from_ms, page.to_ms),
            (1_000, 3_000),
            "the read takes the page of the window it asked for"
        );
        assert_eq!(
            page.answered_ticks,
            CUT_CHUNK_TICK_MS.len() + rest.len(),
            "both chunks' answered ticks are summed"
        );
        assert_eq!(
            times_of(&page.priced),
            [1_000, 1_200, CUT_MS, 2_500],
            "every tick of the window, oldest first, the cut millisecond's tick taken once"
        );
    }

    #[test]
    fn a_chunk_reaching_the_ticks_the_window_asked_for_hands_over_the_page_it_has() {
        let window = TickWindow {
            from_ms: 1_000,
            to_ms: 3_000,
            max_ticks: 2,
        };
        let (mut chunks, first) = WalkChunks::start(window);
        let answered = priced_at_all(&[1_000, 1_200]);

        let page = whole_page(chunks.accept(
            first.from_ms,
            first.to_ms,
            false,
            Some(1_200),
            answered.len(),
            &answered,
        ));

        assert!(
            !page.complete,
            "the window holds more ticks than it asked for, as a cut page would say"
        );
        assert_eq!(
            (page.from_ms, page.to_ms),
            (1_000, 3_000),
            "the whole window, for the read to narrow itself"
        );
        assert_eq!(page.answered_ticks, 2);
        assert_eq!(
            times_of(&page.priced),
            [1_000],
            "only the ticks before the millisecond the page was cut at are taken"
        );
    }

    #[test]
    fn a_chunk_cut_inside_its_first_millisecond_hands_over_the_page_it_has() {
        let (mut chunks, first) = WalkChunks::start(walk_window());
        let answered = priced_at_all(&[1_000, 1_000]);

        let page = whole_page(chunks.accept(
            first.from_ms,
            first.to_ms,
            false,
            Some(1_000),
            answered.len(),
            &answered,
        ));

        assert!(
            !page.complete,
            "no tick past the cut can be taken without leaving a hole"
        );
        assert_eq!(
            (page.from_ms, page.to_ms),
            (1_000, 3_000),
            "the whole window, for the read to narrow itself"
        );
        assert_eq!(page.answered_ticks, 2);
        assert_eq!(
            times_of(&page.priced),
            [1_000, 1_000],
            "every tick the chunk answered joins the page"
        );
    }

    #[test]
    fn a_page_of_another_window_answers_no_chunk() {
        let (mut chunks, first) = WalkChunks::start(walk_window());
        let answered = priced_at_all(&[1_000, 1_200]);

        let stale = chunks.accept(
            first.from_ms,
            first.to_ms - 1,
            false,
            Some(1_200),
            answered.len(),
            &answered,
        );

        assert!(
            stale.is_none(),
            "the chunk in flight is the one the window asked for"
        );
        let page = whole_page(chunks.accept(
            first.from_ms,
            first.to_ms,
            true,
            None,
            answered.len(),
            &answered,
        ));
        assert_eq!(
            times_of(&page.priced),
            [1_000, 1_200],
            "the stale page gathered no tick of the window"
        );
    }
}
