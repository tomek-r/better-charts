//! A chart's tick read: the ticks of a tick-built interval, read page by page and built into the
//! interval's bars here, so the frontend is sent a pane of bars instead of the up to a million raw
//! ticks a thousand-tick bar chart groups.
//!
//! A read walks back from the newest instant the bridge is known to have reached, one half-open tick
//! window at a time, and sizes every window from the rate the page before it showed: a window a page
//! covered whole is as wide as the ticks the read still wants, so a thousand-tick bar chart fills a
//! pane in about four pages instead of ten with half of them thrown away. An opening draws after at
//! most a few such pages with the bars it holds — the rest of the pane loads one screen per scroll. It
//! holds the ticks of its opening pages until it draws them, then keeps only the ticks of the oldest
//! bar it left short, which the page before them completes — or, for a range series, every tick it
//! took: a range bar is path-dependent from the oldest tick, so the chart names the older bars it
//! misses as `olderBars`, a range read collects those bars and publishes one rebuilt series, or
//! what it holds when the walk ends.
//!
//! A page the peer truncates keeps the ticks it took and asks only the rest of its window, from
//! the millisecond it was cut in; a window whose rest would not fit one page narrows instead.
//!
//! Once it has drawn, the read also follows the feed: a quote that says the feed moved on asks for
//! the ticks newer than the ones it took, page by page, which fold into the newest bar it drew and
//! publish as a live draw — the bars the chart replaces from that bar on. The tail re-reads the
//! newest millisecond it took and skips the ticks already folded in, so a tick arriving late with
//! that millisecond is not lost. A range read keeps those ticks too, so the series an older page
//! rebuilds covers them instead of ending where the opening read ended.
//!
//! Nothing here touches the bridge, a symbol or a mutex: a read is a pure state machine whose caller
//! binds it to a symbol, queues the window each step names and hands every answered page back — so a
//! page of the window a read it replaced asked for changes nothing.

use std::collections::HashSet;

use rust_decimal::Decimal;
use trading_core::footprint::{FootprintTick, TickSide};
use trading_core::quote_sessions::QuoteSchedule;
use trading_core::tick_bars::{
    count_range_bars, count_range_bars_from_prices, extend_tick_bar_fold,
    extend_tick_bar_fold_without_trades, held_tick_bars, joined_tick_bars,
    whole_range_bars_from_prices, whole_tick_bar_fold, whole_tick_bar_fold_without_trades,
    whole_tick_bars, FormingBar, PricedTick, RangeSize, TickBar, TickBarFold, TickGrouping,
};

/// The most bars one read's pane may ask for: a chart shows at most this many at once, so a read
/// never pages a whole day of ticks for bars no chart draws.
pub(crate) const MAX_PANE_BARS: usize = 500;

/// The pages with bars an opening read may take before it draws: an opening draws after at most this
/// many small pages with the bars it holds, and the rest of its pane loads as the user scrolls. An
/// empty window is no such page, so a feed quiet for a market's closure still walks past it.
pub(crate) const MAX_OPENING_PAGES: usize = 4;

/// The ticks one page of a chart read asks for: a page stays a quick read for MT5 even on a dense
/// feed, whatever frame the connected peer could carry.
pub(crate) const CHART_READ_PAGE_TICKS: u32 = 50_000;

/// Empty windows a read walks through before it stops: a quiet minute is normal, but every older
/// window costs the bridge a history scan, so a symbol with no ticks at all cannot walk back through
/// the years one window at a time. Each empty window doubles the next, so this many of them cross
/// the longest weekend or holiday a market closes for.
const EMPTY_WINDOW_LIMIT: u8 = 13;

/// The window a walk asks for first: the newest minute of a feed, which one page holds at any
/// realistic rate.
const FIRST_WINDOW_MS: i64 = 60_000;

/// A window a page covered whole asks twice as wide when it held no tick, so a quiet range needs
/// few pages.
const WINDOW_GROWTH: i64 = 2;

/// A truncated page whose rest would not fit one page narrows its window, and a window that would go
/// below this ends the walk instead, because a narrower page would leave a hole in the ticks held.
const NARROWEST_WINDOW_MS: i64 = 1_000;

/// How much wider than the window it read a rate-sized one may grow, so one quiet window cannot ask
/// for years of history at once.
const MAX_WINDOW_GROWTH: i64 = 1_024;

/// The share of a page a rate-sized window aims to fill: the page bound less the fifth left for a
/// burst, so a dense run of ticks rarely truncates the page that reads it.
const PAGE_FILL_NUMERATOR: usize = 4;
const PAGE_FILL_DENOMINATOR: usize = 5;

/// An exact count waits until the older ticks grew by this share since the last one, so a walk over
/// quiet pages counts a logarithmic number of times instead of once a page, and takes at most about
/// a quarter more older ticks than it needed.
const RANGE_COUNT_GROWTH_DIVISOR: usize = 4;

/// A tick window is half-open, so a read that must hold the tick stamped at the newest instant the
/// bridge is known to have reached ends this far past that instant.
const HALF_OPEN_END_OFFSET_MS: i64 = 1;

/// The widest raw tick record the EA writes, in bytes, as its own page buffer reserves it: a page
/// asks no more ticks than one frame carries at this width, because the EA cuts a page that outgrows
/// its frame and the read must then ask the rest of the window in another page.
pub(crate) const RAW_TICK_WIRE_BYTES: usize = 160;

/// The bytes a raw tick page's envelope may take around its ticks.
const RAW_PAGE_ENVELOPE_BYTES: usize = 1_024;

/// The milliseconds in a second: a seconds interval's wanted ticks count its blocks in milliseconds.
pub(crate) const MILLISECONDS_PER_SECOND: i64 = 1_000;

/// One request of a read: the half-open window it reads and the ticks it may carry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct TickWindow {
    pub(crate) from_ms: i64,
    pub(crate) to_ms: i64,
    pub(crate) max_ticks: u32,
}

impl TickWindow {
    /// Whether a page read `[from_ms, to_ms)` answers this window.
    fn answers(self, from_ms: i64, to_ms: i64) -> bool {
        self.from_ms == from_ms && self.to_ms == to_ms
    }

    /// The milliseconds the window spans, at least one so no rate ever divides by zero.
    fn span_ms(self) -> i64 {
        (self.to_ms - self.from_ms).max(1)
    }
}

/// Whether the read is filling the pane it opened with, or taking the page an older scroll asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DrawPhase {
    Opening,
    Older,
    /// A range read's whole series rebuilt from its older pages' first tick: the chart replaces
    /// the bars it draws instead of stacking older ones in front of them.
    Rebuilt,
    /// The bars live ticks changed, from the chart's newest bar on: the chart replaces its bars from
    /// the first of them.
    Live,
}

impl DrawPhase {
    /// The phase as the frontend names it.
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Opening => "opening",
            Self::Older => "older",
            Self::Rebuilt => "rebuilt",
            Self::Live => "live",
        }
    }
}

/// The bars one answered page draws — or the bars the live ticks changed — and whether the chart may
/// ask for older ones after them.
#[derive(Debug)]
pub(crate) struct TickBarsDraw {
    pub(crate) phase: DrawPhase,
    pub(crate) bars: Vec<TickBar>,
    /// One entry per bar, the trades of the ticks each bar groups, oldest first. For a `Live` draw
    /// the first entry holds only the trades the live ticks added to the chart's former newest bar,
    /// whose earlier trades earlier draws carried.
    pub(crate) bar_trades: Vec<Vec<FootprintTick>>,
    pub(crate) more: bool,
}

/// What one answered page asks next: the bars to publish, the window to queue, or both.
#[derive(Debug, Default)]
pub(crate) struct ReadStep {
    pub(crate) draw: Option<TickBarsDraw>,
    pub(crate) next: Option<TickWindow>,
}

/// What one answered live page asks next: the bars its ticks changed, the window to queue, or both,
/// and whether the live tail stalled on a hole it cannot read across.
#[derive(Debug, Default)]
pub(crate) struct LiveStep {
    pub(crate) draw: Option<TickBarsDraw>,
    pub(crate) next: Option<TickWindow>,
    pub(crate) stalled: bool,
}

/// The millisecond the live tail reads from and how many priced ticks of it are folded in already.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct LiveCursor {
    /// The millisecond the tail reads from.
    from_ms: i64,
    /// How many priced ticks of `from_ms` are folded in already.
    taken_ticks: usize,
}

