use serde::{de::DeserializeOwned, Serialize};
use thiserror::Error;

use super::MAX_FRAME_SIZE;

/// The room a decoder's idle buffer may hold before a push that consumed every byte gives the rest
/// back: a coalesced batch of frames worth more than this is no reason to hold that room for the
/// decoder's whole life.
const IDLE_BUFFER_SHRINK_THRESHOLD: usize = 262_144;

/// The room an idle decoder keeps after shrinking, so the next frame does not allocate again.
const IDLE_BUFFER_KEEP_CAPACITY: usize = 65_536;

#[derive(Debug, Error)]
pub enum FrameError {
    #[error("frame payload is empty")]
    Empty,
    #[error("frame payload exceeds the configured limit")]
    TooLarge,
    #[error("invalid JSON payload: {0}")]
    InvalidJson(#[from] serde_json::Error),
}

/// Stateful decoder that accepts partial reads and multiple frames per read.
#[derive(Debug)]
pub struct FrameDecoder {
    pub(super) buffer: Vec<u8>,
    max_frame_size: usize,
}

impl Default for FrameDecoder {
    fn default() -> Self {
        Self::with_max_frame_size(MAX_FRAME_SIZE)
    }
}

impl FrameDecoder {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_max_frame_size(max_frame_size: usize) -> Self {
        Self {
            buffer: Vec::new(),
            max_frame_size,
        }
    }

    pub fn set_max_frame_size(&mut self, max_frame_size: usize) {
        self.max_frame_size = max_frame_size;
    }

    pub fn push(&mut self, bytes: &[u8]) -> Result<Vec<Vec<u8>>, FrameError> {
        self.buffer.extend_from_slice(bytes);
        let mut frames = Vec::new();
        let mut consumed = 0;
        loop {
            let remaining = &self.buffer[consumed..];
            if remaining.len() < 4 {
                break;
            }
            let length = u32::from_be_bytes(remaining[..4].try_into().expect("length")) as usize;
            if length == 0 {
                self.buffer.drain(..consumed);
                return Err(FrameError::Empty);
            }
            if length > self.max_frame_size {
                self.buffer.drain(..consumed);
                return Err(FrameError::TooLarge);
            }
            if remaining.len() < 4 + length {
                break;
            }
            let frame = remaining[4..4 + length].to_vec();
            consumed += 4 + length;
            frames.push(frame);
        }
        // Moving the unread suffix once keeps a coalesced batch linear in bytes.
        self.buffer.drain(..consumed);
        if self.buffer.is_empty() && self.buffer.capacity() > IDLE_BUFFER_SHRINK_THRESHOLD {
            // The buffer is empty, so the room a large batch grew is room no frame needs.
            self.buffer.shrink_to(IDLE_BUFFER_KEEP_CAPACITY);
        }
        Ok(frames)
    }
}

pub fn encode_frame(payload: &[u8]) -> Result<Vec<u8>, FrameError> {
    encode_frame_with_limit(payload, MAX_FRAME_SIZE)
}

pub fn encode_frame_with_limit(
    payload: &[u8],
    max_frame_size: usize,
) -> Result<Vec<u8>, FrameError> {
    if payload.is_empty() {
        return Err(FrameError::Empty);
    }
    if payload.len() > max_frame_size {
        return Err(FrameError::TooLarge);
    }
    let length = u32::try_from(payload.len()).map_err(|_| FrameError::TooLarge)?;
    let mut output = Vec::with_capacity(4 + payload.len());
    output.extend_from_slice(&length.to_be_bytes());
    output.extend_from_slice(payload);
    Ok(output)
}

pub fn encode_json<T: Serialize>(value: &T) -> Result<Vec<u8>, FrameError> {
    encode_frame(&serde_json::to_vec(value)?)
}

pub fn decode_json<T: DeserializeOwned>(payload: &[u8]) -> Result<T, FrameError> {
    if payload.is_empty() {
        return Err(FrameError::Empty);
    }
    serde_json::from_slice(payload).map_err(FrameError::InvalidJson)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The payload of the frame the shrink case decodes: past the room a decoder holds while idle,
    /// and inside the frame limit one frame may carry.
    const LARGE_PAYLOAD_BYTES: usize = IDLE_BUFFER_SHRINK_THRESHOLD + 1;

    /// Bytes in the big-endian frame length prefix.
    const FRAME_HEADER_BYTES: usize = 4;

    /// Payload size whose encoded frame lands exactly on `IDLE_BUFFER_SHRINK_THRESHOLD`.
    const THRESHOLD_PAYLOAD_BYTES: usize = IDLE_BUFFER_SHRINK_THRESHOLD - FRAME_HEADER_BYTES;

    /// Unfinished frame prefix kept in the decoder buffer after a complete frame.
    const PARTIAL_FRAME_PREFIX: [u8; 2] = [0x00, 0x00];

    #[test]
    fn a_decoder_that_consumed_a_large_frame_gives_its_idle_room_back() {
        let mut decoder = FrameDecoder::new();
        let payload = vec![b'x'; LARGE_PAYLOAD_BYTES];
        let frame = encode_frame(&payload).expect("a frame past the shrink threshold");

        let decoded = decoder.push(&frame).expect("the frame decodes");

        assert_eq!(decoded, vec![payload]);
        assert!(
            decoder.buffer.is_empty(),
            "the frame consumed the whole buffer"
        );
        assert!(
            decoder.buffer.capacity() <= IDLE_BUFFER_KEEP_CAPACITY,
            "the idle buffer gave its room back, holding {} bytes",
            decoder.buffer.capacity()
        );
    }

    #[test]
    fn a_decoder_at_the_idle_shrink_threshold_keeps_its_buffer_capacity() {
        let mut decoder = FrameDecoder::new();
        let payload = vec![b'x'; THRESHOLD_PAYLOAD_BYTES];
        let frame = encode_frame(&payload).expect("a frame at the shrink threshold");

        let decoded = decoder.push(&frame).expect("the frame decodes");

        assert_eq!(decoded, vec![payload]);
        assert!(decoder.buffer.is_empty());
        assert_eq!(decoder.buffer.capacity(), IDLE_BUFFER_SHRINK_THRESHOLD);
    }

    #[test]
    fn a_decoder_with_unread_bytes_keeps_its_large_buffer_capacity() {
        let mut decoder = FrameDecoder::new();
        let payload = vec![b'x'; LARGE_PAYLOAD_BYTES];
        let mut bytes = encode_frame(&payload).expect("a frame past the shrink threshold");
        bytes.extend_from_slice(&PARTIAL_FRAME_PREFIX);

        let decoded = decoder.push(&bytes).expect("the complete frame decodes");

        assert_eq!(decoded, vec![payload]);
        assert_eq!(decoder.buffer, PARTIAL_FRAME_PREFIX);
        assert!(decoder.buffer.capacity() > IDLE_BUFFER_SHRINK_THRESHOLD);
    }
}
