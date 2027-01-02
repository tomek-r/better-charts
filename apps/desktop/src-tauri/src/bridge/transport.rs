use super::{
    claim_next_tick_request, mark_order_check_sent, series_anchor_ms, series_slots, stored_answer,
    stored_priced_answer, stored_priced_rule, tick_read_awaited, ticks_priced_snapshot,
    ticks_slots, ticks_snapshot, BridgeEvents, BridgeState, ExpectedReconciliation,
    WATCH_DAILY_ID_PREFIX,
};
use crate::execution_adapter::{ExecutionAdapterError, ExecutionAdapterState};
use crate::tick_store::PricedTickPage;
use std::{
    collections::{HashSet, VecDeque},
    sync::{Arc, Mutex, MutexGuard},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    time,
};
use trading_core::protocol::{
    decode_json, encode_json, Envelope, ErrorCode, ErrorPayload, FrameDecoder, HistoryRequest,
    MessageType, PromptHistoryPage, RawEnvelope, TickHistorySnapshot, TickPriceHistoryRequest,
    MAX_FRAME_SIZE, PROTOCOL_VERSION,
};

/// The bytes one socket read may fill: large enough that a page frame's chunks are delivered in a
/// few reads.
const READ_BUFFER_BYTES: usize = 65_536;

/// How many tick reads one flush may answer from the stored ticks before handing the connection
/// loop a turn to run the tasks queued behind it.
const MAX_STORED_TICK_BURST: usize = 16;

pub(crate) fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub(crate) fn envelope<T: serde::Serialize>(
    message_type: MessageType,
    id: String,
    session_id: Option<String>,
    payload: T,
) -> Envelope {
    Envelope {
        v: PROTOCOL_VERSION,
        message_type,
        id,
        session_id,
        sent_at_ms: now_ms(),
        payload: serde_json::to_value(payload).unwrap_or_else(|_| serde_json::json!({})),
    }
}

pub(crate) async fn send<T: serde::Serialize>(
    stream: &mut TcpStream,
    message_type: MessageType,
    id: String,
    session_id: Option<String>,
    payload: T,
) -> Result<(), ()> {
    let bytes = encode_json(&envelope(message_type, id, session_id, payload)).map_err(|_| ())?;
    stream.write_all(&bytes).await.map_err(|_| ())
}

pub(crate) async fn send_error(
    stream: &mut TcpStream,
    id: String,
    session_id: Option<String>,
    code: ErrorCode,
    message: &str,
) {
    let _ = send(
        stream,
        MessageType::Error,
        id,
        session_id,
        ErrorPayload {
            code,
            message: message.into(),
            retryable: false,
        },
    )
    .await;
}

/// Maps an inbound execution-apply failure to its frame-level answer: an F-5
/// account-binding mismatch becomes `INVALID_MESSAGE`, a failed journal
/// append (F-6, message "command journal unavailable") becomes
/// `INTERNAL_ERROR`. Callers answer with `send_error` only — never a session
/// teardown. This arm is reachable only inside `handle_connection`, which the
/// TCP-free unit tests cannot drive; the queue-release guarantee behind it is
/// covered by execution_adapter's
/// `journal_failure_releases_the_settled_slot_and_the_queue_keeps_moving`
/// test, and the frame mapping by this function's exhaustive match.
pub(crate) fn adapter_error_frame(error: &ExecutionAdapterError) -> (ErrorCode, &'static str) {
    match error {
        ExecutionAdapterError::AccountMismatch => (
            ErrorCode::InvalidMessage,
            "command account binding mismatch",
        ),
        _ => (ErrorCode::InternalError, "command journal unavailable"),
    }
}

/// Per-connection frame decoding state: the incremental [`FrameDecoder`] plus
/// fully decoded frames that were read from the socket but not yet
/// dispatched. It persists across `read_one` calls (handshake and loop), so
/// a frame decoded while filling the socket buffer is never lost.
pub(crate) struct FrameSource {
    decoder: FrameDecoder,
    pending: VecDeque<Vec<u8>>,
    max_frame_size: usize,
    /// The buffer every socket read fills, kept beside the decoder so a stream of frames reuses it
    /// instead of clearing a stack buffer a read at a time.
    read_buf: Box<[u8; READ_BUFFER_BYTES]>,
}

impl FrameSource {
    pub(crate) fn new() -> Self {
        Self {
            decoder: FrameDecoder::new(),
            pending: VecDeque::new(),
            max_frame_size: MAX_FRAME_SIZE,
            read_buf: Box::new([0; READ_BUFFER_BYTES]),
        }
    }

    pub(crate) fn set_max_frame_size(&mut self, max_frame_size: usize) {
        self.decoder.set_max_frame_size(max_frame_size);
        self.max_frame_size = max_frame_size;
    }
}

fn decode_pending_frame<T: serde::de::DeserializeOwned>(
    source: &mut FrameSource,
) -> Option<Result<T, ()>> {
    let frame = source.pending.pop_front()?;
    // A frame decoded alongside hello still needs to satisfy the
    // negotiated limit when the handshake lowers the byte budget.
    if frame.len() > source.max_frame_size {
        return Some(Err(()));
    }
    Some(decode_json(&frame).map_err(|_| ()))
}