impl LiveCursor {
    /// The cursor after the ticks of `newest_ms` that `ticks` holds are folded in.
    fn after(ticks: &[PricedTick], newest_ms: i64) -> Self {
        Self {
            from_ms: newest_ms,
            taken_ticks: ticks
                .iter()
                .filter(|tick| tick.time_ms == newest_ms)
                .count(),
        }
    }

    /// The page's ticks without the ones of `from_ms` already folded in: it skips at most the
    /// page's leading ticks whose instant is `from_ms`.
    fn fresh_of(self, page_ticks: &[PricedTick]) -> &[PricedTick] {
        let skipped = page_ticks
            .iter()
            .take(self.taken_ticks)
            .take_while(|tick| tick.time_ms == self.from_ms)
            .count();
        &page_ticks[skipped..]
    }
}

/// The rate one answered page showed: the ticks it carried over the milliseconds it spanned.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct PageRate {
    ticks: usize,
    span_ms: i64,
}

impl PageRate {
    /// The rate the page of `ticks` answered for `window` showed.
    fn of(window: TickWindow, ticks: usize) -> Self {
        Self {
            ticks,
            span_ms: window.span_ms(),
        }
    }
}

/// A window whose truncated page left the rest of it to read: the window as the walk asked for it,
/// the ticks its pages took so far, and how many ticks they answered.
///
/// Its invariant is that the held ticks are the oldest ticks of `window`, contiguous from its
/// start, and that the window in flight is the rest of `window` alone: `[cut_ms, to_ms)`. While
/// one is held, the walk's anchor and window still describe `window`, so its next window is
/// sized from the whole window's rate once the rest arrives.
struct ContinuedWindow {
    /// The window the walk asked for before a page of it was cut.
    window: TickWindow,
    /// The priced ticks its truncated pages took, oldest first.
    ticks: Vec<PricedTick>,
    /// How many ticks those pages answered, which the rate the whole window showed is counted from.
    answered_ticks: usize,
}

/// The side column's code for a tick that carries no trade.
const SIDE_NONE: u8 = 0;
/// The side column's code for a trade the feed flagged as a buy.
const SIDE_BUY: u8 = 1;
/// The side column's code for a trade the feed flagged as a sell.
const SIDE_SELL: u8 = 2;
/// The side column's code for a trade whose side the feed flagged neither, leaving the tick rule to
/// decide it.
const SIDE_UNKNOWN: u8 = 3;

/// The ticks a read keeps for the page before it, held in columns instead of as a vector of ticks: a
/// range read keeps every tick of its series, and the instant and price a range bar reads of one
/// cost 24 bytes and the side of its trade one more, where the whole tick a `PricedTick` is costs 72.
///
/// The columns are lossless — [`Self::to_priced_ticks`] rebuilds every tick it was given, its trade
/// included, bit for bit. A `TradeCount` feed weighs every trade nothing, so the volume column
/// stays empty and allocates nothing until a trade moves a volume; a trade whose own instant or
/// price is not its tick's, which no feed reports but a test may build, is kept whole in
/// `overrides` rather than standing as the columns of its tick.
struct HeldTicks {
    /// The instant and the price of every tick, oldest first.
    prices: Vec<(i64, Decimal)>,
    /// The code of the side of the trade each tick carries, or [`SIDE_NONE`] when it carries none.
    sides: Vec<u8>,
    /// The volume each tick's trade moved, one entry per tick once any trade moved one, and empty
    /// while every trade weighs nothing.
    volumes: Vec<Decimal>,
    /// The trades that do not stand as the columns of their own tick, with the index of the tick
    /// each belongs to: every trade whose own instant or price differs from its tick's.
    overrides: Vec<(usize, FootprintTick)>,
}

impl HeldTicks {
    /// No ticks at all.
    fn new() -> Self {
        Self::with_capacity(0)
    }

    /// Room for `count` ticks in the columns every tick fills, which the lazy columns are left
    /// without: nothing allocates for a volume no trade moved or a trade of its own tick.
    fn with_capacity(count: usize) -> Self {
        Self {
            prices: Vec::with_capacity(count),
            sides: Vec::with_capacity(count),
            volumes: Vec::new(),
            overrides: Vec::new(),
        }
    }

    /// How many ticks are held.
    fn len(&self) -> usize {
        self.prices.len()
    }

    /// Whether no tick is held at all.
    fn is_empty(&self) -> bool {
        self.prices.is_empty()
    }

    /// The instants and the prices of the ticks held, oldest first.
    fn prices(&self) -> &[(i64, Decimal)] {
        &self.prices
    }

    /// The instant of the oldest tick held.
    fn first_time_ms(&self) -> Option<i64> {
        self.prices.first().map(|&(time_ms, _)| time_ms)
    }

    /// The instant of the newest tick held.
    fn last_time_ms(&self) -> Option<i64> {
        self.prices.last().map(|&(time_ms, _)| time_ms)
    }

    /// Forgets every tick held.
    fn clear(&mut self) {
        self.prices.clear();
        self.sides.clear();
        self.volumes.clear();
        self.overrides.clear();
    }

    /// Keeps `tick` after the ticks already held.
    fn push(&mut self, tick: &PricedTick) {
        self.push_parts(tick.time_ms, tick.price, tick.trade);
    }

    /// Keeps `ticks`, oldest first, after the ticks already held.
    fn extend_from_priced(&mut self, ticks: &[PricedTick]) {
        self.prices.reserve(ticks.len());
        self.sides.reserve(ticks.len());
        for tick in ticks {
            self.push(tick);
        }
    }

    /// The ticks of `ticks`, oldest first, held in columns.
    fn from_priced(ticks: Vec<PricedTick>) -> Self {
        let mut held = Self::with_capacity(ticks.len());
        held.extend_from_priced(&ticks);
        held
    }

    /// Puts the ticks of `pages` — newest page first — in front of the ticks held, oldest first,
    /// joined straight into columns rather than through a vector of ticks the read would drop again.
    fn prepend_pages(&mut self, pages: Vec<Vec<PricedTick>>) {
        let total = self.len() + pages.iter().map(Vec::len).sum::<usize>();
        let mut joined = Self::with_capacity(total);
        for page in pages.iter().rev() {
            joined.extend_from_priced(page);
        }
        joined.extend_from_held(self);
        *self = joined;
    }

    /// Every tick held, rebuilt as it was kept.
    fn to_priced_ticks(&self) -> Vec<PricedTick> {
        self.prices
            .iter()
            .enumerate()
            .map(|(index, &(time_ms, price))| PricedTick {
                time_ms,
                price,
                trade: self.trade_at(index, time_ms, price),
            })
            .collect()
    }

    /// The bytes the columns are allocated in: what a column reserved counts, not what it filled, so
    /// a performance report measures what the read really retains.
    #[cfg(test)]
    fn allocated_bytes(&self) -> usize {
        self.prices.capacity() * std::mem::size_of::<(i64, Decimal)>()
            + self.sides.capacity() * std::mem::size_of::<u8>()
            + self.volumes.capacity() * std::mem::size_of::<Decimal>()
            + self.overrides.capacity() * std::mem::size_of::<(usize, FootprintTick)>()
    }

    /// Keeps the tick `time_ms` quotes at `price` with `trade` after the ticks already held.
    fn push_parts(&mut self, time_ms: i64, price: Decimal, trade: Option<FootprintTick>) {
        let index = self.prices.len();
        self.prices.push((time_ms, price));
        self.sides.push(side_code(trade));
        self.push_volume(index, trade.map_or(Decimal::ZERO, |trade| trade.volume));
        // A trade of its own tick stands as the side and the volume of that tick; one that reports
        // another instant, or a price that is not the very price its tick quotes, is kept whole, so
        // no tick comes back changed.
        if let Some(trade) = trade {
            if trade.time_ms != time_ms || !same_price(trade.price, price) {
                self.overrides.push((index, trade));
            }
        }
    }

    /// Keeps the volume of the trade of the tick at `index`: the column stays empty while every
    /// trade weighs nothing, and the first volume a trade moved fills the ticks before it with the
    /// nothing they weighed.
    fn push_volume(&mut self, index: usize, volume: Decimal) {
        if self.volumes.is_empty() {
            if volume == Decimal::ZERO {
                return;
            }
            self.volumes.resize(index, Decimal::ZERO);
        }
        self.volumes.push(volume);
    }

