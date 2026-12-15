use super::{
    claim_next_tick_request,
    history_link::history_link_bound,
    indicator_ticks::{
        claim_next_feed_tick_request, claim_next_history_tick_request, history_tick_request_awaited,
    },
    mark_order_check_sent, series_slots, ticks_slots, BridgeState, ExpectedReconciliation,
};
use crate::execution_adapter::{ExecutionAdapterError, ExecutionAdapterState};
use std::{
    collections::{HashSet, VecDeque},
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    time,
};
use trading_core::protocol::{
    decode_json, encode_json, Envelope, ErrorCode, ErrorPayload, FrameDecoder, MessageType,
    TickPriceHistoryRequest, MAX_FRAME_SIZE, PROTOCOL_VERSION,
};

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
}

impl FrameSource {
    pub(crate) fn new() -> Self {
        Self {
            decoder: FrameDecoder::new(),
            pending: VecDeque::new(),
            max_frame_size: MAX_FRAME_SIZE,
        }
    }

    pub(crate) fn set_max_frame_size(&mut self, max_frame_size: usize) {
        self.decoder.set_max_frame_size(max_frame_size);
        self.max_frame_size = max_frame_size;
    }
}

pub(crate) async fn read_one(
    stream: &mut TcpStream,
    source: &mut FrameSource,
    timeout: Duration,
) -> Result<Envelope, ()> {
    let deadline = time::sleep(timeout);
    tokio::pin!(deadline);
    let mut buffer = [0u8; 8192];
    loop {
        if let Some(frame) = source.pending.pop_front() {
            // A frame decoded alongside hello still needs to satisfy the
            // negotiated limit when the handshake lowers the byte budget.
            if frame.len() > source.max_frame_size {
                return Err(());
            }
            return decode_json(&frame).map_err(|_| ());
        }
        let read = tokio::select! { result = stream.read(&mut buffer) => result.map_err(|_| ())?, _ = &mut deadline => return Err(()) };
        if read == 0 {
            return Err(());
        }
        let frames = source.decoder.push(&buffer[..read]).map_err(|_| ())?;
        source.pending.extend(frames);
    }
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
    let _ = flush_slot(
        stream,
        state,
        session_id,
        &state.pending_history,
        &state.expected_history,
        MessageType::HistoryRequest,
        "rust-history",
    )
    .await?;

    // The window goes before the history group on purpose: a window request
    // clears the page slots at queue time, so claiming it first means a page
    // queued for the previous symbol or timeframe is never written to the wire.
    // While a history connection is bound to this session its socket writes the
    // history group, and this socket keeps only the tick requests that follow the
    // live feed; without one, this socket writes the whole group as before.
    let lane = if history_link_bound(state, session_id) {
        HistoryLane::FeedOnly
    } else {
        HistoryLane::All
    };
    let _written = flush_history_requests(stream, state, session_id, lane).await?;

    let _ = flush_slot(
        stream,
        state,
        session_id,
        &state.pending_symbol_info,
        &state.expected_symbol_info,
        MessageType::SymbolInfoRequest,
        "rust-symbol-info",
    )
    .await?;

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
    Ok(())
}

/// Which socket's share of the history requests a flush writes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum HistoryLane {
    /// No history connection is bound: this socket writes the whole history
    /// group under the single-lane rules.
    All,
    /// The EA's socket while a history connection is bound: only the tick
    /// requests that follow the live feed, which must never queue behind a
    /// history read.
    FeedOnly,
    /// The history connection's socket: every history request the EA's lane does
    /// not write.
    HistoryOnly,
}

/// Writes the history requests `lane` owns and returns the ids it wrote, so a
/// history connection can hand them back if it ends while they are still
/// awaited. The order inside the group is the one the single socket always used:
/// the older page, the series, the lane's tick request, the profile's bar page
/// and the tick profile's page.
pub(crate) async fn flush_history_requests(
    stream: &mut TcpStream,
    state: &BridgeState,
    session_id: &str,
    lane: HistoryLane,
) -> Result<Vec<String>, ()> {
    let mut written = Vec::new();
    match lane {
        HistoryLane::FeedOnly => {
            flush_tick_request(stream, state, session_id, lane, &mut written).await?;
        }
        HistoryLane::All | HistoryLane::HistoryOnly => {
            flush_history_page(stream, state, session_id, &mut written).await?;
            flush_series_pages(stream, state, session_id, &mut written).await?;
            flush_tick_request(stream, state, session_id, lane, &mut written).await?;
            flush_profile_bar_page(stream, state, session_id, &mut written).await?;
            flush_tick_profile_page(stream, state, session_id, lane, &mut written).await?;
        }
    }
    if lane == HistoryLane::HistoryOnly {
        record_history_lane_requests(state, &written);
    }
    Ok(written)
}

