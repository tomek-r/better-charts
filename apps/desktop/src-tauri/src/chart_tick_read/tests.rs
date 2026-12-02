use super::*;
use rust_decimal::Decimal;

/// The newest instant the bridge is known to have reached: every case reads back from it.
const NOW_MS: i64 = 1_715_680_800_000;

/// The page bound these cases read with: wide enough that the rate a page showed, not the page,
/// sizes the windows of a feed that is not dense.
const PAGE_BOUND: u32 = 262_144;

/// The page bound of the case that spends the whole budget: a page carries all the ticks the read
/// wants of it.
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

    /// A feed read back from `newest_ms` whose ticks sit a year apart from a year before it, so every
    /// window a read walks is empty.
    fn none_near(newest_ms: i64) -> Self {
        Self {
            newest_ms,
            newest_run: Vec::new(),
            older_anchor_ms: newest_ms - YEAR_MS,
            older_spacing_ms: YEAR_MS,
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
    /// The ticks the read took, which is what its budget is spent on.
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
        let newest_ms = feed.newest_ms;
        let (read, step) = ChartTickRead::start(grouping, newest_ms, page_bound);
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
    assert_eq!(draw.bars.len(), INITIAL_TICK_BARS);
    assert!(draw.more, "the budget is half spent");
    assert!(step.next.is_none());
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
fn a_feed_with_no_tick_draws_nothing_after_eight_empty_windows() {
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
        "the ignored page spent none of the budget"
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

    let step = driven.read.request_older(PAGE_BOUND);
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

#[test]
fn a_spent_budget_asks_for_nothing_more() {
    let (mut driven, step) = DrivenRead::start(
        TickGrouping::Ticks(1_000),
        TickFeed::even(NOW_MS, 1),
        WIDE_PAGE_BOUND,
    );
    let step = driven.read_until_draw(step, WIDE_PAGE_BOUND);
    assert!(step.draw.expect("the pane fills").more);

    let step = driven.read.request_older(WIDE_PAGE_BOUND);
    let step = driven.read_until_draw(step, WIDE_PAGE_BOUND);

    let spent = step.draw.expect("the last page of the budget draws");
    assert!(!spent.more, "the budget is spent");
    assert_eq!(driven.tally.transferred_ticks(), CHART_TICK_BUDGET);
    let idle = driven.read.request_older(WIDE_PAGE_BOUND);
    assert!(idle.draw.is_none());
    assert!(idle.next.is_none());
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
        INITIAL_TICK_BARS - 1,
        "the oldest block's ticks wait for the page before it"
    );
    assert!(step.next.is_none());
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
    assert!(
        driven.tally.pages.len() <= 13,
        "a pane of half a million ticks takes a dozen pages: {:?}",
        driven.tally.pages
    );
    assert_eq!(
        step.draw.expect("the pane fills").bars.len(),
        INITIAL_TICK_BARS
    );
}