    /// Keeps the ticks `other` holds after the ticks already held.
    fn extend_from_held(&mut self, other: &Self) {
        for (index, &(time_ms, price)) in other.prices.iter().enumerate() {
            self.push_parts(time_ms, price, other.trade_at(index, time_ms, price));
        }
    }

    /// The trade of the tick at `index`, quoted at `time_ms` and `price`, rebuilt from the columns
    /// it was kept in.
    fn trade_at(&self, index: usize, time_ms: i64, price: Decimal) -> Option<FootprintTick> {
        if let Some(&(_, trade)) = self.overrides.iter().find(|&&(at, _)| at == index) {
            return Some(trade);
        }
        let side = side_of(*self.sides.get(index)?)?;
        let volume = self.volumes.get(index).copied().unwrap_or(Decimal::ZERO);
        Some(FootprintTick {
            time_ms,
            price,
            volume,
            side,
        })
    }
}

/// Whether a trade quotes the very price its tick does: the same number at the same scale, so the
/// tick's own price rebuilds the trade's price unchanged. `Decimal`'s equality reads two prices of
/// one value at different scales as equal, which would hand the trade back at its tick's scale.
fn same_price(trade_price: Decimal, price: Decimal) -> bool {
    trade_price == price && trade_price.scale() == price.scale()
}

/// The side column's code for `trade`: the side the trade took, or [`SIDE_NONE`] when the tick
/// carries no trade.
fn side_code(trade: Option<FootprintTick>) -> u8 {
    match trade.map(|trade| trade.side) {
        None => SIDE_NONE,
        Some(TickSide::Buy) => SIDE_BUY,
        Some(TickSide::Sell) => SIDE_SELL,
        Some(TickSide::Unknown) => SIDE_UNKNOWN,
    }
}

/// The side the side column's `code` names, or `None` when the tick trades nothing.
fn side_of(code: u8) -> Option<TickSide> {
    match code {
        SIDE_BUY => Some(TickSide::Buy),
        SIDE_SELL => Some(TickSide::Sell),
        SIDE_UNKNOWN => Some(TickSide::Unknown),
        _ => None,
    }
}

/// One chart's tick read: the walk it is on, what it holds for the bars it draws, and the pane it is
/// filling or the older page it is taking. It names no symbol: its caller binds it to one.
pub(crate) struct ChartTickRead {
    grouping: TickGrouping,
    /// The chart symbol's quote hours, which tell where an N-tick bar must close.
    schedule: QuoteSchedule,
    /// The bars the chart shows at once, which its panes are filled with: at least one and no more
    /// than [`MAX_PANE_BARS`].
    pane_bars: usize,
    /// The bars the chart misses before the ones it draws, which a range walk collects before it
    /// builds. N-tick and seconds reads do not use it.
    older_bars_wanted: usize,
    /// The bars the chart draws of this read: set by the opening draw and a rebuilt draw, increased
    /// by each live draw's new bars and by an older draw's bars.
    drawn_bars: usize,
    /// Which walk the read is on. It never holds `Live`: that phase belongs to the live tail's own
    /// draws, which the read publishes without leaving the walk it is on.
    phase: DrawPhase,
    /// The instant the window in flight or the next one ends: every tick at or after it is held.
    anchor_ms: i64,
    window_ms: i64,
    /// The window the read asked for and no page has answered yet.
    pending: Option<TickWindow>,
    /// The window a truncated page left unfinished, whose ticks the walk holds while it asks for
    /// the rest: set only while the window in flight is such a rest.
    continued: Option<ContinuedWindow>,
    /// The opening pages' priced ticks, newest page first, joined oldest first when the read draws.
    opening_pages: Vec<Vec<PricedTick>>,
    /// How many opening pages carried a tick: only those count towards the pages an opening may take,
    /// because a page of empty windows adds no bar to draw.
    opening_ticked_pages: usize,
    /// How many ticks the opening pages hold that carry a price: an N-tick bar needs `n` of them.
    opening_priced_ticks: usize,
    /// The blocks the opening pages' seconds bars cover, each page folded on its own ticks alone.
    opening_blocks: HashSet<i64>,
    /// The older pages a range walk took since its last rebuild, newest page first, which the
    /// rebuild joins oldest first in front of `held_oldest`.
    older_range_pages: Vec<Vec<PricedTick>>,
    /// How many bars those older range pages estimate they hold, each page folded on its own ticks
    /// alone: a page folded on its own overcounts its partial first and last bars, so the sum only
    /// says when an exact count is worth making.
    older_range_bars_estimate: usize,
    /// How many older range ticks the last exact count that fell short covered; 0 while none did.
    older_range_ticks_counted: usize,
    empty_windows: u8,
    /// Lower bound of a weekend or holiday gap currently being binary-searched after a truncated
    /// window crossed into a dense prior session.
    gap_floor_ms: Option<i64>,
    /// Set once nothing older will be asked for: the walk ran out, or the peer could not answer a
    /// page.
    ended: bool,
    /// The rate the page answered last showed, which sizes an older walk's first window.
    last_rate: Option<PageRate>,
    /// The ticks the read keeps for the page before it: those of the oldest drawn bar it left short,
    /// which that page completes, or, for a range read, every tick it took. They are held in
    /// columns, so a range read's whole series costs a third of what a vector of ticks costs.
    held_oldest: HeldTicks,
    /// The time of the oldest bar the chart draws: an older page's bars are timed before it.
    oldest_drawn_time_s: i64,
    /// The instant of the oldest tick taken: an older walk reads the ticks before it.
    oldest_tick_ms: i64,
    /// The newest bar the chart draws and the instant of its newest tick, which live ticks extend:
    /// the last bar the opening drew, or the last bar an older page rebuilt its series to.
    forming: Option<FormingBar>,
    /// Set once the opening drew, whichever way: only a chart with bars follows the feed.
    opened: bool,
    /// The millisecond the live tail reads from and how many priced ticks of it are folded in.
    live_cursor: LiveCursor,
    /// The live window the read asked for and no page has answered yet.
    live_pending: Option<TickWindow>,
    /// The furthest end a quote has asked the live tail to read to.
    live_wanted_end_ms: i64,
    /// Set once a quote arrived that no window has asked for yet, or a truncated page left its cut
    /// millisecond to read again.
    live_due: bool,
    /// Set once a live page could not be taken without a hole: no tick is taken after it.
    live_stalled: bool,
    /// Whether the read keeps the trade of every tick it folds into a bar, which the chart's
    /// footprint reads: a range read whose chart shows no footprint keeps none of them, since it
    /// holds every tick and rebuilds them from those ticks when the footprint turns on.
    collect_trades: bool,
}

impl ChartTickRead {
    /// Starts a read of `grouping`'s bars with the chart symbol's quote `schedule` backwards from
    /// `newest_ms`, and the window it asks for first: `pane_bars` is the bars the chart shows at
    /// once, and `page_bound` is the largest page the connected peer accepts.
    pub(crate) fn start(
        grouping: TickGrouping,
        schedule: QuoteSchedule,
        newest_ms: i64,
        page_bound: u32,
        pane_bars: usize,
    ) -> (Self, ReadStep) {
        let newest_end_ms = newest_ms.saturating_add(HALF_OPEN_END_OFFSET_MS);
        let mut read = Self {
            grouping,
            schedule,
            pane_bars: pane_bars.clamp(1, MAX_PANE_BARS),
            older_bars_wanted: 0,
            drawn_bars: 0,
            phase: DrawPhase::Opening,
            anchor_ms: newest_end_ms,
            window_ms: FIRST_WINDOW_MS,
            pending: None,
            continued: None,
            opening_pages: Vec::new(),
            opening_ticked_pages: 0,
            opening_priced_ticks: 0,
            opening_blocks: HashSet::new(),
            older_range_pages: Vec::new(),
            older_range_bars_estimate: 0,
            older_range_ticks_counted: 0,
            empty_windows: 0,
            gap_floor_ms: None,
            ended: false,
            last_rate: None,
            held_oldest: HeldTicks::new(),
            oldest_drawn_time_s: 0,
            oldest_tick_ms: 0,
            forming: None,
            opened: false,
            live_cursor: LiveCursor {
                from_ms: newest_end_ms,
                taken_ticks: 0,
            },
            live_pending: None,
            live_wanted_end_ms: newest_end_ms,
            live_due: false,
            live_stalled: false,
            collect_trades: true,
        };
        let step = read.ask(page_bound);
        (read, step)
    }

