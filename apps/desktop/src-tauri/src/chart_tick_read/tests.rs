use super::*;
use rust_decimal::Decimal;
use trading_core::footprint::{FootprintTick, TickSide};
use trading_core::protocol::QuoteSession;
use trading_core::quote_sessions::{from_sessions, QuoteSchedule};
use trading_core::tick_bars::{range_bars, RangeSize};

/// The newest instant the bridge is known to have reached: every case reads back from it.
const NOW_MS: i64 = 1_715_680_800_000;

/// The page bound these cases read with: wide enough that the rate a page showed, not the page,
/// sizes the windows of a feed that is not dense.
const PAGE_BOUND: u32 = 262_144;

/// The page bound of the case that reads its opening pages past the cap: a page carries every tick
/// of the window it reads, so no page is truncated.
const WIDE_PAGE_BOUND: u32 = 1_000_000;

/// The pages one case may answer before the read must have drawn, so a walk that never fills a pane
/// fails instead of looping.
const MAX_ANSWERED_PAGES: usize = 64;

/// A year of milliseconds: a feed whose only tick sits that far back is empty for every window a
/// read walks.
const YEAR_MS: i64 = 365 * 24 * 60 * 60 * 1_000;

/// The price every tick of the fake feed carries.
fn feed_tick(time_ms: i64) -> PricedTick {
    PricedTick {
        time_ms,
        price: Decimal::new(100, 0),
        trade: None,
    }
}

/// One page the fake feed answered: the oldest ticks of the window the read may take, and whether
/// the window held them all.
struct FeedAnswer {
    ticks: Vec<PricedTick>,
    complete: bool,
}

/// A feed of ticks at two rates — a newest run of ticks and every older one — answering each window
/// with the oldest ticks it holds.
struct TickFeed {
    newest_ms: i64,
    /// The ticks of the newest run, newest first.
    newest_run: Vec<i64>,
    /// The instant of the oldest tick after the newest run, and the milliseconds between the older
    /// ticks.
    older_anchor_ms: i64,
    older_spacing_ms: i64,
}

impl TickFeed {
    /// A feed whose ticks are `spacing_ms` apart, the newest at `newest_ms`.
    fn even(newest_ms: i64, spacing_ms: i64) -> Self {
        Self {
            newest_ms,
            newest_run: vec![newest_ms],
            older_anchor_ms: newest_ms - spacing_ms,
            older_spacing_ms: spacing_ms,
        }
    }

    /// A feed whose newest minute holds a tick every `quiet_spacing_ms` and every older tick
    /// `busy_spacing_ms` apart.
    fn quiet_newest_minute(newest_ms: i64, quiet_spacing_ms: i64, busy_spacing_ms: i64) -> Self {
        let newest_run = (0..FIRST_WINDOW_MS / quiet_spacing_ms)
            .map(|index| newest_ms - index * quiet_spacing_ms)
            .collect();
        Self {
            newest_ms,
            newest_run,
            older_anchor_ms: newest_ms - FIRST_WINDOW_MS,
            older_spacing_ms: busy_spacing_ms,
        }
    }

    /// A feed read back from `newest_ms` with no older ticks at all, so every window a read walks is
    /// empty: the anchor sits at `-1`, before the epoch, and every window's `from_ms` is at least
    /// `0`, so the oldest index it holds is negative and the count it yields is zero.
    fn none_near(newest_ms: i64) -> Self {
        Self {
            newest_ms,
            newest_run: Vec::new(),
            older_anchor_ms: -1,
            older_spacing_ms: YEAR_MS,
        }
    }

    /// A feed whose only tick is the one at `newest_ms`, so every older window is empty.
    fn only_newest(newest_ms: i64) -> Self {
        Self {
            newest_run: vec![newest_ms],
            ..Self::none_near(newest_ms)
        }
    }

    /// The indices of the older grid's oldest and newest ticks `window` holds.
    fn older_indices(&self, window: TickWindow) -> (i64, i64) {
        let oldest = (self.older_anchor_ms - window.from_ms).div_euclid(self.older_spacing_ms);
        let newest =
            ((self.older_anchor_ms - window.to_ms).div_euclid(self.older_spacing_ms) + 1).max(0);
        (oldest, newest)
    }

    /// How many older ticks `window` holds.
    fn older_count(&self, window: TickWindow) -> usize {
        let (oldest, newest) = self.older_indices(window);
        usize::try_from(oldest - newest + 1).unwrap_or(0)
    }

    /// The oldest `limit` older ticks of `window`, oldest first.
    fn older_times(&self, window: TickWindow, limit: usize) -> Vec<i64> {
        let (oldest, newest) = self.older_indices(window);
        let mut times = Vec::new();
        let mut index = oldest;
        while index >= newest && times.len() < limit {
            times.push(self.older_anchor_ms - index * self.older_spacing_ms);
            index -= 1;
        }
        times
    }

    /// The ticks of the newest run `window` holds, oldest first.
    fn newest_times(&self, window: TickWindow) -> Vec<i64> {
        self.newest_run
            .iter()
            .rev()
            .copied()
            .filter(|time_ms| *time_ms >= window.from_ms && *time_ms < window.to_ms)
            .collect()
    }

    /// The page `window` is answered with: the oldest ticks it holds, at most `max_ticks` of them.
    fn answer(&self, window: TickWindow) -> FeedAnswer {
        let limit = usize::try_from(window.max_ticks).unwrap_or(usize::MAX);
        let mut times = self.older_times(window, limit);
        let held_newest = self.newest_times(window);
        let held = self.older_count(window) + held_newest.len();
        for time_ms in held_newest {
            if times.len() >= limit {
                break;
            }
            times.push(time_ms);
        }
        FeedAnswer {
            complete: held <= limit,
            ticks: times.into_iter().map(feed_tick).collect(),
        }
    }
}

/// What the pages of one driven read cost: the ticks each page carried and whether it held its whole
/// window.
#[derive(Default)]
struct FeedTally {
    pages: Vec<usize>,
    complete: Vec<bool>,
}

impl FeedTally {
    /// The ticks the read took.
    fn transferred_ticks(&self) -> usize {
        self.pages.iter().sum()
    }

    /// The pages that did not hold their whole window.
    fn truncated_pages(&self) -> usize {
        self.complete.iter().filter(|complete| !**complete).count()
    }
}

/// A read driven by the fake feed, with the pages it asked for counted.
struct DrivenRead {
    read: ChartTickRead,
    feed: TickFeed,
    tally: FeedTally,
}

impl DrivenRead {
    /// Starts a read of `grouping` against `feed`, and the window it asks for first.
    fn start(grouping: TickGrouping, feed: TickFeed, page_bound: u32) -> (Self, ReadStep) {
        Self::start_with_pane(grouping, feed, page_bound, MAX_PANE_BARS)
    }

    /// Starts a read of `grouping` whose chart shows `pane_bars` bars at once against `feed`, and the
    /// window it asks for first.
    fn start_with_pane(
        grouping: TickGrouping,
        feed: TickFeed,
        page_bound: u32,
        pane_bars: usize,
    ) -> (Self, ReadStep) {
        let newest_ms = feed.newest_ms;
        let (read, step) = ChartTickRead::start(
            grouping,
            QuoteSchedule::default(),
            newest_ms,
            page_bound,
            pane_bars,
        );
        let driven = Self {
            read,
            feed,
            tally: FeedTally::default(),
        };
        (driven, step)
    }

    /// Answers the window `step` asks for, and returns what the read asks next.
    fn answer(&mut self, step: ReadStep, page_bound: u32) -> ReadStep {
        let Some(window) = step.next else {
            return ReadStep::default();
        };
        let answer = self.feed.answer(window);
        self.tally.pages.push(answer.ticks.len());
        self.tally.complete.push(answer.complete);
        self.read.accept_page(
            window.from_ms,
            window.to_ms,
            answer.complete,
            answer.ticks.len(),
            &answer.ticks,
            page_bound,
        )
    }

    /// Answers the window each step asks for until the read draws, and returns the drawing step.
    fn read_until_draw(&mut self, mut step: ReadStep, page_bound: u32) -> ReadStep {
        for _ in 0..MAX_ANSWERED_PAGES {
            if step.draw.is_some() || step.next.is_none() {
                return step;
            }
            step = self.answer(step, page_bound);
        }
        panic!("the read drew within {MAX_ANSWERED_PAGES} pages");
    }
}

#[test]
fn a_thousand_tick_bar_reads_its_pane_in_four_pages() {
    let (mut driven, step) = DrivenRead::start(
        TickGrouping::Ticks(1_000),
        TickFeed::even(NOW_MS, 500),
        PAGE_BOUND,
    );

    let step = driven.read_until_draw(step, PAGE_BOUND);

    assert_eq!(
        driven.tally.pages,
        vec![120, 122_880, 209_715, 167_285],
        "the newest minute, then the windows its rate sizes"
    );
    assert_eq!(driven.tally.transferred_ticks(), 500_000);
    assert_eq!(driven.tally.truncated_pages(), 0, "every page fits");
    let draw = step.draw.expect("the pane fills");
    assert_eq!(draw.phase, DrawPhase::Opening);
    assert_eq!(draw.bars.len(), MAX_PANE_BARS);
    assert!(draw.more, "an older scroll is still open");
    assert!(step.next.is_none());
}

/// The bars the small chart of the pane cases shows at once: fewer than a full pane.
const SMALL_PANE_BARS: usize = 120;

/// The ticks one bar of the small chart groups, which is what its pane's ticks are counted in.
const SMALL_PANE_TICKS_PER_BAR: u32 = 10;

#[test]
fn a_small_pane_reads_the_bars_its_chart_shows_and_no_more() {
    let (mut driven, step) = DrivenRead::start_with_pane(
        TickGrouping::Ticks(SMALL_PANE_TICKS_PER_BAR),
        TickFeed::even(NOW_MS, MILLISECONDS_PER_SECOND),
        PAGE_BOUND,
        SMALL_PANE_BARS,
    );

    let step = driven.read_until_draw(step, PAGE_BOUND);

    assert_eq!(
        driven.tally.pages,
        vec![60, 1_140],
        "the newest minute, then the ticks its chart's 120 bars still need"
    );
    let draw = step.draw.expect("the small pane fills");
    assert_eq!(draw.phase, DrawPhase::Opening);
    assert_eq!(
        draw.bars.len(),
        SMALL_PANE_BARS,
        "the read draws the bars its chart shows, not a full pane"
    );
}

#[test]
fn a_quiet_newest_minute_costs_one_truncated_page() {
    let (mut driven, step) = DrivenRead::start(
        TickGrouping::Ticks(1_000),
        TickFeed::quiet_newest_minute(NOW_MS, 10_000, 10),
        PAGE_BOUND,
    );

    let step = driven.read_until_draw(step, PAGE_BOUND);

    assert_eq!(driven.tally.pages[0], 6, "the quiet minute holds six ticks");
    assert_eq!(
        driven.tally.truncated_pages(),
        1,
        "the window the quiet minute widens into is too dense for one page"
    );
    let truncated_page = driven
        .tally
        .complete
        .iter()
        .position(|complete| !complete)
        .expect("a page was truncated");
    assert!(
        driven.tally.complete[truncated_page + 1..]
            .iter()
            .all(|complete| *complete),
        "the narrowed window fits a page, and every window after it is sized by the rate it shows"
    );
    let draw = step.draw.expect("the pane fills");
    assert_eq!(draw.phase, DrawPhase::Opening);
    assert!(draw.more);
}

#[test]
fn a_feed_with_no_tick_draws_nothing_after_the_empty_window_limit() {
    let (mut driven, step) = DrivenRead::start(
        TickGrouping::Ticks(1_000),
        TickFeed::none_near(NOW_MS),
        PAGE_BOUND,
    );

    let step = driven.read_until_draw(step, PAGE_BOUND);

    assert_eq!(driven.tally.pages.len(), usize::from(EMPTY_WINDOW_LIMIT));
    assert_eq!(driven.tally.transferred_ticks(), 0);
    assert_eq!(driven.tally.truncated_pages(), 0);
    let draw = step.draw.expect("the read draws what it found");
    assert_eq!(draw.phase, DrawPhase::Opening);
    assert!(draw.bars.is_empty());
    assert!(
        !draw.more,
        "a read that walked that far asks for nothing more"
    );
    assert!(step.next.is_none());
}

#[test]
fn a_page_for_another_window_changes_nothing() {
    let (mut driven, step) = DrivenRead::start(
        TickGrouping::Ticks(1_000),
        TickFeed::even(NOW_MS, 500),
        PAGE_BOUND,
    );
    let window = step.next.expect("the read asks for its newest window");

    let ignored =
        driven
            .read
            .accept_page(window.from_ms - 1, window.to_ms, true, 1, &[], PAGE_BOUND);

    assert!(ignored.draw.is_none());
    assert!(ignored.next.is_none());
    let answered = driven.answer(step, PAGE_BOUND);
    assert_eq!(
        driven.tally.pages,
        vec![120],
        "the window in flight answers"
    );
    assert_eq!(
        answered.next.expect("the walk goes on").max_ticks,
        PAGE_BOUND,
        "the ignored page changed nothing"
    );
}

#[test]
fn an_older_page_draws_bars_before_the_ones_the_chart_holds() {
    let (mut driven, step) = DrivenRead::start(
        TickGrouping::Ticks(10),
        TickFeed::even(NOW_MS, MILLISECONDS_PER_SECOND),
        PAGE_BOUND,
    );
    let step = driven.read_until_draw(step, PAGE_BOUND);
    let opening = step.draw.expect("the pane fills");
    let oldest_drawn_time_s = opening.bars[0].time_s;

    let step = driven.read.request_older(MAX_PANE_BARS, PAGE_BOUND);
    let step = driven.read_until_draw(step, PAGE_BOUND);

    let older = step.draw.expect("the older page draws its bars");
    assert_eq!(older.phase, DrawPhase::Older);
    assert!(!older.bars.is_empty());
    assert!(
        older
            .bars
            .iter()
            .all(|bar| bar.time_s < oldest_drawn_time_s),
        "every bar goes in front of the chart's oldest one"
    );
    assert!(older.more);
}

/// The lifetime ticks a read used to be capped at: a scrolling chart now reads past them.
const FORMER_TICK_BUDGET: usize = 1_000_000;