/// Reads one frame and decodes it into `T`: the whole [`Envelope`] with a
/// `serde_json::Value` payload, or a [`RawEnvelope`] that keeps the payload as
/// raw JSON text for the handlers that deserialize it straight into their own
/// struct.
async fn read_one_typed<T: serde::de::DeserializeOwned>(
    stream: &mut TcpStream,
    source: &mut FrameSource,
    timeout: Duration,
) -> Result<T, ()> {
    if let Some(frame) = decode_pending_frame(source) {
        return frame;
    }
    let deadline = time::sleep(timeout);
    tokio::pin!(deadline);
    loop {
        if let Some(frame) = decode_pending_frame(source) {
            return frame;
        }
        let read = tokio::select! { result = stream.read(&mut *source.read_buf) => result.map_err(|_| ())?, _ = &mut deadline => return Err(()) };
        if read == 0 {
            return Err(());
        }
        let read_bytes = &source.read_buf[..read];
        let frames = source.decoder.push(read_bytes).map_err(|_| ())?;
        source.pending.extend(frames);
    }
}

pub(crate) async fn read_one(
    stream: &mut TcpStream,
    source: &mut FrameSource,
    timeout: Duration,
) -> Result<Envelope, ()> {
    read_one_typed(stream, source, timeout).await
}

/// Reads one frame whose payload stays raw JSON text, which is how the
/// high-volume market frames are decoded.
pub(crate) async fn read_one_raw(
    stream: &mut TcpStream,
    source: &mut FrameSource,
    timeout: Duration,
) -> Result<RawEnvelope, ()> {
    read_one_typed(stream, source, timeout).await
}

/// Drains every outbound slot without coupling application traffic to the
/// two-second health heartbeat. The caller runs this before each socket read
/// and is woken by `outbound_signal` when a Tauri command queues new work.
pub(crate) async fn flush_outbound(
    stream: &mut TcpStream,
    state: &BridgeState,
    adapter: &ExecutionAdapterState,
    session_id: &str,
) -> Result<(), ()> {
    {
        let _session_work = state.session_work.lock().map_err(|_| ())?;
        if state.current_session.lock().map_err(|_| ())?.as_deref() != Some(session_id) {
            return Ok(());
        }
    }
    flush_chart_feed(stream, state, session_id).await?;

    // The history group — the chart's window, older pages, series, tick reads
    // and the profile's bar and tick pages — travels only on the bound history
    // connection's socket, never on the EA's.
    for chart in state.open_charts() {
        if join_awaited_request(
            state,
            &chart,
            session_id,
            &chart.pending_symbol_info,
            &chart.expected_symbol_info,
            |other, request| awaited_request_id(&other.expected_symbol_info, request),
        ) {
            continue;
        }
        let _ = flush_slot(
            stream,
            &chart,
            session_id,
            &chart.pending_symbol_info,
            &chart.expected_symbol_info,
            MessageType::SymbolInfoRequest,
            "rust-symbol-info",
        )
        .await?;
    }

    let _ = flush_slot(
        stream,
        state,
        session_id,
        &state.pending_symbol_search,
        &state.expected_symbol_search,
        MessageType::SymbolSearchRequest,
        "rust-symbols",
    )
    .await?;

    let pending_risk = claim_for_session(state, session_id, || {
        state
            .pending_risk
            .lock()
            .expect("risk mutex poisoned")
            .take()
    })?;
    if let Some((request, risk, allocation, draft_version)) = pending_risk {
        let request_id = request.draft_id.clone();
        send(
            stream,
            MessageType::RiskQuoteRequest,
            request_id.clone(),
            Some(session_id.to_owned()),
            request.clone(),
        )
        .await?;
        claim_for_session(state, session_id, || {
            *state.expected_risk.lock().expect("risk mutex poisoned") =
                Some((request_id, request, risk, allocation, draft_version));
        })?;
    }

    let pending_order_check = claim_for_session(state, session_id, || {
        state
            .pending_order_check
            .lock()
            .expect("order check mutex poisoned")
            .take()
    })?;
    if let Some((request, draft_version)) = pending_order_check {
        send(
            stream,
            MessageType::OrderCheckRequest,
            request.draft_id.clone(),
            Some(session_id.to_owned()),
            request.clone(),
        )
        .await?;
        claim_for_session(state, session_id, || {
            mark_order_check_sent(state, request, draft_version);
        })?;
    }

    let pending_reconciliation = claim_for_session(state, session_id, || {
        state
            .pending_reconciliation
            .lock()
            .expect("pending reconciliation mutex poisoned")
            .take()
    })?;
    if let Some(pending) = pending_reconciliation {
        if pending.session_id == session_id {
            send(
                stream,
                MessageType::ReconcileRequest,
                pending.request.request_id.clone(),
                Some(session_id.to_owned()),
                pending.request.clone(),
            )
            .await?;
            claim_for_session(state, session_id, || {
                *state
                    .expected_reconciliation
                    .lock()
                    .expect("expected reconciliation mutex poisoned") =
                    Some(ExpectedReconciliation {
                        session_id: session_id.to_owned(),
                        request: pending.request,
                    });
            })?;
        }
    }

    // Exactly one execution command may be in flight. The session-scoped
    // claim also enforces the dispatch, handshake and reconciliation gates.
    let command = claim_for_session(state, session_id, || {
        adapter.next_wire_message_for_session(session_id)
    })?;
    if let Some(command) = command {
        send(
            stream,
            command.message_type,
            command.command_id.clone(),
            Some(session_id.to_owned()),
            command.payload,
        )
        .await?;
    }
    flush_watch_quotes(stream, state, session_id).await
}