    /// Folds one answered page in and names what the read asks next. A page whose range is not the
    /// window in flight — a read this one replaced asked for it — changes nothing.
    pub(crate) fn accept_page(
        &mut self,
        from_ms: i64,
        to_ms: i64,
        complete: bool,
        answered_ticks: usize,
        priced: &[PricedTick],
        page_bound: u32,
    ) -> ReadStep {
        let Some(window) = self.pending else {
            return ReadStep::default();
        };
        if !window.answers(from_ms, to_ms) {
            return ReadStep::default();
        }
        self.pending = None;
        if !complete {
            return self.take_truncated_page(window, answered_ticks, priced, page_bound);
        }
        let Some(continued) = self.continued.take() else {
            return self.take_whole_page(window, answered_ticks, priced, page_bound);
        };
        // The ticks the truncated pages held are the oldest ones of the window the walk asked for, so
        // this page completes them: the walk goes on from the whole window, at the rate its pages
        // together showed.
        let mut ticks = continued.ticks;
        ticks.extend_from_slice(priced);
        self.take_whole_page(
            continued.window,
            continued.answered_ticks.saturating_add(answered_ticks),
            &ticks,
            page_bound,
        )
    }

    /// Folds one page that answered its whole window in: the anchor moves to the window's start,
    /// the empty windows the read spent are counted, and the page joins the walk its phase is on.
    fn take_whole_page(
        &mut self,
        window: TickWindow,
        answered_ticks: usize,
        priced: &[PricedTick],
        page_bound: u32,
    ) -> ReadStep {
        self.anchor_ms = window.from_ms;
        if answered_ticks > 0 {
            self.empty_windows = 0;
            self.gap_floor_ms = None;
        } else if let Some(floor) = self.gap_floor_ms {
            if self.anchor_ms > floor {
                let span = self.anchor_ms.saturating_sub(floor);
                self.window_ms = (span / WINDOW_GROWTH).max(NARROWEST_WINDOW_MS);
                return self.ask(page_bound);
            }
            self.gap_floor_ms = None;
            if self.spent_empty_window() {
                return self.end_read();
            }
        } else if self.spent_empty_window() {
            return self.end_read();
        }
        // A read only walks opening or older pages: the rebuilt and live draws belong to the pages
        // that published them.
        if self.phase == DrawPhase::Opening {
            self.take_opening_page(window, priced, page_bound)
        } else {
            self.take_older_page(window, priced, page_bound)
        }
    }

    /// Folds one truncated page in: the walk keeps the ticks it took before the millisecond it was
    /// cut in and asks for the rest of the window, or narrows the window when that rest would not
    /// fit one page.
    fn take_truncated_page(
        &mut self,
        window: TickWindow,
        answered_ticks: usize,
        priced: &[PricedTick],
        page_bound: u32,
    ) -> ReadStep {
        // A page cut inside its first millisecond hands over ticks that may hide the one that cut
        // it, so the walk reads the whole window again instead of continuing it.
        let newest_answered_ms = priced.last().map(|tick| tick.time_ms);
        let Some(cut_ms) = taken_page_end(window, false, newest_answered_ms) else {
            return self.narrow_window(window, priced, page_bound);
        };
        if estimated_rest_ticks(window, cut_ms, answered_ticks) > i128::from(page_bound) {
            return self.narrow_window(window, priced, page_bound);
        }
        self.continue_window(window, cut_ms, answered_ticks, priced, page_bound)
    }

    /// Keeps the ticks a truncated page took before `cut_ms` and asks for the rest of its window.
    fn continue_window(
        &mut self,
        window: TickWindow,
        cut_ms: i64,
        answered_ticks: usize,
        priced: &[PricedTick],
        page_bound: u32,
    ) -> ReadStep {
        let continued = self.continued.get_or_insert_with(|| ContinuedWindow {
            window,
            ticks: Vec::new(),
            answered_ticks: 0,
        });
        continued
            .ticks
            .extend_from_slice(ticks_before(priced, cut_ms));
        continued.answered_ticks = continued.answered_ticks.saturating_add(answered_ticks);
        let rest = TickWindow {
            from_ms: cut_ms,
            to_ms: window.to_ms,
            max_ticks: page_bound,
        };
        self.ask_window(rest)
    }

    /// The step an older scroll asks for: the first window of a walk back from the oldest tick the
    /// read took, once it has drawn bars and asks for nothing else. `older_bars` is the bars the
    /// chart misses before the ones it draws, which a range walk collects before it builds; N-tick
    /// and seconds reads do not use it.
    pub(crate) fn request_older(&mut self, older_bars: usize, page_bound: u32) -> ReadStep {
        if !self.opened || self.pending.is_some() || self.ended {
            return ReadStep::default();
        }
        self.older_bars_wanted = older_bars.max(1);
        self.phase = DrawPhase::Older;
        self.empty_windows = 0;
        self.gap_floor_ms = None;
        self.anchor_ms = self.oldest_tick_ms;
        self.window_ms = match self.last_rate {
            Some(rate) => self.sized_window_ms(rate, page_bound),
            None => FIRST_WINDOW_MS,
        };
        self.ask(page_bound)
    }

    /// Ends the read where it stands, because the peer could not answer it: an opening read draws
    /// the bars it holds, a range walk the older pages it holds, and any other older read tells
    /// the chart there is nothing older.
    pub(crate) fn abandon(&mut self) -> ReadStep {
        if self.ended {
            return ReadStep::default();
        }
        self.end_read()
    }

    /// Whether the opening drew, whichever way: the chart draws this read's bars, so it is the read the
    /// live tail follows.
    pub(crate) fn has_drawn(&self) -> bool {
        self.opened
    }

    /// The bars the chart shows at once, which a scroll that names no older bars reads.
    pub(crate) fn pane_bars(&self) -> usize {
        self.pane_bars
    }

    /// The bytes the ticks this read holds are allocated in, which the performance report measures
    /// against the ticks a vector of them would cost.
    #[cfg(test)]
    pub(crate) fn held_oldest_allocated_bytes(&self) -> usize {
        self.held_oldest.allocated_bytes()
    }

    /// Whether the read draws range bars, whose series is path-dependent from its oldest tick.
    pub(crate) fn is_range(&self) -> bool {
        matches!(self.grouping, TickGrouping::Range(_))
    }

    /// Sets whether the read keeps the trade of every tick it folds into a bar, which the chart's
    /// footprint reads. A range read whose chart shows no footprint stores none of them, so no trade
    /// is kept twice.
    pub(crate) fn set_collect_trades(&mut self, collect: bool) {
        self.collect_trades = collect;
    }

    /// The span of the read's range bars in price; `None` while it draws another grouping's bars.
    /// Every finished range bar takes exactly that span, whatever the bars loaded.
    pub(crate) fn range_span(&self) -> Option<Decimal> {
        self.range_size().map(RangeSize::span)
    }

    /// The range the read builds its range bars with; `None` while it draws another grouping's bars.
    fn range_size(&self) -> Option<RangeSize> {
        match self.grouping {
            TickGrouping::Range(range) => Some(range),
            _ => None,
        }
    }

    /// Whether the folds of this read keep the trades each bar folds in: a range read whose chart
    /// shows no footprint keeps none of them, because it holds every tick of its series and rebuilds
    /// the trades from them when the footprint turns on, while any other read's trades are what a
    /// footprint the chart turns on later reads.
    fn keeps_trades(&self) -> bool {
        self.collect_trades || !self.is_range()
    }

    /// The range this read builds its range bars over while it keeps no trade at all, or `None` for
    /// any other read: a range bar reads no trade, so such a read counts and builds its bars off the
    /// prices of the ticks it holds alone, materializing no tick.
    fn trade_free_range(&self) -> Option<RangeSize> {
        match self.grouping {
            TickGrouping::Range(range) if !self.collect_trades => Some(range),
            _ => None,
        }
    }

