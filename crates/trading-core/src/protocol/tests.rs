use super::*;
use crate::test_clock::utc_now_ms;

#[test]
fn decoder_handles_a_large_coalesced_batch_and_preserves_partial_tail() {
    let mut decoder = FrameDecoder::new();
    let frame = encode_frame(&[42]).unwrap();
    let mut batch = frame.repeat(10_000);
    batch.extend_from_slice(&[0, 0, 0, 2, 1]);
    let frames = decoder.push(&batch).unwrap();
    assert_eq!(frames.len(), 10_000);
    assert!(frames.iter().all(|frame| frame == &[42]));
    assert_eq!(decoder.push(&[2]).unwrap(), [vec![1, 2]]);
    assert!(decoder.buffer.is_empty());
}

#[test]
fn decoder_consumes_valid_prefix_before_reporting_invalid_trailing_header() {
    let mut decoder = FrameDecoder::new();
    let mut batch = encode_frame(&[42]).unwrap();
    batch.extend_from_slice(&[0, 0, 0, 0]);
    assert!(matches!(decoder.push(&batch), Err(FrameError::Empty)));
    assert_eq!(decoder.buffer, [0, 0, 0, 0]);
}

#[test]
fn transfer_limits_negotiate_and_preserve_legacy_handshakes() {
    let modern = TransferLimits::measured_default();
    assert_eq!(
        modern.negotiate(TransferLimits::default()).unwrap(),
        TransferLimits::default()
    );
    let peer = TransferLimits {
        max_frame_bytes: 16 * 1024 * 1024,
        max_ticks_per_page: 30_000,
    };
    assert_eq!(
        modern.negotiate(peer).unwrap(),
        TransferLimits {
            max_frame_bytes: modern.max_frame_bytes,
            max_ticks_per_page: peer.max_ticks_per_page,
        }
    );
    let ack: HelloAckPayload = serde_json::from_value(serde_json::json!({
        "heartbeat_interval_ms": 2000,
        "heartbeat_timeout_ms": 6000,
        "trading_enabled": false,
    }))
    .unwrap();
    assert_eq!(ack.transfer_limits, TransferLimits::default());
    for invalid in [
        TransferLimits {
            max_frame_bytes: 0,
            ..modern
        },
        TransferLimits {
            max_frame_bytes: u32::MAX,
            ..modern
        },
        TransferLimits {
            max_ticks_per_page: 0,
            ..modern
        },
        TransferLimits {
            max_ticks_per_page: 262_145,
            ..modern
        },
    ] {
        assert!(modern.negotiate(invalid).is_err());
    }
}

#[test]
fn peer_advertising_the_largest_tick_page_is_accepted_and_negotiated() {
    let modern = TransferLimits::measured_default();
    assert_eq!(modern.max_ticks_per_page, 262_144);
    let peer = TransferLimits {
        max_ticks_per_page: 262_144,
        ..modern
    };
    assert_eq!(modern.negotiate(peer).unwrap().max_ticks_per_page, 262_144);
    // A legacy 65,535-tick peer still wins the minimum.
    let older = TransferLimits {
        max_ticks_per_page: 65_535,
        ..modern
    };
    assert_eq!(modern.negotiate(older).unwrap().max_ticks_per_page, 65_535);
}

#[test]
fn tick_history_request_accepts_the_largest_page_and_rejects_beyond() {
    let request = |max_ticks| TickHistoryRequest {
        symbol: "EURUSD".into(),
        from_ms: 1,
        to_ms: 2,
        max_ticks,
    };
    assert!(request(262_144).validate().is_ok());
    assert!(request(262_145).validate().is_err());
    assert!(request(0).validate().is_err());
}

#[test]
fn chart_feed_request_needs_a_symbol_and_a_supported_timeframe() {
    let request = |symbol: &str, timeframe: &str| ChartFeedRequest {
        symbol: symbol.into(),
        timeframe: timeframe.into(),
    };
    assert!(request("NAS100", "M1").validate().is_ok());
    assert!(request("NAS100", "MN1").validate().is_ok());
    assert!(request("", "M1").validate().is_err());
    assert!(request("NAS100", "M7").validate().is_err());
    assert!(request("NAS100", "").validate().is_err());
    // The wire shape stays the two snake_case fields, and the message type its
    // snake_case name.
    assert_eq!(
        serde_json::to_value(ChartFeedRequest {
            symbol: "NAS100".into(),
            timeframe: "M1".into(),
        })
        .unwrap(),
        serde_json::json!({"symbol": "NAS100", "timeframe": "M1"})
    );
    assert_eq!(
        serde_json::to_value(MessageType::ChartFeedRequest).unwrap(),
        serde_json::json!("chart_feed_request")
    );
}

#[test]
fn chart_feeds_request_takes_one_to_the_cap_and_names_a_listed_active_symbol() {
    let feed = |symbol: &str, timeframe: &str| ChartFeedRequest {
        symbol: symbol.into(),
        timeframe: timeframe.into(),
    };
    let request = |feeds: Vec<ChartFeedRequest>, active_symbol: Option<&str>| ChartFeedsRequest {
        feeds,
        active_symbol: active_symbol.map(str::to_owned),
    };
    let invalid: Result<(), &'static str> = Err("invalid chart feeds request");

    // One feed is a valid list, and one symbol may run on two timeframes.
    assert_eq!(
        request(vec![feed("NAS100", "M1")], Some("NAS100")).validate(),
        Ok(())
    );
    assert_eq!(
        request(
            vec![feed("NAS100", "M1"), feed("NAS100", "M5")],
            Some("NAS100")
        )
        .validate(),
        Ok(())
    );
    let full: Vec<_> = (0..MAX_CHART_FEEDS)
        .map(|index| feed(&format!("S{index}"), "M1"))
        .collect();
    assert_eq!(request(full.clone(), None).validate(), Ok(()));

    // Empty, over the cap, a repeated feed, an unsupported timeframe and an
    // active symbol no feed names are all refused.
    assert_eq!(request(Vec::new(), None).validate(), invalid);
    let mut over = full;
    over.push(feed("S8", "M1"));
    assert_eq!(request(over, None).validate(), invalid);
    assert_eq!(
        request(vec![feed("NAS100", "M1"), feed("NAS100", "M1")], None).validate(),
        invalid
    );
    assert_eq!(
        request(vec![feed("NAS100", "M7")], None).validate(),
        invalid
    );
    assert_eq!(
        request(vec![feed("NAS100", "M1")], Some("EURUSD")).validate(),
        invalid
    );

    // The wire shape is the snake_case feeds list and active symbol, and the
    // message type its snake_case name.
    let wired = request(vec![feed("NAS100", "M1")], Some("NAS100"));
    assert_eq!(
        serde_json::to_value(&wired).unwrap(),
        serde_json::json!({
            "feeds": [{"symbol": "NAS100", "timeframe": "M1"}],
            "active_symbol": "NAS100",
        })
    );
    assert_eq!(
        serde_json::to_value(MessageType::ChartFeedsRequest).unwrap(),
        serde_json::json!("chart_feeds_request")
    );

    // An absent or null active symbol means no chart is active.
    for payload in [
        serde_json::json!({"feeds": [{"symbol": "NAS100", "timeframe": "M1"}]}),
        serde_json::json!({
            "feeds": [{"symbol": "NAS100", "timeframe": "M1"}],
            "active_symbol": null,
        }),
    ] {
        let parsed: ChartFeedsRequest = serde_json::from_value(payload).unwrap();
        assert_eq!(parsed.active_symbol, None);
        assert_eq!(parsed.validate(), Ok(()));
    }
}

#[test]
fn watch_quotes_wire_shape_stays_snake_case_and_keeps_its_optional_fields() {
    let request: WatchQuotesRequest =
        serde_json::from_value(serde_json::json!({"symbols": ["EURUSD", "NAS100"]})).unwrap();
    assert_eq!(request.validate(), Ok(()));
    assert_eq!(
        serde_json::to_value(&request).unwrap(),
        serde_json::json!({"symbols": ["EURUSD", "NAS100"]})
    );

    // An older EA names no chart mode, and a symbol MT5 has no price for
    // travels as a null tick.
    let frame: WatchQuotes = serde_json::from_value(serde_json::json!({
        "quotes": [
            {
                "symbol": "EURUSD", "is_open": true,
                "tick": {"time_ms": 1, "bid": "1.1", "ask": "1.2", "last": "1.15"},
            },
            {"symbol": "NAS100", "tick": null, "chart_mode": 1, "is_open": false},
        ],
        "unavailable": ["NOSUCH"],
    }))
    .unwrap();
    assert_eq!(frame.validate(), Ok(()));
    assert_eq!(frame.quotes[0].chart_mode, None);
    assert_eq!(frame.quotes[0].last_price(), Some("1.1"));
    assert_eq!(frame.quotes[1].last_price(), None);

    let encoded = serde_json::to_value(&frame).unwrap();
    for field in ["quotes", "unavailable"] {
        assert!(encoded.get(field).is_some(), "{field} must stay snake_case");
    }
    assert_eq!(encoded["quotes"][1]["chart_mode"], 1);
    assert_eq!(
        serde_json::from_value::<WatchQuotes>(encoded).unwrap(),
        frame
    );

    // A frame that names no symbol has nothing to report.
    let empty: WatchQuotes = serde_json::from_value(serde_json::json!({"quotes": []})).unwrap();
    assert!(empty.unavailable.is_empty());
    assert_eq!(empty.validate(), Err("invalid watch quotes"));
}

#[test]
fn negotiated_frames_accept_large_fragmented_payloads_and_reject_oversize_headers() {
    let payload = vec![b'a'; 2 * MAX_FRAME_SIZE];
    assert!(encode_frame(&payload).is_err());
    let wire = encode_frame_with_limit(&payload, payload.len()).unwrap();
    let mut legacy = FrameDecoder::new();
    assert!(matches!(legacy.push(&wire[..4]), Err(FrameError::TooLarge)));
    let mut decoder = FrameDecoder::with_max_frame_size(payload.len());
    let mut frames = Vec::new();
    for chunk in wire.chunks(8192) {
        frames.extend(decoder.push(chunk).unwrap());
    }
    assert_eq!(frames, vec![payload]);
    let mut decoder = FrameDecoder::with_max_frame_size(2 * MAX_FRAME_SIZE);
    assert!(matches!(
        decoder.push(&(2 * MAX_FRAME_SIZE as u32 + 1).to_be_bytes()),
        Err(FrameError::TooLarge)
    ));
}

#[test]
fn json_frames_carry_a_length_prefix_and_the_exact_payload() {
    let encoded = encode_json(&serde_json::json!({"a": 1})).unwrap();
    assert_eq!(encoded, b"\x00\x00\x00\x07{\"a\":1}".as_slice());
}

#[test]
fn renegotiated_frame_limit_replaces_the_previous_one() {
    let mut decoder = FrameDecoder::new();
    decoder.set_max_frame_size(4);
    assert_eq!(
        decoder.push(b"\x00\x00\x00\x04four").unwrap(),
        vec![b"four".to_vec()]
    );
    assert!(matches!(
        decoder.push(&5u32.to_be_bytes()),
        Err(FrameError::TooLarge)
    ));
}

#[test]
fn decoder_handles_fragmentation_and_multiple_frames() {
    let mut wire = encode_frame(b"one").unwrap();
    wire.extend(encode_frame(b"two").unwrap());
    let mut decoder = FrameDecoder::new();
    assert!(decoder.push(&wire[..2]).unwrap().is_empty());
    assert_eq!(decoder.push(&wire[2..7]).unwrap(), vec![b"one".to_vec()]);
    assert_eq!(decoder.push(&wire[7..]).unwrap(), vec![b"two".to_vec()]);
}

#[test]
fn rejects_empty_and_oversized_frames() {
    assert_eq!(
        encode_frame(&[]).unwrap_err().to_string(),
        "frame payload is empty"
    );
    let mut decoder = FrameDecoder::new();
    assert!(matches!(
        decoder.push(&(MAX_FRAME_SIZE as u32 + 1).to_be_bytes()),
        Err(FrameError::TooLarge)
    ));
}

#[test]
fn a_default_frame_holds_exactly_one_mebibyte() {
    assert_eq!(MAX_FRAME_SIZE, 1_048_576);
    let payload = vec![b'a'; MAX_FRAME_SIZE];
    assert!(encode_frame(&payload).is_ok());
    let oversized = vec![b'a'; MAX_FRAME_SIZE + 1];
    assert!(matches!(
        encode_frame(&oversized),
        Err(FrameError::TooLarge)
    ));
}

#[test]
fn validates_ordered_m1_history_and_rejects_bad_decimal() {
    let request = HistoryRequest {
        symbol: "NAS100".into(),
        timeframe: "M1".into(),
        bars: 2,
        before_ms: None,
    };
    let candle = |time_ms, close: &str| MarketCandle {
        time_ms,
        open: "1.0".into(),
        high: "2.0".into(),
        low: "0.5".into(),
        close: close.into(),
        tick_volume: 1,
        spread: 2,
        real_volume: 0,
    };
    let snapshot = HistorySnapshot {
        request_id: "r".into(),
        symbol: "NAS100".into(),
        timeframe: "M1".into(),
        complete: true,
        candles: vec![candle(1, "1.2"), candle(2, "1.3")],
        before_ms: None,
    };
    assert!(snapshot.validate(&request).is_ok());
    let bad = HistorySnapshot {
        candles: vec![candle(1, "NaN")],
        ..snapshot.clone()
    };
    assert!(bad.validate(&request).is_err());
}

#[test]
fn older_history_pages_are_an_additive_optional_extension() {
    let window = HistoryRequest {
        symbol: "NAS100".into(),
        timeframe: "M1".into(),
        bars: 1000,
        before_ms: None,
    };
    // A window request keeps the pre-extension wire shape: no new field.
    let encoded = serde_json::to_value(&window).unwrap();
    assert!(encoded.get("before_ms").is_none());
    assert_eq!(
        serde_json::from_value::<HistoryRequest>(encoded).unwrap(),
        window
    );
    assert!(!window.is_page());

    let mut page = window.clone();
    let before_ms = utc_now_ms() - 86_400_000;
    page.before_ms = Some(before_ms);
    assert!(page.is_page());
    assert_eq!(page.validate(), Ok(()));
    let encoded = serde_json::to_value(&page).unwrap();
    assert_eq!(
        encoded.get("before_ms"),
        Some(&serde_json::json!(before_ms))
    );
    assert_eq!(
        serde_json::from_value::<HistoryRequest>(encoded).unwrap(),
        page
    );

    // A non-positive anchor can never address a bar.
    for before_ms in [0, -1, i64::MIN] {
        let invalid = HistoryRequest {
            before_ms: Some(before_ms),
            ..page.clone()
        };
        assert_eq!(invalid.validate(), Err("invalid history request"));
    }
}

#[test]
fn page_snapshot_echo_must_agree_with_the_request_that_asked_for_it() {
    let candle = |time_ms| MarketCandle {
        time_ms,
        open: "1.0".into(),
        high: "2.0".into(),
        low: "0.5".into(),
        close: "1.5".into(),
        tick_volume: 1,
        spread: 2,
        real_volume: 0,
    };
    let snapshot = |before_ms| HistorySnapshot {
        request_id: "r".into(),
        symbol: "NAS100".into(),
        timeframe: "M1".into(),
        complete: false,
        candles: vec![candle(1)],
        before_ms,
    };
    let window = HistoryRequest {
        symbol: "NAS100".into(),
        timeframe: "M1".into(),
        bars: 1000,
        before_ms: None,
    };
    let page = HistoryRequest {
        before_ms: Some(500),
        ..window.clone()
    };

    // A window answer never claims a page anchor, and a page answer either
    // echoes the anchor it was asked for or omits it entirely (a peer that
    // predates the extension).
    assert_eq!(snapshot(None).validate(&window), Ok(()));
    assert!(snapshot(Some(500)).validate(&window).is_err());
    assert_eq!(snapshot(Some(500)).validate(&page), Ok(()));
    assert_eq!(snapshot(None).validate(&page), Ok(()));
    assert!(snapshot(Some(499)).validate(&page).is_err());
    assert!(snapshot(Some(0)).validate(&page).is_err());
}

#[test]
fn validates_half_open_tick_history_with_duplicate_timestamps() {
    let request = TickHistoryRequest {
        symbol: "NAS100".into(),
        from_ms: 100,
        to_ms: 200,
        max_ticks: 2,
    };
    let tick = |time_ms| MarketTick {
        time_ms,
        bid: "20000.1".into(),
        ask: "20000.3".into(),
        last: "0".into(),
        volume: 0,
        volume_real: "0".into(),
        flags: 6,
    };
    let snapshot = TickHistorySnapshot {
        request_id: "ticks-1".into(),
        symbol: "NAS100".into(),
        from_ms: 100,
        to_ms: 200,
        tick_size: "0.1".into(),
        complete: true,
        synchronized: true,
        ticks: vec![tick(100), tick(100)],
    };
    assert!(snapshot.validate(&request).is_ok());
    let outside = TickHistorySnapshot {
        ticks: vec![tick(200)],
        ..snapshot
    };
    assert!(outside.validate(&request).is_err());
}

