//! Transfer limits and history sizing.
//!
//! The values live once in `config/bridge.json` at the repository root, which
//! this module embeds at compile time and the frontend imports (`shared/bridge/limits.ts`).
//! Frame bytes stay inside the EA's signed 32-bit lengths: the maximum leaves
//! room for the frame header, so the largest negotiable value is `i32::MAX - 4`.

use serde::Deserialize;
use std::sync::OnceLock;

const CONFIG: &str = include_str!("../../../../config/bridge.json");

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BridgeConfig {
    frame_bytes: FrameBytes,
    ticks_per_page: TicksPerPage,
    history_bars: u16,
    initial_history_bars: u16,
    tick_profile: TickProfileBudget,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TickProfileBudget {
    max_estimated_ticks: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FrameBytes {
    default: u32,
    min: u32,
    max: u32,
}

#[derive(Debug, Deserialize)]
struct TicksPerPage {
    default: u32,
    max: u32,
}

/// The parsed shared config. A malformed file is a build-visible defect: the
/// tests below parse it, and every accessor panics rather than guessing.
fn config() -> &'static BridgeConfig {
    static CONFIG_ONCE: OnceLock<BridgeConfig> = OnceLock::new();
    CONFIG_ONCE.get_or_init(|| {
        let config: BridgeConfig =
            serde_json::from_str(CONFIG).expect("config/bridge.json must be valid");
        // The handshake requests `initial_history_bars` and `HistoryRequest::validate`
        // bounds every request by `history_bars`: a larger initial window would make
        // each connect fail its own validation.
        assert!(
            (1..=config.history_bars).contains(&config.initial_history_bars),
            "config/bridge.json initialHistoryBars must be within 1..=historyBars"
        );
        config
    })
}

/// Smallest frame the settings accept, and the lower bound of the handshake.
pub fn min_frame_bytes() -> u32 {
    config().frame_bytes.min
}

/// Largest negotiable frame (`i32::MAX - 4`, leaving room for the header).
pub fn max_frame_bytes() -> u32 {
    config().frame_bytes.max
}

/// Frame size used when neither side asks for another.
pub fn default_frame_bytes() -> u32 {
    config().frame_bytes.default
}

/// Largest tick page a peer may advertise; also the bound of one tick request.
/// The EA keeps its own literal (it cannot read this file) as `InpBridgeMaxTicksPerPage`.
pub fn max_ticks_per_page() -> u32 {
    config().ticks_per_page.max
}

/// Tick page size this side advertises when nothing else limits it.
pub fn default_ticks_per_page() -> u32 {
    config().ticks_per_page.default
}

/// Bars per history request; `HistoryRequest::bars` is bounded by it.
pub fn history_bars() -> u16 {
    config().history_bars
}

/// Bars the handshake asks for before the UI has measured a pane: enough to
/// fill the first view, with older pages loaded afterwards. Never above
/// [`history_bars`].
pub fn initial_history_bars() -> u16 {
    config().initial_history_bars
}

/// Desktop budget of the exact tick profile: a range whose bars estimate more
/// ticks than this is profiled from bars instead (desktop-only; the EA never
/// reads it).
pub fn max_estimated_profile_ticks() -> u64 {
    config().tick_profile.max_estimated_ticks
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tick_profile_budget_is_positive_and_below_a_hundred_million() {
        assert!(max_estimated_profile_ticks() >= 1);
        assert!(max_estimated_profile_ticks() <= 100_000_000);
    }

    #[test]
    fn frame_bounds_are_ordered_and_leave_room_for_the_header() {
        assert!(min_frame_bytes() > 0);
        assert!(min_frame_bytes() <= default_frame_bytes());
        assert!(default_frame_bytes() <= max_frame_bytes());
        // MQL5 arrays and SocketRead use signed 32-bit lengths.
        assert_eq!(max_frame_bytes() + 4, i32::MAX as u32);
    }

    #[test]
    fn tick_page_default_is_within_the_maximum() {
        assert!(default_ticks_per_page() >= 1);
        assert!(default_ticks_per_page() <= max_ticks_per_page());
    }

    #[test]
    fn history_requests_keep_a_positive_page_size() {
        assert!(history_bars() >= 1);
    }

    /// `initialHistorySyncTimeoutMs` is read by the frontend (its wait notice
    /// counts down to it) and mirrored by the history reader, which cannot read the
    /// file; the desktop backend only relays the history reader's answer.
    fn initial_history_sync_timeout_ms() -> u64 {
        let config: serde_json::Value = serde_json::from_str(CONFIG).expect("valid config");
        config["initialHistorySyncTimeoutMs"]
            .as_u64()
            .expect("config/bridge.json initialHistorySyncTimeoutMs must be a whole number")
    }

    #[test]
    fn history_reader_waits_exactly_as_long_as_the_shared_sync_timeout() {
        let history_reader =
            include_str!("../../../../mql5/bridge/Experts/BetterChartsHistoryReader.mq5");
        assert!(history_reader.contains(&format!(
            "#define BRIDGE_INITIAL_HISTORY_SYNC_TIMEOUT_MS {}\n",
            initial_history_sync_timeout_ms()
        )));
    }

    #[test]
    fn sync_timeout_leaves_the_frontend_a_countdown_window() {
        // The wait notice appears for the last 5 s, so a shorter deadline
        // would show it from the first moment.
        assert!(initial_history_sync_timeout_ms() > 5_000);
    }

    #[test]
    fn initial_history_window_fits_inside_the_request_bound() {
        assert!(initial_history_bars() >= 1);
        assert!(initial_history_bars() <= history_bars());
    }

    #[test]
    fn accessors_report_the_shared_config() {
        let config: serde_json::Value = serde_json::from_str(CONFIG).expect("valid config");
        // A whole number of the config file, read by its dotted key path.
        let number = |path: &str| -> u64 {
            let mut value = &config;
            for key in path.split('.') {
                value = &value[key];
            }
            value
                .as_u64()
                .unwrap_or_else(|| panic!("config/bridge.json {path} must hold a whole number"))
        };
        let frame_bytes_min = number("frameBytes.min");
        assert_eq!(u64::from(min_frame_bytes()), frame_bytes_min);
        let ticks_per_page_max = number("ticksPerPage.max");
        assert_eq!(u64::from(max_ticks_per_page()), ticks_per_page_max);
        let history_bar_limit = number("historyBars");
        assert_eq!(u64::from(history_bars()), history_bar_limit);
        let initial_bar_limit = number("initialHistoryBars");
        assert_eq!(u64::from(initial_history_bars()), initial_bar_limit);
        let profile_tick_budget = number("tickProfile.maxEstimatedTicks");
        assert_eq!(max_estimated_profile_ticks(), profile_tick_budget);
    }
}