/// The bars of the small pane the older scroll case reads: a hundred ten-tick bars, so the pane's
/// ticks fill 1,000 seconds at the feed's one tick a second. That fits both caps such a window is
/// held to, so the scroll asks the pane's own window instead of a clamped or narrowed one: the last
/// page of the opening sizes a one-second window, and a rate-sized window may grow by
/// [`MAX_WINDOW_GROWTH`] of it — 1,024 ticks — while one page of [`PAGE_BOUND`] fills many times
/// the 1,000 ticks these bars group.
const SCROLL_PANE_BARS: usize = 100;

#[test]
fn an_older_scroll_of_a_small_pane_asks_the_ticks_its_chart_shows() {
    let (mut driven, step) = DrivenRead::start_with_pane(
        TickGrouping::Ticks(SMALL_PANE_TICKS_PER_BAR),
        TickFeed::even(NOW_MS, MILLISECONDS_PER_SECOND),
        PAGE_BOUND,
        SCROLL_PANE_BARS,
    );
    let step = driven.read_until_draw(step, PAGE_BOUND);
    assert!(step.draw.is_some(), "the small pane filled");

    let older = driven
        .read
        .request_older(MAX_PANE_BARS, PAGE_BOUND)
        .next
        .expect("the scroll asks for the page before the oldest bar");

    let pane_bars = i64::try_from(SCROLL_PANE_BARS).expect("a test's bar count an i64 counts");
    let pane_tick_count = pane_bars * i64::from(SMALL_PANE_TICKS_PER_BAR);
    assert_eq!(
        older.span_ms(),
        pane_tick_count * MILLISECONDS_PER_SECOND,
        "one screen of the small chart's bars, at the rate its opening showed"
    );
    let pane_ticks = usize::try_from(pane_tick_count).expect("a test's tick count a usize counts");
    assert!(
        pane_ticks <= usize::try_from(MAX_WINDOW_GROWTH).expect("a growth cap a usize counts"),
        "the pane's {pane_ticks} ticks fit the growth cap a one-second window allows"
    );
    assert!(
        pane_ticks <= page_fill_ticks(PAGE_BOUND),
        "the pane's {pane_ticks} ticks fit one page's fill"
    );
    let full_pane_ticks = i64::try_from(MAX_PANE_BARS).expect("a pane's bar count an i64 counts")
        * i64::from(SMALL_PANE_TICKS_PER_BAR);
    assert!(
        older.span_ms() < full_pane_ticks * MILLISECONDS_PER_SECOND,
        "the scroll asks one screen of a {SCROLL_PANE_BARS}-bar chart, not the ticks of all \
         {MAX_PANE_BARS} bars"
    );
}

#[test]
fn an_opening_read_past_the_opening_page_cap_draws_and_keeps_older_scrolling_open() {
    let (mut driven, step) = DrivenRead::start(
        TickGrouping::Ticks(100_000),
        TickFeed::even(NOW_MS, 1),
        WIDE_PAGE_BOUND,
    );

    let step = driven.read_until_draw(step, WIDE_PAGE_BOUND);

    let opening = step.draw.expect("the read draws the pages it holds");
    assert_eq!(opening.phase, DrawPhase::Opening);
    assert_eq!(
        driven.tally.pages.len(),
        MAX_OPENING_PAGES,
        "a pane no feed fills in that many pages draws at the page cap"
    );
    assert!(opening.more, "an older scroll is still open");

    let step = driven.read.request_older(MAX_PANE_BARS, WIDE_PAGE_BOUND);
    let step = driven.read_until_draw(step, WIDE_PAGE_BOUND);

    let older = step.draw.expect("an older page draws");
    assert_eq!(older.phase, DrawPhase::Older);
    assert!(
        older.more,
        "the walk goes on instead of stopping at a lifetime budget"
    );
    assert!(
        driven.tally.transferred_ticks() > FORMER_TICK_BUDGET,
        "the read takes more than the budget it used to stop at: {:?}",
        driven.tally.transferred_ticks()
    );
    let next = driven.read.request_older(MAX_PANE_BARS, WIDE_PAGE_BOUND);
    let next_window = next.next.expect("the older walk asks for its next window");
    assert_eq!(
        next_window.max_ticks, WIDE_PAGE_BOUND,
        "a page asks for every tick the peer accepts"
    );
}

/// The hours a market closes for over a weekend, and the milliseconds they hold: the silent span a
/// walk back must cross without ending.
const WEEKEND_CLOSURE_HOURS: i64 = 54;
const WEEKEND_CLOSURE_MS: i64 = WEEKEND_CLOSURE_HOURS * 60 * 60 * 1_000;

/// The empty windows the walk may still spend after a page with a tick: more than the limit left its
/// walk without a reset, and few enough that the windows it asks for still reach back from `NOW_MS`.
const RESET_PROVED_WINDOWS: usize = 2;

/// Answers `count` windows of `read` with no tick at all, and returns the windows answered and the
/// step the last of them named.
fn answer_empty_windows(
    read: &mut ChartTickRead,
    mut step: ReadStep,
    count: usize,
    page_bound: u32,
) -> (Vec<TickWindow>, ReadStep) {
    let mut windows = Vec::with_capacity(count);
    for _ in 0..count {
        let window = step.next.expect("an empty walk asks for its next window");
        windows.push(window);
        step = read.accept_page(window.from_ms, window.to_ms, true, 0, &[], page_bound);
    }
    (windows, step)
}

#[test]
fn non_empty_pages_reset_empty_windows_and_weekend_gaps_are_crossed() {
    let (mut read, step) = ChartTickRead::start(
        TickGrouping::Ticks(1_000),
        QuoteSchedule::default(),
        NOW_MS,
        PAGE_BOUND,
        MAX_PANE_BARS,
    );

    let (windows, step) = answer_empty_windows(
        &mut read,
        step,
        usize::from(EMPTY_WINDOW_LIMIT) - 1,
        PAGE_BOUND,
    );

    let newest_end_ms = windows
        .first()
        .expect("the walk answered its first empty window")
        .to_ms;
    let oldest_start_ms = windows
        .last()
        .expect("the walk answered its last empty window")
        .from_ms;
    let crossed_ms = newest_end_ms - oldest_start_ms;
    assert!(
        crossed_ms >= WEEKEND_CLOSURE_MS,
        "the windows that double cross a {WEEKEND_CLOSURE_HOURS} hour closure: {crossed_ms} ms"
    );

    let window = step
        .next
        .expect("the walk goes on after fewer empty windows than its limit");
    let ticks = [feed_tick(window.from_ms)];
    let step = read.accept_page(
        window.from_ms,
        window.to_ms,
        true,
        ticks.len(),
        &ticks,
        PAGE_BOUND,
    );
    assert!(step.draw.is_none(), "the pane is far from filled");

    let (resumed, step) = answer_empty_windows(&mut read, step, RESET_PROVED_WINDOWS, PAGE_BOUND);

    assert!(
        step.next.is_some(),
        "a page with a tick resets the windows spent, so {} more empty windows ask on",
        resumed.len()
    );
}

#[test]
fn abandoning_the_opening_read_draws_the_bars_it_holds() {
    let (mut driven, step) = DrivenRead::start(
        TickGrouping::Ticks(10),
        TickFeed::even(NOW_MS, MILLISECONDS_PER_SECOND),
        PAGE_BOUND,
    );
    let step = driven.answer(step, PAGE_BOUND);

    let abandoned = driven.read.abandon();

    let draw = abandoned
        .draw
        .expect("the opening read draws what it holds");
    assert_eq!(draw.phase, DrawPhase::Opening);
    assert_eq!(draw.bars.len(), 6, "sixty ticks make six bars of ten");
    assert!(!draw.more);
    assert!(abandoned.next.is_none());
    assert!(
        step.next.is_some(),
        "the page answered before the read was abandoned asked for another one"
    );
}

#[test]
fn an_ended_read_short_of_a_bar_draws_its_ticks_as_one_bar() {
    let (mut driven, step) = DrivenRead::start(
        TickGrouping::Ticks(1_000),
        TickFeed::even(NOW_MS, MILLISECONDS_PER_SECOND),
        PAGE_BOUND,
    );
    let step = driven.answer(step, PAGE_BOUND);
    assert!(
        step.next.is_some(),
        "the answered page asked for the next one"
    );

    let abandoned = driven.read.abandon();

    let draw = abandoned
        .draw
        .expect("the ended read draws the ticks it found");
    assert_eq!(draw.phase, DrawPhase::Opening);
    assert_eq!(draw.bars.len(), 1, "a short read draws its forming bar");
    assert_eq!(
        draw.bars[0].volume,
        u64::try_from(driven.tally.pages[0]).expect("a page's tick count fits a bar's volume"),
        "the forming bar holds every tick the read found"
    );
    assert!(!draw.more);
    assert!(abandoned.next.is_none());
}

#[test]
fn a_five_second_read_stops_at_five_hundred_blocks() {
    let (mut driven, step) = DrivenRead::start(
        TickGrouping::Seconds(5),
        TickFeed::even(NOW_MS, MILLISECONDS_PER_SECOND),
        PAGE_BOUND,
    );

    let step = driven.answer(step, PAGE_BOUND);
    let step = driven.answer(step, PAGE_BOUND);

    assert_eq!(driven.tally.pages.len(), 2, "two pages cover the blocks");
    let draw = step.draw.expect("five hundred blocks fill the pane");
    assert_eq!(draw.phase, DrawPhase::Opening);
    assert_eq!(
        draw.bars.len(),
        MAX_PANE_BARS - 1,
        "the oldest block's ticks wait for the page before it"
    );
    assert!(step.next.is_none());
}

/// The range the range read cases measure a bar in: ten ticks of a tenth of a price each.
fn ten_tick_range() -> RangeSize {
    RangeSize::new(10, Decimal::new(1, 1)).expect("a range wider than no price move")
}

/// The price step of the range read cases' ticks: one whole range of the range they read.
fn range_price_step() -> Decimal {
    Decimal::new(1, 0)
}

/// How many ticks one page of the range read cases carries, and how far apart they sit: a minute's
/// worth, so one page answers the newest window and no more.
const RANGE_PAGE_TICKS: usize = 600;
const RANGE_TICK_SPACING_MS: i64 = MILLISECONDS_PER_SECOND / 10;

/// `count` ticks `RANGE_TICK_SPACING_MS` apart from `oldest_ms`, each a whole range above the one
/// before it, so every tick after the second closes the forming bar.
fn stepped_ticks(oldest_ms: i64, first_price: Decimal, count: usize) -> Vec<PricedTick> {
    (0..count)
        .map(|index| {
            let steps = u32::try_from(index).expect("a page of ticks a u32 counts");
            PricedTick {
                time_ms: oldest_ms + RANGE_TICK_SPACING_MS * i64::from(steps),
                price: first_price + range_price_step() * Decimal::from(steps),
                trade: None,
            }
        })
        .collect()
}

/// The price the newest page of the range read cases starts at, and the one the page before it ends
/// just below, so the two pages walk one continuous run of prices.
const NEWEST_PAGE_PRICE: i64 = 1_000;
const OLDER_PAGE_PRICE: i64 = 400;

/// The range the dense range case measures a bar in: a thousand ticks of price, so one bar groups a
/// thousand of the case's ticks and a page of them holds only a few bars.
fn thousand_tick_range() -> RangeSize {
    RangeSize::new(1_000, Decimal::new(1, 0)).expect("a range wider than no price move")
}

/// The page the dense range case's feed answers `window` with: a tick every
/// [`RANGE_TICK_SPACING_MS`], no more than the page carries, and whether it held its whole window.
fn dense_range_page(window: TickWindow) -> (Vec<PricedTick>, bool) {
    let held = usize::try_from(window.span_ms() / RANGE_TICK_SPACING_MS)
        .expect("a window's tick count a usize counts");
    let page_ticks = usize::try_from(window.max_ticks).expect("a page's tick bound a usize counts");
    let carried = held.min(page_ticks);
    (
        stepped_ticks(window.from_ms, Decimal::new(NEWEST_PAGE_PRICE, 0), carried),
        carried == held,
    )
}

#[test]
fn a_dense_range_read_draws_at_the_opening_page_cap_with_the_bars_it_holds() {
    let page_bound = chart_read_page_bound(PAGE_BOUND);
    let (mut read, mut step) = ChartTickRead::start(
        TickGrouping::Range(thousand_tick_range()),
        QuoteSchedule::default(),
        NOW_MS,
        page_bound,
        MAX_PANE_BARS,
    );
    let mut answered_pages = 0;
    let draw = loop {
        assert!(
            answered_pages < MAX_ANSWERED_PAGES,
            "the range opening drew within {MAX_ANSWERED_PAGES} pages"
        );
        let Some(window) = step.next else {
            panic!("the read ended after {answered_pages} pages instead of drawing");
        };
        let (ticks, complete) = dense_range_page(window);
        step = read.accept_page(
            window.from_ms,
            window.to_ms,
            complete,
            ticks.len(),
            &ticks,
            page_bound,
        );
        answered_pages += 1;
        if let Some(draw) = step.draw {
            break draw;
        }
    };

    assert_eq!(
        answered_pages, MAX_OPENING_PAGES,
        "a pane no feed fills in that many pages draws at the page cap"
    );
    assert_eq!(draw.phase, DrawPhase::Opening);
    assert!(
        !draw.bars.is_empty() && draw.bars.len() < MAX_PANE_BARS,
        "the pages hold fewer bars than the pane: {}",
        draw.bars.len()
    );
    assert!(
        step.next.is_none(),
        "the read asks no window after its opening"
    );

    let older = read.request_older(MAX_PANE_BARS, page_bound);
    assert!(
        older.next.is_some(),
        "the scroll asks the page before the oldest bar it drew"
    );
}

