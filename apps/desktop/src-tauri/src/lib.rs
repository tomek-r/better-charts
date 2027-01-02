//! Tauri application entry point: bridge wiring and command registration.

mod app_settings;
mod bar_cache;
mod bridge;
mod chart_database;
mod chart_drawings;
mod chart_footprint;
mod chart_groups;
mod chart_settings;
mod chart_tick_read;
mod chart_types;
mod disposable_database;
mod download_resources;
mod execution_adapter;
mod execution_journal;
mod footprint_feed;
mod mouse_pointer;
mod mt5_backend;
mod mt5_install;
#[cfg(test)]
mod perf_report_tests;
mod runtime_config;
#[cfg(test)]
mod test_clock;
mod tick_store;
mod watchlists;

use app_settings::{get_app_settings, save_app_settings, AppSettingsState};
use bar_cache::{load_cached_bars, save_cached_bars, BarCacheState};
use bridge::chart_registry::ChartId;
use bridge::chart_tick_bars::{
    request_older_chart_tick_bars, show_chart_tick_bars, stop_chart_tick_bars,
};
use bridge::commands::{
    cancel_order, cancel_tick_profile, close_position, get_account_snapshot, get_bridge_status,
    get_execution_queue_status, get_execution_recovery_snapshot, get_execution_safety_status,
    get_market_snapshot, get_mt5_backend_status, get_portfolio_snapshot, get_quote_snapshot,
    get_reconciliation_status, modify_order, project_risk_preview, release_live_tick_profile,
    request_history, request_history_page, request_indicator_series, request_indicator_ticks,
    request_order_check, request_risk_preview, request_tick_profile, search_symbols, show_charts,
    start_mt5_backend, stop_mt5_backend, submit_order, watch_quotes,
};
use bridge::connection::run_server;
use bridge::endpoint::BridgeEndpointControl;
use bridge::state::BridgeState;
use chart_database::open_chart_database;
use chart_drawings::{load_chart_drawings, save_chart_drawings, ChartDrawingsState};
use chart_footprint::set_chart_footprint;
use chart_groups::{
    activate_chart_group, close_chart, close_chart_group, create_chart, create_chart_group,
    load_chart_groups, reorder_chart_groups, save_chart_group, save_chart_selection,
    take_over_closed_chart_work, ChartGroupState,
};
use chart_settings::{load_chart_settings, save_chart_setting_overrides, ChartSettingsState};
use chart_types::compute_chart_type_bars;
use download_resources::save_bundled_resource;
use execution_adapter::ExecutionAdapterState;
use execution_journal::{app_data_dir, ExecutionSafetyState};
use mouse_pointer::show_mouse_pointer;
use mt5_backend::Mt5BackendState;
use mt5_install::chosen::ChosenInstallation;
use mt5_install::commands::{
    choose_mt5_installation, install_to_mt5, list_mt5_installations, mt5_picker_start_folder,
    restart_mt5_with_ea,
};
use std::time::Duration;
use tauri::webview::PageLoadEvent;
use tauri::{Manager, Runtime, WebviewWindow};
use tick_store::{
    clear_broker_ticks, clear_tick_store, get_tick_store_brokers, get_tick_store_limit,
    set_tick_store_limit, TickStoreState,
};
use watchlists::{
    activate_watchlist, create_watchlist, delete_watchlist, load_watchlists, rename_watchlist,
    save_watchlist_entries, WatchlistState,
};

/// Label of the window declared in `tauri.conf.json`; the config creates it hidden.
const MAIN_WINDOW_LABEL: &str = "main";
/// Upper bound on how long the window stays hidden if no page-load event arrives.
const WINDOW_REVEAL_FALLBACK: Duration = Duration::from_secs(3);

/// Native window title. Cross-language pair: `appTitle` in `vite.config.ts`
/// produces the same `Better Charts v<version>` for the HTML document title.
fn window_title(version: impl std::fmt::Display) -> String {
    format!("Better Charts v{version}")
}

