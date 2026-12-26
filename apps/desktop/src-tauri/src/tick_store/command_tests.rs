//! The stored tick commands of the settings window, over a store in a temporary folder.
use super::*;
use tauri::Manager;
use trading_core::protocol::MarketTick;

const SETTLED_BEFORE_MS: i64 = 10_000;

fn page() -> TickHistorySnapshot {
    TickHistorySnapshot {
        request_id: "request".into(),
        symbol: "EURUSD".into(),
        from_ms: 1_000,
        to_ms: 2_000,
        tick_size: "0.0001".into(),
        complete: true,
        synchronized: true,
        ticks: vec![MarketTick {
            time_ms: 1_000,
            bid: "1.1000".into(),
            ask: "1.1002".into(),
            last: "0".into(),
            volume: 0,
            volume_real: "0".into(),
            flags: 6,
        }],
    }
}

#[test]
fn the_commands_list_and_clear_the_stored_ticks() {
    let folder = std::env::temp_dir().join(format!("tick-commands-{}", std::process::id()));
    std::fs::create_dir_all(&folder).expect("test folder is creatable");
    let app = tauri::test::mock_app();
    app.manage(TickStoreState::open(Some(folder.clone())));
    tauri::async_runtime::block_on(async {
        let state = app.state::<TickStoreState>();
        for account_key in ["1@First", "2@Second", "3@Third"] {
            state
                .save(account_key.into(), page(), SETTLED_BEFORE_MS)
                .await;
        }
        let servers = || async {
            let brokers = get_tick_store_brokers(app.state()).await.expect("sizes");
            assert!(brokers.iter().all(|broker| broker.bytes > 0));
            brokers
                .into_iter()
                .map(|broker| broker.server)
                .collect::<Vec<_>>()
        };
        assert_eq!(servers().await, ["First", "Second", "Third"]);
        clear_broker_ticks(app.state(), "Second".into())
            .await
            .expect("one broker clears");
        assert_eq!(servers().await, ["First", "Third"]);
        clear_tick_store(app.state())
            .await
            .expect("the store clears");
        assert!(servers().await.is_empty());
    });
    drop(app);
    let _ = std::fs::remove_dir_all(&folder);
}