/// Writes the chart feeds the EA's live feed follows: the active chart's own
/// window, or the full list every open chart follows once the EA negotiated
/// following several. The EA answers no chart feed request, so no slot awaits
/// it.
async fn flush_chart_feed(
    stream: &mut TcpStream,
    state: &BridgeState,
    session_id: &str,
) -> Result<(), ()> {
    flush_unanswered_slot(
        stream,
        state,
        session_id,
        &state.pending_chart_feed,
        MessageType::ChartFeedRequest,
        "rust-chart-feed",
    )
    .await?;
    flush_unanswered_slot(
        stream,
        state,
        session_id,
        &state.pending_chart_feeds,
        MessageType::ChartFeedsRequest,
        "rust-chart-feeds",
    )
    .await
}

/// Writes the watched symbols the frontend last asked the EA to follow; the EA
/// answers the request with `watch_quotes` frames, so no slot awaits it.
async fn flush_watch_quotes(
    stream: &mut TcpStream,
    state: &BridgeState,
    session_id: &str,
) -> Result<(), ()> {
    flush_unanswered_slot(
        stream,
        state,
        session_id,
        &state.pending_watch_quotes,
        MessageType::WatchQuotesRequest,
        "rust-watch-quotes",
    )
    .await
}

/// Writes one pending request the EA answers with frames rather than a reply,
/// and returns after the write, under the same session claim that claimed it.
async fn flush_unanswered_slot<R: serde::Serialize + Clone>(
    stream: &mut TcpStream,
    state: &BridgeState,
    session_id: &str,
    pending: &Mutex<Option<R>>,
    message_type: MessageType,
    id_prefix: &str,
) -> Result<(), ()> {
    let feed = claim_for_session(state, session_id, || {
        pending.lock().expect("chart feed mutex poisoned").take()
    })?;
    let Some(feed) = feed else {
        return Ok(());
    };
    let request_id = format!("{id_prefix}-{}", state.next_id());
    send(
        stream,
        message_type,
        request_id,
        Some(session_id.to_owned()),
        feed,
    )
    .await
}

/// Writes the history group on the bound history connection's socket and returns
/// the ids it wrote, so the connection can hand them back if it ends while they
/// are still awaited. A window or an older page identical to one another open
/// chart already awaits is not written: the chart joins that chart's request and
/// its answer reaches both. The order inside the group is fixed: the window of
/// every open chart, the older page of every open chart, the series, the tick
/// request, the profile's bar page of every open chart and the tick profile's
/// page. Each chart pass walks the active chart first, then the other charts in
/// the order they are shown.
pub(crate) async fn flush_history_requests(
    stream: &mut TcpStream,
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    session_id: &str,
) -> Result<Vec<String>, ()> {
    let mut written = Vec::new();
    for chart in state.open_charts() {
        flush_history_window(stream, state, &chart, session_id, &mut written).await?;
    }
    for chart in state.open_charts() {
        flush_history_page(stream, state, &chart, session_id, &mut written).await?;
    }
    for chart in state.open_charts() {
        flush_series_pages(stream, &chart, session_id, &mut written).await?;
    }
    flush_tick_request(stream, state, events, session_id, &mut written).await?;
    for chart in state.open_charts() {
        flush_profile_bar_page(stream, &chart, session_id, &mut written).await?;
    }
    flush_tick_profile_page(stream, state, session_id, &mut written).await?;
    Ok(written)
}

/// The chart's window, the group's first request: the chart gets its bars as
/// soon as a history reader binds to the session's connection. A window another
/// open chart already awaits is joined instead of written again.
async fn flush_history_window(
    stream: &mut TcpStream,
    state: &BridgeState,
    chart: &BridgeState,
    session_id: &str,
    written: &mut Vec<String>,
) -> Result<(), ()> {
    if join_awaited_request(
        state,
        chart,
        session_id,
        &chart.pending_history,
        &chart.expected_history,
        |other, request| awaited_request_id(&other.expected_history, request),
    ) {
        return Ok(());
    }
    flush_awaited_history(
        stream,
        chart,
        session_id,
        &chart.pending_history,
        &chart.expected_history,
        "rust-history",
        written,
    )
    .await
}

/// The desktop's older-history page, one at a time, kept apart from the window
/// request so lazy loading can never displace it. A page another open chart
/// already awaits is joined instead of written again.
async fn flush_history_page(
    stream: &mut TcpStream,
    state: &BridgeState,
    chart: &BridgeState,
    session_id: &str,
    written: &mut Vec<String>,
) -> Result<(), ()> {
    if join_awaited_request(
        state,
        chart,
        session_id,
        &chart.pending_history_page,
        &chart.expected_history_page,
        |other, request| awaited_request_id(&other.expected_history_page, request),
    ) {
        return Ok(());
    }
    flush_awaited_history(
        stream,
        chart,
        session_id,
        &chart.pending_history_page,
        &chart.expected_history_page,
        "rust-history-page",
        written,
    )
    .await
}

/// Writes one history request slot and remembers the id it went out under while
/// the connection awaits its answer.
async fn flush_awaited_history<R: serde::Serialize + Clone>(
    stream: &mut TcpStream,
    chart: &BridgeState,
    session_id: &str,
    pending: &Mutex<Option<R>>,
    expected: &Mutex<Option<(String, R)>>,
    id_prefix: &str,
    written: &mut Vec<String>,
) -> Result<(), ()> {
    let sent = flush_slot(
        stream,
        chart,
        session_id,
        pending,
        expected,
        MessageType::HistoryRequest,
        id_prefix,
    )
    .await?;
    if let Some(request_id) = sent {
        written.push(request_id);
    }
    Ok(())
}