#[test]
fn tick_history_snapshot_synchronized_defaults_false_and_parses_true() {
    let mut payload = serde_json::json!({
        "request_id": "ticks-1", "symbol": "NAS100", "from_ms": 100, "to_ms": 200,
        "tick_size": "0.1", "complete": true, "ticks": [],
    });
    let older: TickHistorySnapshot = serde_json::from_value(payload.clone()).unwrap();
    assert!(!older.synchronized);
    payload["synchronized"] = true.into();
    let reported: TickHistorySnapshot = serde_json::from_value(payload).unwrap();
    assert!(reported.synchronized);
}

#[test]
fn validates_exact_price_summary_and_rejects_ambiguous_boundaries_or_counts() {
    let request = TickHistoryRequest {
        symbol: "NAS".into(),
        from_ms: 10,
        to_ms: 20,
        max_ticks: 100,
    };
    let snapshot = TickPriceHistorySnapshot {
        request_id: "page".into(),
        symbol: "NAS".into(),
        from_ms: 10,
        to_ms: 20,
        tick_size: "0.1".into(),
        complete: false,
        through_ms: 15,
        loaded_ticks: 3,
        rejected_ticks: 0,
        min_quote: Some("100".into()),
        max_quote: Some("101".into()),
        prices: vec![
            TickPriceCount {
                price: "100".into(),
                total: 3,
                bid: 2,
                ask: 0,
                bid_seen: true,
            },
            TickPriceCount {
                price: "101".into(),
                total: 0,
                bid: 0,
                ask: 2,
                bid_seen: false,
            },
        ],
    };
    assert!(snapshot.validate(&request).is_ok());
    let mut bad = snapshot.clone();
    bad.complete = true;
    assert!(bad.validate(&request).is_err());
    let mut bad = snapshot.clone();
    bad.through_ms = 10;
    assert!(bad.validate(&request).is_err());
    let mut bad = snapshot.clone();
    bad.loaded_ticks = 2;
    assert!(bad.validate(&request).is_err());
    let mut bad = snapshot.clone();
    bad.prices[0].bid = 4;
    assert!(bad.validate(&request).is_err());
    let mut bad = snapshot.clone();
    bad.prices[1].ask = 4;
    assert!(bad.validate(&request).is_err());
    let mut bad = snapshot.clone();
    bad.prices.push(bad.prices[0].clone());
    assert!(bad.validate(&request).is_err());
    let mut bad = snapshot.clone();
    bad.prices[1].price = "100.0".into();
    assert!(bad.validate(&request).is_err());
    let mut bad = snapshot.clone();
    bad.min_quote = None;
    assert!(bad.validate(&request).is_err());
    let mut empty = snapshot;
    empty.through_ms = 10;
    empty.loaded_ticks = 0;
    empty.prices.clear();
    empty.min_quote = None;
    empty.max_quote = None;
    assert!(empty.validate(&request).is_ok());
    empty.complete = true;
    empty.through_ms = 20;
    assert!(empty.validate(&request).is_ok());
}

fn footprint_request() -> TickFootprintHistoryRequest {
    TickFootprintHistoryRequest {
        history: TickHistoryRequest {
            symbol: "NAS".into(),
            from_ms: 1000,
            to_ms: 2000,
            max_ticks: 100,
        },
        footprint_counts: true,
        real_volume: true,
        price_basis: PriceBasis::Bid,
        carry: Some(FootprintCarry {
            price: "100.5".into(),
            side: FootprintSide::Buy,
        }),
        bar_opens: Vec::new(),
        first_open_ms: None,
    }
}

fn footprint_snapshot() -> TickFootprintHistorySnapshot {
    TickFootprintHistorySnapshot {
        request_id: "fp-page".into(),
        symbol: "NAS".into(),
        from_ms: 1000,
        to_ms: 2000,
        tick_size: "0.1".into(),
        complete: false,
        through_ms: 1500,
        loaded_ticks: 40,
        trade_ticks: 5,
        carry: Some(FootprintCarry {
            price: "101.0".into(),
            side: FootprintSide::Sell,
        }),
        levels: vec![
            FootprintLevel {
                price: "100.5".into(),
                buy: "3".into(),
                sell: "0".into(),
            },
            FootprintLevel {
                price: "101.0".into(),
                buy: "0".into(),
                sell: "2".into(),
            },
        ],
        bars: Vec::new(),
    }
}

#[test]
fn footprint_request_flattens_the_history_and_keeps_the_carry_optional() {
    let request = footprint_request();
    request.validate().unwrap();
    let value = serde_json::to_value(&request).unwrap();
    assert_eq!(value["symbol"], "NAS");
    assert_eq!(value["from_ms"], 1000);
    assert_eq!(value["to_ms"], 2000);
    assert_eq!(value["max_ticks"], 100);
    assert_eq!(value["footprint_counts"], true);
    assert_eq!(value["real_volume"], true);
    assert_eq!(value["carry"]["price"], "100.5");
    assert_eq!(value["carry"]["side"], "buy");
    let parsed: TickFootprintHistoryRequest = serde_json::from_value(value).unwrap();
    parsed.validate().unwrap();
    assert_eq!(parsed.carry, request.carry);

    // A first page has no carry yet: the field is omitted and parses back to none.
    let first_page = TickFootprintHistoryRequest {
        carry: None,
        ..footprint_request()
    };
    let json = serde_json::to_string(&first_page).unwrap();
    assert!(!json.contains("carry"), "{json}");
    let parsed: TickFootprintHistoryRequest = serde_json::from_str(&json).unwrap();
    assert_eq!(parsed.carry, None);
    parsed.validate().unwrap();

    // A side outside buy/sell is not a value this protocol has.
    let unknown_side = r#"{"price": "100.5", "side": "flat"}"#;
    assert!(serde_json::from_str::<FootprintCarry>(unknown_side).is_err());
}

#[test]
fn footprint_price_basis_is_additive_and_names_the_price_of_the_bars() {
    // An older peer omits the field: its bars are built from the bid.
    let mut absent = serde_json::to_value(footprint_request()).unwrap();
    absent
        .as_object_mut()
        .expect("a request payload")
        .remove("price_basis");
    let parsed: TickFootprintHistoryRequest = serde_json::from_value(absent).unwrap();
    assert_eq!(parsed.price_basis, PriceBasis::Bid);
    parsed.validate().unwrap();

    // A last-built symbol's page names the last price, and says so on the wire.
    let last = TickFootprintHistoryRequest {
        price_basis: PriceBasis::Last,
        ..footprint_request()
    };
    last.validate().unwrap();
    let encoded = serde_json::to_value(&last).unwrap();
    assert_eq!(encoded["price_basis"], "last");
    let parsed: TickFootprintHistoryRequest = serde_json::from_value(encoded).unwrap();
    assert_eq!(parsed.price_basis, PriceBasis::Last);
}

#[test]
fn footprint_request_requires_its_mode_a_valid_range_and_a_positive_carry() {
    let base = footprint_request();
    assert_eq!(
        TickFootprintHistoryRequest {
            footprint_counts: false,
            ..base.clone()
        }
        .validate(),
        Err("invalid tick footprint request")
    );
    for history in [
        TickHistoryRequest {
            from_ms: 2000,
            ..base.history.clone()
        },
        TickHistoryRequest {
            symbol: String::new(),
            ..base.history.clone()
        },
        TickHistoryRequest {
            max_ticks: 0,
            ..base.history.clone()
        },
    ] {
        assert_eq!(
            TickFootprintHistoryRequest {
                history,
                ..base.clone()
            }
            .validate(),
            Err("invalid tick footprint request")
        );
    }
    for bad in ["0", "-1", "100.5 ", "abc"] {
        assert_eq!(
            TickFootprintHistoryRequest {
                carry: Some(FootprintCarry {
                    price: bad.into(),
                    side: FootprintSide::Sell,
                }),
                ..base.clone()
            }
            .validate(),
            Err("invalid footprint carry"),
            "{bad} must be rejected as a carry price"
        );
    }
}

#[test]
fn footprint_page_round_trips_and_accepts_counted_and_weighted_answers() {
    let request = TickFootprintHistoryRequest {
        real_volume: false,
        ..footprint_request()
    };
    let snapshot = footprint_snapshot();
    snapshot.validate(&request).unwrap();

    let value = serde_json::to_value(&snapshot).unwrap();
    for field in [
        "request_id",
        "symbol",
        "from_ms",
        "to_ms",
        "tick_size",
        "complete",
        "through_ms",
        "loaded_ticks",
        "trade_ticks",
        "carry",
        "levels",
    ] {
        assert!(value.get(field).is_some(), "{field} must stay snake_case");
    }
    assert_eq!(value["carry"]["price"], "101.0");
    assert_eq!(value["carry"]["side"], "sell");
    assert_eq!(value["levels"][0]["price"], "100.5");
    assert_eq!(value["levels"][0]["buy"], "3");
    assert_eq!(value["levels"][0]["sell"], "0");
    let parsed: TickFootprintHistorySnapshot = serde_json::from_value(value).unwrap();
    parsed.validate(&request).unwrap();

    // A weighted page carries the traded lots, not whole tick counts.
    let weighted = TickFootprintHistoryRequest {
        real_volume: true,
        ..request.clone()
    };
    let mut lots = snapshot.clone();
    lots.levels[0].buy = "2.5".into();
    lots.validate(&weighted).unwrap();
    // The same page is not a whole-trade count, so the counted mode rejects it.
    assert!(lots.validate(&request).is_err());
    // Weighted sums need not equal the trade count either.
    lots.levels[0].buy = "100".into();
    lots.validate(&weighted).unwrap();
}

#[test]
fn footprint_page_rejects_bad_identity_bounds_and_tick_size() {
    let request = TickFootprintHistoryRequest {
        real_volume: false,
        ..footprint_request()
    };
    let snapshot = footprint_snapshot();
    snapshot.validate(&request).unwrap();

    let mut bad = snapshot.clone();
    bad.request_id.clear();
    assert!(bad.validate(&request).is_err(), "a page echoes its request");
    let mut bad = snapshot.clone();
    bad.symbol = "OTHER".into();
    assert!(bad.validate(&request).is_err(), "the symbol must match");
    let mut bad = snapshot.clone();
    bad.from_ms = 999;
    assert!(bad.validate(&request).is_err(), "the range must match");
    let mut bad = snapshot.clone();
    bad.to_ms = 2001;
    assert!(bad.validate(&request).is_err(), "the range must match");
    let mut bad = snapshot.clone();
    bad.complete = true;
    assert!(
        bad.validate(&request).is_err(),
        "a complete page ends at to_ms"
    );
    let mut bad = snapshot.clone();
    bad.through_ms = 2000;
    assert!(
        bad.validate(&request).is_err(),
        "an incomplete page excludes its last millisecond"
    );
    let mut bad = snapshot.clone();
    bad.through_ms = 1000;
    assert!(
        bad.validate(&request).is_err(),
        "no progress means no loaded tick"
    );
    let mut bad = snapshot.clone();
    bad.loaded_ticks = 101;
    assert!(bad.validate(&request).is_err(), "max_ticks caps the page");
    let mut bad = snapshot.clone();
    bad.trade_ticks = 41;
    assert!(
        bad.validate(&request).is_err(),
        "a trade is one loaded tick"
    );
    let mut bad = snapshot.clone();
    bad.tick_size = "0".into();
    assert!(bad.validate(&request).is_err(), "tick_size is positive");
    let mut bad = snapshot.clone();
    bad.tick_size = "abc".into();
    assert!(bad.validate(&request).is_err(), "tick_size is a decimal");

    // No progress reports the range start with no loaded tick and no trade.
    let mut stalled = snapshot.clone();
    stalled.through_ms = 1000;
    stalled.loaded_ticks = 0;
    stalled.trade_ticks = 0;
    stalled.levels.clear();
    stalled.carry = request.carry.clone();
    stalled.validate(&request).unwrap();
}

#[test]
fn footprint_page_rejects_impossible_levels_and_carries() {
    let counted = TickFootprintHistoryRequest {
        real_volume: false,
        ..footprint_request()
    };
    let weighted = TickFootprintHistoryRequest {
        real_volume: true,
        ..counted.clone()
    };
    let snapshot = footprint_snapshot();
    snapshot.validate(&counted).unwrap();

    // Levels are keyed by price value, not by their spelling.
    let mut bad = snapshot.clone();
    bad.levels[1].price = "100.5".into();
    assert!(bad.validate(&weighted).is_err(), "levels are unique");
    let mut bad = snapshot.clone();
    bad.levels[0].price = "0".into();
    assert!(bad.validate(&weighted).is_err(), "a price is positive");
    let mut bad = snapshot.clone();
    bad.levels[0].price = "100,5".into();
    assert!(bad.validate(&weighted).is_err(), "a price is a decimal");
    let mut bad = snapshot.clone();
    bad.levels[0].buy = "-1".into();
    assert!(bad.validate(&weighted).is_err(), "a side is non-negative");
    let mut bad = snapshot.clone();
    bad.levels[0].sell = "NaN".into();
    assert!(bad.validate(&weighted).is_err(), "a side is a decimal");
    let mut bad = snapshot.clone();
    bad.levels[1].sell = "0".into();
    assert!(bad.validate(&weighted).is_err(), "a level needs a trade");
    let mut bad = snapshot.clone();
    bad.trade_ticks = 1;
    assert!(
        bad.validate(&weighted).is_err(),
        "no more levels than trades"
    );

    // An unweighted page counts whole trades whose sums are its trade count.
    let mut bad = snapshot.clone();
    bad.levels[0].buy = "3.5".into();
    assert!(bad.validate(&counted).is_err(), "a counted trade is whole");
    let mut bad = snapshot.clone();
    bad.levels[1].sell = "1".into();
    assert!(
        bad.validate(&counted).is_err(),
        "level sums are the trade count"
    );

    let mut bad = snapshot.clone();
    bad.carry = Some(FootprintCarry {
        price: "0".into(),
        side: FootprintSide::Buy,
    });
    assert!(
        bad.validate(&weighted).is_err(),
        "a carry price is positive"
    );
    let mut bad = snapshot.clone();
    bad.carry = Some(FootprintCarry {
        price: "101.0 ".into(),
        side: FootprintSide::Buy,
    });
    assert!(
        bad.validate(&weighted).is_err(),
        "a carry price is a decimal"
    );
}

#[test]
fn footprint_page_without_a_trade_returns_the_carry_it_was_given() {
    let request = TickFootprintHistoryRequest {
        real_volume: true,
        ..footprint_request()
    };
    let mut page = footprint_snapshot();
    page.trade_ticks = 0;
    page.loaded_ticks = 12;
    page.levels.clear();
    page.carry = request.carry.clone();
    page.validate(&request).unwrap();

    // A page that counted no trade keeps the carry it was given …
    let mut bad = page.clone();
    bad.carry = None;
    assert!(bad.validate(&request).is_err());
    let mut bad = page.clone();
    bad.carry = Some(FootprintCarry {
        price: "1".into(),
        side: FootprintSide::Buy,
    });
    assert!(bad.validate(&request).is_err());
    // … and carries no level.
    let mut bad = page.clone();
    bad.levels = footprint_snapshot().levels;
    assert!(bad.validate(&request).is_err());
}

fn multibar_footprint_request() -> TickFootprintHistoryRequest {
    TickFootprintHistoryRequest {
        bar_opens: vec![1500],
        first_open_ms: Some(1000),
        ..footprint_request()
    }
}

fn multibar_footprint_snapshot() -> TickFootprintHistorySnapshot {
    TickFootprintHistorySnapshot {
        complete: true,
        through_ms: 2000,
        trade_ticks: 5,
        levels: Vec::new(),
        bars: vec![
            FootprintBarCounts {
                open_ms: 1000,
                trade_ticks: 2,
                levels: vec![FootprintLevel {
                    price: "100.5".into(),
                    buy: "1".into(),
                    sell: "1".into(),
                }],
            },
            FootprintBarCounts {
                open_ms: 1500,
                trade_ticks: 3,
                levels: vec![FootprintLevel {
                    price: "101.0".into(),
                    buy: "0".into(),
                    sell: "3".into(),
                }],
            },
        ],
        ..footprint_snapshot()
    }
}

#[test]
fn footprint_multibar_request_round_trips_its_opens_and_keeps_the_single_bar_shape() {
    let request = multibar_footprint_request();
    request.validate().unwrap();
    let value = serde_json::to_value(&request).unwrap();
    assert_eq!(value["first_open_ms"], 1000);
    assert_eq!(value["bar_opens"], serde_json::json!([1500]));
    let parsed: TickFootprintHistoryRequest = serde_json::from_value(value).unwrap();
    parsed.validate().unwrap();
    assert_eq!(parsed.bar_opens, request.bar_opens);
    assert_eq!(parsed.first_open_ms, request.first_open_ms);

    // A single-bar request is today's payload: neither field appears.
    let single = TickFootprintHistoryRequest {
        bar_opens: Vec::new(),
        first_open_ms: None,
        ..footprint_request()
    };
    let json = serde_json::to_string(&single).unwrap();
    assert!(
        !json.contains("bar_opens") && !json.contains("first_open_ms"),
        "{json}"
    );
}

