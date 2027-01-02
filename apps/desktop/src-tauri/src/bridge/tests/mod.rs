//! Unit tests for the bridge module, split by production-code area.
//!
//! Every submodule pulls the bridge re-exports through `use super::*`
//! (this file re-imports them privately) and shared fixtures through
//! `use super::common::*`.

mod active_chart_feed;
mod active_chart_orders;
mod chart_feeds;
mod chart_footprint;
mod chart_tick_bars;
mod common;
mod connection;
mod dispatch;
mod frontend_views;
mod indicator_series;
mod indicator_ticks;
mod live_bars;
mod live_window_lifecycle;
mod live_window_pacing;
mod live_window_sharing;
mod live_windows;
#[cfg(not(windows))]
mod market_commands;
mod market_data;
mod order_check;
#[cfg(not(windows))]
mod order_commands;
mod partial_close;
mod profile_bars;
mod profile_live;
mod reconciliation;
mod risk_sizing;
mod session_reads;
mod show_charts;
mod symbol_cache;
pub(super) mod tick_cache;
mod tick_cache_limits;
mod tick_profile;
mod watch_quotes;

use super::*;