/// The desktop's indicator series, one page each. Ids are assigned before the
/// write so a request queued for the same key meanwhile supersedes the older one
/// instead of both awaiting the same key. Only the pages the claim writes are
/// joinable: every open chart's read that was already waiting when this claim
/// took them joins the id they went out under, so two charts asking one page
/// share one write and one answer, while a read queued after the claim writes a
/// page of its own, because the answer to this frame is read before it asked.
async fn flush_series_pages(
    stream: &mut TcpStream,
    state: &BridgeState,
    session_id: &str,
    written: &mut Vec<String>,
) -> Result<(), ()> {
    let waiting_series = claim_for_session(state, session_id, || {
        let claimed = series_slots(state).claim_waiting(&state.next_request_id);
        super::indicator_slots::join_claimed_reads(state, series_slots, &claimed, None);
        claimed
    })?;
    for series in waiting_series {
        let request_id = series.request_id.clone();
        send(
            stream,
            MessageType::HistoryRequest,
            series.request_id,
            Some(session_id.to_owned()),
            series.request.page,
        )
        .await?;
        written.push(request_id);
    }
    Ok(())
}

/// The indicator ticks, one page each: the raw ticks, or the counted trades of a
/// footprint read once the bound history reader negotiated
/// `tick_footprint_counts`. They never touch the tick profile's own request. MT5
/// serves one tick history request at a time, so only one waiting chart's request
/// goes out, chosen by the tick turns, and only while nothing this route shares
/// its slot with awaits an answer.
async fn flush_tick_request(
    stream: &mut TcpStream,
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    session_id: &str,
    written: &mut Vec<String>,
) -> Result<(), ()> {
    for _ in 0..MAX_STORED_TICK_BURST {
        let now = Instant::now();
        let (waiting_ticks, account_key, priced_rule) =
            claim_for_session(state, session_id, || {
                let waiting = claim_next_tick_request(state, &state.next_request_id, now);
                let account_key = state.bound_account_key();
                let priced_rule = waiting
                    .as_ref()
                    .and_then(|slot| stored_priced_rule(state, slot));
                (waiting, account_key, priced_rule)
            })?;
        let Some(ticks) = waiting_ticks else {
            return Ok(());
        };
        // Each read is looked up once, when its turn on the wire comes, and an order
        // never waits on the disk because the lookup holds no lock.
        let stored = if let Some(rule) = priced_rule {
            stored_priced_answer(state, account_key, &ticks, rule)
                .await
                .map(StoredTickPage::Priced)
        } else {
            stored_answer(state, account_key, &ticks)
                .await
                .map(StoredTickPage::Raw)
        };
        let Some(stored) = stored else {
            send(
                stream,
                MessageType::TickHistoryRequest,
                ticks.request_id.clone(),
                Some(session_id.to_owned()),
                ticks.request.wire_request(),
            )
            .await?;
            written.push(ticks.request_id);
            return Ok(());
        };
        claim_for_session(state, session_id, || match &stored {
            StoredTickPage::Priced(page) => ticks_priced_snapshot(state, events, page),
            StoredTickPage::Raw(snapshot) => {
                let _ = ticks_snapshot(state, events, snapshot);
            }
        })?;
        tokio::task::yield_now().await;
    }
    state.wake_history();
    Ok(())
}

/// One tick page answered from disk: the priced ticks a chart walk reads, or the raw wire ticks an
/// answer would carry.
enum StoredTickPage {
    Priced(PricedTickPage),
    Raw(TickHistorySnapshot),
}

/// The tick profile's own bar pages of the chart `state` works on, one page per
/// chart and flush. A request whose generation was superseded while queued is
/// dropped here instead of written to the wire.
async fn flush_profile_bar_page(
    stream: &mut TcpStream,
    state: &BridgeState,
    session_id: &str,
    written: &mut Vec<String>,
) -> Result<(), ()> {
    let pending_profile_bars = claim_for_session(state, session_id, || {
        let pending = state
            .pending_profile_bars
            .lock()
            .expect("profile bars mutex poisoned")
            .take();
        pending.filter(|(generation, _)| {
            state
                .tick_controller
                .lock()
                .expect("tick controller mutex poisoned")
                .bar_request_is_current(*generation)
        })
    })?;
    let Some((generation, request)) = pending_profile_bars else {
        return Ok(());
    };
    let request_id = format!("rust-profile-bars-{}", state.next_id());
    send(
        stream,
        MessageType::HistoryRequest,
        request_id.clone(),
        Some(session_id.to_owned()),
        request.clone(),
    )
    .await?;
    claim_for_session(state, session_id, || {
        if state
            .tick_controller
            .lock()
            .expect("tick controller mutex poisoned")
            .bar_request_is_current(generation)
        {
            *state
                .expected_profile_bars
                .lock()
                .expect("profile bars mutex poisoned") =
                Some((generation, request_id.clone(), request));
        }
    })?;
    written.push(request_id);
    Ok(())
}