#[test]
fn footprint_multibar_request_rejects_unordered_opens_and_a_missing_first_open() {
    let base = multibar_footprint_request();
    base.validate().unwrap();
    // The bar the range starts in must be named, and it may start before from_ms.
    assert!(TickFootprintHistoryRequest {
        first_open_ms: None,
        ..base.clone()
    }
    .validate()
    .is_err());
    assert!(TickFootprintHistoryRequest {
        first_open_ms: Some(1001),
        ..base.clone()
    }
    .validate()
    .is_err());
    assert!(TickFootprintHistoryRequest {
        first_open_ms: Some(999),
        ..base.clone()
    }
    .validate()
    .is_ok());
    // Opens after the first one ascend strictly and stay inside the range.
    for bar_opens in [
        vec![1500, 1500],
        vec![1800, 1500],
        vec![1000],
        vec![2000],
        vec![900],
    ] {
        assert!(TickFootprintHistoryRequest {
            bar_opens,
            ..base.clone()
        }
        .validate()
        .is_err());
    }
    assert!(TickFootprintHistoryRequest {
        bar_opens: vec![1500, 1800],
        ..base
    }
    .validate()
    .is_ok());
}

#[test]
fn footprint_multibar_page_reports_one_level_free_total_per_bar() {
    let request = TickFootprintHistoryRequest {
        real_volume: false,
        ..multibar_footprint_request()
    };
    let snapshot = multibar_footprint_snapshot();
    snapshot.validate(&request).unwrap();

    let value = serde_json::to_value(&snapshot).unwrap();
    assert_eq!(value["levels"], serde_json::json!([]));
    assert_eq!(value["trade_ticks"], 5);
    assert_eq!(value["bars"][0]["open_ms"], 1000);
    assert_eq!(value["bars"][0]["trade_ticks"], 2);
    assert_eq!(value["bars"][1]["open_ms"], 1500);
    assert_eq!(value["bars"][1]["trade_ticks"], 3);
    let parsed: TickFootprintHistorySnapshot = serde_json::from_value(value).unwrap();
    parsed.validate(&request).unwrap();

    // Without bar_opens the answer keeps today's shape: no bars.
    let single_request = TickFootprintHistoryRequest {
        real_volume: false,
        ..footprint_request()
    };
    let single = footprint_snapshot();
    single.validate(&single_request).unwrap();
    assert!(serde_json::to_value(&single).unwrap().get("bars").is_none());
}

#[test]
fn footprint_multibar_page_rejects_a_bad_bar_list() {
    let request = TickFootprintHistoryRequest {
        real_volume: false,
        ..multibar_footprint_request()
    };
    let snapshot = multibar_footprint_snapshot();
    snapshot.validate(&request).unwrap();

    // A single-bar request must not carry bars.
    let single_request = TickFootprintHistoryRequest {
        real_volume: false,
        ..footprint_request()
    };
    assert!(snapshot.validate(&single_request).is_err());

    // The page's levels live inside its bars.
    let mut bad = snapshot.clone();
    bad.levels = vec![FootprintLevel {
        price: "100.5".into(),
        buy: "1".into(),
        sell: "1".into(),
    }];
    assert!(bad.validate(&request).is_err());

    // The bars ascend and every open is one the request named.
    let mut bad = snapshot.clone();
    bad.bars.swap(0, 1);
    assert!(bad.validate(&request).is_err());
    let mut bad = snapshot.clone();
    bad.bars[1].open_ms = 1600;
    assert!(bad.validate(&request).is_err());

    // The page's trade count is the bars' sum.
    let mut bad = snapshot.clone();
    bad.trade_ticks = 4;
    assert!(bad.validate(&request).is_err());

    // Each bar obeys the level rules on its own.
    let mut bad = snapshot.clone();
    bad.bars[0].levels[0].buy = "2".into();
    assert!(
        bad.validate(&request).is_err(),
        "a bar's sums are its trades"
    );
    let mut bad = snapshot.clone();
    bad.bars[0].trade_ticks = 1;
    assert!(
        bad.validate(&request).is_err(),
        "no more levels than trades"
    );
    let mut bad = snapshot.clone();
    bad.bars[0].levels[0].buy = "1.5".into();
    assert!(bad.validate(&request).is_err(), "a counted trade is whole");
}

#[test]
fn footprint_multibar_page_may_omit_a_bar_with_no_counted_trade() {
    let request = TickFootprintHistoryRequest {
        real_volume: false,
        bar_opens: vec![1500, 1800],
        first_open_ms: Some(1000),
        ..footprint_request()
    };
    let snapshot = TickFootprintHistorySnapshot {
        trade_ticks: 3,
        bars: vec![FootprintBarCounts {
            open_ms: 1000,
            trade_ticks: 3,
            levels: vec![FootprintLevel {
                price: "101.0".into(),
                buy: "0".into(),
                sell: "3".into(),
            }],
        }],
        ..multibar_footprint_snapshot()
    };
    snapshot.validate(&request).unwrap();

    // An explicitly empty bar is fine too.
    let mut with_empty = snapshot.clone();
    with_empty.bars.push(FootprintBarCounts {
        open_ms: 1800,
        trade_ticks: 0,
        levels: Vec::new(),
    });
    with_empty.validate(&request).unwrap();

    // With no counted trade at all the page returns the carry it was given.
    let no_trade_request = TickFootprintHistoryRequest {
        carry: Some(FootprintCarry {
            price: "100.5".into(),
            side: FootprintSide::Buy,
        }),
        ..request
    };
    let mut none = footprint_snapshot();
    none.trade_ticks = 0;
    none.levels.clear();
    none.carry = no_trade_request.carry.clone();
    none.bars.clear();
    none.validate(&no_trade_request).unwrap();
    let mut bad = none;
    bad.carry = Some(FootprintCarry {
        price: "1".into(),
        side: FootprintSide::Sell,
    });
    assert!(bad.validate(&no_trade_request).is_err());
}

#[test]
fn validates_symbol_search_and_serializes_snake_case() {
    let request = SymbolSearchRequest {
        query: "nas".into(),
        limit: 2,
    };
    request.validate().unwrap();
    let symbol = BrokerSymbol {
        symbol: "NAS100".into(),
        description: "Nasdaq".into(),
        digits: 1,
        tick_size: "0.1".into(),
        point_size: "0.1".into(),
        contract_size: "1".into(),
        tick_value_profit: None,
        tick_value_loss: None,
        tick_value_currency: None,
        currency_profit: None,
        exchange: None,
        isin: None,
        currency_base: None,
        calc_mode: None,
        sector: None,
        chart_mode: None,
        quote_sessions: None,
        volume_min: "0.01".into(),
        volume_max: "100".into(),
        volume_step: "0.01".into(),
        trade_mode: 4,
        stops_level: 0,
        freeze_level: 0,
        filling_mode: 1,
        order_mode: 127,
        expiration_mode: 15,
        trade_execution: 2,
    };
    let result = SymbolSearchResult {
        request_id: "req-1".into(),
        query: "nas".into(),
        symbols: vec![symbol.clone()],
    };
    result.validate(&request).unwrap();
    assert!(BrokerSymbol {
        point_size: "0".into(),
        ..symbol.clone()
    }
    .validate()
    .is_err());
    assert!(BrokerSymbol {
        contract_size: "NaN".into(),
        ..symbol.clone()
    }
    .validate()
    .is_err());
    let converted = BrokerSymbol {
        tick_value_profit: Some("0.4".into()),
        tick_value_loss: Some("0.42".into()),
        tick_value_currency: Some("PLN".into()),
        ..symbol.clone()
    };
    converted.validate().unwrap();
    for invalid in [
        BrokerSymbol {
            tick_value_profit: Some("-1".into()),
            ..converted.clone()
        },
        BrokerSymbol {
            tick_value_loss: None,
            ..converted.clone()
        },
        BrokerSymbol {
            tick_value_currency: None,
            ..converted.clone()
        },
    ] {
        assert!(invalid.validate().is_err());
    }
    let mut legacy = serde_json::to_value(&symbol).unwrap();
    for field in [
        "tick_value_profit",
        "tick_value_loss",
        "tick_value_currency",
        "currency_profit",
    ] {
        legacy.as_object_mut().unwrap().remove(field);
    }
    let legacy: BrokerSymbol = serde_json::from_value(legacy).unwrap();
    legacy.validate().unwrap();
    assert_eq!(legacy.tick_value_profit, None);
    assert_eq!(legacy.currency_profit, None);
    let info_request = SymbolInfoRequest {
        symbol: "NAS100".into(),
    };
    let info_result = SymbolInfoResult {
        request_id: "info-1".into(),
        symbol_info: symbol.clone(),
    };
    assert!(info_result.validate("info-1", &info_request).is_ok());
    assert!(info_result.validate("old-info", &info_request).is_err());
    assert!(SymbolInfoResult {
        request_id: "info-1".into(),
        symbol_info: BrokerSymbol {
            symbol: "OTHER".into(),
            ..symbol.clone()
        },
    }
    .validate("info-1", &info_request)
    .is_err());
    let json = serde_json::to_value(&result).unwrap();
    assert!(json.get("request_id").is_some());
    assert!(json.get("requestId").is_none());
    assert!(SymbolSearchRequest {
        query: " ".into(),
        limit: 1
    }
    .validate()
    .is_err());
    assert!(SymbolSearchRequest {
        query: "x".into(),
        limit: 51
    }
    .validate()
    .is_err());
    let duplicate = SymbolSearchResult {
        request_id: "r".into(),
        query: "nas".into(),
        symbols: vec![symbol.clone(), symbol],
    };
    assert!(duplicate
        .validate(&SymbolSearchRequest {
            query: "nas".into(),
            limit: 2
        })
        .is_err());
}

#[test]
fn rejects_invalid_broker_symbol_parameters() {
    let invalid = BrokerSymbol {
        symbol: "EURUSD".into(),
        description: String::new(),
        digits: 5,
        tick_size: "0".into(),
        point_size: "0".into(),
        contract_size: "0".into(),
        tick_value_profit: None,
        tick_value_loss: None,
        tick_value_currency: None,
        currency_profit: None,
        exchange: None,
        isin: None,
        currency_base: None,
        calc_mode: None,
        sector: None,
        chart_mode: None,
        quote_sessions: None,
        volume_min: "0".into(),
        volume_max: "1".into(),
        volume_step: "0.01".into(),
        trade_mode: 0,
        stops_level: 0,
        freeze_level: 0,
        filling_mode: 0,
        order_mode: 0,
        expiration_mode: 0,
        trade_execution: 0,
    };
    assert!(invalid.validate().is_err());
}

/// The required fields of a `symbol_info` record, as the EA puts them on the wire.
pub(super) fn broker_symbol_payload() -> serde_json::Value {
    serde_json::json!({
        "symbol": "EURUSD", "description": "Euro vs US Dollar", "digits": 5,
        "tick_size": "0.00001", "point_size": "0.00001", "contract_size": "100000",
        "volume_min": "0.01", "volume_max": "100", "volume_step": "0.01",
        "trade_mode": 4, "stops_level": 0, "freeze_level": 0,
        "filling_mode": 1, "order_mode": 127, "expiration_mode": 15, "trade_execution": 2,
    })
}

#[test]
fn broker_symbol_profit_currency_is_optional_and_never_blank() {
    let symbol = |currency_profit: Option<serde_json::Value>| -> BrokerSymbol {
        let mut payload = broker_symbol_payload();
        if let Some(currency_profit) = currency_profit {
            payload["currency_profit"] = currency_profit;
        }
        serde_json::from_value(payload).unwrap()
    };

    // An EA 1.015+ reports the currency its price moves are worth in.
    let reported = symbol(Some("USD".into()));
    assert_eq!(reported.currency_profit.as_deref(), Some("USD"));
    reported.validate().unwrap();
    assert_eq!(
        serde_json::to_value(&reported).unwrap()["currency_profit"],
        serde_json::json!("USD")
    );

    // Older EAs omit it: absence reads as unknown and the metadata still validates.
    let legacy = symbol(None);
    assert_eq!(legacy.currency_profit, None);
    legacy.validate().unwrap();

    // A blank string is not a currency, so it can never reach the app.
    for blank in ["", "   "] {
        assert_eq!(
            symbol(Some(blank.into())).validate(),
            Err("empty profit currency")
        );
    }
}

#[test]
fn broker_symbol_classification_fields_are_optional_and_never_blank() {
    let with_fields = |fields: serde_json::Value| -> BrokerSymbol {
        let mut payload = broker_symbol_payload();
        payload
            .as_object_mut()
            .expect("symbol payload is an object")
            .extend(fields.as_object().cloned().expect("fields are an object"));
        serde_json::from_value(payload).unwrap()
    };

    // An EA 1.016+ reports where the symbol trades and how MT5 classifies it.
    let reported = with_fields(serde_json::json!({
        "exchange": "NASDAQ", "isin": "US67066G1040", "currency_base": "USD",
        "calc_mode": 2, "sector": 5,
    }));
    assert_eq!(reported.exchange.as_deref(), Some("NASDAQ"));
    assert_eq!(reported.isin.as_deref(), Some("US67066G1040"));
    assert_eq!(reported.currency_base.as_deref(), Some("USD"));
    assert_eq!(reported.calc_mode, Some(2));
    assert_eq!(reported.sector, Some(5));
    reported.validate().unwrap();
    let encoded = serde_json::to_value(&reported).unwrap();
    assert_eq!(encoded["exchange"], "NASDAQ");
    assert_eq!(encoded["isin"], "US67066G1040");
    assert_eq!(encoded["currency_base"], "USD");
    assert_eq!(encoded["calc_mode"], 2);
    assert_eq!(encoded["sector"], 5);

    // Older EAs omit them, and the EA's `null` for an empty MT5 string means the
    // same thing: the metadata still validates with every field unknown.
    for legacy in [
        serde_json::json!({}),
        serde_json::json!({
            "exchange": null, "isin": null, "currency_base": null,
            "calc_mode": null, "sector": null,
        }),
    ] {
        let older = with_fields(legacy);
        older.validate().unwrap();
        assert_eq!(older.exchange, None);
        assert_eq!(older.isin, None);
        assert_eq!(older.currency_base, None);
        assert_eq!(older.calc_mode, None);
        assert_eq!(older.sector, None);
    }

    // A blank string is not a venue, an ISIN or a currency.
    for (field, error) in [
        ("exchange", "empty exchange"),
        ("isin", "empty isin"),
        ("currency_base", "empty base currency"),
    ] {
        for blank in ["", "   "] {
            let mut fields = serde_json::Map::new();
            fields.insert(field.to_owned(), blank.into());
            assert_eq!(
                with_fields(serde_json::Value::Object(fields)).validate(),
                Err(error),
                "{blank:?} must not pass as {field}"
            );
        }
    }
}

#[test]
fn broker_symbol_quote_sessions_are_optional_and_validated() {
    let with_quote_sessions = |quote_sessions: Option<serde_json::Value>| -> BrokerSymbol {
        let mut payload = broker_symbol_payload();
        if let Some(quote_sessions) = quote_sessions {
            payload["quote_sessions"] = quote_sessions;
        }
        serde_json::from_value(payload).unwrap()
    };

    // An EA 1.025+ reports the symbol's weekly quote hours, and the rows
    // round-trip under their own name in MT5's order.
    let rows = serde_json::json!([
        {"day": 1, "from_s": 3600, "to_s": 86400},
        {"day": 0, "from_s": 79200, "to_s": 3600},
    ]);
    let reported = with_quote_sessions(Some(rows.clone()));
    reported.validate().unwrap();
    let encoded = serde_json::to_value(&reported).unwrap();
    assert_eq!(encoded["quote_sessions"], rows);
    assert_eq!(
        serde_json::from_value::<BrokerSymbol>(encoded).unwrap(),
        reported
    );

    // Older EAs omit the field: the week's hours are unknown, not empty.
    let legacy = with_quote_sessions(None);
    assert_eq!(legacy.quote_sessions, None);
    legacy.validate().unwrap();

    // A symbol MT5 lists no quote hours for reports an empty list, which is valid.
    let no_hours = with_quote_sessions(Some(serde_json::json!([])));
    assert_eq!(no_hours.quote_sessions, Some(Vec::new()));
    no_hours.validate().unwrap();

    // A row outside the week, or outside one day's hours, names no quote session.
    for row in [
        serde_json::json!({"day": 7, "from_s": 0, "to_s": 3600}),
        serde_json::json!({"day": 1, "from_s": 86400, "to_s": 86400}),
        serde_json::json!({"day": 1, "from_s": 0, "to_s": 172801}),
    ] {
        assert_eq!(
            with_quote_sessions(Some(serde_json::json!([row]))).validate(),
            Err("invalid quote session")
        );
    }
}