#[test]
fn a_range_pane_of_a_moving_price_rebuilds_its_whole_series_for_an_older_page() {
    let (mut read, step) = ChartTickRead::start(
        TickGrouping::Range(ten_tick_range()),
        QuoteSchedule::default(),
        NOW_MS,
        PAGE_BOUND,
        MAX_PANE_BARS,
    );
    let newest = step.next.expect("the read asks for its newest window");
    let opening_ticks = stepped_ticks(
        newest.from_ms,
        Decimal::new(NEWEST_PAGE_PRICE, 0),
        RANGE_PAGE_TICKS,
    );

    let step = read.accept_page(
        newest.from_ms,
        newest.to_ms,
        true,
        opening_ticks.len(),
        &opening_ticks,
        PAGE_BOUND,
    );

    let opening = step.draw.expect("the newest page fills the pane");
    assert_eq!(opening.phase, DrawPhase::Opening);
    assert!(opening.bars.len() >= MAX_PANE_BARS);
    let opening_bar_count = opening.bars.len();
    let opening_oldest_open = opening.bars[0].open;

    let step = read.request_older(MAX_PANE_BARS, PAGE_BOUND);
    let older = step.next.expect("the older read asks for a window");
    let older_ticks = stepped_ticks(
        older.from_ms,
        Decimal::new(OLDER_PAGE_PRICE, 0),
        RANGE_PAGE_TICKS,
    );

    let step = read.accept_page(
        older.from_ms,
        older.to_ms,
        true,
        older_ticks.len(),
        &older_ticks,
        PAGE_BOUND,
    );

    let rebuilt = step.draw.expect("the older page draws");
    assert_eq!(rebuilt.phase, DrawPhase::Rebuilt);
    assert_eq!(
        rebuilt.bars.len(),
        opening_bar_count + RANGE_PAGE_TICKS,
        "every bar is built again from the older page's first tick"
    );
    assert_eq!(
        rebuilt.bars[0].open,
        Decimal::new(OLDER_PAGE_PRICE, 0),
        "the older tick opens the series the chart replaces"
    );
    assert!(rebuilt.bars[0].open < opening_oldest_open);
}

/// The older bars the range load cases ask for: the bars the chart misses before the ones it draws.
const RANGE_OLDER_BARS: usize = 600;

/// The ticks the ended range walk case's older page carries: enough for a few bars, but fewer
/// than the pane of older bars the walk asks for, so the walk does not rebuild yet.
const ENDED_RANGE_OLDER_TICKS: usize = 100;

/// Answers the window `step` asks for with a [`dense_range_page`], and returns the step the read
/// answers with and the ticks the page carried.
fn answer_dense_range_page(
    read: &mut ChartTickRead,
    step: ReadStep,
    page_bound: u32,
) -> (ReadStep, Vec<PricedTick>) {
    let window = step.next.expect("a range read asks for its next page");
    let (ticks, complete) = dense_range_page(window);
    let answered = read.accept_page(
        window.from_ms,
        window.to_ms,
        complete,
        ticks.len(),
        &ticks,
        page_bound,
    );
    (answered, ticks)
}

/// The ticks `pages` hold, newest page first, oldest first.
fn pages_oldest_first(pages: &[Vec<PricedTick>]) -> Vec<PricedTick> {
    pages.iter().rev().flatten().copied().collect()
}

#[test]
fn a_range_load_builds_the_bars_the_chart_misses_once() {
    let page_bound = chart_read_page_bound(PAGE_BOUND);
    let (mut read, mut step) = ChartTickRead::start(
        TickGrouping::Range(thousand_tick_range()),
        QuoteSchedule::default(),
        NOW_MS,
        page_bound,
        MAX_PANE_BARS,
    );
    let mut pages: Vec<Vec<PricedTick>> = Vec::new();
    let opening = loop {
        assert!(
            pages.len() < MAX_ANSWERED_PAGES,
            "the range opening drew within {MAX_ANSWERED_PAGES} pages"
        );
        let (answered, ticks) = answer_dense_range_page(&mut read, step, page_bound);
        pages.push(ticks);
        step = answered;
        if let Some(draw) = step.draw.take() {
            break draw;
        }
    };
    assert_eq!(opening.phase, DrawPhase::Opening);
    let opening_bars = opening.bars.len();

    let mut step = read.request_older(RANGE_OLDER_BARS, page_bound);
    let mut draws = 0usize;
    let mut older_pages = 0usize;
    let mut first_exact_page = None;
    let draw = loop {
        assert!(
            older_pages < MAX_ANSWERED_PAGES,
            "the older range load drew within {MAX_ANSWERED_PAGES} pages"
        );
        let (answered, ticks) = answer_dense_range_page(&mut read, step, page_bound);
        pages.push(ticks);
        step = answered;
        older_pages += 1;
        if first_exact_page.is_none() {
            let exact_missing = range_bars(&pages_oldest_first(&pages), thousand_tick_range())
                .len()
                .saturating_sub(opening_bars);
            if exact_missing >= RANGE_OLDER_BARS {
                first_exact_page = Some(older_pages);
            }
        }
        if let Some(draw) = step.draw.take() {
            draws += 1;
            break draw;
        }
    };

    assert_eq!(draws, 1, "the older load publishes one draw");
    assert_eq!(draw.phase, DrawPhase::Rebuilt);
    assert!(
        draw.bars.len() >= opening_bars + RANGE_OLDER_BARS,
        "the rebuild holds the bars the chart missed: {} for {opening_bars} drawn",
        draw.bars.len()
    );
    assert_eq!(
        bar_facts(&draw.bars),
        bar_facts(&range_bars(
            &pages_oldest_first(&pages),
            thousand_tick_range()
        )),
        "the rebuild draws the whole series the load took"
    );
    let first_exact_page = first_exact_page.expect("the load reached its older bars");
    assert!(
        older_pages <= first_exact_page + 2,
        "the load answered {older_pages} older pages, past the exact count reached on page {first_exact_page}"
    );
}

#[test]
fn a_live_bar_during_a_range_load_is_not_counted_as_an_older_one() {
    let page_bound = chart_read_page_bound(PAGE_BOUND);
    let (mut read, mut step) = ChartTickRead::start(
        TickGrouping::Range(thousand_tick_range()),
        QuoteSchedule::default(),
        NOW_MS,
        page_bound,
        MAX_PANE_BARS,
    );
    let mut pages: Vec<Vec<PricedTick>> = Vec::new();
    let opening = loop {
        assert!(
            pages.len() < MAX_ANSWERED_PAGES,
            "the range opening drew within {MAX_ANSWERED_PAGES} pages"
        );
        let (answered, ticks) = answer_dense_range_page(&mut read, step, page_bound);
        pages.push(ticks);
        step = answered;
        if let Some(draw) = step.draw.take() {
            break draw;
        }
    };
    let opening_bars = opening.bars.len();
    let opening_newest = pages
        .iter()
        .flatten()
        .max_by_key(|tick| tick.time_ms)
        .copied()
        .expect("the opening answered pages of ticks");

    let mut older_step = read.request_older(RANGE_OLDER_BARS, page_bound);
    let (answered, older_ticks) = answer_dense_range_page(&mut read, older_step, page_bound);
    pages.push(older_ticks);
    older_step = answered;
    assert!(
        older_step.draw.is_none(),
        "one older page holds fewer bars than the chart misses"
    );

    let live_window = read
        .follow_quote(LIVE_QUOTE_END_MS, page_bound)
        .expect("a drawn range read follows the feed");
    assert_eq!(
        live_window.from_ms, opening_newest.time_ms,
        "the live tail reads from the millisecond of the newest tick the opening took"
    );
    let live_ticks = [
        priced_tick(live_window.from_ms, 100_000),
        priced_tick(live_window.from_ms + RANGE_TICK_SPACING_MS, 200_000),
        priced_tick(live_window.from_ms + 2 * RANGE_TICK_SPACING_MS, 300_000),
    ];
    // The page repeats the tick the opening already took before the fresh live ticks.
    let mut live_page = vec![opening_newest];
    live_page.extend(live_ticks.iter().copied());
    let live = read
        .accept_live_page(
            live_window.from_ms,
            live_window.to_ms,
            true,
            live_ticks.last().map(|tick| tick.time_ms),
            &live_page,
            page_bound,
        )
        .draw
        .expect("the live ticks change the range bars");
    assert_eq!(live.phase, DrawPhase::Live);
    let live_new_bars = live.bars.len().saturating_sub(1);
    assert!(live_new_bars > 0, "a live tick opens a new range bar");

    let mut older_pages = 0usize;
    let draw = loop {
        assert!(
            older_pages < MAX_ANSWERED_PAGES,
            "the older range load drew within {MAX_ANSWERED_PAGES} pages"
        );
        let (answered, ticks) = answer_dense_range_page(&mut read, older_step, page_bound);
        pages.push(ticks);
        older_step = answered;
        older_pages += 1;
        if let Some(draw) = older_step.draw.take() {
            break draw;
        }
    };

    assert_eq!(draw.phase, DrawPhase::Rebuilt);
    assert!(
        draw.bars.len() >= opening_bars + live_new_bars + RANGE_OLDER_BARS,
        "the rebuild still holds the bars the chart missed after the live bars it drew"
    );
    let mut all_ticks = pages_oldest_first(&pages);
    all_ticks.extend(live_ticks);
    assert_eq!(
        bar_facts(&draw.bars),
        bar_facts(&range_bars(&all_ticks, thousand_tick_range())),
        "the rebuild holds the live ticks and every older tick it took"
    );
}

#[test]
fn a_range_walk_that_ends_draws_the_older_pages_it_holds() {
    let (mut read, step) = ChartTickRead::start(
        TickGrouping::Range(ten_tick_range()),
        QuoteSchedule::default(),
        NOW_MS,
        PAGE_BOUND,
        MAX_PANE_BARS,
    );
    let newest = step.next.expect("the read asks for its newest window");
    let opening_ticks = stepped_ticks(
        newest.from_ms,
        Decimal::new(NEWEST_PAGE_PRICE, 0),
        RANGE_PAGE_TICKS,
    );
    let step = read.accept_page(
        newest.from_ms,
        newest.to_ms,
        true,
        opening_ticks.len(),
        &opening_ticks,
        PAGE_BOUND,
    );
    assert!(step.draw.is_some(), "the newest page fills the pane");

    let step = read.request_older(MAX_PANE_BARS, PAGE_BOUND);
    let older = step.next.expect("the older read asks for a window");
    let older_ticks = stepped_ticks(
        older.from_ms,
        Decimal::new(OLDER_PAGE_PRICE, 0),
        ENDED_RANGE_OLDER_TICKS,
    );
    let step = read.accept_page(
        older.from_ms,
        older.to_ms,
        true,
        older_ticks.len(),
        &older_ticks,
        PAGE_BOUND,
    );
    assert!(
        step.draw.is_none(),
        "the page holds fewer bars than the pane of older bars the walk asks for"
    );
    assert!(step.next.is_some(), "the walk asks for the page before it");

    let abandoned = read.abandon();
    let draw = abandoned
        .draw
        .expect("the ended walk draws the older pages it holds");
    assert_eq!(draw.phase, DrawPhase::Rebuilt);
    assert!(!draw.more);
    assert!(abandoned.next.is_none());
    let mut taken_ticks = older_ticks;
    taken_ticks.extend(opening_ticks);
    assert_eq!(
        bar_facts(&draw.bars),
        bar_facts(&range_bars(&taken_ticks, ten_tick_range())),
        "every tick taken is in the series the walk draws"
    );

    let again = read.abandon();
    assert!(again.draw.is_none(), "an ended read draws nothing more");
    assert!(again.next.is_none());
}

/// The flat older pages the quiet range walk case answers before stepping the price back.
const QUIET_RANGE_PAGES: usize = 40;

/// Ticks at `price` one [`RANGE_TICK_SPACING_MS`] apart that fill `window`.
fn flat_range_page(window: TickWindow, price: Decimal) -> Vec<PricedTick> {
    let count = usize::try_from(window.span_ms() / RANGE_TICK_SPACING_MS)
        .expect("a window's tick count a usize counts");
    (0..count)
        .map(|index| {
            let steps = i64::try_from(index).expect("a test's tick index an i64 counts");
            PricedTick {
                time_ms: window.from_ms + RANGE_TICK_SPACING_MS * steps,
                price,
                trade: None,
            }
        })
        .collect()
}

#[test]
fn a_quiet_range_walk_counts_its_bars_ever_more_rarely() {
    let page_bound = 1_000;
    let (mut read, step) = ChartTickRead::start(
        TickGrouping::Range(ten_tick_range()),
        QuoteSchedule::default(),
        NOW_MS,
        page_bound,
        MAX_PANE_BARS,
    );
    let newest = step.next.expect("the read asks for its newest window");
    let opening_ticks = stepped_ticks(
        newest.from_ms,
        Decimal::new(NEWEST_PAGE_PRICE, 0),
        RANGE_PAGE_TICKS,
    );
    let step = read.accept_page(
        newest.from_ms,
        newest.to_ms,
        true,
        opening_ticks.len(),
        &opening_ticks,
        page_bound,
    );
    assert!(step.draw.is_some(), "the newest page fills the pane");

    let mut step = read.request_older(1, page_bound);
    let mut pages = vec![opening_ticks];
    let mut counts = Vec::new();
    let mut counted = read.older_range_ticks_counted;
    for _ in 0..QUIET_RANGE_PAGES {
        let window = step.next.expect("the quiet walk asks for its next page");
        let ticks = flat_range_page(window, Decimal::new(NEWEST_PAGE_PRICE, 0));
        step = read.accept_page(
            window.from_ms,
            window.to_ms,
            true,
            ticks.len(),
            &ticks,
            page_bound,
        );
        assert!(step.draw.is_none(), "a flat older page adds no bar to draw");
        pages.push(ticks);
        if read.older_range_ticks_counted != counted {
            counted = read.older_range_ticks_counted;
            counts.push(counted);
        }
    }
    assert!(
        !counts.is_empty(),
        "a quiet walk makes at least one exact count"
    );
    assert!(
        counts.last().copied().unwrap_or(0) > 1,
        "recounts record the growing older tick count: {counts:?}"
    );
    assert!(
        counts.len() <= QUIET_RANGE_PAGES / 2,
        "a quiet walk counts its bars {} times over {QUIET_RANGE_PAGES} pages",
        counts.len()
    );

    let max_stepped_pages = QUIET_RANGE_PAGES / RANGE_COUNT_GROWTH_DIVISOR + 1;
    let mut stepped_pages = 0usize;
    let draw = loop {
        let Some(window) = step.next else {
            panic!("the walk ended after {stepped_pages} stepped pages instead of drawing");
        };
        assert!(
            stepped_pages < max_stepped_pages,
            "the walk draws within {max_stepped_pages} stepped pages"
        );
        let ticks = stepped_ticks(
            window.from_ms,
            Decimal::new(OLDER_PAGE_PRICE, 0),
            RANGE_PAGE_TICKS,
        );
        step = read.accept_page(
            window.from_ms,
            window.to_ms,
            true,
            ticks.len(),
            &ticks,
            page_bound,
        );
        pages.push(ticks);
        stepped_pages += 1;
        if let Some(draw) = step.draw.take() {
            break draw;
        }
    };

    assert_eq!(draw.phase, DrawPhase::Rebuilt);
    assert_eq!(
        bar_facts(&draw.bars),
        bar_facts(&range_bars(&pages_oldest_first(&pages), ten_tick_range())),
        "the rebuild draws the whole series the walk took"
    );
    assert_eq!(
        read.older_range_ticks_counted, 0,
        "the rebuild clears the count it replaced"
    );
}

