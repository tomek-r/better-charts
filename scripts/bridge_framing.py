"""Frame codec and message envelope of bridge protocol v1, shared by the MT5 bridge scripts.

Every frame is a 4-byte big-endian length prefix plus a UTF-8 JSON payload, and
no frame may outgrow the `max_frame_bytes` of the `transfer_limits` the two
sides negotiated. scripts/mock_mt5_bridge.py (the EA the Rust host drives) and
scripts/capture_reconcile_snapshot.py (the read-only tool that plays the host)
both read their peer's frames through this module and wrap their payloads in
its `envelope`.

Python 3.9+, standard library only.
"""
from __future__ import annotations

import json
import socket
import struct
import time

LENGTH_PREFIX_BYTES = 4
# One socket read waits at most this long, so a sooner deadline still fires on time.
POLL_INTERVAL_S = 0.2
READ_CHUNK_BYTES = 8192


def envelope(message_type: str, message_id: str, session_id: str | None, payload: dict) -> dict:
    """The protocol v1 message envelope either side puts around `payload`."""
    return {
        "v": 1,
        "type": message_type,
        "id": message_id,
        "session_id": session_id,
        "sent_at_ms": int(time.time() * 1000),
        "payload": payload,
    }


class FrameReader:
    """Reads the frames one peer sends on `conn`, up to the negotiated
    `transfer_limits`; `peer` names the other end in the hang-up error."""

    def __init__(self, conn: socket.socket, transfer_limits: dict, peer: str) -> None:
        self.conn = conn
        self.buffer = bytearray()
        self.transfer_limits = dict(transfer_limits)
        self.peer = peer

    def next_message(self, deadline: float) -> dict:
        """The next whole frame's message; raises TimeoutError once `deadline` passes."""
        while True:
            message = self._take_buffered_message()
            if message is not None:
                return message
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("timed out while reading frame")
            self.conn.settimeout(min(POLL_INTERVAL_S, remaining))
            try:
                chunk = self.conn.recv(READ_CHUNK_BYTES)
            except socket.timeout:
                continue
            if not chunk:
                raise ConnectionError(f"{self.peer} closed the connection")
            self.buffer.extend(chunk)

    def _take_buffered_message(self) -> dict | None:
        """The leading frame's message once all its bytes arrived, else None."""
        if len(self.buffer) < LENGTH_PREFIX_BYTES:
            return None
        length = struct.unpack(">I", self.buffer[:LENGTH_PREFIX_BYTES])[0]
        if length == 0 or length > self.transfer_limits["max_frame_bytes"]:
            raise AssertionError(f"invalid frame length: {length}")
        if len(self.buffer) < length + LENGTH_PREFIX_BYTES:
            return None
        payload = bytes(self.buffer[LENGTH_PREFIX_BYTES : length + LENGTH_PREFIX_BYTES])
        del self.buffer[: length + LENGTH_PREFIX_BYTES]
        message = json.loads(payload.decode("utf-8"))
        assert isinstance(message, dict), "frame payload must be an object"
        return message