#[test]
fn broker_symbol_chart_mode_is_optional_and_selects_the_price_of_its_bars() {
    let with_chart_mode = |chart_mode: Option<serde_json::Value>| -> BrokerSymbol {
        let mut payload = broker_symbol_payload();
        if let Some(chart_mode) = chart_mode {
            payload["chart_mode"] = chart_mode;
        }
        serde_json::from_value(payload).unwrap()
    };

    // An EA older than 1.020 omits the field: MT5's default chart mode is the
    // bid, which is what its bars are built from.
    let legacy = with_chart_mode(None);
    assert_eq!(legacy.chart_mode, None);
    assert_eq!(legacy.price_basis(), PriceBasis::Bid);
    legacy.validate().unwrap();

    // A last-price symbol builds its bars from the last trade, not the bid.
    let last = with_chart_mode(Some(1.into()));
    assert_eq!(last.chart_mode, Some(1));
    assert_eq!(last.price_basis(), PriceBasis::Last);
    last.validate().unwrap();
    assert_eq!(serde_json::to_value(&last).unwrap()["chart_mode"], 1);

    // The bid spelling round-trips and reads as the bid, like an absent field.
    let bid = with_chart_mode(Some(0.into()));
    assert_eq!(bid.chart_mode, Some(0));
    assert_eq!(bid.price_basis(), PriceBasis::Bid);
    bid.validate().unwrap();
    assert_eq!(serde_json::to_value(&bid).unwrap()["chart_mode"], 0);

    // An explicit null is "not reported", the same as an absent field.
    assert_eq!(
        with_chart_mode(Some(serde_json::Value::Null)).chart_mode,
        None
    );

    // Any other value names no price, so it never reaches the app.
    assert_eq!(
        with_chart_mode(Some(2.into())).validate(),
        Err("invalid chart mode")
    );
}

#[test]
fn validates_quote_decimal_values_and_identity() {
    let quote = QuoteUpdate {
        symbol: "NAS100".into(),
        time_ms: 10,
        bid: "1.0".into(),
        ask: "1.1".into(),
        last: "0".into(),
        volume: 1,
        volume_real: "0".into(),
        flags: 6,
    };
    assert!(quote.validate("NAS100").is_ok());
    assert!(quote.validate("EURUSD").is_err());
    assert!(QuoteUpdate {
        bid: "0".into(),
        ..quote.clone()
    }
    .validate("NAS100")
    .is_err());
    assert!(QuoteUpdate {
        time_ms: -1,
        ..quote
    }
    .validate("NAS100")
    .is_err());
}

#[test]
fn validates_stop_distance_margins_against_quote_sides() {
    // The incident shape: NAS100, tick/point 0.01, stops_level 0, live quote
    // sides, min = max(stops_level*point, 20*tick) = 0.20.
    let bid = "30459.64".parse::<Decimal>().unwrap();
    let ask = "30460.64".parse::<Decimal>().unwrap();
    let point = "0.01".parse::<Decimal>().unwrap();
    let tick = "0.01".parse::<Decimal>().unwrap();
    // An SL 5.0 below entry is far beyond the margin, so it passes.
    let far_sl = "30454.64".parse::<Decimal>().unwrap();
    assert_eq!(
        validate_stop_distances(
            OrderSide::Buy,
            Some(&far_sl),
            None,
            0,
            point,
            tick,
            bid,
            ask,
        ),
        Ok(())
    );
    // A stop inside the margin from bid is rejected with the shared wording
    // (identical to the EA preflight message).
    let close_sl = "30459.50".parse::<Decimal>().unwrap();
    assert_eq!(
        validate_stop_distances(
            OrderSide::Buy,
            Some(&close_sl),
            None,
            0,
            point,
            tick,
            bid,
            ask,
        )
        .unwrap_err(),
        "stop_loss too close: distance 0.14, required >= 0.20 (20 ticks margin)"
    );
    // BUY take profit is measured from ask; a SELL mirrors the rule.
    let close_tp = "30460.80".parse::<Decimal>().unwrap();
    assert_eq!(
        validate_stop_distances(
            OrderSide::Buy,
            Some(&far_sl),
            Some(close_tp),
            0,
            point,
            tick,
            bid,
            ask,
        )
        .unwrap_err(),
        "take_profit too close: distance 0.16, required >= 0.20 (20 ticks margin)"
    );
    let sell_sl = "30460.70".parse::<Decimal>().unwrap();
    assert_eq!(
        validate_stop_distances(
            OrderSide::Sell,
            Some(&sell_sl),
            None,
            0,
            point,
            tick,
            bid,
            ask,
        )
        .unwrap_err(),
        "stop_loss too close: distance 0.06, required >= 0.20 (20 ticks margin)"
    );
    // stops_level in points can dominate the 20-tick floor: 50 * 0.01 = 0.50.
    let close_sl = "30459.20".parse::<Decimal>().unwrap(); // distance 0.44 < 0.50
    assert_eq!(
        validate_stop_distances(
            OrderSide::Buy,
            Some(&close_sl),
            None,
            50,
            point,
            tick,
            bid,
            ask,
        )
        .unwrap_err(),
        "stop_loss too close: distance 0.44, required >= 0.50 (20 ticks margin)"
    );
}

#[test]
fn validates_account_snapshot_values() {
    let account = AccountSnapshot {
        account_login: "123".into(),
        broker_server: "Demo".into(),
        currency: "USD".into(),
        currency_digits: 2,
        balance: "100".into(),
        equity: "99".into(),
        margin: "1".into(),
        free_margin: "98".into(),
        margin_level: "9900".into(),
        leverage: 100,
        margin_mode: 0,
        trade_allowed: true,
        expert_allowed: true,
        account_trade_mode: 0,
        account_trade_mode_name: "demo".into(),
        account_company: None,
        account_name: None,
        margin_call_level: None,
        stop_out_level: None,
        margin_levels_mode: None,
        margin_levels_unit: "unknown".into(),
    };
    assert!(account.validate().is_ok());
    let mut legacy = serde_json::to_value(&account).unwrap();
    legacy.as_object_mut().unwrap().remove("currency_digits");
    assert_eq!(
        serde_json::from_value::<AccountSnapshot>(legacy)
            .unwrap()
            .currency_digits,
        2
    );
    assert!(AccountSnapshot {
        currency_digits: 9,
        ..account.clone()
    }
    .validate()
    .is_err());
    assert!(AccountSnapshot {
        equity: "0.50".into(),
        free_margin: "-0.50".into(),
        margin_level: "50".into(),
        ..account.clone()
    }
    .validate()
    .is_ok());
    assert!(AccountSnapshot {
        equity: "-1".into(),
        free_margin: "-2".into(),
        margin_level: "-100".into(),
        ..account.clone()
    }
    .validate()
    .is_ok());
    for invalid in ["NaN", "", "not-a-number"] {
        assert!(AccountSnapshot {
            free_margin: invalid.into(),
            ..account.clone()
        }
        .validate()
        .is_err());
    }
    assert!(AccountSnapshot {
        leverage: 0,
        ..account.clone()
    }
    .validate()
    .is_err());
    assert!(AccountSnapshot {
        margin: "-1".into(),
        ..account.clone()
    }
    .validate()
    .is_err());
    assert!(AccountSnapshot {
        balance: "-1".into(),
        ..account
    }
    .validate()
    .is_ok());
}

#[test]
fn order_submit_accepts_stop_limit_and_time_in_force_and_rejects_bad_combinations() {
    // Absent fields are today's request: valid and byte-compatible.
    let absent = order_submit_request();
    absent.validate().unwrap();
    let absent_json = serde_json::to_string(&absent).unwrap();
    assert!(
        !absent_json.contains("time_in_force") && !absent_json.contains("limit_price"),
        "absent optional fields must not appear on the wire: {absent_json}"
    );

    // Every allowed time-in-force validates on any kind.
    for time_in_force in ["gtc", "day", "ioc", "fok"] {
        assert!(
            OrderSubmitRequest {
                time_in_force: Some(time_in_force.into()),
                ..order_submit_request()
            }
            .validate()
            .is_ok(),
            "{time_in_force} must be accepted"
        );
    }
    // Unknown time-in-force values are rejected with a clear message.
    assert_eq!(
        OrderSubmitRequest {
            time_in_force: Some("GTC".into()),
            ..order_submit_request()
        }
        .validate(),
        Err("time_in_force must be gtc, day, ioc, or fok")
    );
    assert!(OrderSubmitRequest {
        time_in_force: Some("gtc ".into()),
        ..order_submit_request()
    }
    .validate()
    .is_err());

    // stop_limit requires a well-formed positive limit_price.
    let stop_limit = OrderSubmitRequest {
        order_kind: "stop_limit".into(),
        limit_price: Some("25010.0".into()),
        ..order_submit_request()
    };
    stop_limit.clone().validate().unwrap();
    assert_eq!(
        OrderSubmitRequest {
            order_kind: "stop_limit".into(),
            limit_price: None,
            ..order_submit_request()
        }
        .validate(),
        Err("stop_limit requires limit_price (resting limit price)")
    );
    for bad in ["0", "-1", "1e3", "abc"] {
        assert_eq!(
            OrderSubmitRequest {
                limit_price: Some(bad.into()),
                ..stop_limit.clone()
            }
            .validate(),
            Err("limit_price must be a positive decimal"),
            "{bad} must be rejected as limit_price"
        );
    }

    // limit_price on the other kinds is ignored, but a malformed value is
    // still rejected; an unknown order kind never reaches the new rules.
    assert!(OrderSubmitRequest {
        limit_price: Some("25010.0".into()),
        ..order_submit_request()
    }
    .validate()
    .is_ok());
    assert_eq!(
        OrderSubmitRequest {
            limit_price: Some("nope".into()),
            ..order_submit_request()
        }
        .validate(),
        Err("limit_price must be a positive decimal")
    );

    // Round-trip of the new fields stays snake_case.
    let value = serde_json::to_value(&stop_limit).unwrap();
    assert_eq!(value["order_kind"], "stop_limit");
    assert_eq!(value["limit_price"], "25010.0");
    assert!(value.get("time_in_force").is_none());
    let mut with_tif = stop_limit;
    with_tif.time_in_force = Some("ioc".into());
    let value = serde_json::to_value(&with_tif).unwrap();
    assert_eq!(value["time_in_force"], "ioc");
    let parsed: OrderSubmitRequest = serde_json::from_value(value).unwrap();
    parsed.validate().unwrap();
}

#[test]
fn order_check_preflight_accepts_stop_limit_and_time_in_force_with_echo_rules() {
    let request = OrderCheckRequest {
        order_kind: OrderKind::StopLimit,
        limit_price: Some("1.1010".into()),
        time_in_force: Some(TimeInForce::Ioc),
        ..order_check_request_for_test()
    };
    request.validate().unwrap();

    // stop_limit without a limit_price is rejected with a clear message.
    assert_eq!(
        OrderCheckRequest {
            limit_price: None,
            ..request.clone()
        }
        .validate(),
        Err("stop_limit requires limit_price (resting limit price)")
    );
    // A malformed limit_price is rejected on every kind.
    assert_eq!(
        OrderCheckRequest {
            limit_price: Some("-2".into()),
            ..request.clone()
        }
        .validate(),
        Err("limit_price must be a positive decimal")
    );
    // Unknown time-in-force values never deserialize from the wire.
    assert!(
        serde_json::from_value::<OrderCheckRequest>(serde_json::json!({
            "draft_id": "d", "account_login": "1", "broker_server": "s",
            "symbol": "EURUSD", "side": "buy", "order_kind": "stop_limit",
            "volume": "0.1", "entry": "1.1", "stop_loss": "1.0",
            "take_profit": null, "limit_price": "1.2", "time_in_force": "soon"
        }))
        .is_err()
    );

    let mut result = order_check_result_for_test();
    result.order_kind = OrderKind::StopLimit;
    result.limit_price = Some("1.1010".into());
    result.time_in_force = Some(TimeInForce::Ioc);
    result.validate(&request).unwrap();
    // The result must echo the draft's new fields exactly.
    assert_eq!(
        OrderCheckResult {
            time_in_force: Some(TimeInForce::Fok),
            ..result.clone()
        }
        .validate(&request),
        Err("order check mismatch")
    );
    assert_eq!(
        OrderCheckResult {
            limit_price: Some("1.1011".into()),
            ..result.clone()
        }
        .validate(&request),
        Err("order check mismatch")
    );
    // Absent-on-both-sides stays valid: an old-style result (defaults)
    // against an old-style request is byte-for-byte today's contract.
    let plain_request = order_check_request_for_test();
    let plain_result = order_check_result_for_test();
    plain_result.validate(&plain_request).unwrap();
    assert!(plain_result.time_in_force.is_none());
    assert!(plain_result.limit_price.is_none());
    // Mirror of the submit test: absent optional fields never appear on
    // the wire, so the request payload is byte-compatible with today's.
    plain_request.validate().unwrap();
    let plain_json = serde_json::to_string(&plain_request).unwrap();
    assert!(
        !plain_json.contains("time_in_force") && !plain_json.contains("limit_price"),
        "absent optional fields must not appear on the wire: {plain_json}"
    );
}

pub(super) fn order_check_request_for_test() -> OrderCheckRequest {
    OrderCheckRequest {
        draft_id: "draft-echo".into(),
        account_login: "123".into(),
        broker_server: "Demo".into(),
        symbol: "EURUSD".into(),
        side: OrderSide::Buy,
        order_kind: OrderKind::Limit,
        volume: "0.10".into(),
        entry: "1.1000".into(),
        stop_loss: Some("1.0900".into()),
        take_profit: Some("1.1200".into()),
        time_in_force: None,
        limit_price: None,
    }
}

pub(super) fn order_check_result_for_test() -> OrderCheckResult {
    OrderCheckResult {
        draft_id: "draft-echo".into(),
        account_login: "123".into(),
        broker_server: "Demo".into(),
        symbol: "EURUSD".into(),
        side: OrderSide::Buy,
        order_kind: OrderKind::Limit,
        volume: "0.10".into(),
        requested_entry: "1.1000".into(),
        check_price: "1.1000".into(),
        stop_loss: Some("1.0900".into()),
        take_profit: Some("1.1200".into()),
        check_passed: true,
        retcode: 0,
        last_error: 0,
        balance: "1000".into(),
        equity: "1000".into(),
        profit: "0".into(),
        margin: "10".into(),
        free_margin: "990".into(),
        margin_level: "10000".into(),
        comment: "done".into(),
        checked_at_ms: 2,
        time_in_force: None,
        limit_price: None,
        margin_at_fill: None,
        account_margin_used: None,
        account_free_margin: None,
        account_equity: None,
    }
}

#[test]
fn stop_limit_protective_geometry_uses_resting_price() {
    for (side, resting, take) in [
        (OrderSide::Buy, "1.0800", "1.0900"),
        (OrderSide::Sell, "1.1400", "1.1300"),
    ] {
        let mut request = order_check_request_for_test();
        request.side = side;
        request.order_kind = OrderKind::StopLimit;
        request.stop_loss = None;
        request.limit_price = Some(resting.into());
        request.take_profit = Some(take.into());
        request.validate().unwrap();
        request.take_profit = Some(resting.into());
        assert!(request.validate().is_err());
        request.take_profit = Some(
            if side == OrderSide::Buy {
                "1.0700"
            } else {
                "1.1500"
            }
            .into(),
        );
        assert!(request.validate().is_err());
    }
}

#[test]
fn stop_loss_is_optional_on_check_and_submit_and_present_payloads_stay_byte_stable() {
    // Absent = no stop loss: valid, and every SL-specific rule is skipped.
    let mut request = order_check_request_for_test();
    request.stop_loss = None;
    request.validate().unwrap();
    // Present keeps the original directional rules (a buy SL must stay
    // below entry — entry here is 1.1000).
    let mut bad = request.clone();
    bad.stop_loss = Some("1.2000".into());
    assert_eq!(bad.validate(), Err("invalid buy geometry"));
    // `null` on the wire deserializes to the same absent value.
    let mut null_json = serde_json::to_value(order_check_request_for_test()).unwrap();
    null_json["stop_loss"] = serde_json::Value::Null;
    let parsed: OrderCheckRequest = serde_json::from_value(null_json).unwrap();
    assert_eq!(parsed.stop_loss, None);
    parsed.validate().unwrap();
    // The key-missing spelling ("brak pola") parses identically to null.
    let mut missing_json = serde_json::to_value(order_check_request_for_test()).unwrap();
    missing_json
        .as_object_mut()
        .expect("object payload")
        .remove("stop_loss");
    let parsed_missing: OrderCheckRequest = serde_json::from_value(missing_json).unwrap();
    assert_eq!(parsed_missing.stop_loss, None);
    parsed_missing.validate().unwrap();
    // A present payload serializes byte-identically to the required-field era…
    let present = serde_json::to_string(&order_check_request_for_test()).unwrap();
    assert!(
        present.contains("\"stop_loss\":\"1.0900\""),
        "present stop_loss must keep its spelling: {present}"
    );
    // …while an absent one is an explicit null.
    let absent = serde_json::to_string(&request).unwrap();
    assert!(absent.contains("\"stop_loss\":null"), "{absent}");

    // Same rules on the submit path.
    assert!(OrderSubmitRequest {
        stop_loss: None,
        ..order_submit_request()
    }
    .validate()
    .is_ok());
    assert!(OrderSubmitRequest {
        stop_loss: Some("NaN".into()),
        ..order_submit_request()
    }
    .validate()
    .is_err());

    // The min-distance preflight skips a missing level entirely and still
    // checks the level that is present.
    let bid = "30459.64".parse::<Decimal>().unwrap();
    let ask = "30460.64".parse::<Decimal>().unwrap();
    let point = "0.01".parse::<Decimal>().unwrap();
    let tick = "0.01".parse::<Decimal>().unwrap();
    assert_eq!(
        validate_stop_distances(OrderSide::Buy, None, None, 0, point, tick, bid, ask),
        Ok(())
    );
    let close_tp = "30460.80".parse::<Decimal>().unwrap();
    assert_eq!(
        validate_stop_distances(
            OrderSide::Buy,
            None,
            Some(close_tp),
            0,
            point,
            tick,
            bid,
            ask
        ),
        Err("take_profit too close: distance 0.16, required >= 0.20 (20 ticks margin)".into())
    );
}