#[test]
fn an_empty_older_page_on_a_range_read_keeps_walking_instead_of_rebuilding_the_same_bars() {
    let (mut read, step) = ChartTickRead::start(
        TickGrouping::Range(ten_tick_range()),
        QuoteSchedule::default(),
        NOW_MS,
        PAGE_BOUND,
        MAX_PANE_BARS,
    );
    let newest = step.next.expect("the read asks for its newest window");
    let opening_ticks = stepped_ticks(
        newest.from_ms,
        Decimal::new(NEWEST_PAGE_PRICE, 0),
        RANGE_PAGE_TICKS,
    );
    let step = read.accept_page(
        newest.from_ms,
        newest.to_ms,
        true,
        opening_ticks.len(),
        &opening_ticks,
        PAGE_BOUND,
    );
    assert!(step.draw.is_some(), "the newest page fills the pane");

    let step = read.request_older(MAX_PANE_BARS, PAGE_BOUND);
    let first_older = step.next.expect("an older window is asked");
    let mut step = read.accept_page(
        first_older.from_ms,
        first_older.to_ms,
        true,
        0,
        &[],
        PAGE_BOUND,
    );

    // A rebuilt draw would hand the chart the bars it already draws and leave `oldest_tick_ms`
    // where it was, so every older scroll would ask that same empty window again.
    assert!(
        step.draw.is_none(),
        "an empty older page draws nothing instead of rebuilding the bars the chart holds"
    );
    let next_older = step.next.expect("the walk continues to an older window");
    assert_eq!(
        next_older.to_ms, first_older.from_ms,
        "the empty window steps the walk back instead of repeating it"
    );

    // Twenty pages is more than the empty-window limit a walk that finds nothing older stops at,
    // so a read that keeps asking the same window fails here instead of looping forever.
    for _ in 0..20 {
        if step.draw.is_some() {
            break;
        }
        let window = step.next.expect("the walk asks for its next empty window");
        step = read.accept_page(window.from_ms, window.to_ms, true, 0, &[], PAGE_BOUND);
    }

    let draw = step.draw.expect("the empty walk ends instead of looping");
    assert_eq!(draw.phase, DrawPhase::Older);
    assert!(draw.bars.is_empty(), "no older tick was found to draw");
    assert!(!draw.more, "the walk that found nothing older is over");
}

#[test]
fn a_range_read_of_a_price_that_never_moves_walks_its_empty_windows() {
    let (mut driven, step) = DrivenRead::start(
        TickGrouping::Range(ten_tick_range()),
        TickFeed::only_newest(NOW_MS),
        PAGE_BOUND,
    );

    let step = driven.read_until_draw(step, PAGE_BOUND);

    // The fake feed prices every tick at 100, so no tick ever leaves the one bar a range read draws:
    // the pane never fills, and the read walks its empty windows before it draws what it holds.
    let draw = step.draw.expect("the read ends and draws");
    assert_eq!(draw.phase, DrawPhase::Opening);
    assert_eq!(draw.bars.len(), 1);
    assert_eq!(draw.bars[0].volume, 1, "the one tick it read");
    assert!(!draw.more);
    assert_eq!(
        driven.tally.pages.len(),
        1 + usize::from(EMPTY_WINDOW_LIMIT)
    );
}

/// The frame bound of the bridge's default transfer profile.
const DEFAULT_FRAME_BYTES: u32 = 8 * 1024 * 1024;

#[test]
fn a_page_bound_keeps_every_raw_page_inside_one_frame() {
    assert_eq!(
        frame_page_bound(262_144, DEFAULT_FRAME_BYTES),
        52_422,
        "an eight-mebibyte frame holds this many raw ticks at the wire's widest tick"
    );
    assert_eq!(
        frame_page_bound(5_000, DEFAULT_FRAME_BYTES),
        5_000,
        "a page limit below the frame's wins"
    );
    assert_eq!(
        frame_page_bound(262_144, 1_024),
        1,
        "a frame too small still asks one tick"
    );
}

#[test]
fn a_chart_read_page_keeps_a_dense_page_quick_to_read() {
    assert_eq!(
        chart_read_page_bound(PAGE_BOUND),
        CHART_READ_PAGE_TICKS,
        "a chart read asks no page of ticks wider than it reads quickly"
    );
    assert_eq!(
        chart_read_page_bound(5_000),
        5_000,
        "a page bound below the read's own wins"
    );
}

#[test]
fn a_dense_thousand_tick_read_never_truncates_a_frame_sized_page() {
    let page_bound = frame_page_bound(PAGE_BOUND, DEFAULT_FRAME_BYTES);
    let (mut driven, step) = DrivenRead::start(
        TickGrouping::Ticks(1_000),
        TickFeed::even(NOW_MS, 2),
        page_bound,
    );

    let step = driven.read_until_draw(step, page_bound);

    assert_eq!(
        driven.tally.truncated_pages(),
        0,
        "no page is read twice: {:?}",
        driven.tally.pages
    );
    assert!(
        driven
            .tally
            .pages
            .iter()
            .all(|ticks| *ticks * RAW_TICK_WIRE_BYTES <= DEFAULT_FRAME_BYTES as usize),
        "every page fits one frame: {:?}",
        driven.tally.pages
    );
    assert_eq!(
        driven.tally.pages.len(),
        MAX_OPENING_PAGES,
        "a pane of half a million ticks draws at the page cap: {:?}",
        driven.tally.pages
    );
    let draw = step.draw.expect("the read draws the pages it holds");
    assert!(
        draw.bars.len() < MAX_PANE_BARS,
        "the pages hold fewer bars than the pane: {}",
        draw.bars.len()
    );
}

/// The end of the live windows the live cases follow: five seconds past the newest instant the
/// bridge is known to have reached.
const LIVE_QUOTE_END_MS: i64 = NOW_MS + 5_000;

/// The ticks that fill a pane of the live cases' one-tick bar read: one bar a tick.
const PANE_TICKS_OF_ONE_TICK_BARS: usize = MAX_PANE_BARS;

/// The ticks one bar of the live cases' N-tick read groups.
const TICKS_PER_LIVE_BAR: u32 = 10;

/// The ticks that fill a pane of ten-tick bars: a whole number of bars, so the newest bar the
/// opening draws is whole.
const PANE_TICKS_OF_TEN_TICK_BARS: usize = 5_000;

/// A millisecond: how far one step moves a live window, and the one millisecond a page cut for size
/// answers of its window's start.
const ONE_MILLISECOND: i64 = 1;

/// The facts a published bar carries, which a case compares bars by.
type BarFacts = (i64, Decimal, Decimal, Decimal, Decimal, u64);

/// What each of `bars` holds, oldest first.
fn bar_facts(bars: &[TickBar]) -> Vec<BarFacts> {
    bars.iter()
        .map(|bar| {
            (
                bar.time_s, bar.open, bar.high, bar.low, bar.close, bar.volume,
            )
        })
        .collect()
}

/// `count` ticks of the fake feed `spacing_ms` apart from `oldest_ms`.
fn spaced_ticks(oldest_ms: i64, spacing_ms: i64, count: usize) -> Vec<PricedTick> {
    (0..count)
        .map(|index| {
            let steps = i64::try_from(index).expect("a test's tick index an i64 counts");
            feed_tick(oldest_ms + spacing_ms * steps)
        })
        .collect()
}

/// `ticks` with every tick carrying a buy trade of one lot at its own time and price.
fn traded(ticks: Vec<PricedTick>) -> Vec<PricedTick> {
    ticks
        .into_iter()
        .map(|tick| PricedTick {
            trade: Some(FootprintTick {
                time_ms: tick.time_ms,
                price: tick.price,
                volume: Decimal::ONE,
                side: TickSide::Buy,
            }),
            ..tick
        })
        .collect()
}

/// The trades `ticks` carry, oldest first.
fn trades_of(ticks: &[PricedTick]) -> Vec<FootprintTick> {
    ticks.iter().filter_map(|tick| tick.trade).collect()
}

/// Answers the newest window of a `grouping` read with `pane_ticks` ticks made by `ticks_of`,
/// spread evenly enough that one page holds them, and returns the read, the draw they filled the
/// pane with and the ticks.
fn opening_page(
    grouping: TickGrouping,
    pane_ticks: usize,
    ticks_of: fn(Vec<PricedTick>) -> Vec<PricedTick>,
) -> (ChartTickRead, TickBarsDraw, Vec<PricedTick>) {
    let (mut read, step) = ChartTickRead::start(
        grouping,
        QuoteSchedule::default(),
        NOW_MS,
        PAGE_BOUND,
        MAX_PANE_BARS,
    );
    let newest = step.next.expect("the read asks for its newest window");
    let pane_count = i64::try_from(pane_ticks).expect("a test's tick count an i64 counts");
    let spacing_ms = (FIRST_WINDOW_MS / pane_count).max(1);
    let ticks = ticks_of(spaced_ticks(newest.from_ms, spacing_ms, pane_ticks));
    let step = read.accept_page(
        newest.from_ms,
        newest.to_ms,
        true,
        ticks.len(),
        &ticks,
        PAGE_BOUND,
    );
    let draw = step
        .draw
        .expect("a pane of ticks fills the pane in one page");
    (read, draw, ticks)
}

/// A read of `grouping` that has drawn: `pane_ticks` fake-feed ticks answer its newest window,
/// spread evenly enough that one page holds them, and return the draw they filled the pane with.
fn drawn_read(grouping: TickGrouping, pane_ticks: usize) -> (ChartTickRead, TickBarsDraw) {
    let (read, draw, _) = opening_page(grouping, pane_ticks, std::convert::identity);
    (read, draw)
}

#[test]
fn a_range_read_folds_live_ticks_into_its_newest_bar_and_keeps_them_for_a_rebuild() {
    let (mut read, step) = ChartTickRead::start(
        TickGrouping::Range(ten_tick_range()),
        QuoteSchedule::default(),
        NOW_MS,
        PAGE_BOUND,
        MAX_PANE_BARS,
    );
    let newest = step.next.expect("the read asks for its newest window");
    let opening_ticks = traded(stepped_ticks(
        newest.from_ms,
        Decimal::new(NEWEST_PAGE_PRICE, 0),
        RANGE_PAGE_TICKS,
    ));
    let step = read.accept_page(
        newest.from_ms,
        newest.to_ms,
        true,
        opening_ticks.len(),
        &opening_ticks,
        PAGE_BOUND,
    );
    let opening = step.draw.expect("the newest page fills the pane");
    assert_eq!(opening.raw_bar_trades().len(), opening.bars.len());

    let live_window = read
        .follow_quote(LIVE_QUOTE_END_MS, PAGE_BOUND)
        .expect("a drawn read follows the feed");
    assert_eq!(
        live_window.from_ms,
        opening_ticks
            .last()
            .expect("the opening page carries a tick")
            .time_ms,
        "the live tail reads from the millisecond of the newest tick the read took"
    );
    assert_eq!(live_window.to_ms, LIVE_QUOTE_END_MS);

    // One range above the newest opening price, then a jump over three ranges and a break down.
    let live_ticks = [
        PricedTick {
            time_ms: NOW_MS + 1,
            price: Decimal::new(1_600, 0),
            trade: None,
        },
        PricedTick {
            time_ms: NOW_MS + 101,
            price: Decimal::new(1_601, 0),
            trade: None,
        },
        PricedTick {
            time_ms: NOW_MS + 201,
            price: Decimal::new(1_604, 0),
            trade: None,
        },
        PricedTick {
            time_ms: NOW_MS + 301,
            price: Decimal::new(1_590, 0),
            trade: None,
        },
    ];
    let step = read.accept_live_page(
        live_window.from_ms,
        live_window.to_ms,
        true,
        live_ticks.last().map(|tick| tick.time_ms),
        &live_ticks,
        PAGE_BOUND,
    );

    let live = step.draw.expect("the live ticks change bars");
    assert_eq!(live.raw_bar_trades().len(), live.bars.len());
    assert!(
        live.raw_bar_trades().concat().is_empty(),
        "the live ticks carry no trade"
    );
    assert_eq!(live.phase, DrawPhase::Live);
    assert_eq!(live.phase.as_str(), "live");
    assert!(live.more, "an older scroll is still open");
    let mut opening_and_live = opening_ticks.clone();
    opening_and_live.extend(live_ticks.iter().copied());
    let mut published = opening.bars[..opening.bars.len() - 1].to_vec();
    published.extend(live.bars.iter().copied());
    assert_eq!(
        bar_facts(&published),
        bar_facts(&range_bars(&opening_and_live, ten_tick_range())),
        "the live bars continue the series from the newest bar the opening drew"
    );

    let step = read.request_older(MAX_PANE_BARS, PAGE_BOUND);
    let older_window = step.next.expect("the older read asks for its window");
    let older_ticks = traded(stepped_ticks(
        older_window.from_ms,
        Decimal::new(OLDER_PAGE_PRICE, 0),
        RANGE_PAGE_TICKS,
    ));
    let step = read.accept_page(
        older_window.from_ms,
        older_window.to_ms,
        true,
        older_ticks.len(),
        &older_ticks,
        PAGE_BOUND,
    );

    let rebuilt = step.draw.expect("the older page rebuilds the series");
    assert_eq!(rebuilt.phase, DrawPhase::Rebuilt);
    let mut whole_series = older_ticks.clone();
    whole_series.extend(opening_ticks.iter().copied());
    whole_series.extend(live_ticks.iter().copied());
    assert_eq!(
        bar_facts(&rebuilt.bars),
        bar_facts(&range_bars(&whole_series, ten_tick_range())),
        "the live ticks survive the rebuild instead of ending where the opening read ended"
    );
    assert_eq!(rebuilt.raw_bar_trades().len(), rebuilt.bars.len());
    assert_eq!(rebuilt.raw_bar_trades().concat(), trades_of(&whole_series));

    let live_window = read
        .follow_quote(LIVE_QUOTE_END_MS + MILLISECONDS_PER_SECOND, PAGE_BOUND)
        .expect("the live tail asks for the ticks newer than the rebuilt series");
    let newest_live_tick = *live_ticks.last().expect("the live page carries a tick");
    assert_eq!(
        live_window.from_ms, newest_live_tick.time_ms,
        "from the millisecond of the newest live tick the read took"
    );
    // The page repeats the tick the read already took before the fresh one that folds into the
    // newest bar.
    let taken_tick = PricedTick {
        time_ms: live_window.from_ms,
        price: newest_live_tick.price,
        trade: None,
    };
    let fold_tick = PricedTick {
        time_ms: live_window.from_ms + ONE_MILLISECOND,
        price: newest_live_tick.price,
        trade: None,
    };
    let step = read.accept_live_page(
        live_window.from_ms,
        live_window.to_ms,
        true,
        Some(fold_tick.time_ms),
        &[taken_tick, fold_tick],
        PAGE_BOUND,
    );

    let folded = step.draw.expect("the live tick folds into the newest bar");
    let rebuilt_newest = rebuilt.bars.last().expect("the rebuild draws bars");
    assert_eq!(folded.phase, DrawPhase::Live);
    assert_eq!(
        folded.bars.len(),
        1,
        "a tick at the newest bar's own price opens no bar"
    );
    assert_eq!(
        folded.bars[0].open, rebuilt_newest.open,
        "it folds onto the bar the rebuild left forming"
    );
    assert_eq!(folded.bars[0].volume, rebuilt_newest.volume + 1);
}

