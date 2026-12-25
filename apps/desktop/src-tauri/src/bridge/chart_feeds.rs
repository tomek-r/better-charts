//! The live feeds the EA is asked to follow: the full list of every open
//! chart's feed once the EA negotiated following several, else the active
//! chart's own feed. A chart window the history connection accepted is what
//! asks the EA's socket for a feed, from where that history ends.

use super::BridgeState;
use trading_core::protocol::{ChartFeedRequest, ChartFeedsRequest};

/// Off until the connected EA's hello reports the capability.
pub(crate) fn follows_every_chart(state: &BridgeState) -> bool {
    *state
        .chart_feeds
        .lock()
        .expect("chart feeds capability mutex poisoned")
}

/// The distinct feeds the open charts follow, the active chart's first, with the symbol that
/// chart shows; `None` when no chart shows a window.
pub(crate) fn open_chart_feeds(state: &BridgeState) -> Option<ChartFeedsRequest> {
    let mut feeds = Vec::new();
    for chart in state.open_charts() {
        let Some(feed) = chart_feed(&chart) else {
            continue;
        };
        if !feeds.contains(&feed) {
            feeds.push(feed);
        }
    }
    if feeds.is_empty() {
        return None;
    }
    let active_symbol = chart_feed(&state.active_chart()).map(|feed| feed.symbol);
    Some(ChartFeedsRequest {
        feeds,
        active_symbol,
    })
}

/// The chart market's own feed, `None` until it has both a symbol and a timeframe.
pub(crate) fn chart_feed(chart: &BridgeState) -> Option<ChartFeedRequest> {
    let market = chart.market.lock().expect("market mutex poisoned");
    let symbol = market.symbol.clone()?;
    let timeframe = market.timeframe.clone()?;
    Some(ChartFeedRequest { symbol, timeframe })
}

/// Queues the feed the EA's socket writes next and answers whether one was queued; a background
/// chart queues nothing unless the EA follows every chart.
pub(crate) fn queue_chart_feed(chart: &BridgeState) -> bool {
    if follows_every_chart(chart) {
        let feeds = open_chart_feeds(chart);
        let queued = feeds.is_some();
        *chart
            .pending_chart_feeds
            .lock()
            .expect("chart feeds mutex poisoned") = feeds;
        return queued;
    }
    if !chart.is_active_chart() {
        return false;
    }
    let feed = chart_feed(chart);
    let queued = feed.is_some();
    *chart
        .pending_chart_feed
        .lock()
        .expect("chart feed mutex poisoned") = feed;
    queued
}