/// The tick profile's own tick pages: at most one page per flush, for the first
/// open chart — the active chart first — that has one queued. The profile's page
/// shares the one tick history slot with the indicator ticks route, so no page
/// goes out while any open chart awaits a tick answer, and a later flush writes
/// it.
async fn flush_tick_profile_page(
    stream: &mut TcpStream,
    state: &BridgeState,
    session_id: &str,
    written: &mut Vec<String>,
) -> Result<(), ()> {
    let waiting = claim_for_session(state, session_id, || {
        if tick_read_awaited(state) {
            return None;
        }
        let (chart, generation, request) = take_tick_profile_page(state)?;
        let price_counts = *state
            .tick_price_counts
            .lock()
            .expect("tick capability mutex poisoned");
        Some((chart, generation, request, price_counts))
    })?;
    let Some((chart, generation, request, price_counts)) = waiting else {
        return Ok(());
    };
    let request_id = format!("rust-ticks-{}", state.next_id());
    send(
        stream,
        MessageType::TickHistoryRequest,
        request_id.clone(),
        Some(session_id.to_owned()),
        TickPriceHistoryRequest {
            history: request.wire.clone(),
            price_counts,
        },
    )
    .await?;
    claim_for_session(state, session_id, || {
        *chart
            .expected_tick_profile
            .lock()
            .expect("tick profile mutex poisoned") =
            Some((generation, request_id.clone(), request));
    })?;
    written.push(request_id);
    Ok(())
}

/// The first open chart — the active chart first — whose taken profile request
/// still maps to a tick page, with that page's generation and request. `None`
/// when no chart has one queued; a chart whose controller has no page for its
/// request is skipped rather than ending the search.
fn take_tick_profile_page(
    state: &BridgeState,
) -> Option<(BridgeState, u64, super::TickProfileRequest)> {
    for chart in state.open_charts() {
        let queued = chart
            .pending_tick_profile
            .lock()
            .expect("tick profile mutex poisoned")
            .take()
            .is_some();
        if !queued {
            continue;
        }
        let page = chart
            .tick_controller
            .lock()
            .expect("tick controller mutex poisoned")
            .next_page();
        if let Some((generation, request)) = page {
            return Some((chart, generation, request));
        }
    }
    None
}

/// Writes the one daily-close read the history reader awaits while it has no
/// other history request in flight, under a fresh `rust-watch-daily` id.
pub(crate) async fn flush_watch_daily_close(
    stream: &mut TcpStream,
    state: &BridgeState,
    session_id: &str,
) -> Result<Option<String>, ()> {
    let claimed = claim_for_session(state, session_id, || {
        let watched = state
            .watched_symbols
            .lock()
            .expect("watched symbols mutex poisoned")
            .clone();
        state
            .watch_daily
            .lock()
            .expect("watch daily mutex poisoned")
            .claim_next(
                &watched,
                Instant::now(),
                || format!("{WATCH_DAILY_ID_PREFIX}{}", state.next_id()),
                |symbol| HistoryRequest {
                    symbol: symbol.to_owned(),
                    timeframe: "D1".to_owned(),
                    bars: 2,
                    before_ms: Some(series_anchor_ms(None, now_ms())),
                },
            )
    })?;
    let Some((request_id, request)) = claimed else {
        return Ok(None);
    };
    let page = PromptHistoryPage {
        page: request,
        wait_ms: 0,
    };
    if send(
        stream,
        MessageType::HistoryRequest,
        request_id.clone(),
        Some(session_id.to_owned()),
        page,
    )
    .await
    .is_err()
    {
        let _ = claim_for_session(state, session_id, || {
            state
                .watch_daily
                .lock()
                .expect("watch daily mutex poisoned")
                .hand_back(&request_id);
        });
        return Err(());
    }
    Ok(Some(request_id))
}

/// Hands every request the history connection wrote and still awaits back to
/// waiting, so the next service connection to bind writes it again. The window,
/// the older page, the series, the tick reads, the daily close and the profile's
/// own requests are handed back to the slots of every open chart that awaits
/// them. Nothing is handed back once `session_id` is no longer live: the session
/// reset already cleared every slot.
pub(crate) fn hand_back_history_requests(
    state: &BridgeState,
    session_id: &str,
    written: &HashSet<String>,
) {
    if written.is_empty() {
        return;
    }
    let Some(_session_work) = session_claim(state, session_id) else {
        return;
    };
    let charts = state.open_charts();
    for request_id in written {
        state
            .watch_daily
            .lock()
            .expect("watch daily mutex poisoned")
            .hand_back(request_id);
        for chart in &charts {
            hand_back_history_window(chart, request_id);
            hand_back_history_page(chart, request_id);
            hand_back_profile_bar_page(chart, request_id);
            hand_back_tick_profile_page(chart, request_id);
            series_slots(chart).release_awaited(request_id);
            ticks_slots(chart).release_awaited(request_id);
        }
    }
    state.wake_outbound();
}

/// Hands the chart's window awaited under `request_id` back into its pending slot
/// unless a newer window already waits, which is the one to write next.
fn hand_back_history_window(state: &BridgeState, request_id: &str) {
    hand_back_awaited_history(request_id, &state.pending_history, &state.expected_history);
}

/// Hands the older-history page awaited under `request_id` back into its pending
/// slot unless a newer page already waits, which is the one to write next.
fn hand_back_history_page(state: &BridgeState, request_id: &str) {
    hand_back_awaited_history(
        request_id,
        &state.pending_history_page,
        &state.expected_history_page,
    );
}

/// Moves the history request awaited under `request_id` back into its pending
/// slot unless a newer one already waits there, which is the one to write next.
fn hand_back_awaited_history<R: Clone>(
    request_id: &str,
    pending_slot: &Mutex<Option<R>>,
    expected_slot: &Mutex<Option<(String, R)>>,
) {
    let awaited = {
        let mut expected = expected_slot.lock().expect("history mutex poisoned");
        let awaited = expected
            .as_ref()
            .filter(|(id, _)| id == request_id)
            .map(|(_, request)| request.clone());
        if awaited.is_some() {
            *expected = None;
        }
        awaited
    };
    let Some(request) = awaited else {
        return;
    };
    let mut pending = pending_slot.lock().expect("history mutex poisoned");
    if pending.is_none() {
        *pending = Some(request);
    }
}