#[test]
fn account_snapshot_tolerates_old_eas_and_round_trips_the_trade_mode() {
    // A payload from an older EA carries neither field: it parses to the
    // documented sentinel (-1 / "unknown") and still validates.
    let old = serde_json::json!({
        "account_login": "123", "broker_server": "Demo", "currency": "USD",
        "balance": "100", "equity": "99", "margin": "1", "free_margin": "98",
        "margin_level": "9900", "leverage": 100, "margin_mode": 0,
        "trade_allowed": true, "expert_allowed": true
    });
    let parsed: AccountSnapshot = serde_json::from_value(old).unwrap();
    assert_eq!(parsed.account_trade_mode, -1);
    assert_eq!(parsed.account_trade_mode_name, "unknown");
    parsed.validate().unwrap();

    // A new payload round-trips both fields untouched.
    let account = AccountSnapshot {
        account_trade_mode: 1,
        account_trade_mode_name: "contest".into(),
        ..parsed
    };
    account.validate().unwrap();
    let encoded = serde_json::to_value(&account).unwrap();
    assert_eq!(encoded["account_trade_mode"], 1);
    assert_eq!(encoded["account_trade_mode_name"], "contest");
    assert_eq!(
        serde_json::from_value::<AccountSnapshot>(encoded).unwrap(),
        account
    );

    // Unknown raw values still keep the recognized-name vocabulary.
    let unknown = AccountSnapshot {
        account_trade_mode: 42,
        account_trade_mode_name: "unknown".into(),
        ..account.clone()
    };
    unknown.validate().unwrap();
    assert!(AccountSnapshot {
        account_trade_mode_name: "demo-ish".into(),
        ..account
    }
    .validate()
    .is_err());
}

#[test]
fn account_snapshot_company_is_optional_and_bounded() {
    let older = serde_json::json!({
        "account_login": "123", "broker_server": "Demo", "currency": "USD",
        "balance": "100", "equity": "99", "margin": "1", "free_margin": "98",
        "margin_level": "9900", "leverage": 100, "margin_mode": 0,
        "trade_allowed": true, "expert_allowed": true
    });
    let parsed: AccountSnapshot = serde_json::from_value(older).unwrap();
    assert_eq!(parsed.account_company, None);
    parsed.validate().unwrap();

    let reported = AccountSnapshot {
        account_company: Some("Raw Trading Ltd".into()),
        ..parsed.clone()
    };
    reported.validate().unwrap();
    let encoded = serde_json::to_value(&reported).unwrap();
    assert_eq!(encoded["account_company"], "Raw Trading Ltd");

    for invalid in ["", " Raw Trading Ltd", "Raw Trading Ltd ", &"x".repeat(129)] {
        let account = AccountSnapshot {
            account_company: Some(invalid.to_owned()),
            ..parsed.clone()
        };
        assert!(account.validate().is_err(), "{invalid:?} must be rejected");
    }
}

#[test]
fn account_snapshot_margin_stop_out_fields_are_optional_and_round_trip() {
    let old = serde_json::json!({
        "account_login": "123", "broker_server": "Demo", "currency": "USD",
        "balance": "100", "equity": "99", "margin": "1", "free_margin": "98",
        "margin_level": "9900", "leverage": 100, "margin_mode": 0,
        "trade_allowed": true, "expert_allowed": true
    });
    let parsed: AccountSnapshot = serde_json::from_value(old).unwrap();
    assert_eq!(parsed.margin_call_level, None);
    assert_eq!(parsed.stop_out_level, None);
    assert_eq!(parsed.margin_levels_mode, None);
    assert_eq!(parsed.margin_levels_unit, "unknown");
    parsed.validate().unwrap();

    let reported = AccountSnapshot {
        margin_call_level: Some("100".into()),
        stop_out_level: Some("50.5".into()),
        margin_levels_mode: Some(0),
        margin_levels_unit: "percent".into(),
        ..parsed.clone()
    };
    reported.validate().unwrap();
    let encoded = serde_json::to_value(&reported).unwrap();
    assert_eq!(encoded["margin_call_level"], "100");
    assert_eq!(encoded["margin_levels_mode"], 0);
    assert_eq!(
        serde_json::from_value::<AccountSnapshot>(encoded).unwrap(),
        reported
    );

    // Explicit nulls are "not reported", not zero.
    let mut with_nulls = serde_json::to_value(&parsed).unwrap();
    with_nulls["margin_call_level"] = serde_json::Value::Null;
    assert_eq!(
        serde_json::from_value::<AccountSnapshot>(with_nulls)
            .unwrap()
            .margin_call_level,
        None
    );

    let money = AccountSnapshot {
        margin_levels_mode: Some(1),
        margin_levels_unit: "money".into(),
        ..reported.clone()
    };
    money.validate().unwrap();
    for invalid in [
        AccountSnapshot {
            margin_levels_unit: "pct".into(),
            ..reported.clone()
        },
        AccountSnapshot {
            margin_call_level: Some("NaN".into()),
            ..reported.clone()
        },
        AccountSnapshot {
            stop_out_level: Some("-1".into()),
            ..reported.clone()
        },
    ] {
        assert!(invalid.validate().is_err());
    }
}

#[test]
fn order_check_result_margin_at_fill_fields_are_optional_decimals() {
    let request = order_check_request_for_test();
    let plain: serde_json::Value = {
        let mut value = serde_json::to_value(order_check_result_for_test()).unwrap();
        let object = value.as_object_mut().unwrap();
        for field in [
            "margin_at_fill",
            "account_margin_used",
            "account_free_margin",
            "account_equity",
        ] {
            object.remove(field);
        }
        value
    };
    let parsed: OrderCheckResult = serde_json::from_value(plain).unwrap();
    assert_eq!(parsed.margin_at_fill, None);
    assert_eq!(parsed.account_margin_used, None);
    assert_eq!(parsed.account_free_margin, None);
    assert_eq!(parsed.account_equity, None);
    parsed.validate(&request).unwrap();

    let reported = OrderCheckResult {
        margin_at_fill: Some("0".into()),
        account_margin_used: Some("250.50".into()),
        account_free_margin: Some("-12.5".into()),
        account_equity: Some("5301.42".into()),
        ..order_check_result_for_test()
    };
    reported.validate(&request).unwrap();
    let encoded = serde_json::to_value(&reported).unwrap();
    assert_eq!(encoded["margin_at_fill"], "0");
    assert_eq!(
        serde_json::from_value::<OrderCheckResult>(encoded).unwrap(),
        reported
    );

    for invalid in [
        OrderCheckResult {
            margin_at_fill: Some("-0.01".into()),
            ..reported.clone()
        },
        OrderCheckResult {
            margin_at_fill: Some("1e3".into()),
            ..reported.clone()
        },
        OrderCheckResult {
            account_margin_used: Some("-1".into()),
            ..reported.clone()
        },
        OrderCheckResult {
            account_free_margin: Some("NaN".into()),
            ..reported.clone()
        },
        OrderCheckResult {
            account_equity: Some("NaN".into()),
            ..reported.clone()
        },
    ] {
        assert!(invalid.validate(&request).is_err());
    }
}

#[test]
fn validates_portfolio_limits_and_unique_ids() {
    let position = OpenPosition {
        position_id: "p1".into(),
        ticket: "t1".into(),
        symbol: "NAS".into(),
        side: OrderSide::Buy,
        volume: "1".into(),
        price_open: "10".into(),
        price_current: "11".into(),
        stop_loss: None,
        take_profit: Some("12".into()),
        stop_loss_profit: None,
        take_profit_profit: Some("2".into()),
        profit: "1".into(),
        swap: "0".into(),
        time_ms: 1,
        magic: "m".into(),
        volume_min: Some("0.01".into()),
        volume_step: Some("0.01".into()),
    };
    let snapshot = PortfolioSnapshot {
        account_login: "a".into(),
        captured_at_ms: 1,
        positions: vec![position.clone()],
        orders: vec![],
    };
    let mut legacy = serde_json::to_value(&position).unwrap();
    for field in [
        "stop_loss_profit",
        "take_profit_profit",
        "volume_min",
        "volume_step",
    ] {
        legacy.as_object_mut().unwrap().remove(field);
    }
    let legacy: OpenPosition = serde_json::from_value(legacy).unwrap();
    legacy.validate().unwrap();
    assert_eq!(legacy.take_profit_profit, None);
    assert_eq!((legacy.volume_min, legacy.volume_step), (None, None));
    for malformed in [Some("0".to_string()), Some("abc".to_string())] {
        assert!(OpenPosition {
            volume_min: malformed.clone(),
            ..position.clone()
        }
        .validate()
        .is_err());
        assert!(OpenPosition {
            volume_step: malformed,
            ..position.clone()
        }
        .validate()
        .is_err());
    }
    assert!(OpenPosition {
        stop_loss_profit: Some("NaN".into()),
        ..position.clone()
    }
    .validate()
    .is_err());
    assert!(snapshot.validate().is_ok());
    assert!(PortfolioSnapshot {
        positions: vec![position.clone(), position],
        ..snapshot
    }
    .validate()
    .is_err());
}

type RiskQuoteChange = fn(&mut RiskQuoteResult);

fn risk_quote_with(change: RiskQuoteChange) -> RiskQuoteResult {
    let mut quote = risk_quote_for_request();
    change(&mut quote);
    quote
}

fn risk_quote_request() -> RiskQuoteRequest {
    RiskQuoteRequest {
        draft_id: "draft".into(),
        symbol: "NAS".into(),
        side: OrderSide::Buy,
        entry: "100".into(),
        stop_loss: "90".into(),
        take_profit: Some("120".into()),
    }
}

fn risk_quote_for_request() -> RiskQuoteResult {
    RiskQuoteResult {
        draft_id: "draft".into(),
        symbol: "NAS".into(),
        side: OrderSide::Buy,
        entry: "100".into(),
        stop_loss: "90".into(),
        take_profit: Some("120".into()),
        reference_volume: "1".into(),
        loss_at_reference: "240".into(),
        reward_at_reference: Some("480".into()),
        margin_at_reference: "1200".into(),
        currency: "USD".into(),
        tick_size: "0.1".into(),
        volume_min: "0.01".into(),
        volume_max: "10".into(),
        volume_step: "0.01".into(),
        quoted_at_ms: 1,
    }
}

#[test]
fn risk_quote_validates_non_negative_margin_for_its_reference_volume() {
    let request = risk_quote_request();
    let result = risk_quote_for_request();
    assert!(result.validate(&request).is_ok());
    assert!(RiskQuoteResult {
        margin_at_reference: "0".into(),
        ..result.clone()
    }
    .validate(&request)
    .is_ok());
    assert!(RiskQuoteResult {
        margin_at_reference: "-1".into(),
        ..result.clone()
    }
    .validate(&request)
    .is_err());
    assert!(RiskQuoteResult {
        margin_at_reference: "NaN".into(),
        ..result.clone()
    }
    .validate(&request)
    .is_err());
    assert!(RiskQuoteResult {
        reference_volume: "1.005".into(),
        ..result
    }
    .validate(&request)
    .is_err());
}

#[test]
fn risk_quote_request_needs_an_identity_and_positive_prices() {
    assert_eq!(
        RiskQuoteRequest {
            draft_id: "".into(),
            ..risk_quote_request()
        }
        .validate(),
        Err("invalid risk request identity")
    );
    assert_eq!(
        RiskQuoteRequest {
            symbol: "  ".into(),
            ..risk_quote_request()
        }
        .validate(),
        Err("invalid risk request identity")
    );
    assert_eq!(
        RiskQuoteRequest {
            stop_loss: "0".into(),
            ..risk_quote_request()
        }
        .validate(),
        Err("invalid risk price")
    );
    assert_eq!(
        RiskQuoteRequest {
            side: OrderSide::Sell,
            stop_loss: "110".into(),
            take_profit: Some("0".into()),
            ..risk_quote_request()
        }
        .validate(),
        Err("invalid risk price")
    );
}

/// A labelled change to the quote fixture.
struct RiskQuoteCase {
    label: &'static str,
    change: RiskQuoteChange,
}

#[test]
fn each_risk_quote_mismatch_is_rejected_on_its_own() {
    let request = risk_quote_request();
    let mismatches = [
        RiskQuoteCase {
            label: "draft_id",
            change: |quote| quote.draft_id = "other".into(),
        },
        RiskQuoteCase {
            label: "symbol",
            change: |quote| quote.symbol = "DAX".into(),
        },
        RiskQuoteCase {
            label: "side",
            change: |quote| quote.side = OrderSide::Sell,
        },
        RiskQuoteCase {
            label: "take_profit",
            change: |quote| quote.take_profit = None,
        },
        RiskQuoteCase {
            label: "currency",
            change: |quote| quote.currency = " ".into(),
        },
        RiskQuoteCase {
            label: "quoted_at_ms",
            change: |quote| quote.quoted_at_ms = -1,
        },
    ];
    for RiskQuoteCase { label, change } in mismatches {
        let quote = risk_quote_with(change);
        assert_eq!(
            quote.validate(&request),
            Err("risk quote mismatch"),
            "{label} must be rejected on its own"
        );
    }
    // Zero is the earliest instant a quote may be stamped with.
    let at_epoch = risk_quote_with(|quote| quote.quoted_at_ms = 0);
    assert_eq!(at_epoch.validate(&request), Ok(()));
}

#[test]
fn each_invalid_risk_quote_parameter_is_rejected_on_its_own() {
    let request = risk_quote_request();
    let invalid = [
        RiskQuoteCase {
            label: "reference_volume zero",
            change: |quote| quote.reference_volume = "0".into(),
        },
        RiskQuoteCase {
            label: "loss_at_reference zero",
            change: |quote| quote.loss_at_reference = "0".into(),
        },
        RiskQuoteCase {
            label: "negative margin",
            change: |quote| quote.margin_at_reference = "-1".into(),
        },
        RiskQuoteCase {
            label: "tick_size zero",
            change: |quote| quote.tick_size = "0".into(),
        },
        RiskQuoteCase {
            label: "volume_step zero",
            change: |quote| quote.volume_step = "0".into(),
        },
        RiskQuoteCase {
            label: "volume_min zero",
            change: |quote| quote.volume_min = "0".into(),
        },
        RiskQuoteCase {
            label: "volume_max below the minimum",
            change: |quote| quote.volume_max = "0.001".into(),
        },
        RiskQuoteCase {
            label: "reference below the minimum",
            change: |quote| {
                quote.reference_volume = "0.5".into();
                quote.volume_min = "1".into();
                quote.volume_step = "0.5".into();
            },
        },
        RiskQuoteCase {
            label: "reference above the maximum",
            change: |quote| quote.reference_volume = "20".into(),
        },
        RiskQuoteCase {
            label: "reference off the volume grid",
            change: |quote| quote.reference_volume = "1.005".into(),
        },
        RiskQuoteCase {
            label: "negative reward",
            change: |quote| quote.reward_at_reference = Some("-1".into()),
        },
    ];
    for RiskQuoteCase { label, change } in invalid {
        let quote = risk_quote_with(change);
        assert_eq!(
            quote.validate(&request),
            Err("invalid risk parameter"),
            "{label} must be rejected"
        );
    }
}

#[test]
fn risk_quote_accepts_volume_grid_limits_and_a_zero_reward() {
    let request = risk_quote_request();
    let valid = [
        RiskQuoteCase {
            label: "a fixed volume at the reference",
            change: |quote| {
                quote.volume_min = "1".into();
                quote.volume_max = "1".into();
            },
        },
        RiskQuoteCase {
            label: "a volume grid counted from the minimum",
            change: |quote| {
                quote.volume_min = "0.03".into();
                quote.volume_step = "0.1".into();
                quote.reference_volume = "0.13".into();
            },
        },
        RiskQuoteCase {
            label: "a zero reward at the requested target",
            change: |quote| quote.reward_at_reference = Some("0".into()),
        },
    ];
    for RiskQuoteCase { label, change } in valid {
        let quote = risk_quote_with(change);
        assert_eq!(quote.validate(&request), Ok(()), "{label} must be valid");
    }
}

