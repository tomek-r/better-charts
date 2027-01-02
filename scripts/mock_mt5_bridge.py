#!/usr/bin/env python3
"""End-to-end client mock that drives the Rust bridge server as an EA."""

from decimal import Decimal, InvalidOperation
import contextlib
import copy
import json
import os
from pathlib import Path
import socket
import struct
import sys
import time

from bridge_framing import FrameReader, envelope

BRIDGE_CONFIG = json.loads((Path(__file__).resolve().parent.parent / "config/bridge.json").read_text())
MQ5_VERSIONS = json.loads((Path(__file__).resolve().parent.parent / "config/mq5-versions.json").read_text())
TIMEFRAMES = json.loads((Path(__file__).resolve().parent.parent / "config/timeframes.json").read_text())
SUPPORTED_TIMEFRAMES = [entry["code"] for entry in TIMEFRAMES["timeframes"]]

LEGACY_TRANSFER_LIMITS = {"max_frame_bytes": 1024 * 1024, "max_ticks_per_page": 5000}
TRANSFER_LIMITS = {"max_frame_bytes": 8 * 1024 * 1024, "max_ticks_per_page": 262144}
MAX_FRAME = TRANSFER_LIMITS["max_frame_bytes"]
# The bridge server this mock drives, named in the frame reader's hang-up error.
RUST_SERVER_PEER = "Rust server"
TIMEOUT_SECONDS = 20.0
HEARTBEAT_SECONDS = 2.0
RECONCILE_STATE = {"seen": False, "request": None, "outcome": None}
RECONCILE_COUNTER = {"snapshot": 0}
# How far past the broker clock a history window reaches (the EA's lookahead,
# crates/trading-core/src/protocol/account.rs HISTORY_WINDOW_LOOKAHEAD_MS).
HISTORY_WINDOW_LOOKAHEAD_MS = 60_000
# The mock's canned market data (candles, quotes, positions, orders) is stamped
# relative to this instant: the start of the minute one hour before startup.
MOCK_DATA_START_MS = int(time.time() * 1000) // 60_000 * 60_000 - 3_600_000


def env_int(name: str, default: int) -> int:
    value = os.environ.get(name)
    return int(value) if value else default