/// Ticks one bar of the trade-carrying cases groups.
const TEN_TICKS: u32 = 10;
/// Ticks the trade-carrying opening answers its newest window with: a pane of ten-tick bars plus
/// the three ticks an N-tick read holds back for the page before them.
const OPENING_TRADE_TICKS: usize = 5_003;
/// Ticks an N-tick opening holds back: the short first bar the page before them completes.
const HELD_BACK_TICKS: usize = 3;
/// Ticks the trade-carrying older page answers its window with.
const OLDER_TRADE_TICKS: usize = 27;
/// Ticks the live page of the trade-carrying case answers with: the tail of the former forming
/// bar, one whole bar and the start of the next.
const LIVE_TRADE_TICKS: usize = 12;

/// Answers the newest window of an N-tick read of `ticks_per_bar` with `opening_ticks` traded
/// ticks, and returns the read with the draw they filled the pane with.
fn traded_opening(
    ticks_per_bar: u32,
    opening_ticks: usize,
) -> (ChartTickRead, TickBarsDraw, Vec<PricedTick>) {
    opening_page(TickGrouping::Ticks(ticks_per_bar), opening_ticks, traded)
}

#[test]
fn an_n_tick_opening_draw_carries_each_bars_trades_and_its_live_draw_the_added_ones() {
    let (mut read, opening, ticks) = traded_opening(TEN_TICKS, OPENING_TRADE_TICKS);

    assert_eq!(opening.bars.len(), MAX_PANE_BARS);
    let opening_trades = opening.raw_bar_trades();
    assert_eq!(opening_trades.len(), MAX_PANE_BARS);
    for (index, bar) in opening.bars.iter().enumerate() {
        assert_eq!(
            bar.volume,
            u64::try_from(opening_trades[index].len())
                .expect("a bar's trade count fits its volume"),
            "bar {index} carries every trade its ticks made"
        );
    }
    assert_eq!(
        opening_trades.concat(),
        trades_of(&ticks[HELD_BACK_TICKS..])
    );

    let live_window = read
        .follow_quote(LIVE_QUOTE_END_MS, PAGE_BOUND)
        .expect("a drawn read follows the feed");
    let newest_opening_tick = *ticks.last().expect("the opening answers a page of ticks");
    assert_eq!(
        live_window.from_ms, newest_opening_tick.time_ms,
        "the live tail reads from the millisecond of the newest tick the opening took"
    );
    let live_ticks = traded(spaced_ticks(
        live_window.from_ms,
        ONE_MILLISECOND,
        LIVE_TRADE_TICKS,
    ));
    // The page repeats the tick the opening already took before the fresh live ticks.
    let mut live_page = vec![newest_opening_tick];
    live_page.extend(live_ticks.iter().copied());
    let step = read.accept_live_page(
        live_window.from_ms,
        live_window.to_ms,
        true,
        live_ticks.last().map(|tick| tick.time_ms),
        &live_page,
        PAGE_BOUND,
    );

    let live = step.draw.expect("the live ticks change bars");
    assert_eq!(live.phase, DrawPhase::Live);
    assert_eq!(live.bars.len(), 3);
    assert_eq!(
        live.raw_bar_trades(),
        vec![
            Vec::new(),
            trades_of(&live_ticks[..usize::try_from(TEN_TICKS).expect("tick count fits usize")]),
            trades_of(&live_ticks[usize::try_from(TEN_TICKS).expect("tick count fits usize")..]),
        ],
        "the former forming bar gained no trade, the next bar holds a whole bar of them"
    );
}

#[test]
fn an_n_tick_older_draw_carries_the_trades_of_the_ticks_it_joins() {
    let (mut read, _opening, opening_ticks) = traded_opening(TEN_TICKS, OPENING_TRADE_TICKS);

    let step = read.request_older(MAX_PANE_BARS, PAGE_BOUND);
    let window = step.next.expect("the older read asks for its window");
    let older_count = i64::try_from(OLDER_TRADE_TICKS).expect("a test's tick count an i64 counts");
    let spacing_ms = ((window.to_ms - window.from_ms) / older_count).max(1);
    let older_ticks = traded(spaced_ticks(window.from_ms, spacing_ms, OLDER_TRADE_TICKS));
    let step = read.accept_page(
        window.from_ms,
        window.to_ms,
        true,
        older_ticks.len(),
        &older_ticks,
        PAGE_BOUND,
    );

    let older = step.draw.expect("the older page draws its bars");
    assert_eq!(older.phase, DrawPhase::Older);
    assert_eq!(older.bars.len(), 3);
    assert_eq!(older.raw_bar_trades().len(), older.bars.len());
    let mut expected = trades_of(&older_ticks);
    expected.extend(trades_of(&opening_ticks[..HELD_BACK_TICKS]));
    assert_eq!(older.raw_bar_trades().concat(), expected);
}

#[test]
fn a_live_page_in_flight_holds_the_quotes_that_arrive_meanwhile() {
    let (mut undrawn, step) = ChartTickRead::start(
        TickGrouping::Ticks(1),
        QuoteSchedule::default(),
        NOW_MS,
        PAGE_BOUND,
        MAX_PANE_BARS,
    );
    assert!(
        undrawn
            .follow_quote(LIVE_QUOTE_END_MS, PAGE_BOUND)
            .is_none(),
        "a read that has not drawn follows nothing"
    );
    assert!(
        step.next.is_some(),
        "the opening walk still asks for its pages"
    );

    let (mut read, _) = drawn_read(TickGrouping::Ticks(1), PANE_TICKS_OF_ONE_TICK_BARS);
    let window = read
        .follow_quote(LIVE_QUOTE_END_MS, PAGE_BOUND)
        .expect("the first quote asks for its window");
    assert!(
        read.follow_quote(LIVE_QUOTE_END_MS + 1_000, PAGE_BOUND)
            .is_none(),
        "the live page in flight holds the quote"
    );

    let ticks = [feed_tick(window.from_ms)];
    let step = read.accept_live_page(
        window.from_ms,
        window.to_ms,
        true,
        Some(window.from_ms),
        &ticks,
        PAGE_BOUND,
    );

    let next = step
        .next
        .expect("the quote that arrived meanwhile asks further");
    assert_eq!(
        next.from_ms, window.from_ms,
        "from the millisecond of the tick the page took"
    );
    assert_eq!(
        next.to_ms,
        LIVE_QUOTE_END_MS + 1_000,
        "to the furthest end quoted"
    );
}

#[test]
fn a_truncated_live_page_takes_the_ticks_before_its_newest_answered_millisecond() {
    let (mut read, _) = drawn_read(TickGrouping::Ticks(1), PANE_TICKS_OF_ONE_TICK_BARS);
    let window = read
        .follow_quote(LIVE_QUOTE_END_MS, PAGE_BOUND)
        .expect("a drawn read follows the feed");
    let cut_ms = window.from_ms + ONE_MILLISECOND;
    // The page repeats the tick the opening already took at the window's first millisecond, then
    // carries the fresh tick that opens the bar before the cut.
    let priced = [
        feed_tick(window.from_ms),
        priced_tick(window.from_ms, 101),
        priced_tick(cut_ms, 102),
        priced_tick(cut_ms, 103),
    ];

    let step = read.accept_live_page(
        window.from_ms,
        window.to_ms,
        false,
        Some(cut_ms),
        &priced,
        PAGE_BOUND,
    );

    let live = step.draw.expect("the ticks before the cut are taken");
    assert_eq!(live.phase, DrawPhase::Live);
    assert_eq!(
        live.bars.len(),
        2,
        "the bar the opening drew and the one the taken tick opens"
    );
    assert_eq!(
        live.bars[1].close,
        Decimal::new(101, 0),
        "the ticks of the millisecond the page was cut in are not taken"
    );
    let next = step.next.expect("the live tail asks on from the cut");
    assert_eq!(next.from_ms, cut_ms, "from the millisecond it was cut at");
    assert_eq!(next.to_ms, LIVE_QUOTE_END_MS);
}

#[test]
fn a_truncated_live_page_cut_inside_its_first_millisecond_stalls_the_tail() {
    let (mut read, _) = drawn_read(TickGrouping::Ticks(1), PANE_TICKS_OF_ONE_TICK_BARS);
    let window = read
        .follow_quote(LIVE_QUOTE_END_MS, PAGE_BOUND)
        .expect("a drawn read follows the feed");
    let priced = [
        PricedTick {
            time_ms: window.from_ms,
            price: Decimal::new(101, 0),
            trade: None,
        },
        PricedTick {
            time_ms: window.from_ms,
            price: Decimal::new(102, 0),
            trade: None,
        },
    ];

    let step = read.accept_live_page(
        window.from_ms,
        window.to_ms,
        false,
        Some(window.from_ms),
        &priced,
        PAGE_BOUND,
    );

    assert!(
        step.stalled,
        "no tick can be taken without hiding the one that cut the page"
    );
    assert!(step.draw.is_none(), "a stalled tail draws nothing");
    assert!(step.next.is_none(), "a stalled tail asks nothing");
    assert!(
        read.follow_quote(LIVE_QUOTE_END_MS + 1_000, PAGE_BOUND)
            .is_none(),
        "a stalled tail stays stalled"
    );
}

#[test]
fn a_live_tick_opens_a_new_bar_when_the_opening_newest_bar_is_whole() {
    let (mut read, opening) = drawn_read(
        TickGrouping::Ticks(TICKS_PER_LIVE_BAR),
        PANE_TICKS_OF_TEN_TICK_BARS,
    );
    let newest_bar = *opening
        .bars
        .last()
        .expect("the opening draws a pane of bars");
    assert_eq!(
        newest_bar.volume,
        u64::from(TICKS_PER_LIVE_BAR),
        "the newest bar the opening drew is whole"
    );

    let window = read
        .follow_quote(LIVE_QUOTE_END_MS, PAGE_BOUND)
        .expect("a drawn read follows the feed");
    // The page repeats the tick the opening already took before the live tick that opens a bar.
    let ticks = [
        feed_tick(window.from_ms),
        feed_tick(window.from_ms + ONE_MILLISECOND),
    ];
    let step = read.accept_live_page(
        window.from_ms,
        window.to_ms,
        true,
        ticks.last().map(|tick| tick.time_ms),
        &ticks,
        PAGE_BOUND,
    );

    let live = step.draw.expect("the live tick opens a bar");
    assert_eq!(live.phase, DrawPhase::Live);
    assert_eq!(
        live.bars.len(),
        2,
        "the whole bar stands and the tick opens one after it"
    );
    assert_eq!(
        bar_facts(&live.bars[..1]),
        bar_facts(&[newest_bar]),
        "a whole bar takes no more tick"
    );
    assert_eq!(live.bars[1].volume, 1, "the new bar holds the one tick");
}

#[test]
fn a_live_page_for_another_window_is_ignored_and_an_abandoned_one_is_asked_again() {
    let (mut read, _) = drawn_read(TickGrouping::Ticks(1), PANE_TICKS_OF_ONE_TICK_BARS);
    let window = read
        .follow_quote(LIVE_QUOTE_END_MS, PAGE_BOUND)
        .expect("a drawn read follows the feed");

    let ignored = read.accept_live_page(
        window.from_ms - ONE_MILLISECOND,
        window.to_ms,
        true,
        None,
        &[],
        PAGE_BOUND,
    );

    assert!(ignored.draw.is_none());
    assert!(ignored.next.is_none());
    assert!(!ignored.stalled);
    assert!(
        read.follow_quote(LIVE_QUOTE_END_MS, PAGE_BOUND).is_none(),
        "the live window in flight is still the one asked for"
    );

    read.abandon_live();

    assert_eq!(
        read.follow_quote(LIVE_QUOTE_END_MS, PAGE_BOUND),
        Some(window),
        "the abandoned window is asked again"
    );
}

/// The newest opening tick of the live-cursor cases: a millisecond before a second boundary, so the
/// fresh tick after it opens the next second's bar, and the one tick of its millisecond.
const LIVE_CURSOR_NEWEST_MS: i64 = NOW_MS - 5 * MILLISECONDS_PER_SECOND - ONE_MILLISECOND;

/// The prices the live-cursor cases' opening ticks carry, oldest first.
const LIVE_CURSOR_OPENING_PRICES: [i64; 4] = [100, 101, 102, 103];

/// The prices the live-cursor cases' fresh live ticks carry, oldest first: the tick at the opening's
/// newest millisecond and the one a millisecond after it.
const LIVE_CURSOR_FRESH_PRICES: [i64; 2] = [104, 105];

/// The spacing of the live-cursor cases' tick-bar and range-bar opening ticks: one millisecond, so
/// the opening's newest millisecond holds one tick alone.
const LIVE_CURSOR_OPENING_SPACING_MS: i64 = ONE_MILLISECOND;

/// The spacing of the live-cursor cases' seconds-bar opening ticks: a second, so every opening tick
/// sits in its own second block and the newest at a block's end.
const LIVE_CURSOR_SECONDS_SPACING_MS: i64 = MILLISECONDS_PER_SECOND;