#[test]
fn risk_quote_prices_must_be_on_the_tick_grid_within_one_tick_of_the_request() {
    let request = risk_quote_request();
    let off_the_grid = [
        RiskQuoteCase {
            label: "entry half a tick above the request",
            change: |quote| quote.entry = "100.05".into(),
        },
        RiskQuoteCase {
            label: "stop_loss half a tick above the request",
            change: |quote| quote.stop_loss = "90.05".into(),
        },
        RiskQuoteCase {
            label: "entry one tick above the request",
            change: |quote| quote.entry = "100.1".into(),
        },
        RiskQuoteCase {
            label: "stop_loss one tick below the request",
            change: |quote| quote.stop_loss = "89.9".into(),
        },
        RiskQuoteCase {
            label: "target half a tick above the request",
            change: |quote| quote.take_profit = Some("120.05".into()),
        },
        RiskQuoteCase {
            label: "target one tick above the request",
            change: |quote| quote.take_profit = Some("120.1".into()),
        },
    ];
    for RiskQuoteCase { label, change } in off_the_grid {
        let quote = risk_quote_with(change);
        assert_eq!(
            quote.validate(&request),
            Err("risk quote price mismatch"),
            "{label} must be rejected"
        );
    }

    // A quoted target is a positive price on the request's own tick grid.
    let sell_request = RiskQuoteRequest {
        side: OrderSide::Sell,
        stop_loss: "110".into(),
        take_profit: Some("0.05".into()),
        ..risk_quote_request()
    };
    let zero_target = RiskQuoteResult {
        side: OrderSide::Sell,
        stop_loss: "110".into(),
        take_profit: Some("0".into()),
        ..risk_quote_for_request()
    };
    assert_eq!(
        zero_target.validate(&sell_request),
        Err("risk quote price mismatch")
    );
}

/// One rounding-induced disagreement between a risk request and its quote; the
/// quoted entry is always 100.
struct RiskQuoteRoundingCase {
    side: OrderSide,
    requested_entry: &'static str,
    requested_stop_loss: &'static str,
    requested_take_profit: Option<&'static str>,
    quoted_stop_loss: &'static str,
    quoted_take_profit: Option<&'static str>,
    error: &'static str,
}

#[test]
fn risk_quote_rounding_must_not_collapse_the_trade_geometry() {
    for case in [
        RiskQuoteRoundingCase {
            side: OrderSide::Buy,
            requested_entry: "100.05",
            requested_stop_loss: "100.02",
            requested_take_profit: Some("120"),
            quoted_stop_loss: "100",
            quoted_take_profit: Some("120"),
            error: "invalid buy geometry",
        },
        RiskQuoteRoundingCase {
            side: OrderSide::Buy,
            requested_entry: "100.02",
            requested_stop_loss: "90",
            requested_take_profit: Some("100.05"),
            quoted_stop_loss: "90",
            quoted_take_profit: Some("100"),
            error: "invalid buy geometry",
        },
        RiskQuoteRoundingCase {
            side: OrderSide::Sell,
            requested_entry: "100.02",
            requested_stop_loss: "100.05",
            requested_take_profit: Some("80"),
            quoted_stop_loss: "100",
            quoted_take_profit: Some("80"),
            error: "invalid sell geometry",
        },
        RiskQuoteRoundingCase {
            side: OrderSide::Sell,
            requested_entry: "100.05",
            requested_stop_loss: "110",
            requested_take_profit: Some("100.02"),
            quoted_stop_loss: "110",
            quoted_take_profit: Some("100"),
            error: "invalid sell geometry",
        },
        RiskQuoteRoundingCase {
            side: OrderSide::Buy,
            requested_entry: "100.05",
            requested_stop_loss: "100.02",
            requested_take_profit: None,
            quoted_stop_loss: "100",
            quoted_take_profit: None,
            error: "invalid risk geometry",
        },
        RiskQuoteRoundingCase {
            side: OrderSide::Sell,
            requested_entry: "100.02",
            requested_stop_loss: "100.05",
            requested_take_profit: None,
            quoted_stop_loss: "100",
            quoted_take_profit: None,
            error: "invalid risk geometry",
        },
    ] {
        let request = RiskQuoteRequest {
            side: case.side,
            entry: case.requested_entry.into(),
            stop_loss: case.requested_stop_loss.into(),
            take_profit: case.requested_take_profit.map(Into::into),
            ..risk_quote_request()
        };
        let quote = RiskQuoteResult {
            side: case.side,
            entry: "100".into(),
            stop_loss: case.quoted_stop_loss.into(),
            take_profit: case.quoted_take_profit.map(Into::into),
            ..risk_quote_for_request()
        };
        assert_eq!(
            quote.validate(&request),
            Err(case.error),
            "entry {} stop {} target {:?} must be rejected",
            case.requested_entry,
            case.requested_stop_loss,
            case.requested_take_profit
        );
    }
}

#[test]
fn order_decimals_are_plain_digits_of_at_most_64_bytes() {
    for invalid in [
        "", " 1", "1 ", "1.", ".5", "1.1_0", "1_0", "1.2.3", "1e3", "+1",
    ] {
        assert_eq!(
            order_decimal(invalid, false),
            Err("invalid order check decimal"),
            "{invalid:?} must be rejected"
        );
    }
    // 65 bytes is one past the bound it counts.
    assert_eq!(
        order_decimal(&format!("1.{}", "0".repeat(63)), false),
        Err("invalid order check decimal")
    );
    // 64 bytes is the bound, and the number still reads as one.
    let at_the_bound = format!("1.{}", "0".repeat(62));
    assert_eq!(order_decimal(&at_the_bound, false), Ok(Decimal::ONE));
    assert!(order_decimal("-1.5", false).is_ok());
}

#[test]
fn order_check_requires_valid_prices_and_exact_request_identity() {
    let request = OrderCheckRequest {
        draft_id: "draft-1".into(),
        account_login: "123".into(),
        broker_server: "Demo".into(),
        symbol: "EURUSD".into(),
        side: OrderSide::Buy,
        order_kind: OrderKind::Limit,
        volume: "0.10".into(),
        entry: "1.1000".into(),
        stop_loss: Some("1.0900".into()),
        take_profit: Some("1.1200".into()),
        time_in_force: None,
        limit_price: None,
    };
    let result = OrderCheckResult {
        draft_id: "draft-1".into(),
        ..order_check_result_for_test()
    };
    request.validate().unwrap();
    result.validate(&request).unwrap();
    assert!(OrderCheckRequest {
        stop_loss: Some(String::new()),
        ..request.clone()
    }
    .validate()
    .is_err());
    assert!(OrderCheckRequest {
        volume: "NaN".into(),
        ..request.clone()
    }
    .validate()
    .is_err());
    assert!(OrderCheckResult {
        account_login: "456".into(),
        ..result.clone()
    }
    .validate(&request)
    .is_err());
    assert!(OrderCheckResult {
        requested_entry: "1.1001".into(),
        ..result.clone()
    }
    .validate(&request)
    .is_err());
    assert!(OrderCheckResult {
        check_price: "0".into(),
        ..result.clone()
    }
    .validate(&request)
    .is_err());
    assert!(OrderCheckResult {
        margin: "-1".into(),
        ..result.clone()
    }
    .validate(&request)
    .is_err());
    assert!(OrderCheckResult {
        equity: "-1".into(),
        free_margin: "-2".into(),
        margin_level: "-100".into(),
        ..result.clone()
    }
    .validate(&request)
    .is_ok());
    assert!(OrderCheckResult {
        checked_at_ms: -1,
        ..result.clone()
    }
    .validate(&request)
    .is_err());
    assert!(OrderCheckResult {
        comment: "x".repeat(257),
        ..result
    }
    .validate(&request)
    .is_err());
}

#[test]
fn order_check_error_is_bound_to_its_draft() {
    let request = OrderCheckRequest {
        draft_id: "draft-2".into(),
        account_login: "123".into(),
        broker_server: "Demo".into(),
        symbol: "EURUSD".into(),
        side: OrderSide::Sell,
        order_kind: OrderKind::Market,
        volume: "1".into(),
        entry: "1.2".into(),
        stop_loss: Some("1.3".into()),
        take_profit: None,
        time_in_force: None,
        limit_price: None,
    };
    let error = OrderCheckError {
        draft_id: "draft-2".into(),
        code: "unavailable".into(),
        message: "no quote".into(),
    };
    assert!(error.validate(&request).is_ok());
    assert!(OrderCheckError {
        draft_id: "stale".into(),
        ..error
    }
    .validate(&request)
    .is_err());
}

pub(super) fn reconcile_request() -> ReconcileRequest {
    ReconcileRequest {
        request_id: "reconcile-1".into(),
        account_login: "12345678".into(),
        broker_server: "Demo".into(),
        history_from_ms: 100,
        max_history_orders: 2,
        max_history_deals: 2,
    }
}

pub(super) fn reconcile_snapshot() -> ReconcileSnapshot {
    ReconcileSnapshot {
        request_id: "reconcile-1".into(),
        account_login: "12345678".into(),
        broker_server: "Demo".into(),
        snapshot_id: "snapshot-1".into(),
        history_from_ms: 100,
        history_to_ms: 200,
        sequence_before: 4,
        sequence_after: 4,
        complete: true,
        captured_at_ms: 200,
        positions: vec![],
        active_orders: vec![],
        history_orders: vec![HistoryOrder {
            order_id: "o1".into(),
            position_id: Some("p1".into()),
            time_setup_ms: 110,
            time_done_ms: 120,
            symbol: "NAS100".into(),
            magic: "42".into(),
            order_type: "buy".into(),
            state: "filled".into(),
            volume_initial: "0.1".into(),
            volume_current: "0".into(),
            price_open: "10".into(),
            price_current: "0".into(),
            stop_loss: None,
            take_profit: None,
            comment: None,
        }],
        history_deals: vec![HistoryDeal {
            deal_id: "d1".into(),
            order_id: "o1".into(),
            position_id: Some("p1".into()),
            time_ms: 120,
            symbol: "NAS100".into(),
            magic: "42".into(),
            deal_type: "buy".into(),
            entry: "in".into(),
            volume: "0.1".into(),
            price: "10".into(),
            profit: "-1.25".into(),
            commission: "-0.2".into(),
            swap: "0".into(),
            fee: "0".into(),
            comment: None,
        }],
    }
}

#[test]
fn reconciliation_message_types_serialize_snake_case() {
    assert_eq!(
        serde_json::to_string(&MessageType::ReconcileRequest).unwrap(),
        "\"reconcile_request\""
    );
    assert_eq!(
        serde_json::to_string(&MessageType::ReconcileSnapshot).unwrap(),
        "\"reconcile_snapshot\""
    );
    assert_eq!(
        serde_json::to_string(&MessageType::ReconcileError).unwrap(),
        "\"reconcile_error\""
    );
    let value = serde_json::to_value(reconcile_request()).unwrap();
    assert!(value.get("request_id").is_some());
    assert!(value.get("max_history_orders").is_some());
    assert!(value.get("historyFromMs").is_none());
    let snapshot = serde_json::to_value(reconcile_snapshot()).unwrap();
    assert!(snapshot.get("history_from_ms").is_some());
    assert!(snapshot.get("active_orders").is_some());
    assert!(snapshot.get("history_orders").is_some());
}

#[test]
fn reconciliation_validates_limits_duplicates_and_ranges() {
    let request = reconcile_request();
    assert!(request.validate().is_ok());
    assert!(ReconcileRequest {
        max_history_orders: 0,
        ..request.clone()
    }
    .validate()
    .is_err());
    assert!(ReconcileRequest {
        max_history_deals: 1001,
        ..request.clone()
    }
    .validate()
    .is_err());
    assert!(ReconcileSnapshot {
        history_orders: vec![
            reconcile_snapshot().history_orders[0].clone(),
            reconcile_snapshot().history_orders[0].clone(),
            reconcile_snapshot().history_orders[0].clone(),
        ],
        ..reconcile_snapshot()
    }
    .validate(&request)
    .is_err());
    assert!(ReconcileSnapshot {
        history_deals: vec![
            reconcile_snapshot().history_deals[0].clone(),
            reconcile_snapshot().history_deals[0].clone(),
        ],
        ..reconcile_snapshot()
    }
    .validate(&request)
    .is_err());
    assert!(ReconcileSnapshot {
        history_from_ms: 99,
        ..reconcile_snapshot()
    }
    .validate(&request)
    .is_err());
}

#[test]
fn reconciliation_window_may_reach_past_the_clock_by_the_lookahead_only() {
    let request = reconcile_request();
    let captured_at_ms = 150;
    let deal_after_the_clock = HistoryDeal {
        time_ms: captured_at_ms + 10,
        ..reconcile_snapshot().history_deals[0].clone()
    };
    let snapshot = ReconcileSnapshot {
        history_to_ms: captured_at_ms + HISTORY_WINDOW_LOOKAHEAD_MS,
        captured_at_ms,
        history_deals: vec![deal_after_the_clock],
        ..reconcile_snapshot()
    };
    assert!(snapshot.validate(&request).is_ok());
    assert!(ReconcileSnapshot {
        history_to_ms: snapshot.history_to_ms + 1,
        ..snapshot
    }
    .validate(&request)
    .is_err());
}

#[test]
fn reconciliation_complete_requires_stable_sequence() {
    let request = reconcile_request();
    let snapshot = reconcile_snapshot();
    assert!(snapshot.validate(&request).is_ok());
    assert!(ReconcileSnapshot {
        sequence_after: 5,
        ..snapshot.clone()
    }
    .validate(&request)
    .is_err());
    assert!(ReconcileSnapshot {
        sequence_after: 5,
        complete: false,
        ..snapshot.clone()
    }
    .validate(&request)
    .is_ok());
    assert!(ReconcileSnapshot {
        sequence_before: 5,
        sequence_after: 4,
        complete: false,
        ..snapshot
    }
    .validate(&request)
    .is_err());
}

#[test]
fn reconciliation_allows_order_setup_before_requested_history_window() {
    let request = reconcile_request();
    let snapshot = reconcile_snapshot();
    let mut order = snapshot.history_orders[0].clone();
    order.time_setup_ms = 90;
    order.time_done_ms = 120;
    assert!(ReconcileSnapshot {
        history_orders: vec![order],
        ..snapshot
    }
    .validate(&request)
    .is_ok());
}

#[test]
fn reconciliation_rejects_signed_non_financial_decimals_and_accepts_signed_cashflows() {
    let request = reconcile_request();
    let snapshot = reconcile_snapshot();
    assert!(snapshot.validate(&request).is_ok());
    assert!(ReconcileSnapshot {
        history_orders: vec![HistoryOrder {
            volume_initial: "-0".into(),
            ..snapshot.history_orders[0].clone()
        }],
        ..snapshot.clone()
    }
    .validate(&request)
    .is_err());
    assert!(ReconcileSnapshot {
        history_deals: vec![HistoryDeal {
            price: "-10".into(),
            ..snapshot.history_deals[0].clone()
        }],
        ..snapshot.clone()
    }
    .validate(&request)
    .is_err());
    assert!(ReconcileSnapshot {
        history_deals: vec![HistoryDeal {
            fee: "NaN".into(),
            ..snapshot.history_deals[0].clone()
        }],
        ..snapshot
    }
    .validate(&request)
    .is_err());
}

pub(super) fn order_submit_request() -> OrderSubmitRequest {
    OrderSubmitRequest {
        command_id: "cmd-7f3a9c2e".into(),
        draft_id: "draft-12-9".into(),
        account_login: "12345678".into(),
        broker_server: "Broker-Demo".into(),
        symbol: "NAS100".into(),
        side: "buy".into(),
        order_kind: "limit".into(),
        volume: "0.10".into(),
        entry: "25000.0".into(),
        stop_loss: Some("24950.0".into()),
        take_profit: Some("25100.0".into()),
        time_in_force: None,
        limit_price: None,
    }
}

pub(super) fn order_command_update() -> OrderCommandUpdate {
    OrderCommandUpdate {
        command_id: "cmd-7f3a9c2e".into(),
        status: "server_accepted".into(),
        retcode: Some(10009),
        last_error: Some(0),
        broker_order_id: Some("7005".into()),
        deal_id: None,
        position_id: None,
        filled_volume: None,
        message: Some("pending order placed".into()),
        updated_at_ms: utc_now_ms() + 1_980,
        at_update: 2,
    }
}