/// Physical-pixel bounds `(position, inner size)` that make a hidden window's
/// client area equal what maximizing it later produces.
///
/// A maximized Windows window has its frame (`border` per side, invisible) hanging
/// outside the work area, so the outer rect is the work area grown by `border` on
/// every side, and the client area is that minus the decoration (frame + caption).
/// `decoration` is `outer - inner` of the current window.
#[cfg_attr(not(windows), allow(dead_code))]
fn maximized_bounds(
    work_position: (i32, i32),
    work_size: (u32, u32),
    decoration: (u32, u32),
) -> ((i32, i32), (u32, u32)) {
    let border = i64::from(decoration.0 / 2);
    let fit = |work: u32, decoration: u32| {
        u32::try_from((i64::from(work) + 2 * border - i64::from(decoration)).max(1)).unwrap_or(1)
    };
    let origin = |work: i32| i32::try_from(i64::from(work) - border).unwrap_or(work);
    (
        (origin(work_position.0), origin(work_position.1)),
        (
            fit(work_size.0, decoration.0),
            fit(work_size.1, decoration.1),
        ),
    )
}

/// Gives the still-hidden window the geometry it will have once maximized.
///
/// tao stores the `maximized` flag but does not call `ShowWindow(SW_MAXIMIZE)`
/// while the window is hidden (`window_state.rs`, "avoid the window from
/// flashing"), so until `show()` the client area keeps the default 800x600 and
/// the page lays out at that size, then visibly reflows on reveal. Pre-sizing to
/// the monitor work area (taskbar excluded) lets the page lay out at its final
/// size; `show()` then maximizes to the same bounds. Physical pixels throughout,
/// so DPI scaling needs no conversion. Any missing information leaves the window
/// as configured.
///
/// Windows only. On macOS tao maximizes a hidden window by queueing a native
/// `zoom:`, which is a toggle: pre-sizing the frame to the work area first makes
/// that zoom restore the default 800x600 frame instead, so macOS keeps the
/// config's plain `maximized` behaviour.
#[cfg(windows)]
fn size_hidden_window_to_work_area<R: Runtime>(window: &WebviewWindow<R>) {
    let Ok(Some(monitor)) = window.current_monitor() else {
        return;
    };
    let (Ok(outer), Ok(inner)) = (window.outer_size(), window.inner_size()) else {
        return;
    };
    let work = monitor.work_area();
    let (position, size) = maximized_bounds(
        (work.position.x, work.position.y),
        (work.size.width, work.size.height),
        (
            outer.width.saturating_sub(inner.width),
            outer.height.saturating_sub(inner.height),
        ),
    );
    let _ = window.set_position(tauri::PhysicalPosition::new(position.0, position.1));
    let _ = window.set_size(tauri::PhysicalSize::new(size.0, size.1));
    // tao clears the maximized flag on any position or size change; restore it so
    // `show()` still maximizes (to these same bounds) instead of showing a normal
    // window placed partly off-screen.
    let _ = window.maximize();
}

/// Shows the config-created (hidden, maximized) window. Idempotent: the page-load
/// hook, its reloads, and the fallback timer may all call it. Failures are
/// ignored because a window that cannot be shown has no better recovery here.
fn reveal_window<R: Runtime>(window: &WebviewWindow<R>) {
    if window.is_visible().unwrap_or(false) {
        return;
    }
    // Title comes from the package version (single source: package.json), so
    // the first visible frame already carries it.
    let _ = window.set_title(&window_title(&window.package_info().version));
    let _ = window.show();
    // The config's `maximized` flag is applied while hidden and each platform
    // honours it differently (Windows defers it, macOS queues a toggling zoom),
    // so re-assert it once visible. A no-op where it already took effect.
    if !window.is_maximized().unwrap_or(true) {
        let _ = window.maximize();
    }
    let _ = window.set_focus();
}

/// The chart the bridge opens first, under the id the saved layout names — the same id that
/// chart's drawings and settings are saved under. A layout that cannot be read, or an id that is
/// not a chart id, opens [`ChartId::default`] instead: an unreadable layout never keeps the
/// bridge from starting.
fn first_chart_id_or_default(saved_chart_id: Result<String, String>) -> ChartId {
    match saved_chart_id.and_then(|id| ChartId::parse(&id)) {
        Ok(id) => id,
        Err(reason) => {
            // The reason is the chart store's or the id parser's message, so the warning names no
            // symbol, account or path.
            eprintln!("opening the default chart instead of the saved one: {reason}");
            ChartId::default()
        }
    }
}