/// The ticks one bar of the live-cursor cases' tick grouping holds.
const LIVE_CURSOR_TICKS_PER_BAR: u32 = 2;

/// The seconds one bar of the live-cursor cases' seconds grouping covers.
const LIVE_CURSOR_SECONDS_PER_BAR: u32 = 1;

/// The bars the live-cursor cases' chart shows at once: one bar fills its pane, so one page of ticks
/// draws at once.
const LIVE_CURSOR_PANE_BARS: usize = 1;

/// `prices.len()` traded ticks `spacing_ms` apart, the newest at [`LIVE_CURSOR_NEWEST_MS`], oldest
/// first.
fn cursor_ticks(prices: &[i64], spacing_ms: i64) -> Vec<PricedTick> {
    let newest_index = i64::try_from(prices.len() - 1).expect("a test's tick count an i64 counts");
    let oldest_ms = LIVE_CURSOR_NEWEST_MS - newest_index * spacing_ms;
    traded(
        prices
            .iter()
            .enumerate()
            .map(|(index, &price)| {
                let steps = i64::try_from(index).expect("a test's tick index an i64 counts");
                priced_tick(oldest_ms + steps * spacing_ms, price)
            })
            .collect(),
    )
}

/// The opening draw of a `grouping` read whose chart shows one bar at once, answered with `ticks`
/// as the whole of its newest window.
fn one_bar_opening(grouping: TickGrouping, ticks: &[PricedTick]) -> (ChartTickRead, TickBarsDraw) {
    let (mut read, step) = ChartTickRead::start(
        grouping,
        QuoteSchedule::default(),
        NOW_MS,
        PAGE_BOUND,
        LIVE_CURSOR_PANE_BARS,
    );
    let window = step.next.expect("the read asks for its newest window");
    let step = read.accept_page(
        window.from_ms,
        window.to_ms,
        true,
        ticks.len(),
        ticks,
        PAGE_BOUND,
    );
    let draw = step
        .draw
        .expect("a page of ticks fills the chart's one-bar pane");
    (read, draw)
}

/// The live draw a `read` publishes when `page_ticks`, whose newest tick is at `newest_answered_ms`,
/// answer its first live window.
fn live_draw_of_page(
    read: &mut ChartTickRead,
    page_ticks: &[PricedTick],
    newest_answered_ms: i64,
) -> TickBarsDraw {
    let window = read
        .follow_quote(LIVE_QUOTE_END_MS, PAGE_BOUND)
        .expect("a drawn read follows the feed");
    let step = read.accept_live_page(
        window.from_ms,
        window.to_ms,
        true,
        Some(newest_answered_ms),
        page_ticks,
        PAGE_BOUND,
    );
    step.draw.expect("the fresh live ticks change the bars")
}

/// Checks that `opening` — ending with the one tick of [`LIVE_CURSOR_NEWEST_MS`] — followed by a
/// live page that repeats that millisecond with its fresh tick and one tick a millisecond later
/// leaves the bars and trades of a read that opened on all of them.
fn assert_repeated_millisecond_matches_opening_on_all_ticks(
    grouping: TickGrouping,
    opening: &[PricedTick],
) {
    let (mut read, opening_draw) = one_bar_opening(grouping, opening);
    let newest_opening_tick = *opening.last().expect("the opening holds ticks");
    let fresh = traded(vec![
        priced_tick(newest_opening_tick.time_ms, LIVE_CURSOR_FRESH_PRICES[0]),
        priced_tick(
            newest_opening_tick.time_ms + ONE_MILLISECOND,
            LIVE_CURSOR_FRESH_PRICES[1],
        ),
    ]);
    let newest_fresh_tick = *fresh.last().expect("the live page carries a fresh tick");
    let mut page = vec![newest_opening_tick];
    page.extend(fresh.iter().copied());
    let live = live_draw_of_page(&mut read, &page, newest_fresh_tick.time_ms);

    let (_, earlier_bars) = opening_draw
        .bars
        .split_last()
        .expect("the opening draws the bars of its ticks");
    let opening_trades = opening_draw.raw_bar_trades();
    let (replaced_trades, earlier_trades) = opening_trades
        .split_last()
        .expect("every drawn bar carries its trades");
    let live_trades = live.raw_bar_trades();
    let (first_live_trades, later_live_trades) = live_trades
        .split_first()
        .expect("the live draw carries the trades of its changed bar");
    let mut published_bars = earlier_bars.to_vec();
    published_bars.extend(live.bars.iter().copied());
    // A live draw's first bar replaces the opening's newest bar, but its first trades entry holds
    // only the trades the live ticks added, so they join the opening trades of the bar it replaces.
    let mut published_trades = earlier_trades.to_vec();
    let mut merged_trades = replaced_trades.clone();
    merged_trades.extend(first_live_trades.iter().cloned());
    published_trades.push(merged_trades);
    published_trades.extend(later_live_trades.iter().cloned());
    let mut all_ticks = opening.to_vec();
    all_ticks.extend(fresh);
    let (_, all_draw) = one_bar_opening(grouping, &all_ticks);

    assert_eq!(
        bar_facts(&published_bars),
        bar_facts(&all_draw.bars),
        "the live page repeating the millisecond draws the bars of all the ticks"
    );
    assert_eq!(
        published_trades,
        all_draw.raw_bar_trades(),
        "the live page repeating the millisecond draws the trades of all the ticks"
    );
}

#[test]
fn a_live_page_repeating_the_newest_millisecond_matches_an_opening_on_all_ticks_of_tick_bars() {
    assert_repeated_millisecond_matches_opening_on_all_ticks(
        TickGrouping::Ticks(LIVE_CURSOR_TICKS_PER_BAR),
        &cursor_ticks(&LIVE_CURSOR_OPENING_PRICES, LIVE_CURSOR_OPENING_SPACING_MS),
    );
}

#[test]
fn a_live_page_repeating_the_newest_millisecond_matches_an_opening_on_all_ticks_of_seconds_bars() {
    assert_repeated_millisecond_matches_opening_on_all_ticks(
        TickGrouping::Seconds(LIVE_CURSOR_SECONDS_PER_BAR),
        &cursor_ticks(&LIVE_CURSOR_OPENING_PRICES, LIVE_CURSOR_SECONDS_SPACING_MS),
    );
}

#[test]
fn a_live_page_repeating_the_newest_millisecond_matches_an_opening_on_all_ticks_of_range_bars() {
    assert_repeated_millisecond_matches_opening_on_all_ticks(
        TickGrouping::Range(ten_tick_range()),
        &cursor_ticks(&LIVE_CURSOR_OPENING_PRICES, LIVE_CURSOR_OPENING_SPACING_MS),
    );
}

/// A drawn one-tick read and the live window its first quote asks for.
fn drawn_one_tick_live_window() -> (ChartTickRead, TickWindow) {
    let (mut read, _) = drawn_read(TickGrouping::Ticks(1), PANE_TICKS_OF_ONE_TICK_BARS);
    let window = read
        .follow_quote(LIVE_QUOTE_END_MS, PAGE_BOUND)
        .expect("a drawn read follows the feed");
    (read, window)
}

#[test]
fn a_quote_of_the_already_read_millisecond_asks_a_window_again() {
    let (mut read, window) = drawn_one_tick_live_window();
    let read_millisecond = window.from_ms + ONE_MILLISECOND;
    let ticks = [feed_tick(window.from_ms), feed_tick(read_millisecond)];
    read.accept_live_page(
        window.from_ms,
        window.to_ms,
        true,
        Some(read_millisecond),
        &ticks,
        PAGE_BOUND,
    );

    assert_eq!(
        read.follow_quote(read_millisecond, PAGE_BOUND),
        Some(TickWindow {
            from_ms: read_millisecond,
            to_ms: LIVE_QUOTE_END_MS,
            max_ticks: PAGE_BOUND,
        }),
        "a quote of the millisecond the page read asks a window from it again"
    );
}

#[test]
fn a_live_answer_without_a_newer_quote_asks_nothing() {
    let (mut read, window) = drawn_one_tick_live_window();
    let ticks = [
        feed_tick(window.from_ms),
        feed_tick(window.from_ms + ONE_MILLISECOND),
    ];
    let step = read.accept_live_page(
        window.from_ms,
        window.to_ms,
        true,
        ticks.last().map(|tick| tick.time_ms),
        &ticks,
        PAGE_BOUND,
    );

    assert!(step.draw.is_some(), "the fresh tick changes the bars");
    assert!(
        step.next.is_none(),
        "an answer no newer quote overtook asks nothing more"
    );
}

#[test]
fn a_complete_live_page_with_no_tick_leaves_the_next_window_start_unchanged() {
    let (mut read, window) = drawn_one_tick_live_window();
    let step = read.accept_live_page(window.from_ms, window.to_ms, true, None, &[], PAGE_BOUND);
    assert!(step.draw.is_none(), "an empty live page changes no bar");
    assert!(step.next.is_none(), "an empty live page asks nothing more");

    let next = read
        .follow_quote(LIVE_QUOTE_END_MS + MILLISECONDS_PER_SECOND, PAGE_BOUND)
        .expect("the next quote asks a window");
    assert_eq!(
        next,
        TickWindow {
            from_ms: window.from_ms,
            to_ms: LIVE_QUOTE_END_MS + MILLISECONDS_PER_SECOND,
            max_ticks: PAGE_BOUND,
        },
        "an empty complete page leaves the millisecond the tail reads from unchanged"
    );
}

/// The page bound the walk continuation cases read with: small enough that a window of a busy feed
/// is cut, so the walk keeps the ticks a page took and asks only the rest of its window.
const CONTINUED_PAGE_BOUND: u32 = 1_000;

#[test]
fn a_truncated_page_keeps_its_ticks_and_asks_only_the_rest_of_its_window() {
    let (mut driven, step) = DrivenRead::start_with_pane(
        TickGrouping::Ticks(10),
        TickFeed::quiet_newest_minute(NOW_MS, 100, 60),
        CONTINUED_PAGE_BOUND,
        MAX_PANE_BARS,
    );

    let step = driven.answer(step, CONTINUED_PAGE_BOUND);
    assert_eq!(
        driven.tally.pages,
        vec![600],
        "the quiet minute holds six hundred ticks"
    );

    let second = step
        .next
        .expect("the walk asks the window the rate it showed sizes");
    assert_eq!(
        second,
        TickWindow {
            from_ms: NOW_MS - 139_999,
            to_ms: NOW_MS - 59_999,
            max_ticks: CONTINUED_PAGE_BOUND,
        },
        "a window a page covered whole is sized by the rate the page showed"
    );

    let step = driven.answer(step, CONTINUED_PAGE_BOUND);
    assert_eq!(
        step.next,
        Some(TickWindow {
            from_ms: NOW_MS - 80_040,
            to_ms: NOW_MS - 59_999,
            max_ticks: CONTINUED_PAGE_BOUND,
        }),
        "the truncated page keeps its ticks and asks only the rest of its window"
    );
    assert!(step.draw.is_none(), "a truncated page draws nothing");

    let step = driven.answer(step, CONTINUED_PAGE_BOUND);
    assert_eq!(
        driven.tally.pages,
        vec![600, 1_000, 335],
        "completing the window costs the rest of it alone, not the whole window again"
    );
    let next = step
        .next
        .expect("the walk goes on once the window is whole");
    assert_eq!(
        next.to_ms,
        NOW_MS - 139_999,
        "the walk moved past the whole of the window the truncated page was cut in"
    );
}

/// A tick at `time_ms` carrying the price `price`.
fn priced_tick(time_ms: i64, price: i64) -> PricedTick {
    PricedTick {
        time_ms,
        price: Decimal::new(price, 0),
        trade: None,
    }
}

/// The bars a pane of one-tick bars draws, which the millisecond case reads: one bar a tick.
const ONE_TICK_BARS_IN_PANE: usize = 4;

#[test]
fn a_truncated_page_cut_inside_a_millisecond_reads_that_millisecond_again() {
    let (mut read, step) = ChartTickRead::start(
        TickGrouping::Ticks(1),
        QuoteSchedule::default(),
        NOW_MS,
        PAGE_BOUND,
        ONE_TICK_BARS_IN_PANE,
    );
    let window = step.next.expect("the read asks for its newest window");
    let prefix = [
        priced_tick(window.from_ms, 101),
        priced_tick(window.from_ms + 1, 102),
        priced_tick(window.from_ms + 1, 103),
    ];

    let step = read.accept_page(
        window.from_ms,
        window.to_ms,
        false,
        prefix.len(),
        &prefix,
        PAGE_BOUND,
    );

    assert!(step.draw.is_none(), "a truncated page draws nothing");
    let rest = step
        .next
        .expect("the walk asks the rest of the window the page was cut in");
    assert_eq!(
        rest,
        TickWindow {
            from_ms: window.from_ms + 1,
            to_ms: window.to_ms,
            max_ticks: PAGE_BOUND,
        },
        "the millisecond the page was cut in is read again"
    );

    let suffix = [
        priced_tick(window.from_ms + 1, 102),
        priced_tick(window.from_ms + 1, 103),
        priced_tick(window.from_ms + 2, 104),
    ];
    let step = read.accept_page(
        rest.from_ms,
        rest.to_ms,
        true,
        suffix.len(),
        &suffix,
        PAGE_BOUND,
    );

    let draw = step.draw.expect("the pane of four one-tick bars fills");
    assert_eq!(draw.phase, DrawPhase::Opening);
    let closes: Vec<Decimal> = draw.bars.iter().map(|bar| bar.close).collect();
    assert_eq!(
        closes,
        vec![
            Decimal::new(101, 0),
            Decimal::new(102, 0),
            Decimal::new(103, 0),
            Decimal::new(104, 0),
        ],
        "no tick of the millisecond the page was cut in is lost or read twice"
    );
    assert!(step.next.is_none(), "the pane filled");
}

/// The page bound of the case whose truncated page leaves a rest too large for one page: a page of
/// 1,250 ticks fills 1,000, so the rate the page showed narrows its window to the narrowest one a
/// read asks instead of ending the walk.
const OUTGROWN_PAGE_BOUND: u32 = 1_250;

/// The ticks the truncated page of the outgrown-rest case carries, a millisecond apart: the rest of
/// its minute is about fifty-nine thousand more, which no page of that bound carries.
const OUTGROWN_REST_PAGE_TICKS: usize = 1_000;

