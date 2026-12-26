//! The forming bar's counted reads: how often they ask, and what an unfinished one leaves behind.
use super::counts_tests::{
    counted_minutes, forming_at, partial, unloaded, whole, BID, HALF_MINUTE_MS, MINUTE_MS,
    PAGE_TICKS,
};
use super::{
    CountsOutcome, CountsPage, CountsRead, FootprintFeed, FormingBars, FORMING_REREAD_INTERVAL,
};
use std::time::{Duration, Instant};
use trading_core::footprint::TickSide;

/// A feed over three counted minute bars whose window read has just started.
fn feed() -> FootprintFeed {
    let mut feed = FootprintFeed::default();
    feed.start_counts(counted_minutes(&[2, 2, 2]), BID, PAGE_TICKS)
        .expect("the window's first page");
    feed
}

/// The page a quote at `now` asks for while the bar of minute `minute` has formed for `formed_ms`.
fn quote(
    feed: &mut FootprintFeed,
    minute: i64,
    formed_ms: i64,
    now: Instant,
) -> Option<CountsPage> {
    feed.follow_forming_bar_counts(forming_at(minute, minute * MINUTE_MS + formed_ms), now)
        .page
}

#[test]
fn a_bar_read_in_three_pages_keeps_the_trades_of_each() {
    let mut read = CountsRead::new(counted_minutes(&[6]), BID, 10).expect("a one-bar window");
    let first = read.next_page(PAGE_TICKS).expect("the first page");
    read.accept(&partial(&first, 10_000, &[("100", "1", "0")], None));
    let second = read.next_page(PAGE_TICKS).expect("the second page");
    read.accept(&partial(
        &second,
        HALF_MINUTE_MS,
        &[("100", "2", "0")],
        None,
    ));
    let third = read.next_page(PAGE_TICKS).expect("the last page");
    read.accept(&whole(&third, &[("100", "4", "0")]));

    let bars = read.take_whole_bars();
    assert_eq!(bars[&0].len(), 1);
    assert_eq!(bars[&0][0].side, TickSide::Buy);
    assert_eq!(bars[&0][0].volume, 7.into());
}

#[test]
fn a_forming_bar_is_asked_for_once_per_interval_and_never_while_a_page_is_awaited() {
    let mut feed = feed();
    let start = Instant::now();
    let first = quote(&mut feed, 2, 100, start).expect("the first read");
    let later = start + FORMING_REREAD_INTERVAL;
    assert_eq!(quote(&mut feed, 2, 200, later), None, "a page is awaited");

    assert_eq!(
        feed.accept_counts_live_page(&whole(&first, &[("100", "1", "1")])),
        CountsOutcome::Finished
    );
    let early = start + FORMING_REREAD_INTERVAL - Duration::from_millis(1);
    assert_eq!(quote(&mut feed, 2, 300, early), None, "the interval runs");
    let next = quote(&mut feed, 2, 400, later).expect("the interval has passed");
    assert_eq!(
        (next.from_ms, next.to_ms()),
        (2 * MINUTE_MS + 100, 2 * MINUTE_MS + 400)
    );
}

#[test]
fn a_closing_page_that_stopped_among_loaded_ticks_is_not_asked_again() {
    let mut feed = feed();
    let start = Instant::now();
    quote(&mut feed, 2, 1, start).expect("the first read");
    feed.abandon_counts_live_read();
    let closing = quote(&mut feed, 3, 1, start).expect("the left bar's page");

    let stuck = partial(&closing, closing.from_ms, &[("100", "1", "1")], None);
    let CountsOutcome::Next(forming) = feed.accept_counts_live_page(&stuck) else {
        panic!("the new forming bar is read next");
    };
    assert_eq!(forming.from_ms, 3 * MINUTE_MS);
    assert_eq!(feed.incomplete_bars(), &[2 * MINUTE_MS]);

    assert_eq!(
        feed.accept_counts_live_page(&whole(&forming, &[("100", "1", "0")])),
        CountsOutcome::Finished
    );
    assert_eq!(
        feed.incomplete_bars(),
        &[2 * MINUTE_MS],
        "a read of another bar does not complete it"
    );
    assert_eq!(
        quote(&mut feed, 3, 500, Instant::now()),
        None,
        "the read that followed the closing one starts the interval"
    );
}

#[test]
fn leaving_a_bar_whose_closing_read_is_in_flight_drops_the_bar_before_it() {
    let mut feed = feed();
    let start = Instant::now();
    let first = quote(&mut feed, 2, 100, start).expect("the first read");
    feed.accept_counts_live_page(&whole(&first, &[("100", "1", "1")]));
    quote(&mut feed, 3, 1, start).expect("the rest of the left bar");

    let step = feed.follow_forming_bar_counts(forming_at(4, 4 * MINUTE_MS + 1), start);
    assert!(step.window_changed, "the provisional footprint is gone");
    assert_eq!(feed.incomplete_bars(), &[2 * MINUTE_MS]);
    assert_eq!(step.page.expect("the bar left last").from_ms, 3 * MINUTE_MS);
}

#[test]
fn leaving_a_bar_without_a_closing_read_changes_no_window_bar() {
    let start = Instant::now();
    let mut unread = feed();
    quote(&mut unread, 2, 1, start).expect("the first read");
    unread.abandon_counts_live_read();
    let step = unread.follow_forming_bar_counts(forming_at(3, 3 * MINUTE_MS + 1), start);
    assert!(!step.window_changed);

    let mut followed = feed();
    quote(&mut followed, 2, 1, start).expect("the first read");
    let without_closed = FormingBars {
        closed: None,
        ..forming_at(3, 3 * MINUTE_MS + 1)
    };
    let step = followed.follow_forming_bar_counts(without_closed, start);
    assert!(!step.window_changed);
    assert!(followed.incomplete_bars().is_empty());
}

#[test]
fn abandoning_drops_nothing_when_no_read_is_in_flight() {
    assert!(!feed().abandon_counts_live_read());
}

#[test]
fn every_answered_window_page_is_counted() {
    let mut feed = feed();
    let page = feed
        .counts_read
        .as_mut()
        .and_then(|read| read.next_page(PAGE_TICKS))
        .expect("the window's page");
    feed.accept_counts_page(&unloaded(&page), PAGE_TICKS);
    assert_eq!(feed.timing.pages, 1);
}