pub fn run() {
    let runtime_error = runtime_config::load()
        .err()
        .map(|error| format!("{error}; fix or remove the runtime .env file and restart"));
    let app_settings = AppSettingsState::load(runtime_error);
    let trading_enabled = app_settings.trading_enabled();
    // Saved drawings, chart groups, chart settings and watchlists share one database under the
    // same app data folder as the journal; without one their stores refuse every call instead of
    // losing what the user drew, picked or listed.
    let chart_database = open_chart_database(app_data_dir());
    let chart_drawings = ChartDrawingsState::from_database(chart_database.clone());
    let chart_groups = ChartGroupState::from_database(chart_database.clone());
    let chart_settings = ChartSettingsState::from_database(chart_database.clone());
    let watchlists = WatchlistState::from_database(chart_database);
    let bar_cache = BarCacheState::open(app_data_dir());
    bar_cache.keep_open_charts(chart_groups.open_chart_ids());
    let tick_store = TickStoreState::open(app_data_dir());
    let first_chart_id = first_chart_id_or_default(chart_groups.first_chart_id());
    let bridge_state = BridgeState::with_first_chart(first_chart_id, tick_store.clone());
    let mt5_backend = Mt5BackendState::new(app_settings.backend_config());
    let bridge_endpoint = BridgeEndpointControl::new(app_settings.bridge_endpoint());
    let bridge_endpoint_changes = bridge_endpoint.subscribe();
    // DevTools is opt-in and dev-only: `pnpm dev:devtools` turns the feature on and a release
    // build never links the plugin.
    let builder = tauri::Builder::default();
    #[cfg(all(debug_assertions, feature = "devtools"))]
    let builder = builder.plugin(tauri_plugin_devtools::init());
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(app_settings)
        .manage(bridge_endpoint)
        .manage(chart_drawings)
        .manage(chart_groups)
        .manage(bar_cache)
        .manage(tick_store)
        .manage(chart_settings)
        .manage(watchlists)
        .manage(ChosenInstallation::default())
        .manage(bridge_state.clone())
        .manage(mt5_backend.clone())
        .invoke_handler(tauri::generate_handler![
            get_app_settings,
            save_app_settings,
            load_chart_drawings,
            save_chart_drawings,
            load_chart_groups,
            save_chart_group,
            create_chart,
            save_chart_selection,
            create_chart_group,
            activate_chart_group,
            reorder_chart_groups,
            close_chart_group,
            close_chart,
            take_over_closed_chart_work,
            load_watchlists,
            create_watchlist,
            rename_watchlist,
            activate_watchlist,
            delete_watchlist,
            save_watchlist_entries,
            load_cached_bars,
            save_cached_bars,
            get_tick_store_brokers,
            clear_tick_store,
            clear_broker_ticks,
            get_tick_store_limit,
            set_tick_store_limit,
            load_chart_settings,
            save_chart_setting_overrides,
            set_chart_footprint,
            compute_chart_type_bars,
            get_execution_safety_status,
            get_execution_recovery_snapshot,
            get_execution_queue_status,
            get_reconciliation_status,
            submit_order,
            modify_order,
            close_position,
            cancel_order,
            get_bridge_status,
            get_market_snapshot,
            get_quote_snapshot,
            get_account_snapshot,
            get_portfolio_snapshot,
            project_risk_preview,
            request_risk_preview,
            request_order_check,
            request_history,
            show_charts,
            request_history_page,
            request_indicator_series,
            request_indicator_ticks,
            show_chart_tick_bars,
            request_older_chart_tick_bars,
            stop_chart_tick_bars,
            request_tick_profile,
            cancel_tick_profile,
            release_live_tick_profile,
            search_symbols,
            watch_quotes,
            get_mt5_backend_status,
            start_mt5_backend,
            stop_mt5_backend,
            save_bundled_resource,
            list_mt5_installations,
            choose_mt5_installation,
            mt5_picker_start_folder,
            install_to_mt5,
            restart_mt5_with_ea,
            show_mouse_pointer
        ])
        .on_page_load(|webview, payload| {
            if payload.event() == PageLoadEvent::Finished && webview.label() == MAIN_WINDOW_LABEL {
                if let Some(window) = webview.app_handle().get_webview_window(MAIN_WINDOW_LABEL) {
                    reveal_window(&window);
                }
            }
        })
        .setup(move |app| {
            // The window starts hidden so it is never shown at the default
            // size or before content; this timer keeps a lost page-load event
            // from leaving it hidden forever.
            if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                #[cfg(not(target_os = "macos"))]
                let _ = window.set_decorations(false);
                #[cfg(windows)]
                size_hidden_window_to_work_area(&window);
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(WINDOW_REVEAL_FALLBACK).await;
                    reveal_window(&window);
                });
            }
            let safety = app_data_dir()
                .map_or_else(ExecutionSafetyState::unavailable, |directory| {
                    ExecutionSafetyState::open(directory.join("execution-journal-v1.bin"))
                });
            app.manage(safety.clone());
            let adapter =
                ExecutionAdapterState::new_with_trading_permission(safety, trading_enabled);
            app.manage(adapter.clone());
            tauri::async_runtime::spawn(run_server(
                app.handle().clone(),
                bridge_state.clone(),
                adapter,
                bridge_endpoint_changes,
            ));
            // A restart that was interrupted by a crash can leave the bridge token in
            // a preset on disk; deleting those files is best effort and never fails
            // startup.
            mt5_install::commands::remove_leftover_startup_files(&app.state::<AppSettingsState>());
            // Saved settings or explicit runtime overrides opt into auto-start.
            // Existing sessions, unknown process state, and missing installation
            // paths suppress startup; failures do not prevent opening settings.
            let bridge_session_active = bridge_state
                .current_session
                .lock()
                .map(|session| session.is_some())
                .unwrap_or(false);
            mt5_backend.auto_start_best_effort(bridge_session_active);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to run Tauri application");
}