    /// The bars `ticks` build whole, with the trades each folds in only while the read keeps them:
    /// [`whole_tick_bar_fold`] without the trades for a range read whose chart shows no footprint.
    fn whole_fold(&self, ticks: &[PricedTick]) -> TickBarFold {
        if self.keeps_trades() {
            whole_tick_bar_fold(ticks, self.grouping, &self.schedule)
        } else {
            whole_tick_bar_fold_without_trades(ticks, self.grouping, &self.schedule)
        }
    }

    /// The bars `taken` build on from the read's forming bar, with the trades each folds in only while
    /// the read keeps them.
    fn extend_fold(&self, taken: &[PricedTick]) -> TickBarFold {
        if self.keeps_trades() {
            extend_tick_bar_fold(self.forming, taken, self.grouping, &self.schedule)
        } else {
            extend_tick_bar_fold_without_trades(self.forming, taken, self.grouping, &self.schedule)
        }
    }

    /// The draw a range read publishes when its whole series is rebuilt with its trades: the bars the
    /// ticks it holds build, each with the trades of the ticks it folded in. `None` while the read
    /// draws another grouping's bars or has not drawn yet, since only a drawn range read holds every
    /// tick of its series.
    pub(crate) fn rebuild_range_footprint_draw(&self) -> Option<TickBarsDraw> {
        if !self.opened || !self.is_range() {
            return None;
        }
        // A rebuild keeps every trade its bars fold in, so the ticks the read holds are rebuilt from
        // their columns, which is what they were kept for.
        let ticks = self.held_oldest.to_priced_ticks();
        let fold = whole_tick_bar_fold(&ticks, self.grouping, &self.schedule);
        Some(TickBarsDraw {
            phase: DrawPhase::Opening,
            bars: fold.bars,
            bar_trades: fold.bar_trades,
            more: self.more(),
        })
    }

    /// The oldest instant the live tail may still ask for: the millisecond its cursor reads from,
    /// once the opening drew and the tail is still following the feed; `None` while it asks for
    /// nothing.
    pub(crate) fn live_edge_ms(&self) -> Option<i64> {
        (self.opened && !self.live_stalled).then_some(self.live_cursor.from_ms)
    }

    /// Follows a quote that says the feed moved on to `read_end_ms`: marks the live tail due to ask
    /// for ticks and names the live window it asks for next, once the opening has drawn and no live
    /// page is in flight.
    pub(crate) fn follow_quote(&mut self, read_end_ms: i64, page_bound: u32) -> Option<TickWindow> {
        if !self.opened || self.live_stalled {
            return None;
        }
        self.live_wanted_end_ms = self.live_wanted_end_ms.max(read_end_ms);
        self.live_due = true;
        if self.live_pending.is_some() {
            return None;
        }
        self.ask_live(page_bound)
    }

    /// Folds one answered live page in: the ticks newer than the ones the read took extend the
    /// chart's newest bar, and the bars they changed publish as a `live` draw. The ticks of the
    /// millisecond the cursor already took are skipped, so a tick that arrived late with it is the
    /// first fresh one; the cursor then moves past the page. A page whose range is not the live
    /// window in flight — a read this one replaced asked for it — changes nothing.
    pub(crate) fn accept_live_page(
        &mut self,
        from_ms: i64,
        to_ms: i64,
        complete: bool,
        newest_answered_ms: Option<i64>,
        priced: &[PricedTick],
        page_bound: u32,
    ) -> LiveStep {
        let Some(window) = self.live_pending else {
            return LiveStep::default();
        };
        if !window.answers(from_ms, to_ms) {
            return LiveStep::default();
        }
        self.live_pending = None;
        let Some(page_end_ms) = taken_page_end(window, complete, newest_answered_ms) else {
            // The page was cut inside its first millisecond, so the ticks it hands over may hide
            // the one that cut it: no tick can be taken without leaving a hole.
            self.live_stalled = true;
            return LiveStep {
                stalled: true,
                ..LiveStep::default()
            };
        };
        let page_ticks = ticks_before(priced, page_end_ms);
        let fresh = self.live_cursor.fresh_of(page_ticks);
        self.move_live_cursor(page_ticks, complete, page_end_ms, newest_answered_ms);
        let draw = self.fold_live_ticks(fresh);
        LiveStep {
            draw,
            next: self.ask_live(page_bound),
            stalled: false,
        }
    }

    /// Moves the live cursor past the ticks of an answered page: a complete page whose newest tick
    /// is at `newest_answered_ms` re-reads that millisecond with its ticks so far skipped, an empty
    /// complete page leaves the cursor where it was, and a truncated page re-reads its cut
    /// millisecond.
    fn move_live_cursor(
        &mut self,
        page_ticks: &[PricedTick],
        complete: bool,
        page_end_ms: i64,
        newest_answered_ms: Option<i64>,
    ) {
        if !complete {
            self.live_cursor = LiveCursor {
                from_ms: page_end_ms,
                taken_ticks: 0,
            };
            self.live_due = true;
            return;
        }
        let Some(newest_answered_ms) = newest_answered_ms else {
            return;
        };
        let mut next_cursor = LiveCursor::after(page_ticks, newest_answered_ms);
        // A page that re-reads the cursor's own millisecond can hold fewer of its ticks than were
        // folded in already: the ticks already taken stay taken.
        if next_cursor.from_ms == self.live_cursor.from_ms {
            next_cursor.taken_ticks = next_cursor.taken_ticks.max(self.live_cursor.taken_ticks);
        }
        self.live_cursor = next_cursor;
    }

    /// Forgets the live page in flight, so the next quote asks its window again.
    pub(crate) fn abandon_live(&mut self) {
        self.live_pending = None;
    }

    /// The live window the read asks for next, once it owes one: it sets no window while nothing is
    /// due, and otherwise reads from the cursor's millisecond up to the furthest end a quote named,
    /// at least one millisecond long.
    fn ask_live(&mut self, page_bound: u32) -> Option<TickWindow> {
        if !self.live_due {
            return None;
        }
        self.live_due = false;
        let from_ms = self.live_cursor.from_ms;
        let to_ms = self
            .live_wanted_end_ms
            .max(from_ms.saturating_add(HALF_OPEN_END_OFFSET_MS));
        let window = TickWindow {
            from_ms,
            to_ms,
            max_ticks: page_bound,
        };
        self.live_pending = Some(window);
        Some(window)
    }

    /// Takes the live ticks a page hands over into the newest bar the chart draws, and names the
    /// draw their bars publish, if they changed any.
    fn fold_live_ticks(&mut self, taken: &[PricedTick]) -> Option<TickBarsDraw> {
        if taken.is_empty() {
            return None;
        }
        // A range bar is path-dependent from the oldest tick, so the rebuild covers every tick
        // taken, the live ones included.
        if matches!(self.grouping, TickGrouping::Range(_)) {
            self.held_oldest.extend_from_priced(taken);
        }
        let replaces_newest = self.forming.is_some();
        let fold = self.extend_fold(taken);
        let new_bars = if replaces_newest {
            fold.bars.len().saturating_sub(1)
        } else {
            fold.bars.len()
        };
        self.drawn_bars = self.drawn_bars.saturating_add(new_bars);
        self.forming = forming_bar_of(&fold.bars, taken.last().map(|tick| tick.time_ms));
        Some(TickBarsDraw {
            phase: DrawPhase::Live,
            bars: fold.bars,
            bar_trades: fold.bar_trades,
            more: self.more(),
        })
    }

    /// The step that asks for the read's next window, or ends the read with what it holds once
    /// there is none left to ask for.
    fn ask(&mut self, page_bound: u32) -> ReadStep {
        match self.next_window(page_bound) {
            Some(window) => self.ask_window(window),
            None => self.end_read(),
        }
    }

    /// Sets the window in flight and names the step that asks for it.
    fn ask_window(&mut self, window: TickWindow) -> ReadStep {
        self.pending = Some(window);
        ReadStep {
            draw: None,
            next: Some(window),
        }
    }

    /// The window the read asks for next, once one is left to ask for: the anchor moves back one
    /// window, and the page carries no more ticks than the peer accepts.
    fn next_window(&self, page_bound: u32) -> Option<TickWindow> {
        if self.anchor_ms <= 0 {
            return None;
        }
        Some(TickWindow {
            from_ms: self.anchor_ms.saturating_sub(self.window_ms).max(0),
            to_ms: self.anchor_ms,
            max_ticks: page_bound,
        })
    }