#[test]
fn identity_ids_are_bounded_in_utf8_bytes_not_chars() {
    // 100 two-byte chars = 200 UTF-8 bytes: over the 128-byte id bound.
    assert!(OrderSubmitRequest {
        command_id: "ä".repeat(100),
        ..order_submit_request()
    }
    .validate()
    .is_err());
    // A 128-byte ASCII id and symbol stay within the bound.
    assert!(OrderSubmitRequest {
        command_id: "a".repeat(128),
        symbol: "b".repeat(128),
        ..order_submit_request()
    }
    .validate()
    .is_ok());
    // The symbol bound is bytes everywhere: 70 two-byte chars = 140 bytes.
    assert!(OrderSubmitRequest {
        symbol: "ä".repeat(70),
        ..order_submit_request()
    }
    .validate()
    .is_err());
    assert!(OrderSubmitRequest {
        command_id: "a".repeat(129),
        ..order_submit_request()
    }
    .validate()
    .is_err());
}

#[test]
fn order_submit_validates_identity_enums_and_positive_decimals() {
    order_submit_request().validate().unwrap();
    assert!(OrderSubmitRequest {
        side: "hold".into(),
        ..order_submit_request()
    }
    .validate()
    .is_err());
    assert!(OrderSubmitRequest {
        order_kind: "trailing".into(),
        ..order_submit_request()
    }
    .validate()
    .is_err());
    assert!(OrderSubmitRequest {
        volume: "0".into(),
        ..order_submit_request()
    }
    .validate()
    .is_err());
    assert!(OrderSubmitRequest {
        entry: "NaN".into(),
        ..order_submit_request()
    }
    .validate()
    .is_err());
    assert!(OrderSubmitRequest {
        stop_loss: Some("-1".into()),
        ..order_submit_request()
    }
    .validate()
    .is_err());
    assert!(OrderSubmitRequest {
        take_profit: Some("0".into()),
        ..order_submit_request()
    }
    .validate()
    .is_err());
    assert!(OrderSubmitRequest {
        command_id: "".into(),
        ..order_submit_request()
    }
    .validate()
    .is_err());
    assert!(OrderSubmitRequest {
        command_id: " cmd-1".into(),
        ..order_submit_request()
    }
    .validate()
    .is_err());
    assert!(OrderSubmitRequest {
        draft_id: "x".repeat(129),
        ..order_submit_request()
    }
    .validate()
    .is_err());
    assert!(OrderSubmitRequest {
        symbol: " ".into(),
        ..order_submit_request()
    }
    .validate()
    .is_err());
}

#[test]
fn order_modify_close_cancel_validate_target_rules_and_bounds() {
    let modify = OrderModifyRequest {
        command_id: "cmd-7f3a9c2f".into(),
        account_login: "12345678".into(),
        broker_server: "Broker-Demo".into(),
        target_kind: "pending_order".into(),
        target_id: "7001".into(),
        stop_loss: Some("24940.0".into()),
        take_profit: Some("25100.0".into()),
        price: Some("24980.0".into()),
    };
    modify.validate().unwrap();
    assert!(OrderModifyRequest {
        target_kind: "position".into(),
        ..modify.clone()
    }
    .validate()
    .is_err());
    // pin: `Some` sets the level, `null` leaves it unchanged, and "0" is
    // the explicit REMOVE sentinel (MT5 clears a stop at price 0).
    assert!(OrderModifyRequest {
        stop_loss: None,
        take_profit: Some("25100.0".into()),
        price: None,
        ..modify.clone()
    }
    .validate()
    .is_ok());
    assert!(OrderModifyRequest {
        stop_loss: Some("24940.0".into()),
        take_profit: None,
        price: None,
        ..modify.clone()
    }
    .validate()
    .is_ok());
    assert!(OrderModifyRequest {
        stop_loss: None,
        take_profit: None,
        price: None,
        ..modify.clone()
    }
    .validate()
    .is_err());
    assert!(OrderModifyRequest {
        stop_loss: Some("0".into()),
        take_profit: None,
        price: None,
        ..modify.clone()
    }
    .validate()
    .is_ok());
    assert!(OrderModifyRequest {
        stop_loss: None,
        take_profit: Some("0".into()),
        price: None,
        ..modify.clone()
    }
    .validate()
    .is_ok());
    assert!(OrderModifyRequest {
        stop_loss: Some("-1.0".into()),
        take_profit: None,
        price: None,
        ..modify.clone()
    }
    .validate()
    .is_err());
    assert!(OrderModifyRequest {
        target_kind: "order".into(),
        ..modify.clone()
    }
    .validate()
    .is_err());
    assert!(OrderModifyRequest {
        target_id: " ".into(),
        ..modify
    }
    .validate()
    .is_err());

    let close = OrderCloseRequest {
        command_id: "cmd-7f3a9c30".into(),
        account_login: "12345678".into(),
        broker_server: "Broker-Demo".into(),
        position_id: "9001".into(),
        volume: None,
    };
    close.validate().unwrap();
    assert!(OrderCloseRequest {
        volume: Some("0.10".into()),
        ..close.clone()
    }
    .validate()
    .is_ok());
    assert!(OrderCloseRequest {
        volume: Some("0".into()),
        ..close.clone()
    }
    .validate()
    .is_err());
    assert!(OrderCloseRequest {
        volume: Some("NaN".into()),
        ..close.clone()
    }
    .validate()
    .is_err());
    assert!(OrderCloseRequest {
        position_id: "".into(),
        ..close
    }
    .validate()
    .is_err());

    let cancel = OrderCancelRequest {
        command_id: "cmd-7f3a9c31".into(),
        account_login: "12345678".into(),
        broker_server: "Broker-Demo".into(),
        order_id: "7001".into(),
    };
    cancel.validate().unwrap();
    assert!(OrderCancelRequest {
        order_id: " ".into(),
        ..cancel.clone()
    }
    .validate()
    .is_err());
    assert!(OrderCancelRequest {
        command_id: "x".repeat(129),
        ..cancel
    }
    .validate()
    .is_err());
}

#[test]
fn order_command_update_and_error_validate_status_and_bounds() {
    order_command_update().validate().unwrap();
    for status in [
        "accepted",
        "dispatching",
        "server_accepted",
        "partially_filled",
        "filled",
        "rejected",
        "unknown",
    ] {
        assert!(OrderCommandUpdate {
            status: status.into(),
            ..order_command_update()
        }
        .validate()
        .is_ok());
    }
    assert!(OrderCommandUpdate {
        status: "Pending".into(),
        ..order_command_update()
    }
    .validate()
    .is_err());
    assert!(OrderCommandUpdate {
        filled_volume: Some("0.05".into()),
        ..order_command_update()
    }
    .validate()
    .is_ok());
    assert!(OrderCommandUpdate {
        filled_volume: Some("0".into()),
        ..order_command_update()
    }
    .validate()
    .is_err());
    assert!(OrderCommandUpdate {
        filled_volume: Some("-1".into()),
        ..order_command_update()
    }
    .validate()
    .is_err());
    assert!(OrderCommandUpdate {
        message: Some("x".repeat(257)),
        ..order_command_update()
    }
    .validate()
    .is_err());
    assert!(OrderCommandUpdate {
        message: Some(" padded ".into()),
        ..order_command_update()
    }
    .validate()
    .is_err());
    assert!(OrderCommandUpdate {
        updated_at_ms: -1,
        ..order_command_update()
    }
    .validate()
    .is_err());
    assert!(OrderCommandUpdate {
        broker_order_id: Some("x".repeat(129)),
        ..order_command_update()
    }
    .validate()
    .is_err());
    assert!(OrderCommandUpdate {
        deal_id: Some("".into()),
        ..order_command_update()
    }
    .validate()
    .is_err());
    assert!(OrderCommandUpdate {
        position_id: Some(" pos-1".into()),
        ..order_command_update()
    }
    .validate()
    .is_err());
    assert!(OrderCommandUpdate {
        command_id: "x".repeat(129),
        ..order_command_update()
    }
    .validate()
    .is_err());

    let error = OrderCommandError {
        command_id: "cmd-7f3a9c30".into(),
        code: "JOURNAL_UNAVAILABLE".into(),
        message: "unable to write command journal".into(),
    };
    // valid: the code comes from the contract whitelist.
    error.validate().unwrap();
    for code in [
        "UNKNOWN_COMMAND",
        "DUPLICATE_CONFLICT",
        "PREFLIGHT_FAILED",
        "INVALID_REQUEST",
        "BROKER_UNAVAILABLE",
        "JOURNAL_UNAVAILABLE",
    ] {
        assert!(OrderCommandError {
            code: code.into(),
            ..error.clone()
        }
        .validate()
        .is_ok());
    }
    // unknown codes are rejected even when they fit the 64-char bound.
    assert!(OrderCommandError {
        code: "NOT_A_CONTRACT_CODE".into(),
        ..error.clone()
    }
    .validate()
    .is_err());
    assert!(OrderCommandError {
        code: "".into(),
        ..error.clone()
    }
    .validate()
    .is_err());
    assert!(OrderCommandError {
        code: "x".repeat(65),
        ..error.clone()
    }
    .validate()
    .is_err());
    assert!(OrderCommandError {
        message: " x".into(),
        ..error.clone()
    }
    .validate()
    .is_err());
    assert!(OrderCommandError {
        message: "x".repeat(257),
        ..error.clone()
    }
    .validate()
    .is_err());
    assert!(OrderCommandError {
        command_id: "x".repeat(129),
        ..error
    }
    .validate()
    .is_err());
}

#[test]
fn order_command_message_types_and_payloads_serialize_snake_case() {
    for (message_type, expected) in [
        (MessageType::OrderSubmitRequest, "order_submit_request"),
        (MessageType::OrderModifyRequest, "order_modify_request"),
        (MessageType::OrderCloseRequest, "order_close_request"),
        (MessageType::OrderCancelRequest, "order_cancel_request"),
        (MessageType::OrderCommandUpdate, "order_command_update"),
        (MessageType::OrderCommandError, "order_command_error"),
    ] {
        assert_eq!(
            serde_json::to_string(&message_type).unwrap(),
            format!("\"{expected}\"")
        );
    }

    // Payload fields follow the existing wire convention of the other
    // command payloads: Rust snake_case names, never camelCase.
    let submit = serde_json::to_value(order_submit_request()).unwrap();
    assert!(submit.get("command_id").is_some());
    assert!(submit.get("commandId").is_none());
    assert!(submit.get("order_kind").is_some());
    assert!(submit.get("take_profit").is_some());
    let parsed: OrderSubmitRequest = serde_json::from_value(submit).unwrap();
    parsed.validate().unwrap();

    let update = serde_json::to_value(order_command_update()).unwrap();
    assert!(update.get("updated_at_ms").is_some());
    assert!(update.get("at_update").is_some());
    assert!(update.get("updatedAtMs").is_none());
    assert!(update.get("broker_order_id").is_some());
    let parsed: OrderCommandUpdate = serde_json::from_value(update).unwrap();
    parsed.validate().unwrap();

    let error = serde_json::to_value(OrderCommandError {
        command_id: "cmd-1".into(),
        code: "UNKNOWN_COMMAND".into(),
        message: "no such command".into(),
    })
    .unwrap();
    assert!(error.get("command_id").is_some());
    let parsed: OrderCommandError = serde_json::from_value(error).unwrap();
    parsed.validate().unwrap();
}

#[test]
fn heartbeat_market_session_is_optional_and_validated() {
    // A legacy EA omits `market_session`: the heartbeat still parses and Rust
    // treats the session as unknown (fail closed at the execution gate).
    let legacy: HeartbeatPayload = serde_json::from_value(serde_json::json!({
        "sequence": 1,
        "terminal_connected": true,
        "account_connected": true,
        "broker_server": "Broker-Demo",
    }))
    .unwrap();
    assert!(legacy.market_session.is_none());

    let server_time_ms = utc_now_ms();
    let observed: HeartbeatPayload = serde_json::from_value(serde_json::json!({
        "sequence": 2,
        "terminal_connected": true,
        "account_connected": true,
        "broker_server": "Broker-Demo",
        "market_session": {
            "symbol": "NAS100",
            "is_open": false,
            "trade_mode": 4,
            "server_time_ms": server_time_ms,
        },
    }))
    .unwrap();
    let session = observed.market_session.expect("market_session parsed");
    assert_eq!(session.symbol, "NAS100");
    assert!(!session.is_open);
    assert_eq!(session.trade_mode, 4);
    assert_eq!(session.server_time_ms, server_time_ms);
    session.validate().unwrap();

    let mut blank_symbol = session.clone();
    blank_symbol.symbol = "   ".into();
    assert!(blank_symbol.validate().is_err());
    let mut negative_time = session;
    negative_time.server_time_ms = -1;
    assert!(negative_time.validate().is_err());
}

#[test]
fn heartbeat_market_sessions_are_optional_and_validated() {
    let session = |symbol: &str| {
        serde_json::json!({
            "symbol": symbol,
            "is_open": true,
            "trade_mode": 4,
            "server_time_ms": 1_000,
        })
    };
    let heartbeat = |market_sessions: Option<serde_json::Value>| -> HeartbeatPayload {
        let mut payload = serde_json::json!({
            "sequence": 1,
            "terminal_connected": true,
            "account_connected": true,
            "broker_server": "Broker-Demo",
        });
        if let Some(sessions) = market_sessions {
            payload["market_sessions"] = sessions;
        }
        serde_json::from_value(payload).unwrap()
    };

    // An EA that follows one feed omits the list and keeps the single session.
    let legacy = heartbeat(None);
    assert_eq!(legacy.market_sessions, None);
    assert_eq!(legacy.validate(), Ok(()));

    let listed = heartbeat(Some(serde_json::json!([
        session("NAS100"),
        session("EURUSD"),
    ])));
    let sessions = listed.market_sessions.as_ref().expect("sessions parsed");
    assert_eq!(sessions.len(), 2);
    assert_eq!(sessions[0].symbol, "NAS100");
    assert_eq!(sessions[1].symbol, "EURUSD");
    assert_eq!(listed.validate(), Ok(()));

    // At most one valid session per followed symbol, each symbol once.
    let over: Vec<_> = (0..=MAX_CHART_FEEDS)
        .map(|index| session(&format!("S{index}")))
        .collect();
    assert_eq!(
        heartbeat(Some(serde_json::Value::Array(over))).validate(),
        Err("invalid market sessions")
    );
    assert_eq!(
        heartbeat(Some(serde_json::json!([
            session("NAS100"),
            session("NAS100"),
        ])))
        .validate(),
        Err("invalid market sessions")
    );
    for invalid in [
        session("   "),
        serde_json::json!({
            "symbol": "NAS100",
            "is_open": true,
            "trade_mode": 4,
            "server_time_ms": -1,
        }),
    ] {
        assert_eq!(
            heartbeat(Some(serde_json::json!([invalid]))).validate(),
            Err("invalid market sessions")
        );
    }

    // The active symbol's own observation still parses and validates beside it.
    let both: HeartbeatPayload = serde_json::from_value(serde_json::json!({
        "sequence": 2,
        "terminal_connected": true,
        "account_connected": true,
        "broker_server": "Broker-Demo",
        "market_session": session("NAS100"),
        "market_sessions": [session("NAS100"), session("EURUSD")],
    }))
    .unwrap();
    let active = both.market_session.as_ref().expect("market_session parsed");
    assert_eq!(active.symbol, "NAS100");
    assert_eq!(both.validate(), Ok(()));
}

#[test]
fn heartbeat_broker_utc_offset_is_optional_and_validated() {
    let heartbeat = |offset: Option<serde_json::Value>| -> HeartbeatPayload {
        let mut payload = serde_json::json!({
            "sequence": 1,
            "terminal_connected": true,
            "account_connected": true,
            "broker_server": "Broker-Demo",
        });
        if let Some(value) = offset {
            payload["broker_utc_offset_minutes"] = value;
        }
        serde_json::from_value(payload).unwrap()
    };
    // An older EA omits the field, and an explicit null means unknown.
    assert_eq!(heartbeat(None).broker_utc_offset_minutes, None);
    assert!(heartbeat(None).validate().is_ok());
    assert!(heartbeat(Some(serde_json::Value::Null)).validate().is_ok());
    for valid in [0, 180, 330, -300, -210, 840, -840] {
        let parsed = heartbeat(Some(valid.into()));
        assert_eq!(parsed.broker_utc_offset_minutes, Some(valid));
        assert!(parsed.validate().is_ok(), "{valid} should be valid");
    }
    for invalid in [1, 185, -5, 855, -855, 900] {
        assert!(
            heartbeat(Some(invalid.into())).validate().is_err(),
            "{invalid} should be rejected"
        );
    }
}

#[test]
fn partial_close_capability_defaults_to_false_and_round_trips() {
    let ack: HelloAckPayload = serde_json::from_value(serde_json::json!({
        "heartbeat_interval_ms": 2000,
        "heartbeat_timeout_ms": 6000,
        "trading_enabled": true,
    }))
    .unwrap();
    assert!(!ack.partial_close);
    let ack: HelloAckPayload = serde_json::from_value(serde_json::json!({
        "heartbeat_interval_ms": 2000,
        "heartbeat_timeout_ms": 6000,
        "trading_enabled": true,
        "partial_close": true,
    }))
    .unwrap();
    assert!(ack.partial_close);
    let hello = serde_json::json!({
        "token": "t", "terminal_id": "x", "terminal_build": 1,
        "account_login": "1", "broker_server": "s", "chart_symbol": "A",
        "expert_version": "1", "trading_enabled": true,
        "supported_timeframes": ["M1"],
    });
    let legacy: HelloPayload = serde_json::from_value(hello.clone()).unwrap();
    assert!(!legacy.partial_close);
    let mut capable = hello;
    capable["partial_close"] = true.into();
    let capable: HelloPayload = serde_json::from_value(capable).unwrap();
    assert!(capable.partial_close);
}