/// Hands the profile's bar page awaited under `request_id` back into its pending
/// slot when the chart's controller still serves the page's generation and
/// nothing newer waits; a superseded generation has nothing left to ask for.
fn hand_back_profile_bar_page(state: &BridgeState, request_id: &str) {
    let awaited = {
        let mut expected = state
            .expected_profile_bars
            .lock()
            .expect("profile bars mutex poisoned");
        let awaited = expected
            .as_ref()
            .filter(|(_, id, _)| id == request_id)
            .map(|(generation, _, request)| (*generation, request.clone()));
        if awaited.is_some() {
            *expected = None;
        }
        awaited
    };
    let Some((generation, request)) = awaited else {
        return;
    };
    let current = state
        .tick_controller
        .lock()
        .expect("tick controller mutex poisoned")
        .bar_request_is_current(generation);
    if !current {
        return;
    }
    let mut pending = state
        .pending_profile_bars
        .lock()
        .expect("profile bars mutex poisoned");
    if pending.is_none() {
        *pending = Some((generation, request));
    }
}

/// Clears the tick profile page awaited under `request_id` and re-arms its
/// request while the chart's controller still serves the page's generation; the
/// next flush asks `next_page()` again for the page it maps to.
fn hand_back_tick_profile_page(state: &BridgeState, request_id: &str) {
    let awaited = {
        let mut expected = state
            .expected_tick_profile
            .lock()
            .expect("tick profile mutex poisoned");
        let awaited = expected
            .as_ref()
            .filter(|(_, id, _)| id == request_id)
            .map(|(generation, _, request)| (*generation, request.clone()));
        if awaited.is_some() {
            *expected = None;
        }
        awaited
    };
    let Some((generation, request)) = awaited else {
        return;
    };
    let current = state
        .tick_controller
        .lock()
        .expect("tick controller mutex poisoned")
        .generation
        == generation;
    if current {
        *state
            .pending_tick_profile
            .lock()
            .expect("tick profile mutex poisoned") = Some(request);
    }
}

/// Drops from `written` the ids no slot awaits any more — answered, superseded or
/// expired — so it stays bounded by the requests a history connection still has
/// in flight.
pub(crate) fn prune_written_history_ids(state: &BridgeState, written: &mut HashSet<String>) {
    written.retain(|request_id| request_is_awaited(state, request_id));
}

/// Whether any slot of the session still awaits `request_id`.
fn request_is_awaited(state: &BridgeState, request_id: &str) -> bool {
    let watch_daily_awaits = state
        .watch_daily
        .lock()
        .expect("watch daily mutex poisoned")
        .awaits(request_id);
    if watch_daily_awaits {
        return true;
    }
    state.open_charts().iter().any(|chart| {
        chart_awaits_history(chart, request_id)
            || series_slots(chart).awaits(request_id)
            || ticks_slots(chart).awaits(request_id)
            || chart_awaits_profile(chart, request_id)
    })
}

/// Whether the chart's window or its older page is still awaited under
/// `request_id`.
fn chart_awaits_history(chart: &BridgeState, request_id: &str) -> bool {
    awaits_history(&chart.expected_history, request_id)
        || awaits_history(&chart.expected_history_page, request_id)
}

/// Whether the chart's tick-profile page or one of its profile bar pages is
/// still awaited under `request_id`.
fn chart_awaits_profile(chart: &BridgeState, request_id: &str) -> bool {
    let profile_bars = chart
        .expected_profile_bars
        .lock()
        .expect("profile bars mutex poisoned")
        .as_ref()
        .is_some_and(|(_, id, _)| id == request_id);
    profile_bars
        || chart
            .expected_tick_profile
            .lock()
            .expect("tick profile mutex poisoned")
            .as_ref()
            .is_some_and(|(_, id, _)| id == request_id)
}

/// Whether one history slot of a chart awaits `request_id`.
fn awaits_history<R>(expected: &Mutex<Option<(String, R)>>, request_id: &str) -> bool {
    expected
        .lock()
        .expect("history mutex poisoned")
        .as_ref()
        .is_some_and(|(id, _)| id == request_id)
}

/// Takes the session gate for `session_id`: the caller holds `session_work` for
/// as long as it keeps the guard, and `None` means the gate is poisoned or
/// another session took over.
pub(crate) fn session_claim<'a>(
    state: &'a BridgeState,
    session_id: &str,
) -> Option<MutexGuard<'a, ()>> {
    let session_work = state.session_work.lock().ok()?;
    if state.current_session.lock().ok()?.as_deref() != Some(session_id) {
        return None;
    }
    Some(session_work)
}

/// Executes a synchronous state claim only while `session_id` is active.
/// The gate is always released before the caller can await socket I/O.
pub(crate) fn claim_for_session<T>(
    state: &BridgeState,
    session_id: &str,
    claim: impl FnOnce() -> T,
) -> Result<T, ()> {
    let _session_work = session_claim(state, session_id).ok_or(())?;
    Ok(claim())
}