/// Names the ids a history connection just wrote in the shared set, so the EA's
/// lane tells the tick reads it wrote itself from the history service's.
fn record_history_lane_requests(state: &BridgeState, written: &[String]) {
    if written.is_empty() {
        return;
    }
    {
        let mut lane_requests = state
            .history_lane_requests
            .lock()
            .expect("history lane mutex poisoned");
        lane_requests.extend(written.iter().cloned());
    }
    // A lane that flushed while an id was still unnamed held back for a read that
    // is not its own: it wakes to claim what it owns now.
    state.wake_outbound();
}

/// The desktop's older-history page, one at a time, kept apart from the window
/// request so lazy loading can never displace it.
async fn flush_history_page(
    stream: &mut TcpStream,
    state: &BridgeState,
    session_id: &str,
    written: &mut Vec<String>,
) -> Result<(), ()> {
    let sent = flush_slot(
        stream,
        state,
        session_id,
        &state.pending_history_page,
        &state.expected_history_page,
        MessageType::HistoryRequest,
        "rust-history-page",
    )
    .await?;
    if let Some(request_id) = sent {
        written.push(request_id);
    }
    Ok(())
}

/// The desktop's indicator series, one page each. Ids are assigned before the
/// write so a request queued for the same key meanwhile supersedes the older one
/// instead of both awaiting the same key.
async fn flush_series_pages(
    stream: &mut TcpStream,
    state: &BridgeState,
    session_id: &str,
    written: &mut Vec<String>,
) -> Result<(), ()> {
    let waiting_series = claim_for_session(state, session_id, || {
        series_slots(state).claim_waiting(&state.next_request_id)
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

/// The lane's indicator ticks, one page each: the raw ticks, or the counted
/// trades of a footprint read once the EA negotiated `tick_footprint_counts`.
/// They never touch the tick profile's own request. Each socket serves one tick
/// history request at a time — the EA and the history service are separate MT5
/// programs — so only the oldest waiting one of the lane goes out, and only
/// while nothing the lane shares its slot with awaits an answer.
async fn flush_tick_request(
    stream: &mut TcpStream,
    state: &BridgeState,
    session_id: &str,
    lane: HistoryLane,
    written: &mut Vec<String>,
) -> Result<(), ()> {
    let now = Instant::now();
    let waiting_ticks = claim_for_session(state, session_id, || match lane {
        HistoryLane::All => claim_next_tick_request(state, &state.next_request_id, now),
        HistoryLane::FeedOnly => claim_next_feed_tick_request(state, &state.next_request_id, now),
        HistoryLane::HistoryOnly => {
            claim_next_history_tick_request(state, &state.next_request_id, now)
        }
    })?;
    let Some(ticks) = waiting_ticks else {
        return Ok(());
    };
    send(
        stream,
        MessageType::TickHistoryRequest,
        ticks.request_id.clone(),
        Some(session_id.to_owned()),
        ticks.request.wire_request(),
    )
    .await?;
    written.push(ticks.request_id);
    Ok(())
}

/// The tick profile's own bar pages. A request whose generation was superseded
/// while queued is dropped here instead of written to the wire.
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

/// The tick profile's own tick pages. The profile's page shares the lane's one
/// tick history slot with the indicator ticks route: it stays pending while that
/// slot is awaited, and a later flush writes it.
async fn flush_tick_profile_page(
    stream: &mut TcpStream,
    state: &BridgeState,
    session_id: &str,
    lane: HistoryLane,
    written: &mut Vec<String>,
) -> Result<(), ()> {
    let pending_profile = claim_for_session(state, session_id, || {
        if tick_profile_slot_busy(state, lane) {
            return None;
        }
        state
            .pending_tick_profile
            .lock()
            .expect("tick profile mutex poisoned")
            .take()
    })?;
    if pending_profile.is_none() {
        return Ok(());
    }
    let (next_page, price_counts) = claim_for_session(state, session_id, || {
        let next_page = state
            .tick_controller
            .lock()
            .expect("tick controller mutex poisoned")
            .next_page();
        let price_counts = *state
            .tick_price_counts
            .lock()
            .expect("tick capability mutex poisoned");
        (next_page, price_counts)
    })?;
    let Some((generation, request)) = next_page else {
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
        *state
            .expected_tick_profile
            .lock()
            .expect("tick profile mutex poisoned") =
            Some((generation, request_id.clone(), request));
    })?;
    written.push(request_id);
    Ok(())
}

/// Whether the lane's tick history slot is awaited, so the tick profile's own
/// page must stay queued.
fn tick_profile_slot_busy(state: &BridgeState, lane: HistoryLane) -> bool {
    match lane {
        HistoryLane::All => ticks_slots(state).is_awaited(),
        HistoryLane::HistoryOnly => history_tick_request_awaited(state),
        // The feed lane writes no tick profile page, so it never asks.
        HistoryLane::FeedOnly => false,
    }
}

/// Hands every request the history connection wrote and still awaits back to
/// waiting, so the next flush of whichever lane is then active writes it again.
/// Nothing is handed back once `session_id` is no longer live: the session reset
/// already cleared every slot.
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
    for request_id in written {
        hand_back_history_page(state, request_id);
        hand_back_profile_bar_page(state, request_id);
        hand_back_tick_profile_page(state, request_id);
        series_slots(state).release_awaited(request_id);
        ticks_slots(state).release_awaited(request_id);
    }
    state.wake_outbound();
}

/// Hands the older-history page awaited under `request_id` back into its pending
/// slot unless a newer page already waits, which is the one to write next.
fn hand_back_history_page(state: &BridgeState, request_id: &str) {
    let awaited = {
        let mut expected = state
            .expected_history_page
            .lock()
            .expect("history page mutex poisoned");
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
    let mut pending = state
        .pending_history_page
        .lock()
        .expect("history page mutex poisoned");
    if pending.is_none() {
        *pending = Some(request);
    }
}

/// Hands the profile's bar page awaited under `request_id` back into its pending
/// slot when the controller still serves the page's generation and nothing newer
/// waits; a superseded generation has nothing left to ask for.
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
/// request while the controller still serves the page's generation; the next
/// flush asks `next_page()` again for the page it maps to.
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

/// Drops the ids a history connection wrote from the shared set once the
/// connection is done with them: the requests it handed back are written again,
/// by whichever lane is active then, under fresh ids of that lane.
pub(crate) fn forget_history_lane_requests(state: &BridgeState, written: &HashSet<String>) {
    if written.is_empty() {
        return;
    }
    let mut lane_requests = state
        .history_lane_requests
        .lock()
        .expect("history lane mutex poisoned");
    for request_id in written {
        lane_requests.remove(request_id);
    }
}

/// Drops from `written` and from the shared set the ids no slot awaits any more
/// — answered, superseded or expired — so both stay bounded by the requests a
/// history connection still has in flight.
pub(crate) fn prune_written_history_ids(state: &BridgeState, written: &mut HashSet<String>) {
    written.retain(|request_id| request_is_awaited(state, request_id));
    // The shared set is read and released before any slot is queried, so no lock
    // is held while another is taken.
    let recorded: Vec<String> = {
        let lane_requests = state
            .history_lane_requests
            .lock()
            .expect("history lane mutex poisoned");
        lane_requests.iter().cloned().collect()
    };
    let stale: Vec<String> = recorded
        .into_iter()
        .filter(|request_id| !request_is_awaited(state, request_id))
        .collect();
    if stale.is_empty() {
        return;
    }
    let mut lane_requests = state
        .history_lane_requests
        .lock()
        .expect("history lane mutex poisoned");
    for request_id in stale {
        lane_requests.remove(&request_id);
    }
}

/// Whether any slot of the session still awaits `request_id`.
fn request_is_awaited(state: &BridgeState, request_id: &str) -> bool {
    let page = state
        .expected_history_page
        .lock()
        .expect("history page mutex poisoned")
        .as_ref()
        .is_some_and(|(id, _)| id == request_id);
    if page {
        return true;
    }
    let profile_bars = state
        .expected_profile_bars
        .lock()
        .expect("profile bars mutex poisoned")
        .as_ref()
        .is_some_and(|(_, id, _)| id == request_id);
    if profile_bars {
        return true;
    }
    let tick_profile = state
        .expected_tick_profile
        .lock()
        .expect("tick profile mutex poisoned")
        .as_ref()
        .is_some_and(|(_, id, _)| id == request_id);
    tick_profile || series_slots(state).awaits(request_id) || ticks_slots(state).awaits(request_id)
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

#[cfg(test)]
mod frame_tests {
    use super::*;
    use trading_core::protocol::HistoryRequest;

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
}