#[test]
fn a_truncated_page_whose_rest_outgrows_a_page_is_asked_again_narrower() {
    let (mut read, step) = ChartTickRead::start(
        TickGrouping::Ticks(1),
        QuoteSchedule::default(),
        NOW_MS,
        OUTGROWN_PAGE_BOUND,
        MAX_PANE_BARS,
    );
    let window = step.next.expect("the read asks for its newest window");
    let ticks = spaced_ticks(window.from_ms, ONE_MILLISECOND, OUTGROWN_REST_PAGE_TICKS);

    let step = read.accept_page(
        window.from_ms,
        window.to_ms,
        false,
        ticks.len(),
        &ticks,
        OUTGROWN_PAGE_BOUND,
    );

    assert!(step.draw.is_none(), "a narrowed window draws nothing");
    assert_eq!(
        step.next,
        Some(TickWindow {
            from_ms: window.to_ms - NARROWEST_WINDOW_MS,
            to_ms: window.to_ms,
            max_ticks: OUTGROWN_PAGE_BOUND,
        }),
        "the rest of the window is asked again narrower, from the read's anchor"
    );
}

/// The Tuesday quote sessions of the break-schedule cases: a market that opens at 09:59:30 and
/// again at 10:00:00 server time, with a five-second break between them.
fn break_schedule() -> QuoteSchedule {
    const TUESDAY: u8 = 2;
    const FIRST_SESSION_FROM_S: u32 = 35_970;
    const FIRST_SESSION_TO_S: u32 = 35_995;
    const SECOND_SESSION_FROM_S: u32 = 36_000;
    const SECOND_SESSION_TO_S: u32 = 86_400;
    from_sessions(&[
        QuoteSession {
            day: TUESDAY,
            from_s: FIRST_SESSION_FROM_S,
            to_s: FIRST_SESSION_TO_S,
        },
        QuoteSession {
            day: TUESDAY,
            from_s: SECOND_SESSION_FROM_S,
            to_s: SECOND_SESSION_TO_S,
        },
    ])
}

/// The ticks one bar of the break-schedule cases groups.
const BREAK_TICKS_PER_BAR: u32 = 3;
/// The bars the break-schedule cases' chart shows at once, so one bar fills its pane.
const BREAK_PANE_BARS: usize = 1;
/// The offsets from [`NOW_MS`] of the two ticks before the 09:59:30 opening, oldest first.
const BEFORE_BREAK_OFFSETS_MS: [i64; 2] = [-40_000, -35_000];
/// The prices of the two ticks before the 09:59:30 opening, oldest first.
const BEFORE_BREAK_PRICES: [i64; 2] = [101, 102];
/// The offsets from [`NOW_MS`] of the two ticks after the 09:59:30 opening, oldest first.
const AFTER_BREAK_OFFSETS_MS: [i64; 2] = [-20_000, -10_000];
/// The prices of the two ticks after the 09:59:30 opening, oldest first.
const AFTER_BREAK_PRICES: [i64; 2] = [103, 104];
/// The offset from [`NOW_MS`] of the live tick after the 10:00:00 opening.
const AFTER_OPENING_TICK_OFFSET_MS: i64 = 1_000;
/// The price of the live tick after the 10:00:00 opening.
const AFTER_OPENING_TICK_PRICE: i64 = 105;
/// The volume of the forming bar the two ticks after the 09:59:30 opening fill.
const FORMING_BAR_VOLUME: u64 = 2;
/// The volume of the forming bar once the live tick after the 10:00:00 opening joins it.
const JOINED_BAR_VOLUME: u64 = 3;

/// The ticks stamped `offsets` from [`NOW_MS`], priced `prices`, oldest first.
fn offset_ticks(offsets: &[i64], prices: &[i64]) -> Vec<PricedTick> {
    offsets
        .iter()
        .zip(prices)
        .map(|(&offset_ms, &price)| priced_tick(NOW_MS + offset_ms, price))
        .collect()
}

/// The break-schedule ticks before and after the 09:59:30 opening, oldest first.
fn break_ticks() -> Vec<PricedTick> {
    let mut ticks = offset_ticks(&BEFORE_BREAK_OFFSETS_MS, &BEFORE_BREAK_PRICES);
    ticks.extend(offset_ticks(&AFTER_BREAK_OFFSETS_MS, &AFTER_BREAK_PRICES));
    ticks
}

/// The ticks after the 09:59:30 opening, which fill the forming bar the live tick then joins or
/// closes.
fn after_break_ticks() -> Vec<PricedTick> {
    offset_ticks(&AFTER_BREAK_OFFSETS_MS, &AFTER_BREAK_PRICES)
}

/// The opening draw of a read of `grouping` with `schedule` whose chart shows `pane_bars` bars at
/// once: answers its newest window with `ticks` and any older window it asks for empty until it
/// draws.
fn opening_draw_with_schedule(
    grouping: TickGrouping,
    schedule: QuoteSchedule,
    pane_bars: usize,
    ticks: &[PricedTick],
) -> (ChartTickRead, TickBarsDraw) {
    let (mut read, step) = ChartTickRead::start(grouping, schedule, NOW_MS, PAGE_BOUND, pane_bars);
    let window = step.next.expect("the read asks for its newest window");
    let mut step = read.accept_page(
        window.from_ms,
        window.to_ms,
        true,
        ticks.len(),
        ticks,
        PAGE_BOUND,
    );
    for _ in 0..MAX_ANSWERED_PAGES {
        if let Some(draw) = step.draw {
            return (read, draw);
        }
        let next = step
            .next
            .expect("the read asks for an older window until it draws");
        step = read.accept_page(next.from_ms, next.to_ms, true, 0, &[], PAGE_BOUND);
    }
    panic!("the opening drew within {MAX_ANSWERED_PAGES} pages");
}

/// The live draw a read of `schedule` publishes when its opening drew `ticks` and a live page
/// answers the tick at `AFTER_OPENING_TICK_OFFSET_MS` past [`NOW_MS`], priced
/// `AFTER_OPENING_TICK_PRICE`.
fn live_draw_after_opening(schedule: QuoteSchedule, ticks: &[PricedTick]) -> TickBarsDraw {
    let (mut read, _) = opening_draw_with_schedule(
        TickGrouping::Ticks(BREAK_TICKS_PER_BAR),
        schedule,
        BREAK_PANE_BARS,
        ticks,
    );
    let live_tick = priced_tick(
        NOW_MS + AFTER_OPENING_TICK_OFFSET_MS,
        AFTER_OPENING_TICK_PRICE,
    );
    let window = read
        .follow_quote(
            NOW_MS + AFTER_OPENING_TICK_OFFSET_MS + HALF_OPEN_END_OFFSET_MS,
            PAGE_BOUND,
        )
        .expect("the drawn read follows the feed");
    let step = read.accept_live_page(
        window.from_ms,
        window.to_ms,
        true,
        Some(live_tick.time_ms),
        &[live_tick],
        PAGE_BOUND,
    );
    step.draw.expect("the live tick changes the forming bar")
}

#[test]
fn an_opening_read_closes_an_n_tick_bar_at_a_session_opening() {
    let (_, draw) = opening_draw_with_schedule(
        TickGrouping::Ticks(BREAK_TICKS_PER_BAR),
        break_schedule(),
        BREAK_PANE_BARS,
        &break_ticks(),
    );

    assert_eq!(draw.phase, DrawPhase::Opening);
    assert_eq!(
        draw.bars.len(),
        1,
        "the two ticks before the 09:59:30 opening are held back for the page before"
    );
    let bar = &draw.bars[0];
    assert_eq!(bar.open, Decimal::new(AFTER_BREAK_PRICES[0], 0));
    assert_eq!(bar.close, Decimal::new(AFTER_BREAK_PRICES[1], 0));
    assert_eq!(bar.volume, FORMING_BAR_VOLUME);
}

#[test]
fn a_live_tick_after_a_session_opening_closes_the_forming_bar() {
    let live = live_draw_after_opening(break_schedule(), &break_ticks());

    assert_eq!(live.phase, DrawPhase::Live);
    assert_eq!(
        live.bars.len(),
        2,
        "the forming bar closes at the 10:00:00 opening and the live tick opens a new bar"
    );
    assert_eq!(live.bars[0].open, Decimal::new(AFTER_BREAK_PRICES[0], 0));
    assert_eq!(live.bars[0].close, Decimal::new(AFTER_BREAK_PRICES[1], 0));
    assert_eq!(live.bars[0].volume, FORMING_BAR_VOLUME);
    assert_eq!(live.bars[1].open, Decimal::new(AFTER_OPENING_TICK_PRICE, 0));
    assert_eq!(
        live.bars[1].close,
        Decimal::new(AFTER_OPENING_TICK_PRICE, 0)
    );
    assert_eq!(
        live.bars[1].volume, 1,
        "the new bar holds the live tick alone"
    );

    // The same forming bar without a session opening takes the live tick into its third tick.
    let joined = live_draw_after_opening(QuoteSchedule::default(), &after_break_ticks());

    assert_eq!(joined.phase, DrawPhase::Live);
    assert_eq!(
        joined.bars.len(),
        1,
        "the forming bar takes the live tick instead of closing"
    );
    assert_eq!(joined.bars[0].open, Decimal::new(AFTER_BREAK_PRICES[0], 0));
    assert_eq!(
        joined.bars[0].close,
        Decimal::new(AFTER_OPENING_TICK_PRICE, 0)
    );
    assert_eq!(joined.bars[0].volume, JOINED_BAR_VOLUME);
}

/// The page bound of the weekend-gap cases: small enough that hitting the dense prior session
/// truncates the page immediately.
const GAP_PAGE_BOUND: u32 = 100;

/// How far before [`NOW_MS`] the prior dense session ended: past the 12 empty doubling windows
/// (~68.25 h) so window 13 is the first window to cross into it.
const GAP_SESSION_CLOSE_OFFSET_MS: i64 = 250_000_000;

/// Spacing between ticks inside the dense prior session of the weekend-gap cases.
const GAP_SESSION_SPACING_MS: i64 = 10;

/// Drives `read` against a dense session ending at `session_close_ms` (ticks every `spacing_ms`)
/// until it draws or hits [`MAX_ANSWERED_PAGES`].
fn drive_across_gap(
    read: &mut ChartTickRead,
    mut step: ReadStep,
    session_close_ms: i64,
    spacing_ms: i64,
    page_bound: u32,
) -> (usize, ReadStep) {
    let limit = usize::try_from(page_bound).unwrap_or(usize::MAX);
    let mut answered_pages = 0;
    while step.draw.is_none() && answered_pages < MAX_ANSWERED_PAGES {
        let Some(window) = step.next else {
            break;
        };
        let effective_end_ms = window.to_ms.min(session_close_ms.saturating_add(1));
        let (ticks, complete) = if effective_end_ms <= window.from_ms {
            (Vec::new(), true)
        } else {
            let offset = (window.from_ms - session_close_ms).rem_euclid(spacing_ms);
            let first_ms = if offset == 0 {
                window.from_ms
            } else {
                window.from_ms + (spacing_ms - offset)
            };
            let span = effective_end_ms - first_ms;
            if span <= 0 {
                (Vec::new(), true)
            } else {
                let total = usize::try_from((span - 1) / spacing_ms + 1).unwrap_or(usize::MAX);
                let taken = total.min(limit);
                let ticks = (0..taken)
                    .map(|idx| {
                        let shift = i64::try_from(idx).unwrap_or(0).saturating_mul(spacing_ms);
                        feed_tick(first_ms + shift)
                    })
                    .collect();
                (ticks, total <= limit)
            }
        };
        step = read.accept_page(
            window.from_ms,
            window.to_ms,
            complete,
            ticks.len(),
            &ticks,
            page_bound,
        );
        answered_pages += 1;
    }
    (answered_pages, step)
}

#[test]
fn an_opening_read_crossing_a_weekend_gap_into_a_dense_truncated_session_draws_bars() {
    let session_close_ms = NOW_MS - GAP_SESSION_CLOSE_OFFSET_MS;
    let (mut read, step) = ChartTickRead::start(
        TickGrouping::Ticks(10),
        QuoteSchedule::default(),
        NOW_MS,
        GAP_PAGE_BOUND,
        5,
    );

    let (pages, step) = drive_across_gap(
        &mut read,
        step,
        session_close_ms,
        GAP_SESSION_SPACING_MS,
        GAP_PAGE_BOUND,
    );

    let draw = step
        .draw
        .expect("the opening read draws after crossing the gap");
    assert_eq!(draw.phase, DrawPhase::Opening);
    assert!(
        !draw.bars.is_empty(),
        "expected bars from the prior session after {pages} pages"
    );
    let session_close_s = session_close_ms / MILLISECONDS_PER_SECOND;
    let bar_count_s = i64::try_from(draw.bars.len()).unwrap_or(0);
    // Multiple N-tick bars formed in the same second get bumped by 1s each by `bar_time_after`.
    assert!(
        draw.bars[0].time_s <= session_close_s
            && draw
                .bars
                .iter()
                .all(|bar| bar.time_s <= session_close_s + bar_count_s),
        "every drawn bar comes from the prior session"
    );
    assert!(
        read.oldest_tick_ms <= session_close_ms,
        "the oldest tick read is from the prior session"
    );
}

#[test]
fn an_older_read_crossing_a_weekend_gap_into_a_dense_truncated_session_draws_bars() {
    let session_close_ms = NOW_MS - GAP_SESSION_CLOSE_OFFSET_MS;
    let (mut read, opening_step) = ChartTickRead::start(
        TickGrouping::Ticks(10),
        QuoteSchedule::default(),
        NOW_MS,
        GAP_PAGE_BOUND,
        1,
    );
    let opening_window = opening_step
        .next
        .expect("the opening read asks for its first window");
    let single_tick = [feed_tick(NOW_MS)];
    let opened = read.accept_page(
        opening_window.from_ms,
        opening_window.to_ms,
        true,
        single_tick.len(),
        &single_tick,
        GAP_PAGE_BOUND,
    );
    assert!(opened.draw.is_some(), "single tick opens the chart");

    let older_step = read.request_older(5, GAP_PAGE_BOUND);
    let (pages, step) = drive_across_gap(
        &mut read,
        older_step,
        session_close_ms,
        GAP_SESSION_SPACING_MS,
        GAP_PAGE_BOUND,
    );

    let draw = step
        .draw
        .expect("the older read draws after crossing the gap");
    assert_eq!(draw.phase, DrawPhase::Older);
    assert!(
        !draw.bars.is_empty(),
        "expected older bars from the prior session after {pages} pages"
    );
}