/// Writes one pending request slot and records the id it went out under in the
/// matching expected slot, both under the same session claim. Returns the id it
/// wrote, or `None` when the slot was empty.
async fn flush_slot<R: serde::Serialize + Clone>(
    stream: &mut TcpStream,
    state: &BridgeState,
    session_id: &str,
    pending: &Mutex<Option<R>>,
    expected: &Mutex<Option<(String, R)>>,
    message_type: MessageType,
    id_prefix: &str,
) -> Result<Option<String>, ()> {
    let request = claim_for_session(state, session_id, || {
        pending.lock().expect("request slot mutex poisoned").take()
    })?;
    let Some(request) = request else {
        return Ok(None);
    };
    let request_id = format!("{id_prefix}-{}", state.next_id());
    send(
        stream,
        message_type,
        request_id.clone(),
        Some(session_id.to_owned()),
        request.clone(),
    )
    .await?;
    claim_for_session(state, session_id, || {
        *expected
            .lock()
            .expect("expected request slot mutex poisoned") = Some((request_id.clone(), request));
    })?;
    Ok(Some(request_id))
}

/// Moves the request `chart` waits to send into its expected slot under the id
/// another open chart already awaits that identical request under, so the two
/// charts share one write and one answer. `awaited_elsewhere` reaches another
/// chart's awaited slot. Returns whether the request joined; a joined request
/// is not written.
fn join_awaited_request<R: Clone + PartialEq>(
    state: &BridgeState,
    chart: &BridgeState,
    session_id: &str,
    pending: &Mutex<Option<R>>,
    expected: &Mutex<Option<(String, R)>>,
    awaited_elsewhere: impl Fn(&BridgeState, &R) -> Option<String>,
) -> bool {
    claim_for_session(state, session_id, || {
        let waiting = pending.lock().expect("request slot mutex poisoned").clone();
        let Some(request) = waiting else {
            return false;
        };
        let Some(awaited_id) = other_chart_awaited_id(state, chart, &request, &awaited_elsewhere)
        else {
            return false;
        };
        let mut slot = pending.lock().expect("request slot mutex poisoned");
        // A request queued while the charts were scanned supersedes this one.
        if slot.as_ref() != Some(&request) {
            return false;
        }
        *slot = None;
        drop(slot);
        *expected
            .lock()
            .expect("expected request slot mutex poisoned") = Some((awaited_id, request));
        true
    })
    .unwrap_or(false)
}

/// The id another open chart awaits `request` under, so a chart asking the same
/// question joins it instead of writing its own request.
fn other_chart_awaited_id<R: PartialEq>(
    state: &BridgeState,
    chart: &BridgeState,
    request: &R,
    awaited_elsewhere: impl Fn(&BridgeState, &R) -> Option<String>,
) -> Option<String> {
    state
        .open_charts()
        .into_iter()
        .filter(|other| other.chart_id != chart.chart_id)
        .find_map(|other| awaited_elsewhere(&other, request))
}

/// The id `slot` awaits `request` under, `None` when the slot awaits another
/// request or nothing at all.
fn awaited_request_id<R: PartialEq>(
    slot: &Mutex<Option<(String, R)>>,
    request: &R,
) -> Option<String> {
    slot.lock()
        .expect("expected request slot mutex poisoned")
        .as_ref()
        .filter(|(_, awaited)| awaited == request)
        .map(|(id, _)| id.clone())
}

#[cfg(test)]
mod frame_tests {
    use super::super::accept::clear_request_slots;
    use super::super::chart_registry::ChartId;
    use super::*;
    use trading_core::protocol::{HistoryRequest, SymbolInfoRequest};

    const SECOND_CHART_ID: &str = "second-chart";

    /// The state with its default chart and a second one open.
    fn state_with_two_charts() -> BridgeState {
        let state = BridgeState::default();
        let first = ChartId::default();
        let second = ChartId::parse(SECOND_CHART_ID).expect("chart id should be valid");
        state
            .charts
            .lock()
            .expect("chart registry mutex poisoned")
            .show(vec![first.clone(), second], first)
            .expect("showing two charts should succeed");
        state
    }

    /// A handle on the open chart `chart_id` names; `None` asks for the active
    /// one.
    fn chart_of(state: &BridgeState, chart_id: Option<&str>) -> BridgeState {
        state.for_chart(chart_id).expect("the chart should be open")
    }

    fn history_request(symbol: &str, timeframe: &str, bars: u16) -> HistoryRequest {
        HistoryRequest {
            symbol: symbol.to_owned(),
            timeframe: timeframe.to_owned(),
            bars,
            before_ms: None,
        }
    }

    #[test]
    fn replacement_during_outbound_write_keeps_new_slots_and_expectation() {
        let state = BridgeState::default();
        *state.current_session.lock().unwrap() = Some("session-old".to_owned());
        let old_request = HistoryRequest {
            symbol: "EURUSD".to_owned(),
            timeframe: "M1".to_owned(),
            bars: 100,
            before_ms: None,
        };
        *state.pending_history.lock().unwrap() = Some(old_request.clone());
        let claimed = claim_for_session(&state, "session-old", || {
            state.pending_history.lock().unwrap().take()
        })
        .unwrap();
        assert_eq!(claimed, Some(old_request.clone()));

        // This is the interval while the old connection is suspended in its
        // socket write after claiming the request.
        {
            let _session_work = state.session_work.lock().unwrap();
            *state.current_session.lock().unwrap() = Some("session-new".to_owned());
            *state.pending_history.lock().unwrap() = Some(HistoryRequest {
                symbol: "USDJPY".to_owned(),
                timeframe: "M5".to_owned(),
                bars: 50,
                before_ms: None,
            });
        }
        let new_request = HistoryRequest {
            symbol: "GBPUSD".to_owned(),
            timeframe: "M5".to_owned(),
            bars: 50,
            before_ms: None,
        };
        *state.expected_history.lock().unwrap() =
            Some(("new-request".to_owned(), new_request.clone()));

        assert!(claim_for_session(&state, "session-old", || {
            *state.expected_history.lock().unwrap() =
                Some(("old-request".to_owned(), old_request.clone()));
        })
        .is_err());
        assert_eq!(
            state
                .pending_history
                .lock()
                .unwrap()
                .as_ref()
                .unwrap()
                .symbol,
            "USDJPY"
        );
        assert_eq!(
            state.expected_history.lock().unwrap().as_ref(),
            Some(&("new-request".to_owned(), new_request))
        );
    }