#[cfg(test)]
mod first_chart_tests {
    use super::{first_chart_id_or_default, ChartId};

    const SAVED_CHART_ID: &str = "0123456789abcdef0123456789abcdef";

    #[test]
    fn a_readable_chart_id_opens_the_saved_chart() {
        let opened = first_chart_id_or_default(Ok(SAVED_CHART_ID.to_string()));

        assert_eq!(opened.as_str(), SAVED_CHART_ID);
    }

    #[test]
    fn a_refused_chart_id_opens_the_default_chart() {
        let opened = first_chart_id_or_default(Ok("two words".to_string()));

        assert_eq!(opened, ChartId::default());
    }

    #[test]
    fn an_unreadable_layout_opens_the_default_chart() {
        let opened = first_chart_id_or_default(Err("the layout could not be read".to_string()));

        assert_eq!(opened, ChartId::default());
    }
}

#[cfg(test)]
mod window_tests {
    #[test]
    fn maximized_bounds_extend_the_work_area_by_the_invisible_frame() {
        // 1920x1040 work area at (0, 0); frame 7 px per side, caption 31 px:
        // decoration = (14, 14 + 31). Client must be work width x (work - caption).
        let (position, size) = super::maximized_bounds((0, 0), (1920, 1040), (14, 45));
        assert_eq!(position, (-7, -7));
        assert_eq!(size, (1920, 1009));
    }

    #[test]
    fn maximized_bounds_follow_a_secondary_monitor_offset() {
        let (position, _) = super::maximized_bounds((-2560, 0), (2560, 1400), (14, 45));
        assert_eq!(position, (-2567, -7));
    }

    #[test]
    fn title_is_brand_followed_by_the_package_version() {
        assert_eq!(super::window_title("1.2.3"), "Better Charts v1.2.3");
    }
}

#[cfg(test)]
mod version_tests {
    //! The app version has one definition: `package.json`. The frontend reads it
    //! at build time (vite.config.ts) and Tauri reads the same file for the
    //! bundle, because `tauri.conf.json`'s `version` points at it. These guards
    //! keep the remaining copies from drifting silently: a release bump touches
    //! `package.json` and the crate version, and the second test fails until the
    //! crate version follows.

    #[test]
    fn tauri_bundle_version_is_read_from_package_json() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("tauri.conf.json parses");
        assert_eq!(config["version"], "../package.json");
    }

    #[test]
    fn cargo_manifest_version_matches_package_json() {
        let package: serde_json::Value =
            serde_json::from_str(include_str!("../../package.json")).expect("package.json parses");
        assert_eq!(package["version"], env!("CARGO_PKG_VERSION"));
    }
}