    /// Ends the read: an opening read draws the bars it holds, a range walk draws the older pages
    /// it collected, and any other older read tells the chart there is nothing older.
    fn end_read(&mut self) -> ReadStep {
        self.ended = true;
        self.pending = None;
        // The ticks of a window still being continued belong to no page of the walk that ends here.
        self.continued = None;
        self.gap_floor_ms = None;
        let draw = if self.phase == DrawPhase::Opening {
            self.opening_draw()
        } else if !self.older_range_pages.is_empty() {
            // The older pages a range walk collected are the series it must draw.
            let joined = self.joined_range_series();
            self.rebuilt_draw(joined)
        } else {
            // An older walk that found nothing publishes an empty `older` draw, which keeps the
            // bars the chart draws instead of rebuilding them away.
            TickBarsDraw {
                phase: DrawPhase::Older,
                bars: Vec::new(),
                bar_trades: Vec::new(),
                more: self.more(),
            }
        };
        ReadStep {
            draw: Some(draw),
            next: None,
        }
    }

    /// Counts one more window that held no tick, and whether that is as many as a read walks through
    /// before it stops.
    fn spent_empty_window(&mut self) -> bool {
        self.empty_windows = self.empty_windows.saturating_add(1);
        self.empty_windows >= EMPTY_WINDOW_LIMIT
    }

    /// Folds one whole page of the opening read in: counts the bars it fills, sizes the window the
    /// next page asks for from the rate it showed, and draws the pane once that many bars are held,
    /// or once the read has taken as many pages with bars as an opening read may.
    fn take_opening_page(
        &mut self,
        window: TickWindow,
        priced: &[PricedTick],
        page_bound: u32,
    ) -> ReadStep {
        self.count_opening_bars(priced);
        if !priced.is_empty() {
            self.opening_ticked_pages = self.opening_ticked_pages.saturating_add(1);
        }
        self.opening_pages.push(priced.to_vec());
        self.size_window(window, priced.len(), page_bound);
        if !self.pane_is_filled() && self.opening_ticked_pages < MAX_OPENING_PAGES {
            return self.ask(page_bound);
        }
        ReadStep {
            draw: Some(self.opening_draw()),
            next: None,
        }
    }

    /// Takes one whole page of an older walk in: a range read collects the page until its series is
    /// due to be rebuilt, while any other read's page with the ticks it held short builds the bars
    /// that go in front of the chart's, and a page short of a bar keeps the walk going.
    fn take_older_page(
        &mut self,
        window: TickWindow,
        priced: &[PricedTick],
        page_bound: u32,
    ) -> ReadStep {
        self.size_window(window, priced.len(), page_bound);
        // An empty older page adds no tick to walk back from; for a range read, `held_oldest`
        // still holds every tick already drawn, so rebuilding it would redraw the same bars and
        // leave `oldest_tick_ms` stuck on the same empty window.
        if priced.is_empty() {
            return self.ask(page_bound);
        }
        if self.is_range() {
            return self.take_older_range_page(priced, page_bound);
        }
        // An N-tick or seconds page is joined to the ticks the read holds as ticks: the held ones
        // are rebuilt from their columns, which is what they were kept for.
        let held = self.held_oldest.to_priced_ticks();
        let joined = joined_tick_bars(
            priced,
            &held,
            self.grouping,
            self.oldest_drawn_time_s,
            &self.schedule,
        );
        self.held_oldest = HeldTicks::from_priced(joined.oldest_ticks);
        if let Some(oldest_tick) = priced.first() {
            self.oldest_tick_ms = oldest_tick.time_ms;
        }
        self.drawn_bars = self.drawn_bars.saturating_add(joined.bars.len());
        let Some(oldest_bar) = joined.bars.first() else {
            return self.ask(page_bound);
        };
        self.oldest_drawn_time_s = oldest_bar.time_s;
        ReadStep {
            draw: Some(TickBarsDraw {
                // An `older` page puts bars in front of the newest one the chart already draws.
                phase: DrawPhase::Older,
                bars: joined.bars,
                bar_trades: joined.bar_trades,
                more: self.more(),
            }),
            next: None,
        }
    }

    /// Takes one whole page of an older range walk in: adds the page's bars to the estimate and asks
    /// the next window while the estimate misses the bars the chart wants or an exact count is not
    /// due; once one is due it counts the series exactly without joining its ticks, and when that
    /// count still falls short it records how many older ticks it covered and asks on; otherwise it
    /// joins the series once and publishes the rebuild.
    fn take_older_range_page(&mut self, priced: &[PricedTick], page_bound: u32) -> ReadStep {
        self.older_range_pages.push(priced.to_vec());
        let page_bars = self.range_size().map_or(0, |range| {
            let (closed_bars, forming) = count_range_bars(None, priced, range);
            counted_bars(closed_bars, forming)
        });
        self.older_range_bars_estimate = self.older_range_bars_estimate.saturating_add(page_bars);
        if self.older_range_bars_estimate < self.older_bars_wanted || !self.range_count_is_due() {
            return self.ask(page_bound);
        }
        let added_bars = self.range_bar_count().saturating_sub(self.drawn_bars);
        if added_bars < self.older_bars_wanted {
            self.older_range_bars_estimate = added_bars;
            self.older_range_ticks_counted = self.older_range_ticks();
            return self.ask(page_bound);
        }
        let joined = self.joined_range_series();
        ReadStep {
            draw: Some(self.rebuilt_draw(joined)),
            next: None,
        }
    }

    /// How many older range ticks the pages hold.
    fn older_range_ticks(&self) -> usize {
        self.older_range_pages.iter().map(Vec::len).sum()
    }

    /// Whether the older ticks grew enough since the last exact count to count again.
    fn range_count_is_due(&self) -> bool {
        self.older_range_ticks()
            .saturating_sub(self.older_range_ticks_counted)
            >= self.older_range_ticks_counted / RANGE_COUNT_GROWTH_DIVISOR
    }

    /// The bars the older range pages and the ticks the read holds build together, counted without
    /// copying their ticks, building their bars or keeping their trades: the pages count oldest first
    /// in front of `held_oldest`, carrying the forming bar from page to page.
    fn range_bar_count(&self) -> usize {
        let Some(range) = self.range_size() else {
            return 0;
        };
        let mut closed_bars = 0usize;
        let mut forming = None;
        for page in self.older_range_pages.iter().rev() {
            let (closed, newest) = count_range_bars(forming, page, range);
            closed_bars = closed_bars.saturating_add(closed);
            forming = newest;
        }
        // A range bar reads no trade, so the ticks the read holds count off their prices alone,
        // whichever trades the read keeps.
        let held_prices = self.held_oldest.prices();
        let (closed, newest) = count_range_bars_from_prices(forming, held_prices, range);
        counted_bars(closed_bars.saturating_add(closed), newest)
    }

    /// The series the older range pages and the ticks the read holds build together: the pages join
    /// oldest first in front of `held_oldest`, which takes them in. The caller must publish the
    /// result with [`Self::rebuilt_draw`].
    fn joined_range_series(&mut self) -> TickBarFold {
        let pages = std::mem::take(&mut self.older_range_pages);
        self.held_oldest.prepend_pages(pages);
        match self.trade_free_range() {
            // A range read that keeps no trade builds the whole series off the prices it holds, and
            // keeps no trade to line up with its bars.
            Some(range) => TickBarFold {
                bars: whole_range_bars_from_prices(self.held_oldest.prices(), range),
                bar_trades: Vec::new(),
            },
            None => {
                let ticks = self.held_oldest.to_priced_ticks();
                self.whole_fold(&ticks)
            }
        }
    }

    /// Publishes a joined range series as the one rebuilt draw that replaces the whole series the
    /// chart draws, its newest bar included.
    fn rebuilt_draw(&mut self, joined: TickBarFold) -> TickBarsDraw {
        if let Some(oldest_tick_ms) = self.held_oldest.first_time_ms() {
            self.oldest_tick_ms = oldest_tick_ms;
        }
        if let Some(oldest_bar) = joined.bars.first() {
            self.oldest_drawn_time_s = oldest_bar.time_s;
        }
        self.forming = forming_bar_of(&joined.bars, self.held_oldest.last_time_ms());
        self.drawn_bars = joined.bars.len();
        self.older_range_bars_estimate = 0;
        self.older_range_ticks_counted = 0;
        TickBarsDraw {
            phase: DrawPhase::Rebuilt,
            bars: joined.bars,
            bar_trades: joined.bar_trades,
            more: self.more(),
        }
    }