def send_frame(conn: socket.socket, message: dict, max_frame: int = MAX_FRAME) -> None:
    payload = json.dumps(message, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    assert 0 < len(payload) <= max_frame, "mock frame exceeds protocol limit"
    conn.sendall(struct.pack(">I", len(payload)) + payload)


# The mock's synthetic tape: one tick record every TICK_INTERVAL_MS inside a range,
# shared by the raw tick pages and the live stream frames so both certify the same
# ticks. The step puts the first tick at or after the range start.
TICK_INTERVAL_MS = 10
MOCK_TICK_SIZE = "0.1"
# The minute of ticks the smoke run streams before its quote, so the host can answer a
# live read from the stream instead of asking the EA for it.
TICK_STREAM_SMOKE_LOOKBACK_MS = 60_000


def synthetic_tick(time_ms: int) -> dict:
    """The mock's tick record at `time_ms`: the same quote on every stream."""
    return {"time_ms": time_ms, "bid": "100.0", "ask": "100.1", "last": "0.0", "volume": 0, "volume_real": "0.00000000", "flags": 6}


def synthetic_tick_times(from_ms: int, to_ms: int) -> list[int]:
    """The instants of the mock's ticks inside [from_ms, to_ms), oldest first."""
    first = ((from_ms + TICK_INTERVAL_MS - 1) // TICK_INTERVAL_MS) * TICK_INTERVAL_MS
    return list(range(first, to_ms, TICK_INTERVAL_MS))


def bounded_synthetic_ticks(message: dict, times: list[int], limits: dict) -> tuple[list[dict], int | None]:
    """The leading synthetic ticks of `times` that fit one frame bounded by `limits`,
    the envelope's own bytes counted: at most `max_ticks_per_page` ticks, and the first
    tick past the frame's byte budget ends the run. Returns the ticks and the instant of
    the first tick that did not fit, None when every tick fitted."""
    used = len(json.dumps(message, separators=(",", ":"), ensure_ascii=False).encode())
    ticks = []
    for time_ms in times:
        if len(ticks) >= limits["max_ticks_per_page"]:
            return ticks, time_ms
        tick = synthetic_tick(time_ms)
        size = len(json.dumps(tick, separators=(",", ":")).encode()) + (1 if ticks else 0)
        if used + size > limits["max_frame_bytes"]:
            return ticks, time_ms
        ticks.append(tick)
        used += size
    return ticks, None


def synthetic_tick_history(request: dict, session_id: str, limits: dict) -> dict:
    """Generate an oldest prefix, bounded by both count and serialized bytes."""
    maximum = request["max_ticks"]
    assert 1 <= maximum <= limits["max_ticks_per_page"]
    start, end = request["from_ms"], request["to_ms"]
    assert 0 <= start < end
    payload = {
        "request_id": request["_request_id"], "symbol": request["symbol"],
        "from_ms": start, "to_ms": end, "tick_size": MOCK_TICK_SIZE, "complete": False,
        "synchronized": True, "ticks": [],
    }
    message = envelope("tick_history_snapshot", "ea-ticks", session_id, payload)
    times = synthetic_tick_times(start, end)
    payload["ticks"], _ = bounded_synthetic_ticks(message, times, {**limits, "max_ticks_per_page": maximum})
    assert payload["ticks"] or not times, "tick record exceeds negotiated frame budget"
    payload["complete"] = len(payload["ticks"]) == len(times)
    return message


def tick_stream_frame(session_id: str, symbol: str, from_ms: int, to_ms: int, limits: dict) -> dict:
    """One `tick_stream` frame certifying every mock tick of `symbol` in [from_ms, to_ms),
    chained onto the frame before it by its `from_ms`. A read bounded by `limits` ends the
    frame at the first instant it could not carry, so the next frame starts where this one
    stopped and the two together certify the whole range."""
    assert 0 <= from_ms < to_ms, (from_ms, to_ms)
    payload = {"symbol": symbol, "from_ms": from_ms, "to_ms": to_ms, "tick_size": MOCK_TICK_SIZE, "ticks": []}
    message = envelope("tick_stream", "ea-tick-stream", session_id, payload)
    payload["ticks"], truncated_at = bounded_synthetic_ticks(message, synthetic_tick_times(from_ms, to_ms), limits)
    if truncated_at is not None:
        payload["to_ms"] = truncated_at
    assert payload["from_ms"] < payload["to_ms"], "a frame with no room for one tick is not a stream frame"
    return message


def handle_tick_history(reader: FrameReader, conn: socket.socket, session_id: str | None, message: dict) -> bool:
    if message.get("type") != "tick_history_request":
        return False
    assert session_id is not None and message.get("session_id") == session_id
    request = {**message["payload"], "_request_id": message["id"]}
    response = synthetic_tick_history(request, session_id, reader.transfer_limits)
    if request.get("footprint_counts", False):
        response = tick_footprint_snapshot(response, request)
    elif request.get("price_counts", False):
        response = tick_price_summary(response)
    send_frame(conn, response, reader.transfer_limits["max_frame_bytes"])
    return True


def tick_price_summary(message: dict) -> dict:
    """Exact summary of the accepted prefix of this synthetic raw page."""
    raw = message["payload"]
    ticks = raw["ticks"]
    through = raw["to_ms"] if raw["complete"] else (ticks[-1]["time_ms"] if ticks else raw["from_ms"])
    accepted = [tick for tick in ticks if tick["time_ms"] < through]
    if not accepted and not raw["complete"]:
        through = raw["from_ms"]
    count = len(accepted)
    payload = {key: value for key, value in raw.items() if key not in ("ticks", "synchronized")}
    payload.update({"through_ms": through, "loaded_ticks": count, "rejected_ticks": 0,
        "min_quote": "100.0" if count else None, "max_quote": "100.1" if count else None,
        "prices": [{"price": "100.0", "total": count, "bid": count, "ask": 0, "bid_seen": True},
                   {"price": "100.1", "total": 0, "bid": 0, "ask": count, "bid_seen": False}] if count else []})
    return {**message, "type": "tick_price_history_snapshot", "payload": payload}


# MT5 MqlTick flags the footprint rules read: LAST marks the record that moved the
# last price, BID a bid change (ASK alone never counts a trade), BUY/SELL the side
# of a counted trade.
TICK_FLAG_BID = 2
TICK_FLAG_LAST = 8
TICK_FLAG_BUY = 32
TICK_FLAG_SELL = 64
PRICE_BASIS_BID = "bid"
PRICE_BASIS_LAST = "last"
FOOTPRINT_TICK_SIZE = "0.1"
DECIMAL_ZERO = Decimal(0)
FOOTPRINT_CASES_PATH = Path(__file__).resolve().parent / "fixtures/footprint_counts_cases.json"


def decimal_price(value) -> Decimal | None:
    """The exact decimal a wire value spells, or None when it is absent or unreadable."""
    if value is None:
        return None
    try:
        parsed = Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError):
        return None
    return parsed if parsed.is_finite() else None


def decimal_text(value: Decimal) -> str:
    """The shortest plain spelling of an exact decimal ("100.00" -> "100"), so a
    tidied answer and a hand-written fixture expectation compare as text."""
    text = format(value, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def tick_flags(tick: dict) -> int:
    flags = tick.get("flags")
    return flags if isinstance(flags, int) else 0


def valid_carry(carry: dict | None) -> dict | None:
    """The request's carry in plain spelling, or None when the page starts fresh;
    a malformed or non-positive carry price rejects the request."""
    if carry is None:
        return None
    price = decimal_price(carry.get("price"))
    assert price is not None and price > 0, f"malformed carry: {carry}"
    return {"price": decimal_text(price), "side": carry["side"]}


def positive_quote(tick: dict, field: str) -> Decimal:
    """One of the tick's prices; an absent, unreadable or non-positive price reads as zero."""
    price = decimal_price(tick.get(field))
    return price if price is not None and price > 0 else DECIMAL_ZERO


def tick_quotes(tick: dict) -> tuple[Decimal, Decimal, Decimal]:
    return positive_quote(tick, "last"), positive_quote(tick, "bid"), positive_quote(tick, "ask")


def request_price_basis(request: dict) -> str:
    """The price basis a request names; absent or unknown reads as the bid, as an
    EA older than the field does."""
    return PRICE_BASIS_LAST if request.get("price_basis") == PRICE_BASIS_LAST else PRICE_BASIS_BID


def reports_last_trade(tick: dict) -> bool:
    """Whether the record reports a last trade: MT5 flags the record that moved the
    last price, a trade record carries the volume it moved, and a trade feed often
    flags the side it took."""
    flags = tick_flags(tick)
    volume = decimal_price(tick.get("volume"))
    return bool(flags & TICK_FLAG_LAST) or (volume is not None and volume != 0) or bool(flags & (TICK_FLAG_BUY | TICK_FLAG_SELL))


def traded_price(tick: dict, price_basis: str) -> Decimal | None:
    """Where a counted trade trades: the last price of a last-built symbol's bars,
    and the bid of a bid-built one, which stands in the last when the feed quotes
    no bid; None when the tick carries no such positive price and so no trade."""
    last, bid, _ask = tick_quotes(tick)
    price = last if price_basis == PRICE_BASIS_LAST else (bid if bid > 0 else last)
    return price if price > 0 else None


def tick_rule_side(price: Decimal, carry: dict | None) -> str:
    """The tick rule against the carry: up is a buy, down a sell, the carry's own
    price keeps its side, and a page with no carry buys."""
    if carry is None:
        return "buy"
    # `valid_carry` normalized every carry to a plain price and a side.
    carry_price = Decimal(carry["price"])
    if price != carry_price:
        return "buy" if price > carry_price else "sell"
    return carry["side"]


def half_point(price: Decimal) -> Decimal:
    """Half of the last digit `price` is quoted in: how far a last rounded to that
    digit may sit off its mid."""
    return Decimal(1).scaleb(price.as_tuple().exponent) / 2


def trade_side(tick: dict, price: Decimal, carry: dict | None) -> str:
    """The side of a counted trade: its own flag, else the quote rule, else the tick rule.

    The quote rule keeps a half point of tolerance around the mid, because a feed
    may report a last that is only its mid rounded to the price's digits."""
    flags = tick_flags(tick)
    buys, sells = flags & TICK_FLAG_BUY, flags & TICK_FLAG_SELL
    if buys and not sells:
        return "buy"
    if sells and not buys:
        return "sell"
    last, bid, ask = tick_quotes(tick)
    if last > 0 and bid > 0 and ask > 0:
        mid = (bid + ask) / 2
        tolerance = half_point(last)
        if last - mid > tolerance:
            return "buy"
        if mid - last > tolerance:
            return "sell"
    return tick_rule_side(price, carry)


def trade_weight(tick: dict, real_volume: bool, price_basis: str) -> Decimal:
    """The weight of a counted trade, or zero when the tick is no trade of the basis.

    Only a record that reports a last trade moves a last-built symbol's price.
    Real volume weighs the volume the tick reports — `volume_real` when it is
    above zero, else `volume`, as the host reads a raw tick. Without it the tick
    volume counts one per trade, and MT5's tick volume counts bid changes.
    """
    if price_basis == PRICE_BASIS_LAST and not reports_last_trade(tick):
        return DECIMAL_ZERO
    if real_volume:
        for field in ("volume_real", "volume"):
            weight = decimal_price(tick.get(field))
            if weight is not None and weight > 0:
                return weight
        return DECIMAL_ZERO
    if price_basis == PRICE_BASIS_LAST:
        # Every record left here reports a last trade, so it counts as one trade.
        return Decimal(1)
    volume = decimal_price(tick.get("volume"))
    counts_as_trade = (volume is not None and volume > 0) or bool(tick_flags(tick) & TICK_FLAG_BID)
    return Decimal(1) if counts_as_trade else DECIMAL_ZERO


def footprint_bar_opens(request: dict) -> list[int]:
    """The opens a multi-bar request splits at: the bar the range starts in
    (`first_open_ms`, or `from_ms` when the range starts at a bar open) and
    every later open it names. Empty for a single-bar request."""
    later = request.get("bar_opens") or []
    if not later:
        return []
    first = request.get("first_open_ms")
    return [request.get("from_ms", 0) if first is None else first, *later]


def footprint_bar_ticks(request: dict, ticks: list[dict]) -> list[tuple[int, list[dict]]]:
    """The ticks grouped by the bar they fall in: each named open starts a bar,
    and the ticks before the first listed open belong to the bar the range
    starts in."""
    opens = footprint_bar_opens(request)
    if not opens:
        return [(request.get("from_ms", 0), ticks)]
    groups = [[open_ms, []] for open_ms in opens]
    index = 0
    for tick in ticks:
        while index + 1 < len(opens) and tick["time_ms"] >= opens[index + 1]:
            index += 1
        groups[index][1].append(tick)
    return [(open_ms, bar_ticks) for open_ms, bar_ticks in groups]


def footprint_bar_counts(ticks: list[dict], carry: dict | None, real_volume: bool, price_basis: str) -> dict:
    """One bar's counted trades: its trade count, the carry it leaves and the
    buy/sell volume every traded price took."""
    trade_ticks = 0
    levels: dict[Decimal, dict] = {}
    for tick in ticks:
        weight = trade_weight(tick, real_volume, price_basis)
        price = traded_price(tick, price_basis)
        if weight <= 0 or price is None:
            continue
        side = trade_side(tick, price, carry)
        trade_ticks += 1
        traded = levels.setdefault(price, {"buy": DECIMAL_ZERO, "sell": DECIMAL_ZERO})
        traded[side] += weight
        carry = {"price": decimal_text(price), "side": side}
    return {
        "trade_ticks": trade_ticks,
        "carry": carry,
        "levels": [{"price": decimal_text(price), "buy": decimal_text(traded["buy"]), "sell": decimal_text(traded["sell"])}
                   for price, traded in sorted(levels.items())],
    }


def footprint_counts(request: dict, ticks: list[dict]) -> dict:
    """The counted trades of one page: the trade count, the carry the answer
    returns and the buy/sell volume every traded price took.

    A multi-bar request resets the tick rule at every named open, counts each
    bar separately and omits a bar that counted no trade; a single-bar request
    keeps today's level-only answer."""
    real_volume = bool(request.get("real_volume", False))
    price_basis = request_price_basis(request)
    base_carry = valid_carry(request.get("carry"))
    groups = footprint_bar_ticks(request, ticks)
    if len(groups) == 1:
        return {**footprint_bar_counts(groups[0][1], base_carry, real_volume, price_basis), "bars": []}
    page_carry = base_carry
    trade_ticks = 0
    bars = []
    for index, (open_ms, bar_ticks) in enumerate(groups):
        counts = footprint_bar_counts(bar_ticks, base_carry if index == 0 else None, real_volume, price_basis)
        trade_ticks += counts["trade_ticks"]
        if counts["trade_ticks"] > 0:
            bars.append({"open_ms": open_ms, "trade_ticks": counts["trade_ticks"], "levels": counts["levels"]})
            page_carry = counts["carry"]
    return {"trade_ticks": trade_ticks, "carry": page_carry, "levels": [], "bars": bars}


def footprint_page_prefix(raw: dict) -> tuple[list, int]:
    """The ticks a footprint page counts and its exclusive end: a truncated page
    drops its final millisecond, which the next request reads again."""
    if raw["complete"]:
        return raw["ticks"], raw["to_ms"]
    if not raw["ticks"]:
        return [], raw["from_ms"]
    last_ms = raw["ticks"][-1]["time_ms"]
    return [tick for tick in raw["ticks"] if tick["time_ms"] < last_ms], last_ms


def tick_footprint_snapshot(raw_message: dict, request: dict) -> dict:
    """The footprint answer over one synthetic raw page's ticks: complete when the
    page held its range, else cut before its final millisecond. `carry` is the
    footprint's own piece of state, not the request's echo."""
    raw = raw_message["payload"]
    ticks, through_ms = footprint_page_prefix(raw)
    counts = footprint_counts(request, ticks)
    payload = {
        "request_id": raw["request_id"], "symbol": raw["symbol"],
        "from_ms": raw["from_ms"], "to_ms": raw["to_ms"], "tick_size": FOOTPRINT_TICK_SIZE,
        "complete": raw["complete"], "through_ms": through_ms, "loaded_ticks": len(ticks),
        "trade_ticks": counts["trade_ticks"], "carry": counts["carry"], "levels": counts["levels"],
    }
    if request.get("bar_opens"):
        payload["bars"] = counts["bars"]
    return envelope("tick_footprint_history_snapshot", "ea-footprint", raw_message.get("session_id"), payload)


# Oldest bar time the mock's synthetic history reaches. A page that cannot be
# filled reports complete=False, which is how a client learns it reached the end.
HISTORY_FLOOR_MS = MOCK_DATA_START_MS - 7_200_000
HISTORY_INTERVAL_MS = 60_000
# Mirrors the EA: older pages are served for any supported timeframe of any
# symbol (the mock advertises `other_symbol_series`); this is the symbol the
# host last asked the EA to chart.
ACTIVE_FEED = {"symbol": "TEST.INIT"}
# The symbols the host's latest chart feed request follows, in request order.
FOLLOWED_SYMBOLS = [ACTIVE_FEED["symbol"]]
# A chart feed request an EA-side wait read before the mock expected one.
PENDING_CHART_FEED = {"payload": None}
# The live-feed list the host sends when the EA negotiates `chart_feeds`.
MIN_CHART_FEEDS = 1
MAX_CHART_FEEDS = 8
# Chart feed requests an EA-side wait may read: the single feed and the full list.
CHART_FEED_REQUEST_TYPES = ("chart_feed_request", "chart_feeds_request")
# The EA waits at most this long for a series that is still synchronizing
# (BRIDGE_HISTORY_PAGE_DEADLINE_MS), then answers a correlated INTERNAL_ERROR.
PAGE_SYNC_DEADLINE_SECONDS = 10.0
PAGE_SYNC_TIMEOUT_MESSAGE = "history page synchronization timed out"


def synthetic_history_page(request: dict, session_id: str, max_frame: int) -> dict:
    """One page of candles strictly older than the client's `before_ms` anchor.
    The mock advertises `other_symbol_series`, so another symbol's page is
    served exactly like the chart's own."""
    before_ms = request.get("before_ms")
    assert isinstance(before_ms, int) and before_ms > 0, request
    bars = request.get("bars")
    assert isinstance(bars, int) and 1 <= bars <= 1000, request
    candles = []
    time_ms = before_ms - HISTORY_INTERVAL_MS
    while len(candles) < bars and time_ms >= HISTORY_FLOOR_MS:
        candles.append({"time_ms": time_ms, "open": "99.0", "high": "100.0", "low": "98.0", "close": "99.5",
                        "tick_volume": 5, "spread": 2, "real_volume": 0})
        time_ms -= HISTORY_INTERVAL_MS
    candles.reverse()
    message = envelope("history_snapshot", "ea-history-page", session_id, {
        "request_id": request["_request_id"], "symbol": request["symbol"], "timeframe": request["timeframe"],
        "complete": len(candles) == bars, "before_ms": before_ms, "candles": candles,
    })
    assert len(json.dumps(message, separators=(",", ":")).encode()) <= max_frame
    return message


def history_page_reply(request: dict, session_id: str, max_frame: int, sync_delay_seconds: float) -> tuple[float, dict]:
    """Returns (seconds to wait, frame). The request's optional wait_ms bounds the
    wait, defaulting to the full page deadline; a series that synchronizes within
    the wait is answered after that delay, and a slower one gets an error whose
    envelope id is the page's own request id (an uncorrelated error would tear the
    Rust session down) after the wait."""
    wait_ms = request.get("wait_ms")
    wait_seconds = PAGE_SYNC_DEADLINE_SECONDS if wait_ms is None else wait_ms / 1000.0
    if sync_delay_seconds > wait_seconds:
        error = envelope("error", request["_request_id"], session_id,
                         {"code": "INTERNAL_ERROR", "message": PAGE_SYNC_TIMEOUT_MESSAGE, "retryable": False})
        return wait_seconds, error
    return sync_delay_seconds, synthetic_history_page(request, session_id, max_frame)


# The EA sends the initial (window) history only once MT5 reports the series
# synchronized, and ends a series that never does with a correlated error after
# the shared deadline (config/bridge.json, BRIDGE_INITIAL_HISTORY_SYNC_TIMEOUT_MS).
INITIAL_SYNC_DEADLINE_SECONDS = BRIDGE_CONFIG["initialHistorySyncTimeoutMs"] / 1000.0
INITIAL_SYNC_TIMEOUT_MESSAGE = "history synchronization timed out"


def initial_history_reply(request_id: str, symbol: str, timeframe: str, candles: list, complete: bool,
                          session_id: str, sync_delay_seconds: float) -> tuple[float, dict]:
    """Returns (seconds to wait, frame). Depth is not synchronization: a series
    that synchronizes in time is answered with whatever it holds (`complete`
    false for a short history, never an error); one that does not gets an
    error whose envelope id is the request id and no candles."""
    if sync_delay_seconds >= INITIAL_SYNC_DEADLINE_SECONDS:
        error = envelope("error", request_id, session_id,
                         {"code": "INTERNAL_ERROR", "message": INITIAL_SYNC_TIMEOUT_MESSAGE, "retryable": False})
        return INITIAL_SYNC_DEADLINE_SECONDS, error
    snapshot = envelope("history_snapshot", "ea-history-init", session_id, {
        "request_id": request_id, "symbol": symbol, "timeframe": timeframe, "complete": complete, "candles": candles,
    })
    return sync_delay_seconds, snapshot


INITIAL_PAGE_TIMEOUT_MESSAGE = "initial history synchronization timed out"


def replies_to_pages_requested_while_initial_history_waits(
        initial_request_id: str, symbol: str, timeframe: str, candles: list, page_requests: list,
        session_id: str, sync_delay_seconds: float, max_frame: int) -> list[dict]:
    """The frames the EA sends, in order, when older-history pages for the
    waiting symbol arrive before its initial history is delivered. The EA does
    not answer them with an empty page (a false "no older candles"): they wait
    for the initial history, then are served normally; when the initial history
    times out they end with their own correlated error right after it."""
    _, initial = initial_history_reply(initial_request_id, symbol, timeframe, candles, True, session_id,
                                       sync_delay_seconds)
    if initial["type"] == "error":
        failed_pages = [envelope("error", page["_request_id"], session_id,
                                 {"code": "INTERNAL_ERROR", "message": INITIAL_PAGE_TIMEOUT_MESSAGE, "retryable": False})
                        for page in page_requests]
        return [initial, *failed_pages]
    return [initial, *(synthetic_history_page(page, session_id, max_frame) for page in page_requests)]


def send_initial_history(conn: socket.socket, request_id: str, symbol: str, timeframe: str, candles: list,
                         session_id: str) -> None:
    """Manual option for the not-yet-synchronized case; it blocks this
    single-threaded mock, so keep it below the bridge idle timeout."""
    sync_delay = float(os.environ.get("MT5_MOCK_INITIAL_SYNC_DELAY_MS", "0")) / 1000.0
    wait_seconds, frame = initial_history_reply(request_id, symbol, timeframe, candles, True, session_id, sync_delay)
    time.sleep(wait_seconds)
    send_frame(conn, frame)


def self_test_initial_history() -> int:
    candles = [{"time_ms": 1, "open": "1", "high": "1", "low": "1", "close": "1", "tick_volume": 1, "spread": 0, "real_volume": 0}]
    wait, frame = initial_history_reply("rust-history-1", "TEST.INIT", "M1", candles, True, "synthetic-session", 0.25)
    assert wait == 0.25 and frame["type"] == "history_snapshot" and frame["payload"]["candles"] == candles
    # Synchronized but shallower than requested: sent at once, incomplete, no error.
    wait, frame = initial_history_reply("rust-history-1", "TEST.INIT", "M1", candles, False, "synthetic-session", 0.0)
    assert wait == 0.0 and frame["type"] == "history_snapshot" and frame["payload"]["complete"] is False
    # Never synchronized: a correlated error and no data.
    wait, frame = initial_history_reply("rust-history-1", "TEST.INIT", "M1", candles, True, "synthetic-session",
                                        INITIAL_SYNC_DEADLINE_SECONDS + 1)
    assert wait == INITIAL_SYNC_DEADLINE_SECONDS and frame["type"] == "error" and frame["id"] == "rust-history-1"
    assert frame["payload"] == {"code": "INTERNAL_ERROR", "message": INITIAL_SYNC_TIMEOUT_MESSAGE, "retryable": False}
    # Pages requested while it waits are not answered empty: served after it, or failed with it.
    pages = [{"symbol": "TEST.INIT", "timeframe": "M1", "bars": 100, "before_ms": MOCK_DATA_START_MS,
              "_request_id": f"rust-profile-bars-{number}"} for number in (1, 2)]
    served = replies_to_pages_requested_while_initial_history_waits(
        "rust-history-1", "TEST.INIT", "M1", candles, pages, "synthetic-session", 0.25, TRANSFER_LIMITS["max_frame_bytes"])
    assert [frame["type"] for frame in served] == ["history_snapshot"] * 3
    assert served[0]["payload"]["request_id"] == "rust-history-1"
    assert [frame["payload"]["request_id"] for frame in served[1:]] == ["rust-profile-bars-1", "rust-profile-bars-2"]
    assert all(frame["payload"]["candles"] for frame in served[1:]), "a page is never answered empty while waiting"
    failed = replies_to_pages_requested_while_initial_history_waits(
        "rust-history-1", "TEST.INIT", "M1", candles, pages, "synthetic-session", INITIAL_SYNC_DEADLINE_SECONDS + 1,
        TRANSFER_LIMITS["max_frame_bytes"])
    assert [frame["type"] for frame in failed] == ["error"] * 3
    assert [frame["id"] for frame in failed] == ["rust-history-1", "rust-profile-bars-1", "rust-profile-bars-2"]
    assert all(frame["payload"]["message"] == INITIAL_PAGE_TIMEOUT_MESSAGE for frame in failed[1:])
    print("mock initial-history self-test passed: wait for sync, short synchronized history, correlated timeout error, pages held while it waits")
    return 0


def handle_history_page(reader: FrameReader, conn: socket.socket, session_id: str | None, message: dict) -> bool:
    """Answers an older-history page. A page is identified by its anchor rather
    than by its message type, so this is tested before the window branch. The
    desktop's tick-profile bar estimate and approximate-profile pages are the
    same wire request (their ids start with `rust-profile-bars-`), so this
    handler answers them too."""
    if message.get("type") != "history_request":
        return False
    payload = message.get("payload")
    if not isinstance(payload, dict) or not isinstance(payload.get("before_ms"), int):
        return False
    assert session_id is not None and message.get("session_id") == session_id
    request = {**payload, "_request_id": message.get("id")}
    # Manual option for the not-yet-synchronized case; it blocks this
    # single-threaded mock, so keep it below the bridge idle timeout.
    sync_delay = float(os.environ.get("MT5_MOCK_PAGE_SYNC_DELAY_MS", "0")) / 1000.0
    wait_seconds, frame = history_page_reply(request, session_id, reader.transfer_limits["max_frame_bytes"], sync_delay)
    time.sleep(wait_seconds)
    send_frame(conn, frame, reader.transfer_limits["max_frame_bytes"])
    return True


def self_test_history_page() -> int:
    request = {"symbol": "TEST.INIT", "timeframe": "M1", "bars": 1000, "before_ms": MOCK_DATA_START_MS,
               "_request_id": "synthetic-history-page"}
    payload = synthetic_history_page(request, "synthetic-session", TRANSFER_LIMITS["max_frame_bytes"])["payload"]
    # The mock's history is shorter than a page, so the client is told it is done.
    assert payload["complete"] is False
    assert payload["before_ms"] == request["before_ms"]
    assert payload["candles"]
    times = [candle["time_ms"] for candle in payload["candles"]]
    assert times == sorted(times) and len(set(times)) == len(times)
    assert times[-1] < request["before_ms"], "a page must be strictly older than its anchor"
    assert times[0] == HISTORY_FLOOR_MS
    # The tick-profile load estimate sums these.
    assert all(candle["tick_volume"] > 0 for candle in payload["candles"])
    # A page that exactly fits the remaining history reports complete=True.
    small = synthetic_history_page({**request, "bars": len(times)}, "synthetic-session",
                                   TRANSFER_LIMITS["max_frame_bytes"])["payload"]
    assert small["complete"] is True and len(small["candles"]) == len(times)
    # Any supported timeframe of the active symbol is served, not only the chart's.
    for timeframe in SUPPORTED_TIMEFRAMES:
        other = synthetic_history_page({**request, "timeframe": timeframe}, "synthetic-session",
                                       TRANSFER_LIMITS["max_frame_bytes"])["payload"]
        assert other["timeframe"] == timeframe and other["candles"], timeframe
    # Another symbol is served like the active feed's own (the mock advertises other_symbol_series).
    for symbol in (ACTIVE_FEED["symbol"], "OTHER.INIT"):
        other = synthetic_history_page({**request, "symbol": symbol}, "synthetic-session",
                                       TRANSFER_LIMITS["max_frame_bytes"])["payload"]
        assert other["symbol"] == symbol and other["candles"] == payload["candles"], symbol
    # A series that synchronizes in time is answered after the delay.
    wait, frame = history_page_reply(request, "synthetic-session", TRANSFER_LIMITS["max_frame_bytes"], 0.25)
    assert wait == 0.25 and frame["type"] == "history_snapshot" and frame["payload"]["candles"]
    # One that does not gets an error whose envelope id is the request id.
    wait, frame = history_page_reply(request, "synthetic-session", TRANSFER_LIMITS["max_frame_bytes"],
                                     PAGE_SYNC_DEADLINE_SECONDS + 1)
    assert wait == PAGE_SYNC_DEADLINE_SECONDS and frame["type"] == "error"
    assert frame["id"] == request["_request_id"]
    assert frame["payload"] == {"code": "INTERNAL_ERROR", "message": PAGE_SYNC_TIMEOUT_MESSAGE, "retryable": False}
    # A request's wait_ms bounds the wait: zero answers the correlated error at
    # once, a delay above a nonzero wait answers after it, and a delay within it
    # still gets its page.
    zero_wait = {**request, "wait_ms": 0}
    wait, frame = history_page_reply(zero_wait, "synthetic-session", TRANSFER_LIMITS["max_frame_bytes"], 0.25)
    assert wait == 0.0 and frame["type"] == "error" and frame["id"] == request["_request_id"]
    assert frame["payload"] == {"code": "INTERNAL_ERROR", "message": PAGE_SYNC_TIMEOUT_MESSAGE, "retryable": False}
    short_wait = {**request, "wait_ms": 100}
    wait, frame = history_page_reply(short_wait, "synthetic-session", TRANSFER_LIMITS["max_frame_bytes"], 0.25)
    assert wait == 0.1 and frame["type"] == "error" and frame["id"] == request["_request_id"]
    assert frame["payload"] == {"code": "INTERNAL_ERROR", "message": PAGE_SYNC_TIMEOUT_MESSAGE, "retryable": False}
    patient = {**request, "wait_ms": 1000}
    wait, frame = history_page_reply(patient, "synthetic-session", TRANSFER_LIMITS["max_frame_bytes"], 0.25)
    assert wait == 0.25 and frame["type"] == "history_snapshot" and frame["payload"]["candles"]
    print("mock older-history page self-test passed: strictly-older pages, any timeframe and symbol, sync delay and correlated timeout error")
    return 0


def self_test_tick_history() -> int:
    for limits in (TRANSFER_LIMITS, LEGACY_TRANSFER_LIMITS, {**TRANSFER_LIMITS, "max_frame_bytes": 1024 * 1024}):
        request = {"symbol": "TEST.SYNTHETIC", "from_ms": MOCK_DATA_START_MS, "to_ms": MOCK_DATA_START_MS + 1_000_000, "max_ticks": limits["max_ticks_per_page"], "_request_id": "synthetic-page"}
        message = synthetic_tick_history(request, "synthetic-session", limits)
        payload = message["payload"]
        size = len(json.dumps(message, separators=(",", ":")).encode())
        assert size <= limits["max_frame_bytes"]
        assert 0 < len(payload["ticks"]) <= request["max_ticks"]
        assert payload["complete"] is False
        assert payload["ticks"][0]["time_ms"] == request["from_ms"]
        if limits == TRANSFER_LIMITS:
            assert size > LEGACY_TRANSFER_LIMITS["max_frame_bytes"]
            # 262,144 ticks exceed the 8 MiB frame, so the page is byte-bounded.
            assert LEGACY_TRANSFER_LIMITS["max_ticks_per_page"] < len(payload["ticks"]) <= request["max_ticks"]
        summary = tick_price_summary(message)["payload"]
        assert summary["loaded_ticks"] == len(payload["ticks"]) - 1
        assert summary["through_ms"] == payload["ticks"][-1]["time_ms"]
        assert sum(price["total"] for price in summary["prices"]) == summary["loaded_ticks"]
        assert len(json.dumps(summary).encode()) < 1024
        if limits["max_frame_bytes"] == 1024 * 1024 and request["max_ticks"] == TRANSFER_LIMITS["max_ticks_per_page"]:
            assert len(payload["ticks"]) < request["max_ticks"]
    request = {"symbol": "TEST.SYNTHETIC", "from_ms": 101, "to_ms": 111, "max_ticks": 5000, "_request_id": "boundary-page"}
    payload = synthetic_tick_history(request, "synthetic-session", LEGACY_TRANSFER_LIMITS)["payload"]
    assert payload["complete"] is True and [tick["time_ms"] for tick in payload["ticks"]] == [110]
    assert tick_price_summary(synthetic_tick_history(request, "synthetic-session", LEGACY_TRANSFER_LIMITS))["payload"]["loaded_ticks"] == 1
    print("mock tick-history self-test passed: large pages, legacy limits, byte budgets and half-open ranges")
    return 0


def self_test_tick_stream() -> int:
    """The streamed frame: ordered ticks inside its half-open range, a truncated frame
    chaining onto the next, and the tick and frame bounds of the negotiated limits."""
    session, symbol = "synthetic-session", "TEST.SYNTHETIC"
    start, end = MOCK_DATA_START_MS, MOCK_DATA_START_MS + 1_000
    limits = {**TRANSFER_LIMITS, "max_ticks_per_page": 50}
    frame = tick_stream_frame(session, symbol, start, end, limits)
    payload = expect_type(frame, "tick_stream")
    assert frame["id"] == "ea-tick-stream" and frame["session_id"] == session
    assert (payload["symbol"], payload["from_ms"], payload["tick_size"]) == (symbol, start, MOCK_TICK_SIZE)
    all_times = synthetic_tick_times(start, end)
    times = [tick["time_ms"] for tick in payload["ticks"]]
    assert times == sorted(times) and len(set(times)) == len(times), "streamed ticks are ordered"
    assert all(payload["from_ms"] <= time_ms < payload["to_ms"] for time_ms in times), "every tick is inside the frame"
    assert times == all_times[:limits["max_ticks_per_page"]], "the tick bound truncates the frame"
    # The truncated frame ends where the ticks it could not carry start, so the next
    # frame chains onto its `to_ms` and the two certify the whole range together.
    assert payload["to_ms"] == times[-1] + TICK_INTERVAL_MS
    following = expect_type(tick_stream_frame(session, symbol, payload["to_ms"], end, limits), "tick_stream")
    assert following["from_ms"] == payload["to_ms"]
    assert [tick["time_ms"] for tick in following["ticks"]] == all_times[len(times):]
    assert following["to_ms"] == end, "the rest of the range fits one frame"
    # The streamed ticks are a raw page's for the same range, tick for tick.
    raw = synthetic_tick_history({"symbol": symbol, "from_ms": start, "to_ms": end, "_request_id": "synthetic-page",
                                  "max_ticks": limits["max_ticks_per_page"]}, session, limits)["payload"]
    assert raw["ticks"] == payload["ticks"]
    # A frame bounded by its bytes ends inside the range, the frame itself within the budget.
    tight = {**limits, "max_frame_bytes": 4096}
    bounded = tick_stream_frame(session, symbol, start, end, tight)
    assert len(json.dumps(bounded, separators=(",", ":")).encode()) <= tight["max_frame_bytes"]
    bounded_payload = expect_type(bounded, "tick_stream")
    assert 0 < len(bounded_payload["ticks"]) < len(times)
    assert bounded_payload["to_ms"] == bounded_payload["ticks"][-1]["time_ms"] + TICK_INTERVAL_MS
    # A range holding none of the mock's ticks certifies an empty span.
    empty = expect_type(tick_stream_frame(session, symbol, start + 1, start + 6, limits), "tick_stream")
    assert empty["ticks"] == [] and (empty["from_ms"], empty["to_ms"]) == (start + 1, start + 6)
    print("mock tick-stream self-test passed: ordered ticks in half-open ranges, chained truncated frames, tick and frame bounds")
    return 0


def normalized_levels(levels: list[dict]) -> list[dict]:
    return [{"price": decimal_text(Decimal(str(level["price"]))),
             "buy": decimal_text(Decimal(str(level["buy"]))),
             "sell": decimal_text(Decimal(str(level["sell"])))} for level in levels]


def normalized_counts(counts: dict) -> dict:
    """A `footprint_counts` answer with its decimals in the fixture's spelling."""
    carry = counts["carry"]
    return {
        "trade_ticks": counts["trade_ticks"],
        "carry": None if carry is None else {"price": decimal_text(Decimal(str(carry["price"]))), "side": carry["side"]},
        "levels": normalized_levels(counts["levels"]),
        "bars": [{"open_ms": bar["open_ms"], "trade_ticks": bar["trade_ticks"],
                  "levels": normalized_levels(bar["levels"])} for bar in counts.get("bars", [])],
    }


def carry_of(row: list | None) -> dict | None:
    return None if row is None else {"price": row[0], "side": row[1]}


def case_request(case: dict) -> dict:
    """The request a compact case names: its price basis, volume rule and carry,
    plus the opens when it covers more than one bar."""
    request = {"real_volume": case["real_volume"], "price_basis": case.get("price_basis", PRICE_BASIS_BID),
               "carry": carry_of(case["carry"])}
    if "bar_opens" in case:
        request["bar_opens"] = case["bar_opens"]
        request["first_open_ms"] = case["first_open_ms"]
    return request


def bar_of(row: list, bar_fields: list[str], level_fields: list[str]) -> dict:
    bar = dict(zip(bar_fields, row))
    bar["levels"] = [dict(zip(level_fields, level)) for level in bar["levels"]]
    return bar


def shared_footprint_cases() -> list[dict]:
    """The shared cases, with their compact tick, level and bar rows named by the
    file's own field lists."""
    shared = json.loads(FOOTPRINT_CASES_PATH.read_text())
    tick_fields, level_fields = shared["tick_fields"], shared["level_fields"]
    bar_fields = shared.get("bar_fields", ["open_ms", "trade_ticks", "levels"])
    return [{
        "name": case["name"],
        "request": case_request(case),
        "ticks": [dict(zip(tick_fields, row)) for row in case["ticks"]],
        "expected": {
            "trade_ticks": case["trade_ticks"], "carry": carry_of(case["carry_after"]),
            "levels": [dict(zip(level_fields, row)) for row in case["levels"]],
            "bars": [bar_of(row, bar_fields, level_fields) for row in case.get("bars", [])],
        },
    } for case in shared["cases"]]


def self_test_footprint_counts() -> int:
    """The shared footprint cases and one complete snapshot envelope."""
    cases = shared_footprint_cases()
    names = [case["name"] for case in cases]
    assert cases and len(set(names)) == len(names), "the shared footprint cases are non-empty and uniquely named"
    for case in cases:
        counts = footprint_counts(case["request"], case["ticks"])
        assert normalized_counts(counts) == normalized_counts(case["expected"]), case["name"]
    request = {"symbol": "TEST.SYNTHETIC", "from_ms": MOCK_DATA_START_MS, "to_ms": MOCK_DATA_START_MS + 1000,
               "max_ticks": 100, "footprint_counts": True, "real_volume": False,
               "carry": {"price": "100.05", "side": "sell"}, "_request_id": "rust-footprint-1"}
    raw = synthetic_tick_history(request, "synthetic-session", TRANSFER_LIMITS)
    frame = tick_footprint_snapshot(raw, request)
    payload = expect_type(frame, "tick_footprint_history_snapshot")
    assert frame["id"] == "ea-footprint" and frame["session_id"] == "synthetic-session"
    assert payload["request_id"] == "rust-footprint-1" and payload["symbol"] == "TEST.SYNTHETIC"
    assert (payload["from_ms"], payload["to_ms"]) == (request["from_ms"], request["to_ms"])
    assert payload["tick_size"] == "0.1" and payload["complete"] is True
    assert payload["through_ms"] == request["to_ms"]
    assert payload["loaded_ticks"] == len(raw["payload"]["ticks"])
    # The synthetic quotes move the bid (flags 6) with no last price, so each is one bid-basis trade at its bid, and the
    # tick rule keeps the carry's sell side below the carry's price.
    assert payload["trade_ticks"] == 100
    assert payload["levels"] == [{"price": "100", "buy": "0", "sell": "100"}]
    assert payload["carry"] == {"price": "100", "side": "sell"}
    assert "bars" not in payload, "a single-bar request keeps today's shape"
    # A multi-bar request splits at its open, where the tick rule starts fresh.
    multibar = {**request, "bar_opens": [MOCK_DATA_START_MS + 500], "first_open_ms": MOCK_DATA_START_MS}
    multi = expect_type(tick_footprint_snapshot(synthetic_tick_history(multibar, "synthetic-session", TRANSFER_LIMITS),
                                               multibar), "tick_footprint_history_snapshot")
    assert multi["levels"] == [] and multi["trade_ticks"] == 100
    assert multi["bars"] == [
        {"open_ms": MOCK_DATA_START_MS, "trade_ticks": 50,
         "levels": [{"price": "100", "buy": "0", "sell": "50"}]},
        {"open_ms": MOCK_DATA_START_MS + 500, "trade_ticks": 50,
         "levels": [{"price": "100", "buy": "50", "sell": "0"}]},
    ]
    assert multi["carry"] == {"price": "100", "side": "buy"}
    # A malformed carry price rejects the request instead of guessing a side.
    rejected = False
    try:
        footprint_counts({"real_volume": False, "carry": {"price": "abc", "side": "buy"}}, [])
    except AssertionError:
        rejected = True
    assert rejected, "a malformed carry price rejects the request"
    print(f"mock footprint-counts self-test passed: {len(cases)} shared cases, complete snapshot envelope, carry of a page without trades")
    return 0


def self_test_partial_close() -> int:
    def close(volume, positions=None):
        positions = copy.deepcopy(MOCK_POSITIONS) if positions is None else positions
        request = {"command_id": "c1", "position_id": "9001", "volume": volume}
        return apply_close_request(positions, request), positions

    update, positions = close("0.04")
    assert update["status"] == "filled" and update["filled_volume"] == "0.04"
    assert positions[0]["volume"] == "0.06", "a partial close reduces the position"
    update, positions = close(None)
    assert update["filled_volume"] == "0.10" and positions == [], "null volume closes fully"
    update, positions = close("0.10")
    assert positions == [] and update["filled_volume"] == "0.10", "the whole volume is a full close"
    for bad, reason in (("0.11", "exceeds"), ("0.005", "below the symbol minimum"), ("0.055", "multiple"),
                        ("0.095", "multiple"), ("0", "positive"), ("abc", "positive")):
        error, positions = close(bad)
        assert error["code"] == "INVALID_REQUEST" and reason in error["message"], (bad, error)
        assert positions[0]["volume"] == "0.10", "a rejected close leaves the position untouched"
    small = [{**MOCK_POSITIONS[0], "volume": "0.02", "volume_min": "0.02", "volume_step": "0.01"}]
    error, _ = close("0.01", small)
    assert "below the symbol minimum" in error["message"]
    error, _ = close("0.02", [{**small[0], "volume": "0.03"}])
    assert "remaining volume" in error["message"], "a remainder under the minimum is refused"
    error = apply_close_request(copy.deepcopy(MOCK_POSITIONS), {"command_id": "c2", "position_id": "1", "volume": None})
    assert error["code"] == "INVALID_REQUEST"
    print("mock partial-close self-test passed: reduce, full, null volume and invalid volumes")
    return 0


def expect_type(message: dict, expected: str) -> dict:
    assert message.get("v") == 1, f"expected protocol v1, got {message.get('v')!r}"
    assert message.get("type") == expected, f"expected {expected}, got {message.get('type')!r}"
    payload = message.get("payload")
    assert isinstance(payload, dict), f"{expected} payload must be an object"
    return payload


MOCK_BROKER_UTC_OFFSET_MINUTES = 180


def market_session_fragment(symbol: str = "TEST.INIT") -> dict:
    """EA market-session observation carried on every heartbeat.

    The mock is always inside an open session: Rust's submission gate compares
    `symbol` against the order symbol and requires `is_open` to be true.
    """
    return {"symbol": symbol, "is_open": True, "trade_mode": 4, "server_time_ms": MOCK_DATA_START_MS + 120_000}


def heartbeat_envelope(sequence: int, session_id: str) -> dict:
    """The heartbeat: `market_session` for the active symbol and `market_sessions`
    with one entry per followed symbol."""
    active_symbol = ACTIVE_FEED["symbol"]
    return envelope("heartbeat", f"ea-heartbeat-{sequence}", session_id, {
        "sequence": sequence, "terminal_connected": True, "account_connected": True,
        "broker_server": "mock",
        "market_session": market_session_fragment(active_symbol) if active_symbol is not None else None,
        "market_sessions": [market_session_fragment(symbol) for symbol in FOLLOWED_SYMBOLS],
        "broker_utc_offset_minutes": MOCK_BROKER_UTC_OFFSET_MINUTES,
    })


def maybe_heartbeat(conn: socket.socket, session_id: str, heartbeat_state: dict) -> None:
    now = time.monotonic()
    if now >= heartbeat_state["next"]:
        heartbeat_state["sequence"] += 1
        send_frame(conn, heartbeat_envelope(heartbeat_state["sequence"], session_id))
        heartbeat_state["next"] = now + HEARTBEAT_SECONDS


def handle_history_or_reconcile_request(reader: FrameReader, conn: socket.socket, session_id: str | None,
                                        message: dict) -> bool:
    """Answers a reconcile_request, a tick_history_request or an older-history page that a
    wait read while it was waiting for another frame; False for every other frame."""
    if handle_reconcile(reader, conn, session_id, message):
        return True
    if handle_tick_history(reader, conn, session_id, message):
        return True
    return handle_history_page(reader, conn, session_id, message)


def wait_for(reader: FrameReader, conn: socket.socket, expected_type: str | tuple[str, ...], session_id: str, deadline: float, heartbeat_state: dict) -> dict:
    expected_types = (expected_type,) if isinstance(expected_type, str) else expected_type
    while True:
        maybe_heartbeat(conn, session_id, heartbeat_state)
        try:
            message = reader.next_message(min(deadline, time.monotonic() + 0.2))
        except TimeoutError:
            continue
        message_type = message.get("type")
        if message_type == "heartbeat_ack":
            assert message.get("session_id") == session_id
            continue
        assert message.get("session_id") == session_id, message
        if handle_history_or_reconcile_request(reader, conn, session_id, message):
            continue
        if handle_close_request(conn, session_id, message):
            continue
        if message_type in expected_types:
            payload = message.get("payload", {})
            assert isinstance(payload, dict), f"{message_type} payload must be an object"
            return {**payload, "_request_id": message.get("id")}
        # Nobody waits for a chart feed request or a watchlist's answer, so a wait
        # for another frame handles them instead of failing on it.
        if handle_background_request(conn, session_id, message):
            continue
        if message_type == "error":
            raise AssertionError(f"Rust server returned protocol error: {message}")
        raise AssertionError(f"expected {expected_type}, got {message_type!r}")


def next_non_reconcile(reader: FrameReader, conn: socket.socket, session_id: str | None, deadline: float) -> dict:
    while True:
        message = reader.next_message(deadline)
        if handle_history_or_reconcile_request(reader, conn, session_id, message):
            continue
        if handle_background_request(conn, session_id, message):
            continue
        return message


def symbol_info(symbol: str, description: str) -> dict:
    return {
        "symbol": symbol, "description": description, "digits": 1,
        "tick_size": "0.1", "point_size": "0.1", "contract_size": "1",
        "tick_value_profit": "0.1", "tick_value_loss": "0.1", "tick_value_currency": "USD",
        "currency_profit": "USD", "currency_base": "USD", "exchange": None, "isin": None,
        "calc_mode": 2, "sector": None,
        "volume_min": "0.01", "volume_max": "100.00", "volume_step": "0.01", "trade_mode": 0,
        "stops_level": 0, "freeze_level": 0, "filling_mode": 1, "order_mode": 127,
        "expiration_mode": 15, "trade_execution": 2, "chart_mode": 0,
        # A weekday market: one quote session a day, Monday through Friday.
        "quote_sessions": [{"day": day, "from_s": 0, "to_s": 86400} for day in range(1, 6)],
    }


def reply_symbol_info(conn: socket.socket, session_id: str, request: dict) -> None:
    symbol = request.get("symbol")
    assert isinstance(symbol, str) and symbol
    send_frame(conn, envelope("symbol_info_result", "ea-symbol-info", session_id, {
        "request_id": request.get("_request_id"), "symbol_info": symbol_info(symbol, f"{symbol} integration test"),
    }))


def reply_risk_quote(conn: socket.socket, session_id: str, request: dict) -> None:
    send_frame(conn, envelope("risk_quote_result", "ea-risk-quote", session_id, {
        "draft_id": request["draft_id"], "symbol": request["symbol"], "side": request["side"],
        "entry": request["entry"], "stop_loss": request["stop_loss"], "take_profit": request.get("take_profit"),
        "reference_volume": "1.00", "loss_at_reference": "10.00", "reward_at_reference": "20.00",
        "margin_at_reference": "100.00", "currency": "USD", "tick_size": "0.1",
        "volume_min": "0.01", "volume_max": "100.00", "volume_step": "0.01", "quoted_at_ms": MOCK_DATA_START_MS + 122_000,
    }))


MOCK_MARGIN_RATE = Decimal("0.01")


def mock_fill_price(request: dict) -> str:
    # The price the order executes at: the resting limit price for stop_limit
    # (the stop only places a limit order there), otherwise the entry.
    return request["limit_price"] if request["order_kind"] == "stop_limit" else request["entry"]


def margin_projection_fields(request: dict) -> dict:
    # Margin scales with the fill price so a wrong price choice per order kind shows up.
    margin = (Decimal(request["volume"]) * Decimal(mock_fill_price(request)) * MOCK_MARGIN_RATE).quantize(Decimal("0.01"))
    return {"margin_at_fill": str(margin), "account_margin_used": "0.00", "account_free_margin": "10000.00", "account_equity": "10000.00"}


def self_test_margin_projection() -> int:
    base = {"volume": "2", "entry": "100.0", "limit_price": None}
    market = margin_projection_fields({**base, "order_kind": "market"})
    limit = margin_projection_fields({**base, "order_kind": "limit", "entry": "90.0"})
    stop = margin_projection_fields({**base, "order_kind": "stop", "entry": "110.0"})
    stop_limit = margin_projection_fields({**base, "order_kind": "stop_limit", "entry": "110.0", "limit_price": "105.0"})
    assert market["margin_at_fill"] == "2.00" and limit["margin_at_fill"] == "1.80"
    assert stop["margin_at_fill"] == "2.20", "stop is priced at its entry"
    assert stop_limit["margin_at_fill"] == "2.10", "stop_limit is priced at the resting limit price, not the trigger"
    assert len({market["margin_at_fill"], limit["margin_at_fill"], stop["margin_at_fill"], stop_limit["margin_at_fill"]}) == 4
    assert all(field in market for field in ("account_margin_used", "account_free_margin", "account_equity"))
    print("mock margin-projection self-test passed: fill price per order kind")
    return 0


def reply_order_check(conn: socket.socket, session_id: str, request: dict) -> None:
    # Echo the entire draft verbatim; this mock is read-only and never sends orders.
    assert request["order_kind"] in {"market", "limit", "stop", "stop_limit"}, request["order_kind"]
    time_in_force = request.get("time_in_force")
    assert time_in_force in (None, "gtc", "day", "ioc", "fok"), time_in_force
    limit_price = request.get("limit_price")
    if request["order_kind"] == "stop_limit":
        assert isinstance(limit_price, str) and limit_price, "stop_limit requires limit_price"
    # One-line positive-decimal sanity for the echoed field (echo stays read-only).
    assert limit_price is None or (isinstance(limit_price, str) and limit_price.replace(".", "", 1).isdigit() and float(limit_price) > 0), "limit_price must be a positive decimal"
    send_frame(conn, envelope("order_check_result", "ea-order-check", session_id, {
        "draft_id": request["draft_id"], "account_login": request["account_login"],
        "broker_server": request["broker_server"], "symbol": request["symbol"],
        "side": request["side"], "order_kind": request["order_kind"], "volume": request["volume"],
        "requested_entry": request["entry"], "check_price": request["entry"],
        "stop_loss": request.get("stop_loss"), "take_profit": request.get("take_profit"),
        "check_passed": True, "retcode": 0, "last_error": 0, "balance": "10000.00",
        "equity": "10000.00", "profit": "0.00", "margin": "100.00",
        "free_margin": "9900.00", "margin_level": "10000.00", "comment": "Mock preflight accepted",
        "checked_at_ms": MOCK_DATA_START_MS + 123_000,
        "time_in_force": time_in_force, "limit_price": limit_price,
        **margin_projection_fields(request),
    }))


def reply_reconcile(conn: socket.socket, session_id: str | None, request: dict, envelope_id) -> str:
    outcome = os.environ.get("MT5_MOCK_RECONCILE_OUTCOME", "snapshot").lower()
    assert outcome in {"snapshot", "incomplete", "incomplete-flat", "error"}, (
        "MT5_MOCK_RECONCILE_OUTCOME must be snapshot, incomplete, incomplete-flat or error "
        "(incomplete = complete=false with sequence_after = sequence_before + 1; "
        "incomplete-flat = complete=false with sequence_after == sequence_before, i.e. truncation/caps)"
    )
    request_id = request.get("request_id") or envelope_id
    if outcome == "error":
        send_frame(conn, envelope("reconcile_error", "ea-reconcile-error", session_id, {
            "request_id": request_id, "code": "HISTORY_SELECT_FAILED",
            "message": "mock reconciliation failure",
        }))
        return outcome
    RECONCILE_COUNTER["snapshot"] += 1
    snapshot_number = RECONCILE_COUNTER["snapshot"]
    history_from_ms = int(request.get("history_from_ms", 0))
    now_ms = int(time.time() * 1000)
    captured_at_ms = max(now_ms, history_from_ms)
    history_to_ms = captured_at_ms + HISTORY_WINDOW_LOOKAHEAD_MS
    # Setup may precede the requested window (setup-before-window acceptance rule);
    # done stays inside [history_from_ms, history_to_ms] and never before setup.
    time_setup_ms = history_from_ms - 5000
    time_done_ms = min(history_from_ms + 1000, history_to_ms)
    time_done_ms = max(time_done_ms, time_setup_ms)
    sequence_before = snapshot_number
    sequence_after = snapshot_number + 1 if outcome == "incomplete" else snapshot_number
    send_frame(conn, envelope("reconcile_snapshot", f"ea-reconcile-{snapshot_number}", session_id, {
        "request_id": request_id, "account_login": request.get("account_login"),
        "broker_server": request.get("broker_server"), "snapshot_id": f"mock-snapshot-{snapshot_number}",
        "history_from_ms": history_from_ms, "history_to_ms": history_to_ms,
        "sequence_before": sequence_before, "sequence_after": sequence_after,
        "complete": outcome == "snapshot", "captured_at_ms": captured_at_ms,
        "positions": [], "active_orders": [],
        "history_orders": [{
            "order_id": f"mock-order-{snapshot_number}", "position_id": f"mock-position-{snapshot_number}",
            "time_setup_ms": time_setup_ms, "time_done_ms": time_done_ms,
            "symbol": "TEST.INIT", "magic": "42", "order_type": "buy", "state": "filled",
            "volume_initial": "0.10", "volume_current": "0.10",
            "price_open": "100.5", "price_current": "100.5",
            "stop_loss": None, "take_profit": None, "comment": None,
        }],
        "history_deals": [{
            "deal_id": f"mock-deal-{snapshot_number}", "order_id": f"mock-order-{snapshot_number}",
            "position_id": f"mock-position-{snapshot_number}", "time_ms": time_done_ms,
            "symbol": "TEST.INIT", "magic": "42", "deal_type": "buy", "entry": "in",
            "volume": "0.10", "price": "100.5",
            "profit": "0", "commission": "-0.20", "swap": "0", "fee": "0", "comment": None,
        }],
    }))
    return outcome


def handle_reconcile(reader: FrameReader, conn: socket.socket, session_id: str | None, message: dict) -> bool:
    if message.get("type") != "reconcile_request":
        return False
    request = message.get("payload")
    assert isinstance(request, dict), "reconcile_request payload must be an object"
    outcome = reply_reconcile(conn, session_id or message.get("session_id"), request, message.get("id"))
    RECONCILE_STATE.update({"seen": True, "request": request, "outcome": outcome})
    return True


def await_reconcile_request(reader: FrameReader, conn: socket.socket, session_id: str, deadline: float,
                            heartbeat_state: dict) -> dict:
    """Answers the host's next reconcile_request on the live session and returns the
    request it named, so each round of reconcile mode earns the configured reply, while
    every other frame the wait meets (heartbeat acks, tick history, chart feed, symbol
    info) is still answered."""
    while True:
        assert time.monotonic() < deadline, "timed out waiting for reconcile_request"
        maybe_heartbeat(conn, session_id, heartbeat_state)
        try:
            message = reader.next_message(min(deadline, time.monotonic() + 0.2))
        except TimeoutError:
            continue
        if message.get("type") == "reconcile_request":
            assert message.get("session_id") == session_id, message
        if handle_reconcile(reader, conn, session_id, message):
            return RECONCILE_STATE["request"]
        if handle_tick_history(reader, conn, session_id, message):
            continue
        message_type = message.get("type")
        if message_type == "heartbeat_ack":
            continue
        assert message.get("session_id") == session_id, message
        if handle_background_request(conn, session_id, message):
            continue
        if message_type == "symbol_info_request":
            info_request = message.get("payload")
            assert isinstance(info_request, dict), "symbol_info_request payload must be an object"
            reply_symbol_info(conn, session_id, {**info_request, "_request_id": message.get("id")})
        else:
            raise AssertionError(f"unexpected {message_type!r} in reconcile mode")


# Three fixed M1 candles every mock history reply serves.
MOCK_CANDLES = [
    {"time_ms": MOCK_DATA_START_MS, "open": "100.0", "high": "101.0", "low": "99.0", "close": "100.5", "tick_volume": 10, "spread": 2, "real_volume": 0},
    {"time_ms": MOCK_DATA_START_MS + 60_000, "open": "100.5", "high": "102.0", "low": "100.0", "close": "101.5", "tick_volume": 12, "spread": 2, "real_volume": 0},
    {"time_ms": MOCK_DATA_START_MS + 120_000, "open": "101.5", "high": "103.0", "low": "101.0", "close": "102.5", "tick_volume": 14, "spread": 2, "real_volume": 0},
]


MOCK_POSITIONS = [{
    "position_id": "9001", "ticket": "9001", "symbol": "TEST.INIT", "side": "buy",
    "volume": "0.10", "price_open": "100.0", "price_current": "102.5",
    "stop_loss": "98.0", "take_profit": None, "profit": "25.00", "swap": "-0.10",
    "stop_loss_profit": "-20.00", "take_profit_profit": None,
    "time_ms": MOCK_DATA_START_MS, "magic": "42",
    "volume_min": "0.01", "volume_step": "0.01",
}]
MOCK_ORDERS = [{
    "order_id": "7001", "symbol": "US100.TEST", "order_type": "buy_limit", "state": "placed",
    "volume_initial": "0.10", "volume_current": "0.10", "price_open": "18000.0",
    "price_current": "18000.0", "stop_loss": None, "take_profit": "18100.0",
    "stop_loss_profit": None, "take_profit_profit": "100.00",
    "time_setup_ms": MOCK_DATA_START_MS + 120_000, "expiration_ms": MOCK_DATA_START_MS + 3_720_000, "magic": "42",
}]
OPEN_POSITIONS = copy.deepcopy(MOCK_POSITIONS)


def portfolio_snapshot(message_id: str, session_id: str, positions: list) -> dict:
    return envelope("portfolio_snapshot", message_id, session_id, {
        "account_login": "12345678", "captured_at_ms": MOCK_DATA_START_MS + 121_000,
        "positions": positions, "orders": MOCK_ORDERS,
    })


def partial_close_rejection(position: dict, volume: Decimal) -> str | None:
    """Mirror of the EA's PartialCloseVolumeFailure; None when the volume is closable."""
    held, minimum, step = Decimal(position["volume"]), Decimal(position["volume_min"]), Decimal(position["volume_step"])
    remainder = held - volume
    if volume > held:
        return "close volume exceeds the position volume"
    if volume < minimum:
        return "close volume is below the symbol minimum"
    if volume % step != 0:
        return "close volume is not a multiple of the volume step"
    if remainder != 0 and remainder < minimum:
        return "remaining volume would be below the symbol minimum"
    return None


def apply_close_request(positions: list, request: dict) -> dict:
    """Apply an order_close_request to `positions` in place.

    Returns an order_command_update payload, or an order_command_error payload
    (`code` key) when the request is invalid. A null volume or one equal to the
    position closes it fully; anything smaller reduces it.
    """
    command_id = request.get("command_id")
    position = next((p for p in positions if p["position_id"] == request.get("position_id")), None)
    if position is None:
        return {"command_id": command_id, "code": "INVALID_REQUEST", "message": "target position does not exist"}
    held = Decimal(position["volume"])
    volume = held
    if request.get("volume") is not None:
        try:
            volume = Decimal(request["volume"])
        except (InvalidOperation, TypeError):
            volume = Decimal(0)
        failure = "close volume must be a positive decimal" if volume <= 0 else partial_close_rejection(position, volume)
        if failure:
            return {"command_id": command_id, "code": "INVALID_REQUEST", "message": failure}
    if volume == held:
        positions.remove(position)
    else:
        position["volume"] = str(held - volume)
    return {
        "command_id": command_id, "status": "filled", "retcode": 10009, "last_error": 0,
        "broker_order_id": "mock-close-order", "deal_id": "mock-close-deal",
        "position_id": position["position_id"], "filled_volume": str(volume),
        "message": "fill confirmed by mock", "updated_at_ms": MOCK_DATA_START_MS + 130_000, "at_update": 4,
    }


def handle_close_request(conn: socket.socket, session_id: str | None, message: dict) -> bool:
    if message.get("type") != "order_close_request":
        return False
    result = apply_close_request(OPEN_POSITIONS, message["payload"])
    reply_type = "order_command_error" if "code" in result else "order_command_update"
    send_frame(conn, envelope(reply_type, "ea-close-reply", session_id, result))
    if reply_type == "order_command_update":
        send_frame(conn, portfolio_snapshot("ea-portfolio-close", session_id, OPEN_POSITIONS))
    return True


def validate_chart_feeds(payload: dict) -> None:
    """A `chart_feeds_request`: 1 to 8 feeds of a nonempty symbol and a supported
    timeframe, no feed twice, and an active_symbol that is null or a listed symbol."""
    feeds = payload.get("feeds")
    assert isinstance(feeds, list) and MIN_CHART_FEEDS <= len(feeds) <= MAX_CHART_FEEDS, payload
    seen = set()
    for feed in feeds:
        assert isinstance(feed, dict), payload
        symbol, timeframe = feed.get("symbol"), feed.get("timeframe")
        assert isinstance(symbol, str) and symbol, payload
        assert timeframe in SUPPORTED_TIMEFRAMES, payload
        assert (symbol, timeframe) not in seen, payload
        seen.add((symbol, timeframe))
    active_symbol = payload.get("active_symbol")
    assert active_symbol is None or isinstance(active_symbol, str), payload
    assert active_symbol is None or active_symbol in {symbol for symbol, _ in seen}, payload


def record_chart_feed(payload: dict) -> None:
    """The feed or feed list the host asks the EA to chart once it accepted a window
    snapshot: the EA never answers the request, its active symbol becomes the one older
    pages are served for, and its feeds are the followed symbols."""
    if "feeds" in payload:
        validate_chart_feeds(payload)
        ACTIVE_FEED["symbol"] = payload.get("active_symbol")
        FOLLOWED_SYMBOLS[:] = list(dict.fromkeys(feed["symbol"] for feed in payload["feeds"]))
        return
    assert isinstance(payload.get("symbol"), str) and payload["symbol"], payload
    assert payload.get("timeframe") in SUPPORTED_TIMEFRAMES, payload
    ACTIVE_FEED["symbol"] = payload["symbol"]
    FOLLOWED_SYMBOLS[:] = [payload["symbol"]]


def handle_chart_feed(message: dict) -> bool:
    """Records a chart_feed_request or chart_feeds_request that an EA-side wait read while
    waiting for another frame, so the mock can still assert the feed where it expected one."""
    message_type = message.get("type")
    if message_type not in CHART_FEED_REQUEST_TYPES:
        return False
    payload = message.get("payload")
    assert isinstance(payload, dict), f"{message_type} payload must be an object"
    record_chart_feed(payload)
    PENDING_CHART_FEED["payload"] = payload
    return True


# A watched symbol the mock never quotes: the watch_quotes answer names it in
# `unavailable`, as the EA does for a symbol its terminal refuses.
MOCK_UNAVAILABLE_WATCH_PREFIX = "NOSUCH"
MAX_WATCH_SYMBOL_BYTES = 128


def validate_watch_quotes_request(payload: dict) -> None:
    """A `watch_quotes_request`: unique non-empty symbol names of at most 128 bytes
    each; an empty list stops the feed."""
    symbols = payload.get("symbols")
    assert isinstance(symbols, list), payload
    seen = set()
    for symbol in symbols:
        assert isinstance(symbol, str) and symbol, payload
        assert len(symbol.encode("utf-8")) <= MAX_WATCH_SYMBOL_BYTES, payload
        assert symbol not in seen, payload
        seen.add(symbol)


def watch_quote(symbol: str) -> dict:
    """One watchlist entry: the mock's fixed quote, a bid-built chart and an open session."""
    return {"symbol": symbol, "chart_mode": 0, "is_open": True,
            "tick": {"time_ms": MOCK_DATA_START_MS, "bid": "100.0", "ask": "100.1", "last": "0.0"}}


def watch_quotes_payload(symbols: list[str]) -> dict:
    """The `watch_quotes` payload: a quote for every symbol the mock serves, and the
    names it cannot quote listed as unavailable."""
    quotes, unavailable = [], []
    for symbol in symbols:
        if symbol.startswith(MOCK_UNAVAILABLE_WATCH_PREFIX):
            unavailable.append(symbol)
        else:
            quotes.append(watch_quote(symbol))
    return {"quotes": quotes, "unavailable": unavailable}


def handle_watch_quotes_request(conn: socket.socket, session_id: str | None, message: dict) -> bool:
    """Answers a watchlist an EA-side wait read: a named list is answered on the
    connection and session that asked, an empty one only stops the feed."""
    if message.get("type") != "watch_quotes_request":
        return False
    payload = message.get("payload")
    assert isinstance(payload, dict), "watch_quotes_request payload must be an object"
    validate_watch_quotes_request(payload)
    if payload["symbols"]:
        frame = envelope("watch_quotes", "ea-watch-quotes", message.get("session_id") or session_id,
                         watch_quotes_payload(payload["symbols"]))
        send_frame(conn, frame)
    return True


def handle_background_request(conn: socket.socket, session_id: str | None, message: dict) -> bool:
    """Handles the requests no EA-side wait waits for — a chart feed the mock only
    records and a watchlist it answers — so a wait goes on instead of failing."""
    if handle_chart_feed(message):
        return True
    return handle_watch_quotes_request(conn, session_id, message)


def assert_chart_feed(payload: dict, symbol: str, timeframe: str | None) -> None:
    """A single feed names `symbol` and `timeframe` when given; a feed list's active
    symbol is `symbol` and, when given, one of its feeds of `symbol` has `timeframe`."""
    if "feeds" not in payload:
        assert payload["symbol"] == symbol, payload
        assert timeframe is None or payload["timeframe"] == timeframe, payload
        return
    assert payload.get("active_symbol") == symbol, payload
    if timeframe is not None:
        has_feed = any(feed["symbol"] == symbol and feed["timeframe"] == timeframe
                       for feed in payload["feeds"])
        assert has_feed, payload


def accept_chart_feed(reader: FrameReader, conn: socket.socket, session_id: str, symbol: str, deadline: float,
                      heartbeat_state: dict, timeframe: str | None = None) -> None:
    """Asserts the host asked the EA to chart `symbol`: a feed or feed list an earlier
    EA-side wait already recorded counts, otherwise the next EA-side frame has to be one."""
    payload = PENDING_CHART_FEED["payload"]
    PENDING_CHART_FEED["payload"] = None
    if payload is None:
        payload = wait_for(reader, conn, CHART_FEED_REQUEST_TYPES, session_id, deadline, heartbeat_state)
        record_chart_feed(payload)
    assert_chart_feed(payload, symbol, timeframe)


def self_test_chart_feeds() -> int:
    """Valid feed lists recorded, invalid ones refused whole, and the heartbeat
    naming every followed symbol in market_sessions."""
    saved_symbol, saved_pending = ACTIVE_FEED["symbol"], PENDING_CHART_FEED["payload"]
    saved_followed = list(FOLLOWED_SYMBOLS)
    try:
        two_symbols = {"feeds": [{"symbol": "TEST.INIT", "timeframe": "M1"},
                                 {"symbol": "US100.TEST", "timeframe": "H1"}], "active_symbol": "TEST.INIT"}
        assert handle_chart_feed({"type": "chart_feeds_request", "payload": two_symbols})
        assert PENDING_CHART_FEED["payload"] == two_symbols and ACTIVE_FEED["symbol"] == "TEST.INIT"
        assert FOLLOWED_SYMBOLS == ["TEST.INIT", "US100.TEST"]
        heartbeat = expect_type(heartbeat_envelope(1, "synthetic-session"), "heartbeat")
        assert [entry["symbol"] for entry in heartbeat["market_sessions"]] == ["TEST.INIT", "US100.TEST"]
        assert heartbeat["market_session"]["symbol"] == "TEST.INIT"
        one_symbol = {"feeds": [{"symbol": "TEST.INIT", "timeframe": "M1"},
                                {"symbol": "TEST.INIT", "timeframe": "H1"}], "active_symbol": None}
        assert handle_chart_feed({"type": "chart_feeds_request", "payload": one_symbol})
        assert PENDING_CHART_FEED["payload"] == one_symbol and ACTIVE_FEED["symbol"] is None
        assert FOLLOWED_SYMBOLS == ["TEST.INIT"]
        heartbeat = expect_type(heartbeat_envelope(2, "synthetic-session"), "heartbeat")
        assert heartbeat["market_session"] is None
        assert [entry["symbol"] for entry in heartbeat["market_sessions"]] == ["TEST.INIT"]
        single = {"symbol": "OTHER.INIT", "timeframe": "M5"}
        assert handle_chart_feed({"type": "chart_feed_request", "payload": single})
        assert PENDING_CHART_FEED["payload"] == single and ACTIVE_FEED["symbol"] == "OTHER.INIT"
        assert FOLLOWED_SYMBOLS == ["OTHER.INIT"]

        def refused(payload: dict) -> bool:
            try:
                handle_chart_feed({"type": "chart_feeds_request", "payload": payload})
            except AssertionError:
                return True
            return False

        state = (ACTIVE_FEED["symbol"], list(FOLLOWED_SYMBOLS), PENDING_CHART_FEED["payload"])
        bad_requests = (
            {"feeds": [], "active_symbol": None},
            {"feeds": [{"symbol": f"TEST.{number}", "timeframe": "M1"} for number in range(MAX_CHART_FEEDS + 1)],
             "active_symbol": "TEST.0"},
            {"feeds": [{"symbol": "TEST.INIT", "timeframe": "M1"}] * 2, "active_symbol": "TEST.INIT"},
            {"feeds": [{"symbol": "TEST.INIT", "timeframe": "M7"}], "active_symbol": "TEST.INIT"},
            {"feeds": [{"symbol": "TEST.INIT", "timeframe": "M1"}], "active_symbol": "US100.TEST"},
        )
        for bad in bad_requests:
            assert refused(bad), bad
        assert (ACTIVE_FEED["symbol"], list(FOLLOWED_SYMBOLS), PENDING_CHART_FEED["payload"]) == state
        print("mock chart-feeds self-test passed: feed lists recorded, invalid lists refused, market_sessions per symbol")
    finally:
        ACTIVE_FEED["symbol"], PENDING_CHART_FEED["payload"] = saved_symbol, saved_pending
        FOLLOWED_SYMBOLS[:] = saved_followed
    return 0


def self_test_watch_quotes() -> int:
    """A valid watchlist and the empty one, every malformed list refused, and the
    answer for a symbol the mock quotes and one it cannot."""
    validate_watch_quotes_request({"symbols": ["TEST.INIT", "US100.TEST"]})
    validate_watch_quotes_request({"symbols": []})
    malformed = (
        {"symbols": "TEST.INIT"},
        {"symbols": [""]},
        {"symbols": ["TEST.INIT", "TEST.INIT"]},
        {"symbols": ["T" * (MAX_WATCH_SYMBOL_BYTES + 1)]},
        {"symbols": [7]},
    )
    for bad in malformed:
        refused = False
        try:
            validate_watch_quotes_request(bad)
        except AssertionError:
            refused = True
        assert refused, bad
    answer = watch_quotes_payload(["TEST.INIT", "NOSUCH.TEST"])
    assert answer["unavailable"] == ["NOSUCH.TEST"]
    assert len(answer["quotes"]) == 1 and answer["quotes"][0]["symbol"] == "TEST.INIT"
    quote = answer["quotes"][0]
    assert quote["chart_mode"] == 0 and quote["is_open"] is True
    assert quote["tick"] == {"time_ms": MOCK_DATA_START_MS, "bid": "100.0", "ask": "100.1", "last": "0.0"}
    print("mock watch-quotes self-test passed: valid, empty and refused requests, quoted and unavailable symbols")
    return 0


def open_history_reader(connections: contextlib.ExitStack, host: str, port: int, deadline: float, identity: dict,
                        session_id: str, heartbeat_state: dict) -> tuple[socket.socket, FrameReader]:
    """The history reader EA on a second connection: it binds with a history_hello carrying
    the bridge EA's identity, shares the EA session, and answers the chart's first window,
    which the host asks for on that socket as soon as the reader is bound."""
    conn = connections.enter_context(
        socket.create_connection((host, port), timeout=max(0.1, deadline - time.monotonic())))
    reader = FrameReader(conn, LEGACY_TRANSFER_LIMITS, RUST_SERVER_PEER)
    send_frame(conn, envelope("history_hello", "history-test-1", None, {
        **identity, "history_reader_version": MQ5_VERSIONS["historyReaderVersion"],
        "transfer_limits": TRANSFER_LIMITS, "tick_price_counts": True, "tick_footprint_counts": True,
        "other_symbol_series": True,
    }))
    hello_ack = next_non_reconcile(reader, conn, None, deadline)
    expect_type(hello_ack, "history_hello_ack")
    assert hello_ack.get("session_id") == session_id, hello_ack
    window = wait_for(reader, conn, "history_request", session_id, deadline, heartbeat_state)
    assert window.get("symbol") == "TEST.INIT" and window.get("timeframe") == "M1", window
    send_initial_history(conn, window.get("_request_id"), "TEST.INIT", "M1", MOCK_CANDLES, session_id)
    return conn, reader


def main() -> int:
    host = os.environ.get("MT5_BRIDGE_HOST", "127.0.0.1")
    port = env_int("MT5_BRIDGE_PORT", 8877)
    token = os.environ.get("MT5_BRIDGE_TOKEN", "integration-token")
    mode = os.environ.get("MT5_MOCK_MODE", "search").lower()
    assert mode in {"search", "smoke", "ordercheck", "reconcile"}, "MT5_MOCK_MODE must be search, smoke, ordercheck or reconcile"
    deadline = time.monotonic() + TIMEOUT_SECONDS
    # Both MT5 programs report the same terminal, account and broker.
    identity = {"token": token, "terminal_id": "mock-terminal", "terminal_build": 5000,
                "account_login": "12345678", "broker_server": "mock"}

    with contextlib.ExitStack() as connections:
        conn = connections.enter_context(
            socket.create_connection((host, port), timeout=max(0.1, deadline - time.monotonic())))
        reader = FrameReader(conn, LEGACY_TRANSFER_LIMITS, RUST_SERVER_PEER)
        send_frame(conn, envelope("hello", "ea-test-1", None, {
            **identity, "chart_symbol": "TEST.INIT",
            "expert_version": MQ5_VERSIONS["expertAdviserVersion"], "trading_enabled": False,
            "supported_timeframes": SUPPORTED_TIMEFRAMES,
            "transfer_limits": TRANSFER_LIMITS,
            "tick_price_counts": True, "tick_footprint_counts": True,
            "partial_close": True, "other_symbol_series": True, "tick_stream": True,
            "chart_feeds": True, "watch_quotes": True,
        }))
        hello_ack = next_non_reconcile(reader, conn, None, deadline)
        hello_payload = expect_type(hello_ack, "hello_ack")
        # The host echoes the advertised capabilities: the live-feed list here and the
        # streamed ticks, which only a host that holds them may be pushed.
        assert hello_payload.get("chart_feeds") is True
        assert hello_payload.get("watch_quotes") is True
        tick_stream_negotiated = hello_payload.get("tick_stream") is True
        session_id = hello_ack.get("session_id")
        assert isinstance(session_id, str) and session_id
        # The mock's hello disables execution; the ACK reports the server's
        # local dispatch setting, which may be enabled independently.
        assert isinstance(hello_payload.get("trading_enabled"), bool)
        reader.transfer_limits = hello_payload.get("transfer_limits", dict(LEGACY_TRANSFER_LIMITS))
        assert 1024 <= reader.transfer_limits["max_frame_bytes"] <= TRANSFER_LIMITS["max_frame_bytes"]
        assert 1 <= reader.transfer_limits["max_ticks_per_page"] <= TRANSFER_LIMITS["max_ticks_per_page"]
        heartbeat_state = {"sequence": 0, "next": time.monotonic() + HEARTBEAT_SECONDS}

        history_conn, history_reader = open_history_reader(connections, host, port, deadline, identity, session_id,
                                                           heartbeat_state)
        print("initial history snapshot sent", flush=True)

        initial_symbol_info = wait_for(reader, conn, "symbol_info_request", session_id, deadline, heartbeat_state)
        reply_symbol_info(conn, session_id, initial_symbol_info)

        if mode == "reconcile":
            first = (RECONCILE_STATE["request"] if RECONCILE_STATE["seen"]
                     else await_reconcile_request(reader, conn, session_id, deadline, heartbeat_state))
            print(f"reconcile request received: {json.dumps(first, sort_keys=True)}", flush=True)
            outcome = RECONCILE_STATE["outcome"]
            outcome_note = (
                " (complete=false, sequence_after == sequence_before: truncation/caps variant)"
                if outcome == "incomplete-flat"
                else ""
            )
            print(f"reconcile outcome: {outcome}{outcome_note}", flush=True)
            # A permission flip on the same session must earn its own fresh request,
            # answered the way the first one was.
            send_frame(conn, envelope("trading_permission", "ea-trading-permission", session_id, {
                "trading_enabled": False, "account_login": "12345678", "broker_server": "mock",
            }))
            second = await_reconcile_request(reader, conn, session_id, deadline, heartbeat_state)
            assert second.get("request_id") != first.get("request_id"), (
                "a trading permission change must reconcile under a fresh request_id")
            print("trading permission change reconciled the same session under a fresh request", flush=True)
            return 0

        accept_chart_feed(reader, conn, session_id, "TEST.INIT", deadline, heartbeat_state, timeframe="M1")

        if mode in {"smoke", "ordercheck"}:
            send_frame(conn, envelope("account_snapshot", "ea-account-1", session_id, {
                "account_login": "12345678", "broker_server": "mock", "currency": "USD", "currency_digits": 2,
                "balance": "10000.00", "equity": "10000.00", "margin": "0.00",
                "free_margin": "10000.00", "margin_level": "0.0000", "leverage": 100,
                "margin_mode": 2, "trade_allowed": False, "expert_allowed": False,
                "account_trade_mode": 0, "account_trade_mode_name": "demo",
                "margin_call_level": "100.0000", "stop_out_level": "50.0000",
                "margin_levels_mode": 0, "margin_levels_unit": "percent", "account_company": "Mock Broker Ltd",
                "account_name": "Mock Trader",
            }))
            send_frame(conn, portfolio_snapshot("ea-portfolio-1", session_id, OPEN_POSITIONS))
            quote_time_ms = MOCK_DATA_START_MS + 120_000
            if tick_stream_negotiated:
                # The EA pushes the ticks it read since its cursor before the quote that
                # moved it, so the host holds the window before it is asked for.
                send_frame(conn, tick_stream_frame(session_id, "TEST.INIT",
                                                   quote_time_ms - TICK_STREAM_SMOKE_LOOKBACK_MS, quote_time_ms + 1,
                                                   reader.transfer_limits), reader.transfer_limits["max_frame_bytes"])
            send_frame(conn, envelope("quote_update", "ea-quote-1", session_id, {
                "symbol": "TEST.INIT", "time_ms": quote_time_ms, "bid": "102.4", "ask": "102.6",
                "last": "102.5", "volume": 14, "volume_real": "0", "flags": 6,
            }))
            send_frame(conn, heartbeat_envelope(1, session_id))
            heartbeat_ack = next_non_reconcile(reader, conn, session_id, deadline)
            heartbeat_payload = expect_type(heartbeat_ack, "heartbeat_ack")
            assert heartbeat_ack.get("session_id") == session_id
            assert heartbeat_payload.get("sequence") == 1
            if mode == "smoke":
                print("account snapshot, quote update and heartbeat smoke checks passed", flush=True)
                return 0
            risk_request = wait_for(reader, conn, "risk_quote_request", session_id, deadline, heartbeat_state)
            assert all(isinstance(risk_request.get(key), str) for key in ("draft_id", "symbol", "side", "entry", "stop_loss"))
            reply_risk_quote(conn, session_id, risk_request)
            print("mock risk quote sent", flush=True)
            order_request = wait_for(reader, conn, "order_check_request", session_id, deadline, heartbeat_state)
            assert order_request.get("account_login") == "12345678"
            assert order_request.get("broker_server") == "mock"
            assert order_request.get("symbol") == "TEST.INIT"
            reply_order_check(conn, session_id, order_request)
            print("read-only mock OrderCheck result sent; no order was executed", flush=True)
            return 0

        search_request = wait_for(reader, conn, "symbol_search_request", session_id, deadline, heartbeat_state)
        query = search_request.get("query")
        assert isinstance(query, str) and 1 <= search_request.get("limit", 0) <= 50
        send_frame(conn, envelope("symbol_search_result", "ea-search-1", session_id, {
            "request_id": search_request.get("_request_id"), "query": query,
            "symbols": [symbol_info("US100.TEST", "US 100 integration test")],
        }))
        print("symbol search result sent", flush=True)

        history_request = wait_for(history_reader, history_conn, "history_request", session_id, deadline,
                                   heartbeat_state)
        assert history_request.get("symbol") == "US100.TEST"
        timeframe = history_request.get("timeframe")
        assert timeframe in SUPPORTED_TIMEFRAMES
        send_frame(history_conn, envelope("history_snapshot", "ea-history-us100", session_id, {
            "request_id": history_request.get("_request_id"), "symbol": "US100.TEST",
            "timeframe": timeframe, "complete": True,
            "candles": [
                {"time_ms": MOCK_DATA_START_MS, "open": "18000.0", "high": "18001.0", "low": "17999.0", "close": "18000.5", "tick_volume": 10, "spread": 2, "real_volume": 0},
                {"time_ms": MOCK_DATA_START_MS + 60_000, "open": "18000.5", "high": "18002.0", "low": "18000.0", "close": "18001.5", "tick_volume": 12, "spread": 2, "real_volume": 0},
                {"time_ms": MOCK_DATA_START_MS + 120_000, "open": "18001.5", "high": "18003.0", "low": "18001.0", "close": "18002.5", "tick_volume": 14, "spread": 2, "real_volume": 0},
            ],
        }))
        # The host queues the selected symbol's info when the symbol is picked and the
        # chart feed once its window is accepted, so either may reach the EA first: a
        # feed read while waiting for the info is recorded and accepted after it.
        selected_symbol_info = wait_for(reader, conn, "symbol_info_request", session_id, deadline, heartbeat_state)
        reply_symbol_info(conn, session_id, selected_symbol_info)
        accept_chart_feed(reader, conn, session_id, "US100.TEST", deadline, heartbeat_state)
        print("US100.TEST history snapshot sent; integration checks passed", flush=True)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(
            self_test_history_page() + self_test_initial_history() + self_test_tick_history() + self_test_tick_stream()
            + self_test_footprint_counts() + self_test_partial_close() + self_test_margin_projection()
            + self_test_chart_feeds() + self_test_watch_quotes()
            if "--self-test" in sys.argv[1:] or os.environ.get("MT5_MOCK_SELFTEST") == "1"
            else main()
        )
    except (AssertionError, ConnectionError, TimeoutError, OSError) as error:
        print(f"mock bridge FAILED: {error}")
        raise SystemExit(1)