#[test]
fn other_symbol_series_capability_defaults_to_false_and_round_trips() {
    let ack: HelloAckPayload = serde_json::from_value(serde_json::json!({
        "heartbeat_interval_ms": 2000,
        "heartbeat_timeout_ms": 6000,
        "trading_enabled": true,
    }))
    .unwrap();
    assert!(!ack.other_symbol_series);
    let ack: HelloAckPayload = serde_json::from_value(serde_json::json!({
        "heartbeat_interval_ms": 2000,
        "heartbeat_timeout_ms": 6000,
        "trading_enabled": true,
        "other_symbol_series": true,
    }))
    .unwrap();
    assert!(ack.other_symbol_series);
    let hello = serde_json::json!({
        "token": "t", "terminal_id": "x", "terminal_build": 1,
        "account_login": "1", "broker_server": "s", "chart_symbol": "A",
        "expert_version": "1", "trading_enabled": true,
        "supported_timeframes": ["M1"],
    });
    let legacy: HelloPayload = serde_json::from_value(hello.clone()).unwrap();
    assert!(!legacy.other_symbol_series);
    let mut capable = hello;
    capable["other_symbol_series"] = true.into();
    let capable: HelloPayload = serde_json::from_value(capable).unwrap();
    assert!(capable.other_symbol_series);
    let echoed = serde_json::to_value(HelloAckPayload {
        heartbeat_interval_ms: 2000,
        heartbeat_timeout_ms: 6000,
        trading_enabled: true,
        transfer_limits: Default::default(),
        tick_price_counts: false,
        tick_footprint_counts: false,
        partial_close: false,
        other_symbol_series: true,
        tick_stream: false,
        chart_feeds: false,
        watch_quotes: false,
    })
    .unwrap();
    assert_eq!(echoed["other_symbol_series"], true);
}

#[test]
fn footprint_counts_capability_defaults_to_false_and_round_trips() {
    assert_eq!(
        serde_json::to_string(&MessageType::TickFootprintHistorySnapshot).unwrap(),
        "\"tick_footprint_history_snapshot\""
    );
    let hello = serde_json::json!({
        "token": "t", "terminal_id": "x", "terminal_build": 1,
        "account_login": "1", "broker_server": "s", "chart_symbol": "A",
        "expert_version": "1", "trading_enabled": true,
        "supported_timeframes": ["M1"],
    });
    let legacy: HelloPayload = serde_json::from_value(hello.clone()).unwrap();
    assert!(!legacy.tick_footprint_counts);
    let mut capable = hello;
    capable["tick_footprint_counts"] = true.into();
    let capable: HelloPayload = serde_json::from_value(capable).unwrap();
    assert!(capable.tick_footprint_counts);

    let ack: HelloAckPayload = serde_json::from_value(serde_json::json!({
        "heartbeat_interval_ms": 2000,
        "heartbeat_timeout_ms": 6000,
        "trading_enabled": true,
    }))
    .unwrap();
    assert!(!ack.tick_footprint_counts);
    let echoed = serde_json::to_value(HelloAckPayload {
        heartbeat_interval_ms: 2000,
        heartbeat_timeout_ms: 6000,
        trading_enabled: true,
        transfer_limits: Default::default(),
        tick_price_counts: false,
        tick_footprint_counts: true,
        partial_close: false,
        other_symbol_series: false,
        tick_stream: false,
        chart_feeds: false,
        watch_quotes: false,
    })
    .unwrap();
    assert_eq!(echoed["tick_footprint_counts"], true);
}

#[test]
fn tick_stream_capability_defaults_to_false_and_round_trips() {
    assert_eq!(
        serde_json::to_string(&MessageType::TickStream).unwrap(),
        "\"tick_stream\""
    );
    let hello = serde_json::json!({
        "token": "t", "terminal_id": "x", "terminal_build": 1,
        "account_login": "1", "broker_server": "s", "chart_symbol": "A",
        "expert_version": "1", "trading_enabled": true,
        "supported_timeframes": ["M1"],
    });
    let legacy: HelloPayload = serde_json::from_value(hello.clone()).unwrap();
    assert!(!legacy.tick_stream);
    let mut capable = hello;
    capable["tick_stream"] = true.into();
    let capable: HelloPayload = serde_json::from_value(capable).unwrap();
    assert!(capable.tick_stream);

    let ack: HelloAckPayload = serde_json::from_value(serde_json::json!({
        "heartbeat_interval_ms": 2000,
        "heartbeat_timeout_ms": 6000,
        "trading_enabled": true,
    }))
    .unwrap();
    assert!(!ack.tick_stream);
    let echoed = serde_json::to_value(HelloAckPayload {
        heartbeat_interval_ms: 2000,
        heartbeat_timeout_ms: 6000,
        trading_enabled: true,
        transfer_limits: Default::default(),
        tick_price_counts: false,
        tick_footprint_counts: false,
        partial_close: false,
        other_symbol_series: false,
        tick_stream: true,
        chart_feeds: false,
        watch_quotes: false,
    })
    .unwrap();
    assert_eq!(echoed["tick_stream"], true);
}

#[test]
fn chart_feeds_capability_defaults_to_false_and_round_trips() {
    let hello = serde_json::json!({
        "token": "t", "terminal_id": "x", "terminal_build": 1,
        "account_login": "1", "broker_server": "s", "chart_symbol": "A",
        "expert_version": "1", "trading_enabled": true,
        "supported_timeframes": ["M1"],
    });
    let legacy: HelloPayload = serde_json::from_value(hello.clone()).unwrap();
    assert!(!legacy.chart_feeds);
    let mut capable = hello;
    capable["chart_feeds"] = true.into();
    let capable: HelloPayload = serde_json::from_value(capable).unwrap();
    assert!(capable.chart_feeds);

    let ack: HelloAckPayload = serde_json::from_value(serde_json::json!({
        "heartbeat_interval_ms": 2000,
        "heartbeat_timeout_ms": 6000,
        "trading_enabled": true,
    }))
    .unwrap();
    assert!(!ack.chart_feeds);
    let echoed = serde_json::to_value(HelloAckPayload {
        heartbeat_interval_ms: 2000,
        heartbeat_timeout_ms: 6000,
        trading_enabled: true,
        transfer_limits: Default::default(),
        tick_price_counts: false,
        tick_footprint_counts: false,
        partial_close: false,
        other_symbol_series: false,
        tick_stream: false,
        chart_feeds: true,
        watch_quotes: false,
    })
    .unwrap();
    assert_eq!(echoed["chart_feeds"], true);
}

#[test]
fn watch_quotes_capability_defaults_to_false_and_round_trips() {
    for (message_type, expected) in [
        (MessageType::WatchQuotesRequest, "watch_quotes_request"),
        (MessageType::WatchQuotes, "watch_quotes"),
    ] {
        assert_eq!(
            serde_json::to_string(&message_type).unwrap(),
            format!("\"{expected}\"")
        );
    }
    let hello = serde_json::json!({
        "token": "t", "terminal_id": "x", "terminal_build": 1,
        "account_login": "1", "broker_server": "s", "chart_symbol": "A",
        "expert_version": "1", "trading_enabled": true,
        "supported_timeframes": ["M1"],
    });
    let legacy: HelloPayload = serde_json::from_value(hello.clone()).unwrap();
    assert!(!legacy.watch_quotes);
    let mut capable = hello;
    capable["watch_quotes"] = true.into();
    let capable: HelloPayload = serde_json::from_value(capable).unwrap();
    assert!(capable.watch_quotes);

    let ack: HelloAckPayload = serde_json::from_value(serde_json::json!({
        "heartbeat_interval_ms": 2000,
        "heartbeat_timeout_ms": 6000,
        "trading_enabled": true,
    }))
    .unwrap();
    assert!(!ack.watch_quotes);
    let echoed = serde_json::to_value(HelloAckPayload {
        heartbeat_interval_ms: 2000,
        heartbeat_timeout_ms: 6000,
        trading_enabled: true,
        transfer_limits: Default::default(),
        tick_price_counts: false,
        tick_footprint_counts: false,
        partial_close: false,
        other_symbol_series: false,
        tick_stream: false,
        chart_feeds: false,
        watch_quotes: true,
    })
    .unwrap();
    assert_eq!(echoed["watch_quotes"], true);
}

/// One tick of `NAS100` at `time_ms`.
pub(super) fn streamed_tick(time_ms: i64) -> MarketTick {
    MarketTick {
        time_ms,
        bid: "25001.75".to_owned(),
        ask: "25002.25".to_owned(),
        last: "25002.00".to_owned(),
        volume: 1,
        volume_real: "1".to_owned(),
        flags: 0,
    }
}

/// A streamed `NAS100` frame of `[from_ms, to_ms)` holding a tick at each of
/// `tick_times_ms`.
fn tick_stream_frame(from_ms: i64, to_ms: i64, tick_times_ms: &[i64]) -> TickStream {
    TickStream {
        symbol: "NAS100".to_owned(),
        from_ms,
        to_ms,
        tick_size: "0.1".to_owned(),
        ticks: tick_times_ms.iter().copied().map(streamed_tick).collect(),
    }
}

#[test]
fn a_tick_stream_frame_certifies_its_half_open_span() {
    let frame = tick_stream_frame(100, 200, &[100, 100, 150]);
    assert_eq!(frame.validate(3), Ok(()));

    let no_ticks = tick_stream_frame(100, 200, &[]);
    assert_eq!(
        no_ticks.validate(1),
        Ok(()),
        "a frame with no tick certifies an empty span"
    );

    assert_eq!(frame.validate(2), Err("tick stream page overflow"));

    let at_the_end = tick_stream_frame(100, 200, &[200]);
    assert_eq!(
        at_the_end.validate(3),
        Err("tick is outside streamed range")
    );

    let zero_width = tick_stream_frame(200, 200, &[]);
    assert_eq!(zero_width.validate(3), Err("invalid tick stream range"));

    let unordered = tick_stream_frame(100, 200, &[150, 100]);
    assert_eq!(unordered.validate(3), Err("ticks are not ordered"));

    let zero_tick_size = TickStream {
        tick_size: "0".to_owned(),
        ..frame
    };
    assert_eq!(zero_tick_size.validate(3), Err("invalid tick size"));
}

#[test]
fn history_hello_message_types_serialize_snake_case() {
    for (message_type, expected) in [
        (MessageType::HistoryHello, "history_hello"),
        (MessageType::HistoryHelloAck, "history_hello_ack"),
    ] {
        assert_eq!(
            serde_json::to_string(&message_type).unwrap(),
            format!("\"{expected}\"")
        );
    }
}

/// The history reader's handshake as the service puts it on the wire.
fn history_hello() -> HistoryHelloPayload {
    HistoryHelloPayload {
        token: "example-token".into(),
        terminal_id: "installation-instance-id".into(),
        terminal_build: 5000,
        account_login: "12345678".into(),
        broker_server: "Broker-Demo".into(),
        history_reader_version: "1.000".into(),
        transfer_limits: TransferLimits {
            max_frame_bytes: 8 * 1024 * 1024,
            max_ticks_per_page: 262_144,
        },
        tick_price_counts: true,
        tick_footprint_counts: true,
        other_symbol_series: true,
    }
}

#[test]
fn history_hello_and_its_ack_round_trip_their_wire_names() {
    let hello = history_hello();
    hello.validate().unwrap();
    let encoded = serde_json::to_value(&hello).unwrap();
    for field in [
        "token",
        "terminal_id",
        "terminal_build",
        "account_login",
        "broker_server",
        "history_reader_version",
        "transfer_limits",
        "tick_price_counts",
        "tick_footprint_counts",
        "other_symbol_series",
    ] {
        assert!(encoded.get(field).is_some(), "{field} must stay snake_case");
    }
    assert_eq!(encoded["history_reader_version"], "1.000");
    assert!(encoded.get("historyReaderVersion").is_none());
    // A service serves history only: it names no chart and no permissions.
    for trading_field in ["chart_symbol", "trading_enabled", "supported_timeframes"] {
        assert!(
            encoded.get(trading_field).is_none(),
            "{trading_field} is not history traffic"
        );
    }
    let parsed: HistoryHelloPayload = serde_json::from_value(encoded).unwrap();
    parsed.validate().unwrap();
    assert_eq!(parsed.history_reader_version, hello.history_reader_version);
    assert_eq!(parsed.terminal_build, hello.terminal_build);
    assert_eq!(parsed.transfer_limits, hello.transfer_limits);

    let ack = HistoryHelloAckPayload {
        heartbeat_interval_ms: 2000,
        heartbeat_timeout_ms: 6000,
        transfer_limits: hello.transfer_limits,
        tick_price_counts: true,
        tick_footprint_counts: true,
        other_symbol_series: true,
    };
    let encoded = serde_json::to_value(&ack).unwrap();
    assert_eq!(encoded["heartbeat_interval_ms"], 2000);
    assert_eq!(encoded["heartbeat_timeout_ms"], 6000);
    assert_eq!(encoded["transfer_limits"]["max_ticks_per_page"], 262_144);
    assert_eq!(encoded["tick_price_counts"], true);
    assert_eq!(encoded["tick_footprint_counts"], true);
    assert_eq!(encoded["other_symbol_series"], true);
    assert!(encoded.get("trading_enabled").is_none());
    let parsed: HistoryHelloAckPayload = serde_json::from_value(encoded).unwrap();
    assert_eq!(parsed.heartbeat_interval_ms, ack.heartbeat_interval_ms);
    assert_eq!(parsed.heartbeat_timeout_ms, ack.heartbeat_timeout_ms);
    assert_eq!(parsed.transfer_limits, ack.transfer_limits);
    assert_eq!(parsed.tick_price_counts, ack.tick_price_counts);
    assert_eq!(parsed.tick_footprint_counts, ack.tick_footprint_counts);
    assert_eq!(parsed.other_symbol_series, ack.other_symbol_series);
}

#[test]
fn history_hello_capabilities_and_limits_default_when_absent() {
    let minimal = serde_json::json!({
        "token": "t", "terminal_id": "x", "terminal_build": 1,
        "account_login": "1", "broker_server": "s",
        "history_reader_version": "1.000",
    });
    let bare: HistoryHelloPayload = serde_json::from_value(minimal.clone()).unwrap();
    assert!(!bare.tick_price_counts);
    assert!(!bare.tick_footprint_counts);
    assert!(!bare.other_symbol_series);
    assert_eq!(bare.transfer_limits, TransferLimits::default());
    bare.validate().unwrap();

    let mut capable = minimal;
    capable["tick_price_counts"] = true.into();
    capable["tick_footprint_counts"] = true.into();
    capable["other_symbol_series"] = true.into();
    let capable: HistoryHelloPayload = serde_json::from_value(capable).unwrap();
    assert!(capable.tick_price_counts);
    assert!(capable.tick_footprint_counts);
    assert!(capable.other_symbol_series);
    capable.validate().unwrap();

    // The host writes the whole ack, so a partial one is not a contract shape.
    assert!(
        serde_json::from_value::<HistoryHelloAckPayload>(serde_json::json!({
            "heartbeat_interval_ms": 2000, "heartbeat_timeout_ms": 6000,
        }))
        .is_err()
    );
}

#[test]
fn a_history_hello_binds_only_to_the_identical_terminal_account_and_broker() {
    let hello = history_hello();
    assert!(hello.binds_to("installation-instance-id", "12345678", "Broker-Demo"));
    assert!(!hello.binds_to("another-installation", "12345678", "Broker-Demo"));
    assert!(!hello.binds_to("installation-instance-id", "87654321", "Broker-Demo"));
    assert!(!hello.binds_to("installation-instance-id", "12345678", "Broker-Live"));
}

#[test]
fn history_hello_refuses_a_blank_identity_or_impossible_limits() {
    for blank in ["", "   "] {
        for hello in [
            HistoryHelloPayload {
                token: blank.into(),
                ..history_hello()
            },
            HistoryHelloPayload {
                terminal_id: blank.into(),
                ..history_hello()
            },
            HistoryHelloPayload {
                account_login: blank.into(),
                ..history_hello()
            },
            HistoryHelloPayload {
                broker_server: blank.into(),
                ..history_hello()
            },
        ] {
            assert_eq!(
                hello.validate(),
                Err("invalid history hello"),
                "{blank:?} must not pass as an identity"
            );
        }
    }

    // The limits are the session's own rule, reported as such.
    assert_eq!(
        HistoryHelloPayload {
            transfer_limits: TransferLimits {
                max_ticks_per_page: 0,
                ..history_hello().transfer_limits
            },
            ..history_hello()
        }
        .validate(),
        Err("invalid transfer limits")
    );
}