    /// Counts the bars a whole opening page fills: the priced ticks an N-tick bar groups, and the
    /// blocks a seconds bar covers, folded on the page's own ticks alone.
    fn count_opening_bars(&mut self, page: &[PricedTick]) {
        self.opening_priced_ticks = self.opening_priced_ticks.saturating_add(page.len());
        if matches!(self.grouping, TickGrouping::Seconds(_)) {
            self.opening_blocks.extend(
                whole_tick_bars(page, self.grouping, &self.schedule)
                    .into_iter()
                    .map(|bar| bar.time_s),
            );
        }
    }

    /// Whether the opening read holds the bars the chart shows at once.
    fn pane_is_filled(&self) -> bool {
        match self.grouping {
            TickGrouping::Ticks(ticks_per_bar) => {
                let ticks_per_bar = usize::try_from(ticks_per_bar).unwrap_or(usize::MAX);
                bars_of_ticks(self.opening_priced_ticks, ticks_per_bar) >= self.pane_bars
            }
            TickGrouping::Seconds(_) => self.opening_blocks.len() >= self.pane_bars,
            // A range bar groups no fixed count of ticks, so only the whole series says how many
            // bars the opening pages hold.
            TickGrouping::Range(range) => self.opening_range_bar_count(range) >= self.pane_bars,
        }
    }

    /// The bars the opening pages hold for `range`, counted without joining their ticks or building
    /// the bars: the pages count oldest first, carrying the forming bar from page to page.
    fn opening_range_bar_count(&self, range: RangeSize) -> usize {
        let mut closed_bars = 0usize;
        let mut forming = None;
        for page in self.opening_pages.iter().rev() {
            let (closed, newest) = count_range_bars(forming, page, range);
            closed_bars = closed_bars.saturating_add(closed);
            forming = newest;
        }
        counted_bars(closed_bars, forming)
    }

    /// The opening pages' priced ticks, oldest page first, moved out of the pages the read held them
    /// in rather than copied.
    fn take_opening_ticks(&mut self) -> Vec<PricedTick> {
        let pages = std::mem::take(&mut self.opening_pages);
        let mut ticks = Vec::with_capacity(self.opening_priced_ticks);
        for page in pages.into_iter().rev() {
            ticks.extend(page);
        }
        ticks
    }

    /// The bars the opening pages build, and what an older page needs to join them. The live tail
    /// starts from the newest millisecond the opening took, with the ticks of it already held
    /// skipped.
    fn opening_draw(&mut self) -> TickBarsDraw {
        let ticks = self.take_opening_ticks();
        let oldest_tick_ms = ticks.first().map_or(0, |tick| tick.time_ms);
        let newest_tick_ms = ticks.last().map(|tick| tick.time_ms);
        if let Some(newest_tick_ms) = newest_tick_ms {
            self.live_cursor = LiveCursor::after(&ticks, newest_tick_ms);
        }
        let (mut bars, mut bar_trades, mut held_oldest) = match self.trade_free_range() {
            // A range read that keeps no trade builds its bars off the prices of the ticks it holds
            // alone: a range bar reads no trade, so no tick is materialized twice.
            Some(range) => {
                let held = HeldTicks::from_priced(ticks);
                let bars = whole_range_bars_from_prices(held.prices(), range);
                (bars, Vec::new(), held)
            }
            // A range series is path-dependent from its oldest tick, so an older page restarts it
            // from every tick the opening took: the read holds those ticks, trades and all.
            None if self.is_range() => {
                let fold = self.whole_fold(&ticks);
                (fold.bars, fold.bar_trades, HeldTicks::from_priced(ticks))
            }
            None => {
                let hold = held_tick_bars(&ticks, self.grouping, &self.schedule);
                (
                    hold.bars,
                    hold.bar_trades,
                    HeldTicks::from_priced(hold.oldest_ticks),
                )
            }
        };
        // A read that holds no whole bar draws the ticks it found as the interval's forming bar.
        if bars.is_empty() && !held_oldest.is_empty() {
            let found = held_oldest.to_priced_ticks();
            let folded = self.whole_fold(&found);
            bars = folded.bars;
            bar_trades = folded.bar_trades;
            held_oldest.clear();
        }
        self.held_oldest = held_oldest;
        self.oldest_tick_ms = oldest_tick_ms;
        self.oldest_drawn_time_s = bars.first().map_or(0, |bar| bar.time_s);
        self.opening_ticked_pages = 0;
        self.opening_priced_ticks = 0;
        self.opening_blocks.clear();
        self.opened = true;
        self.forming = forming_bar_of(&bars, newest_tick_ms);
        self.drawn_bars = bars.len();
        TickBarsDraw {
            phase: DrawPhase::Opening,
            more: self.more(),
            bars,
            bar_trades,
        }
    }

    /// Sizes and remembers the window the next page of a whole page's walk asks for.
    fn size_window(&mut self, window: TickWindow, page_ticks: usize, page_bound: u32) {
        let rate = PageRate::of(window, page_ticks);
        self.window_ms = self.sized_window_ms(rate, page_bound);
        if rate.ticks > 0 {
            self.last_rate = Some(rate);
        }
    }

    /// Narrows the window a truncated page left and asks for it again from the read's anchor, which
    /// is what the walk does when the rest of that window would not fit one page: an opening read
    /// sizes the narrower window from the rate the page's oldest ticks showed, an older one halves
    /// the window it read.
    fn narrow_window(
        &mut self,
        window: TickWindow,
        priced: &[PricedTick],
        page_bound: u32,
    ) -> ReadStep {
        // A narrowed window starts over from its anchor: the ticks a page of its wider window held
        // belong to no page of it.
        self.continued = None;
        if self.empty_windows > 0 || self.gap_floor_ms.is_some() {
            return self.narrow_gap_window(window, priced, page_bound);
        }
        let halved_ms = self.window_ms / WINDOW_GROWTH;
        let narrowed_ms = if self.phase == DrawPhase::Opening {
            match priced.last() {
                None => halved_ms,
                Some(newest) => {
                    // The prefix's span takes in both its ends, so the tick stamped at the window's
                    // start adds the one millisecond.
                    let prefix_span_ms = (newest.time_ms - window.from_ms).saturating_add(1).max(1);
                    let page_ms =
                        page_ticks_span(page_fill_ticks(page_bound), priced.len(), prefix_span_ms);
                    halved_ms.min(page_ms)
                }
            }
        } else {
            halved_ms
        };
        if narrowed_ms < NARROWEST_WINDOW_MS {
            return self.end_read();
        }
        self.window_ms = narrowed_ms;
        self.ask(page_bound)
    }

    /// Binary-searches the upper edge of a dense window encountered after empty windows, so a
    /// weekend or holiday gap does not exhaust `empty_windows` before reaching the prior session.
    fn narrow_gap_window(
        &mut self,
        window: TickWindow,
        priced: &[PricedTick],
        page_bound: u32,
    ) -> ReadStep {
        if window.span_ms() <= NARROWEST_WINDOW_MS {
            return self.end_read();
        }
        let max_floor = self.anchor_ms.saturating_sub(1);
        let floor = if window.from_ms >= self.anchor_ms {
            window.from_ms
        } else {
            priced
                .last()
                .map_or(window.from_ms, |tick| tick.time_ms)
                .clamp(window.from_ms, max_floor)
        };
        let next_floor = self.gap_floor_ms.map_or(floor, |prev| prev.max(floor));
        self.gap_floor_ms = Some(next_floor);
        self.empty_windows = 0;
        let span = self.anchor_ms.saturating_sub(next_floor);
        self.window_ms = (span / WINDOW_GROWTH).max(NARROWEST_WINDOW_MS);
        self.ask(page_bound)
    }