#[test]
fn dense_truncated_ticks_within_the_narrowest_window_across_a_gap_end_the_read() {
    let (mut read, step) = ChartTickRead::start(
        TickGrouping::Ticks(1),
        QuoteSchedule::default(),
        NOW_MS,
        GAP_PAGE_BOUND,
        MAX_PANE_BARS,
    );
    let first_window = step.next.expect("the read asks for its first window");
    let mut step = read.accept_page(
        first_window.from_ms,
        first_window.to_ms,
        true,
        0,
        &[],
        GAP_PAGE_BOUND,
    );
    let limit = usize::try_from(GAP_PAGE_BOUND).unwrap_or(usize::MAX);
    let mut answered_pages = 1;
    while step.draw.is_none() && answered_pages < MAX_ANSWERED_PAGES {
        let Some(window) = step.next else {
            break;
        };
        let ticks = spaced_ticks(window.from_ms, 1, limit);
        step = read.accept_page(
            window.from_ms,
            window.to_ms,
            false,
            ticks.len(),
            &ticks,
            GAP_PAGE_BOUND,
        );
        answered_pages += 1;
    }

    assert!(
        step.draw.is_some(),
        "the read terminates within {answered_pages} pages"
    );
    assert!(
        step.next.is_none(),
        "no further window is requested after ending"
    );
}

#[test]
fn gap_binary_search_halves_span_and_clears_floor_when_anchor_reaches_it() {
    let (mut read, step) = ChartTickRead::start(
        TickGrouping::Ticks(10),
        QuoteSchedule::default(),
        NOW_MS,
        GAP_PAGE_BOUND,
        5,
    );
    let first_window = step.next.expect("first window");
    let step = read.accept_page(
        first_window.from_ms,
        first_window.to_ms,
        true,
        0,
        &[],
        GAP_PAGE_BOUND,
    );
    let second_window = step.next.expect("second window");
    let anchor0 = second_window.to_ms;
    assert_eq!(second_window.span_ms(), 120_000);

    let floor_ms = anchor0 - 64_000;
    let truncated_count = usize::try_from(GAP_PAGE_BOUND).unwrap_or(usize::MAX);
    let truncated_ticks = [feed_tick(second_window.from_ms), feed_tick(floor_ms)];
    let step = read.accept_page(
        second_window.from_ms,
        second_window.to_ms,
        false,
        truncated_count,
        &truncated_ticks,
        GAP_PAGE_BOUND,
    );
    let mut window = step.next.expect("first narrowed window");
    assert_eq!(window.to_ms, anchor0);
    assert_eq!(window.span_ms(), 32_000);

    for expected_span in [16_000, 8_000, 4_000, 2_000, 1_000, 1_000] {
        let step = read.accept_page(window.from_ms, window.to_ms, true, 0, &[], GAP_PAGE_BOUND);
        window = step.next.expect("next binary-search window");
        assert_eq!(window.span_ms(), expected_span);
    }

    assert_eq!(window.from_ms, floor_ms);
    let step = read.accept_page(window.from_ms, window.to_ms, true, 0, &[], GAP_PAGE_BOUND);
    let after_floor = step.next.expect("window after clearing gap floor");
    assert_eq!(after_floor.to_ms, floor_ms);
    assert_eq!(after_floor.span_ms(), 2_000);
}

/// The ticks a held-tick case keeps: enough that the capacity the columns reserve, not the entries
/// they fill, is what a per-tick figure of them shows.
const HELD_TICKS_PROBED: usize = 1_000;

/// The bytes a tick may cost the held ticks of a `TradeCount` feed: the 24 bytes of its instant and
/// price, the byte of its trade's side, and the room a column that doubles its capacity keeps spare.
const HELD_TRADE_COUNT_TICK_BYTES: usize = 32;

/// The bytes a tick of a `TradeCount` feed may encode in: its header byte and the byte of the
/// millisecond delta to the tick before it, with the first tick's opening deltas paid once, so a
/// trade weighing nothing writes no volume at all.
const HELD_TRADE_COUNT_ENCODED_TICK_BYTES: usize = 3;

/// `ticks` with every tick carrying the trade a `TradeCount` feed reports: one trade weighing no
/// volume, quoted at the tick's own instant and price.
fn counted(ticks: Vec<PricedTick>) -> Vec<PricedTick> {
    ticks
        .into_iter()
        .map(|tick| PricedTick {
            trade: Some(FootprintTick {
                time_ms: tick.time_ms,
                price: tick.price,
                volume: Decimal::ZERO,
                side: TickSide::Buy,
            }),
            ..tick
        })
        .collect()
}

#[test]
fn held_ticks_round_trip_zero_volume_trade_count_ticks_within_their_byte_budget() {
    let ticks = counted(spaced_ticks(NOW_MS, ONE_MILLISECOND, HELD_TICKS_PROBED));

    let mut held = HeldTicks::from_priced(ticks.clone());

    assert_eq!(held.len(), ticks.len());
    assert_eq!(
        held.to_priced_ticks(),
        ticks,
        "every tick of the feed comes back bit for bit"
    );
    assert!(
        held.encoded_bytes() <= HELD_TRADE_COUNT_ENCODED_TICK_BYTES * ticks.len(),
        "a feed whose trades weigh nothing writes no volume: {} bytes for {} ticks",
        held.encoded_bytes(),
        ticks.len()
    );
    assert_eq!(
        held.overrides_len(),
        0,
        "a trade quoted at its own tick needs no override"
    );
    let allocated = held.allocated_bytes();
    assert!(
        allocated <= HELD_TRADE_COUNT_TICK_BYTES * ticks.len(),
        "{} held ticks take {allocated} bytes, past {HELD_TRADE_COUNT_TICK_BYTES} a tick",
        ticks.len()
    );

    held.clear();
    assert!(held.is_empty(), "a cleared hold keeps no tick");
}

#[test]
fn held_ticks_round_trip_volumes_and_trades_of_another_instant_and_price() {
    let mut ticks = traded(spaced_ticks(NOW_MS, ONE_MILLISECOND, 6));
    // The tick the feed reports no trade for.
    ticks[0].trade = None;
    // A trade reporting its own instant and price, which no feed sends: it is kept whole.
    ticks[2].trade = Some(FootprintTick {
        time_ms: ticks[2].time_ms + ONE_MILLISECOND,
        price: ticks[2].price + Decimal::ONE,
        volume: Decimal::new(25, 1),
        side: TickSide::Sell,
    });
    // A trade whose side the feed flagged neither, which the tick rule decides later.
    let flagged_none = ticks[4].trade.expect("the traded tick carries a trade");
    ticks[4].trade = Some(FootprintTick {
        side: TickSide::Unknown,
        ..flagged_none
    });

    let mut held = HeldTicks::new();
    held.extend_from_priced(&ticks);

    assert_eq!(
        held.to_priced_ticks(),
        ticks,
        "every tick and every trade of it comes back bit for bit"
    );
    let volumes_of = |ticks: &[PricedTick]| -> Vec<(Decimal, u32)> {
        ticks
            .iter()
            .map(|tick| {
                let volume = tick.trade.map_or(Decimal::ZERO, |trade| trade.volume);
                (volume, volume.scale())
            })
            .collect()
    };
    assert_eq!(
        volumes_of(&held.to_priced_ticks()),
        volumes_of(&ticks),
        "every tick keeps the volume the trade of it moved, at its own scale"
    );
    assert_eq!(
        held.overrides_len(),
        1,
        "the one trade off its own tick is kept whole beside the bytes"
    );
    assert_eq!(held.first_time_ms(), ticks.first().map(|tick| tick.time_ms));
    assert_eq!(held.last_time_ms(), ticks.last().map(|tick| tick.time_ms));
}

#[test]
fn prepended_pages_join_oldest_first_in_front_of_the_ticks_already_held() {
    let held_ticks = counted(spaced_ticks(NOW_MS, MILLISECONDS_PER_SECOND, 2));
    let newest_page = counted(spaced_ticks(
        NOW_MS - 2 * MILLISECONDS_PER_SECOND,
        MILLISECONDS_PER_SECOND,
        2,
    ));
    let oldest_page = counted(spaced_ticks(
        NOW_MS - 4 * MILLISECONDS_PER_SECOND,
        MILLISECONDS_PER_SECOND,
        2,
    ));
    let mut held = HeldTicks::from_priced(held_ticks.clone());

    // The older pages come newest first, as an older range walk collects them.
    held.prepend_chunks(vec![
        TickChunk::from_priced(&newest_page),
        TickChunk::from_priced(&oldest_page),
    ]);

    let mut expected = oldest_page;
    expected.extend(newest_page);
    expected.extend(held_ticks);
    assert_eq!(
        held.to_priced_ticks(),
        expected,
        "the pages stand oldest first in front of the ticks the read held"
    );
}

#[test]
fn range_read_skips_trades_while_trade_collection_is_off_and_rebuilds_them_on_demand() {
    let (mut read, step) = ChartTickRead::start(
        TickGrouping::Range(ten_tick_range()),
        QuoteSchedule::default(),
        NOW_MS,
        PAGE_BOUND,
        MAX_PANE_BARS,
    );
    read.set_collect_trades(false);
    let newest = step.next.expect("the read asks for its newest window");
    let opening_ticks = traded(stepped_ticks(
        newest.from_ms,
        Decimal::new(NEWEST_PAGE_PRICE, 0),
        RANGE_PAGE_TICKS,
    ));
    let step = read.accept_page(
        newest.from_ms,
        newest.to_ms,
        true,
        opening_ticks.len(),
        &opening_ticks,
        PAGE_BOUND,
    );
    let opening = step.draw.expect("the newest page fills the pane");
    assert!(
        !opening.bars.is_empty(),
        "the opening page draws the bars of its ticks"
    );
    assert!(
        opening.raw_bar_trades().is_empty(),
        "a read whose trade collection is off keeps no trade of its range bars"
    );

    let rebuilt = read
        .rebuild_range_footprint_draw()
        .expect("a drawn read rebuilds the draw of the ticks it holds");
    assert_eq!(rebuilt.phase, DrawPhase::Opening);
    assert_eq!(rebuilt.bars.len(), opening.bars.len());
    assert_eq!(
        rebuilt.raw_bar_trades().iter().flatten().count(),
        RANGE_PAGE_TICKS,
        "the rebuild on demand carries every trade the held ticks have"
    );

    read.set_collect_trades(true);
    let older_step = read.request_older(MAX_PANE_BARS, PAGE_BOUND);
    let older = older_step.next.expect("the older read asks for its window");
    let older_ticks = traded(stepped_ticks(
        older.from_ms,
        Decimal::new(OLDER_PAGE_PRICE, 0),
        RANGE_PAGE_TICKS,
    ));
    let step = read.accept_page(
        older.from_ms,
        older.to_ms,
        true,
        older_ticks.len(),
        &older_ticks,
        PAGE_BOUND,
    );
    let rebuilt = step.draw.expect("the older page rebuilds the series");
    assert_eq!(rebuilt.phase, DrawPhase::Rebuilt);
    assert_eq!(
        rebuilt.raw_bar_trades().iter().flatten().count(),
        2 * RANGE_PAGE_TICKS,
        "the rebuilt series carries the trades of both pages' ticks"
    );

    let (mut read, step) = ChartTickRead::start(
        TickGrouping::Ticks(10),
        QuoteSchedule::default(),
        NOW_MS,
        PAGE_BOUND,
        MAX_PANE_BARS,
    );
    read.set_collect_trades(false);
    let ticks_window = step.next.expect("the read asks for its newest window");
    let tick_bar_ticks = traded(spaced_ticks(
        ticks_window.from_ms,
        MILLISECONDS_PER_SECOND,
        MAX_PANE_BARS * 10,
    ));
    let step = read.accept_page(
        ticks_window.from_ms,
        ticks_window.to_ms,
        true,
        tick_bar_ticks.len(),
        &tick_bar_ticks,
        PAGE_BOUND,
    );
    let opening = step.draw.expect("the newest page fills the pane");
    assert!(
        !opening.raw_bar_trades().is_empty(),
        "a tick-bar read draws the trades of its ticks whatever trade collection is set to"
    );
}

#[test]
fn a_rebuilt_range_series_carries_the_bars_and_trades_of_a_whole_fold() {
    let (mut read, step) = ChartTickRead::start(
        TickGrouping::Range(ten_tick_range()),
        QuoteSchedule::default(),
        NOW_MS,
        PAGE_BOUND,
        MAX_PANE_BARS,
    );
    let newest = step.next.expect("the read asks for its newest window");
    let opening_ticks = traded(stepped_ticks(
        newest.from_ms,
        Decimal::new(NEWEST_PAGE_PRICE, 0),
        RANGE_PAGE_TICKS,
    ));
    let step = read.accept_page(
        newest.from_ms,
        newest.to_ms,
        true,
        opening_ticks.len(),
        &opening_ticks,
        PAGE_BOUND,
    );
    assert!(
        step.draw.is_some(),
        "the newest page fills the pane before the older page rebuilds it"
    );

    let older_step = read.request_older(MAX_PANE_BARS, PAGE_BOUND);
    let older_window = older_step.next.expect("the older read asks for its window");
    let older_ticks = traded(stepped_ticks(
        older_window.from_ms,
        Decimal::new(OLDER_PAGE_PRICE, 0),
        RANGE_PAGE_TICKS,
    ));
    let step = read.accept_page(
        older_window.from_ms,
        older_window.to_ms,
        true,
        older_ticks.len(),
        &older_ticks,
        PAGE_BOUND,
    );
    let rebuilt = step.draw.expect("the older page rebuilds the series");

    let mut whole_series = older_ticks;
    whole_series.extend(opening_ticks);
    let fold = whole_tick_bar_fold(
        &whole_series,
        TickGrouping::Range(ten_tick_range()),
        &QuoteSchedule::default(),
    );
    assert_eq!(rebuilt.phase, DrawPhase::Rebuilt);
    assert_eq!(
        rebuilt.bars, fold.bars,
        "the rebuilt bars are the bars of the whole series folded"
    );
    assert_eq!(
        rebuilt.raw_bar_trades(),
        fold.bar_trades,
        "the rebuilt trades are the trades of the whole series folded, oldest first"
    );
}