    #[tokio::test]
    async fn frames_queued_before_negotiation_respect_a_lower_byte_budget() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let _client = TcpStream::connect(listener.local_addr().unwrap())
            .await
            .unwrap();
        let (mut stream, _) = listener.accept().await.unwrap();
        let message = envelope(
            MessageType::Heartbeat,
            "synthetic-heartbeat".into(),
            Some("synthetic-session".into()),
            serde_json::json!({"padding": "x".repeat(2048)}),
        );
        let mut source = FrameSource::new();
        source
            .pending
            .push_back(serde_json::to_vec(&message).unwrap());
        source.set_max_frame_size(1024);
        assert!(read_one(&mut stream, &mut source, Duration::from_secs(1))
            .await
            .is_err());
    }

    #[test]
    fn a_frame_of_exactly_the_negotiated_byte_budget_is_decoded() {
        let frame = serde_json::to_vec(&serde_json::json!({"ok": true})).unwrap();
        let mut source = FrameSource::new();
        source.set_max_frame_size(frame.len());
        source.pending.push_back(frame);

        assert!(
            matches!(
                decode_pending_frame::<serde_json::Value>(&mut source),
                Some(Ok(_))
            ),
            "a frame of exactly the byte budget the handshake negotiated is answered, not refused"
        );
    }

    #[test]
    fn handing_back_an_awaited_window_restores_it_to_its_own_chart_only() {
        let state = state_with_two_charts();
        *state.current_session.lock().unwrap() = Some("session-1".to_owned());
        let first = chart_of(&state, None);
        let second = chart_of(&state, Some(SECOND_CHART_ID));
        let window = history_request("EURUSD", "M1", 100);
        *first.expected_history.lock().unwrap() =
            Some(("rust-history-1".to_owned(), window.clone()));
        let written = HashSet::from(["rust-history-1".to_owned()]);

        hand_back_history_requests(&state, "session-1", &written);

        assert_eq!(
            first.pending_history.lock().unwrap().as_ref(),
            Some(&window)
        );
        assert!(first.expected_history.lock().unwrap().is_none());
        assert!(second.pending_history.lock().unwrap().is_none());
    }

    #[test]
    fn a_request_awaited_by_the_second_chart_counts_as_awaited() {
        let state = state_with_two_charts();
        let second = chart_of(&state, Some(SECOND_CHART_ID));
        let window = history_request("EURUSD", "M1", 100);
        let page = history_request("EURUSD", "M1", 50);
        *second.expected_history.lock().unwrap() = Some(("rust-history-2".to_owned(), window));
        *second.expected_history_page.lock().unwrap() =
            Some(("rust-history-page-2".to_owned(), page));

        assert!(request_is_awaited(&state, "rust-history-2"));
        assert!(request_is_awaited(&state, "rust-history-page-2"));
        assert!(!request_is_awaited(&state, "rust-history-3"));
    }

    #[test]
    fn clearing_request_slots_clears_the_history_of_every_open_chart() {
        let state = state_with_two_charts();
        let first = chart_of(&state, None);
        let second = chart_of(&state, Some(SECOND_CHART_ID));
        let window = history_request("EURUSD", "M1", 100);
        *first.pending_history.lock().unwrap() = Some(window.clone());
        *first.expected_history.lock().unwrap() =
            Some(("rust-history-1".to_owned(), window.clone()));
        *second.pending_history.lock().unwrap() = Some(window.clone());
        *second.expected_history.lock().unwrap() = Some(("rust-history-2".to_owned(), window));

        clear_request_slots(&state);

        assert!(first.pending_history.lock().unwrap().is_none());
        assert!(first.expected_history.lock().unwrap().is_none());
        assert!(second.pending_history.lock().unwrap().is_none());
        assert!(second.expected_history.lock().unwrap().is_none());
    }

    #[test]
    fn clearing_request_slots_clears_the_symbol_info_of_every_open_chart() {
        let state = state_with_two_charts();
        let first = chart_of(&state, None);
        let second = chart_of(&state, Some(SECOND_CHART_ID));
        let request = SymbolInfoRequest {
            symbol: "EURUSD".to_owned(),
        };
        for chart in [&first, &second] {
            *chart.pending_symbol_info.lock().unwrap() = Some(request.clone());
            *chart.expected_symbol_info.lock().unwrap() =
                Some(("rust-symbol-info-1".to_owned(), request.clone()));
        }

        clear_request_slots(&state);

        for chart in [&first, &second] {
            assert!(chart.pending_symbol_info.lock().unwrap().is_none());
            assert!(chart.expected_symbol_info.lock().unwrap().is_none());
        }
    }
}