    /// The window the next page asks for at `rate`: as wide as the ticks the read still wants,
    /// within the narrowest window and the growth cap; a page that held no tick widens the last
    /// window instead, since it shows no rate at all.
    fn sized_window_ms(&self, rate: PageRate, page_bound: u32) -> i64 {
        if rate.ticks == 0 {
            return self.window_ms.saturating_mul(WINDOW_GROWTH);
        }
        let target = self
            .wanted_ticks(rate)
            .max(1)
            .min(page_fill_ticks(page_bound));
        let target = i128::try_from(target).unwrap_or(i128::MAX);
        let sized_ms = divide_rounding_up(
            target.saturating_mul(i128::from(rate.span_ms)),
            i128::try_from(rate.ticks).unwrap_or(1),
        );
        clamped_window(sized_ms, self.window_ms)
    }

    /// The ticks the read still wants from the page after this one: the ticks the chart's bars group,
    /// less the ones the opening read holds. A seconds bar's blocks carry no tick count of their own,
    /// so the rate the page showed stands in for one: the ticks of the blocks still short of the
    /// chart's bars.
    fn wanted_ticks(&self, rate: PageRate) -> usize {
        match self.grouping {
            TickGrouping::Ticks(ticks_per_bar) => {
                let ticks_per_bar = usize::try_from(ticks_per_bar).unwrap_or(usize::MAX);
                let pane_ticks = self.pane_bars.saturating_mul(ticks_per_bar);
                if self.phase == DrawPhase::Opening {
                    pane_ticks.saturating_sub(self.opening_priced_ticks)
                } else {
                    pane_ticks
                }
            }
            TickGrouping::Seconds(seconds_per_bar) => {
                let blocks_wanted = if self.phase == DrawPhase::Opening {
                    self.pane_bars.saturating_sub(self.opening_blocks.len())
                } else {
                    self.pane_bars
                };
                ticks_for_blocks(blocks_wanted, seconds_per_bar, rate)
            }
            // A range bar groups no count of ticks at all, so the read asks for a full page and lets
            // the caller clamp it to what one page may carry.
            TickGrouping::Range(_) => usize::MAX,
        }
    }

    /// Whether the chart may ask for older bars after the ones a draw publishes: the walk has not
    /// ended.
    fn more(&self) -> bool {
        !self.ended
    }
}

/// The forming bar `bars` leaves open, stamped with the newest tick's instant `newest_tick_ms`;
/// `None` while the draw holds no bar or no tick.
fn forming_bar_of(bars: &[TickBar], newest_tick_ms: Option<i64>) -> Option<FormingBar> {
    bars.last()
        .zip(newest_tick_ms)
        .map(|(bar, newest_tick_ms)| FormingBar {
            bar: *bar,
            newest_tick_ms,
        })
}

/// How many bars a counted walk holds: the bars it closed and the bar it still holds forming.
fn counted_bars(closed_bars: usize, forming: Option<TickBar>) -> usize {
    if forming.is_some() {
        closed_bars.saturating_add(1)
    } else {
        closed_bars
    }
}

/// Where the ticks a page hands over end, or `None` when the read can take none of them: a complete
/// page ends at its window's end, a truncated one is the oldest prefix of its window and so ends at
/// the newest millisecond it answered — the instant of the tick it was cut before. The walk and
/// the live tail both take their ticks before that instant and ask on from it.
fn taken_page_end(
    window: TickWindow,
    complete: bool,
    newest_answered_ms: Option<i64>,
) -> Option<i64> {
    if complete {
        return Some(window.to_ms);
    }
    let newest_answered_ms = newest_answered_ms?;
    (newest_answered_ms > window.from_ms).then_some(newest_answered_ms)
}

/// The oldest ticks of a page, those that end before the instant its page ends at.
fn ticks_before(priced: &[PricedTick], page_end_ms: i64) -> &[PricedTick] {
    let taken = priced
        .iter()
        .take_while(|tick| tick.time_ms < page_end_ms)
        .count();
    &priced[..taken]
}

/// The ticks `blocks` blocks of `seconds_per_bar` seconds hold at `rate`, rounded up.
fn ticks_for_blocks(blocks: usize, seconds_per_bar: u32, rate: PageRate) -> usize {
    let block_ms = i128::from(MILLISECONDS_PER_SECOND).saturating_mul(i128::from(seconds_per_bar));
    let numerator = i128::try_from(blocks)
        .unwrap_or(i128::MAX)
        .saturating_mul(block_ms)
        .saturating_mul(i128::try_from(rate.ticks).unwrap_or(0));
    let wanted = divide_rounding_up(numerator, i128::from(rate.span_ms));
    usize::try_from(wanted).unwrap_or(usize::MAX)
}

/// How many `ticks_per_bar`-tick bars `ticks` group, rounded up.
fn bars_of_ticks(ticks: usize, ticks_per_bar: usize) -> usize {
    let ticks_per_bar = ticks_per_bar.max(1);
    ticks.saturating_add(ticks_per_bar - 1) / ticks_per_bar
}

/// The milliseconds a bar's open time names: the key the frontend matches the bar's footprint by.
pub(crate) fn open_ms_of(bar: &TickBar) -> i64 {
    bar.time_s.saturating_mul(MILLISECONDS_PER_SECOND)
}

/// The ticks one raw page may ask for: the peer's page limit, or fewer when that many ticks would
/// not fit one frame of `max_frame_bytes`; at least one, so a read always asks something.
pub(crate) fn frame_page_bound(max_ticks_per_page: u32, max_frame_bytes: u32) -> u32 {
    let frame_bytes = usize::try_from(max_frame_bytes).unwrap_or(usize::MAX);
    let frame_ticks = frame_bytes.saturating_sub(RAW_PAGE_ENVELOPE_BYTES) / RAW_TICK_WIRE_BYTES;
    u32::try_from(frame_ticks)
        .unwrap_or(u32::MAX)
        .min(max_ticks_per_page)
        .max(1)
}

/// The ticks one page of a chart read may ask for: the frame-sized bound, or fewer when one page of a
/// read costs MT5 more than a chart waits for.
pub(crate) fn chart_read_page_bound(frame_page_bound: u32) -> u32 {
    frame_page_bound.min(CHART_READ_PAGE_TICKS)
}

/// The ticks a page may carry while staying near a full one: the page bound less the share left for
/// a burst.
fn page_fill_ticks(page_bound: u32) -> usize {
    usize::try_from(page_bound)
        .unwrap_or(usize::MAX)
        .saturating_mul(PAGE_FILL_NUMERATOR)
        / PAGE_FILL_DENOMINATOR
}

/// `numerator / denominator` rounded up, for the positive counts and spans a read sizes windows by.
fn divide_rounding_up(numerator: i128, denominator: i128) -> i128 {
    let denominator = denominator.max(1);
    numerator.saturating_add(denominator - 1) / denominator
}

/// The milliseconds `ticks` fill at the rate `page_ticks` of them showed over `span_ms`, rounded
/// down: the window one page holds at the rate a truncated page's oldest ticks saw.
fn page_ticks_span(page_ticks: usize, ticks: usize, span_ms: i64) -> i64 {
    let numerator = i128::try_from(page_ticks)
        .unwrap_or(i128::MAX)
        .saturating_mul(i128::from(span_ms));
    let filled_ms = numerator / i128::try_from(ticks.max(1)).unwrap_or(1);
    i64::try_from(filled_ms).unwrap_or(i64::MAX)
}

/// The ticks the rest of `window` holds at the rate its truncated prefix showed: the ticks the
/// prefix answered, rounded up over the milliseconds the window still has after `cut_ms`.
fn estimated_rest_ticks(window: TickWindow, cut_ms: i64, answered_ticks: usize) -> i128 {
    let prefix_ms = i128::from(cut_ms - window.from_ms);
    let rest_ms = i128::from(window.to_ms - cut_ms);
    let answered = i128::try_from(answered_ticks).unwrap_or(i128::MAX);
    divide_rounding_up(answered.saturating_mul(rest_ms), prefix_ms)
}

/// `window_ms` kept between the narrowest window a read asks and the widest one a single page may
/// open it by, so one quiet window cannot ask for years.
fn clamped_window(window_ms: i128, previous_ms: i64) -> i64 {
    let narrowest_ms = i128::from(NARROWEST_WINDOW_MS);
    let widest_ms = i128::from(previous_ms).saturating_mul(i128::from(MAX_WINDOW_GROWTH));
    i64::try_from(window_ms.max(narrowest_ms).min(widest_ms)).unwrap_or(previous_ms)
}

#[cfg(test)]
mod tests;
