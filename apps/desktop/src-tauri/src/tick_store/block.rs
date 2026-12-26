use crate::bar_cache::fnv1a_checksum;
use rust_decimal::Decimal;
use thiserror::Error;
use trading_core::protocol::MarketTick;

const BLOCK_VERSION: u8 = 1;
const VERSION_BYTES: usize = 1;
const COUNT_BYTES: usize = 4;
const HEADER_BYTES: usize = VERSION_BYTES + COUNT_BYTES;
const CHECKSUM_BYTES: usize = 8;
const MIN_BLOCK_BYTES: usize = HEADER_BYTES + CHECKSUM_BYTES;
const DECIMAL_FIELDS: usize = 4;
const SCALE_BYTES: usize = 1;
/// Decimal keeps at most this many fractional digits.
const MAX_DECIMAL_SCALE: u8 = 28;
const MIN_VARINT_BYTES: usize = 1;
const VOLUME_AND_FLAGS_VARINTS: usize = 2;
const MIN_TICK_BYTES: usize = MIN_VARINT_BYTES
    + DECIMAL_FIELDS * (SCALE_BYTES + MIN_VARINT_BYTES)
    + VOLUME_AND_FLAGS_VARINTS * MIN_VARINT_BYTES;
const VARINT_PAYLOAD_BITS: u32 = 7;
const VARINT_MAX_BYTES: usize = 10;
const VARINT_CONTINUATION: u8 = 0x80;
const VARINT_PAYLOAD_MASK: u8 = 0x7f;
const LAST_VARINT_SHIFT: u32 = 63;
const LAST_VARINT_PAYLOAD: u64 = 1;

/// Reasons a tick block cannot be written to the disposable store.
#[derive(Debug, Error, PartialEq, Eq)]
pub(super) enum TickBlockError {
    #[error("A decimal does not round-trip through its exact text.")]
    InexactDecimal,
    #[error("Tick times must never fall.")]
    FallingTime,
    #[error("The block has more ticks than a u32 can count.")]
    TooManyTicks,
}

pub(super) fn encode(ticks: &[MarketTick]) -> Result<Vec<u8>, TickBlockError> {
    let count = u32::try_from(ticks.len()).map_err(|_| TickBlockError::TooManyTicks)?;
    let mut block = Vec::new();
    block.push(BLOCK_VERSION);
    block.extend_from_slice(&count.to_le_bytes());
    let mut previous_time: Option<i64> = None;
    let mut previous = PreviousMantissas::default();
    for tick in ticks {
        encode_tick(tick, &mut previous_time, &mut previous, &mut block)?;
    }
    let checksum = fnv1a_checksum(&block);
    block.extend_from_slice(&checksum.to_le_bytes());
    Ok(block)
}

fn encode_tick(
    tick: &MarketTick,
    previous_time: &mut Option<i64>,
    previous: &mut PreviousMantissas,
    block: &mut Vec<u8>,
) -> Result<(), TickBlockError> {
    let time_delta = match *previous_time {
        Some(last_time) if tick.time_ms < last_time => return Err(TickBlockError::FallingTime),
        Some(last_time) => tick.time_ms.wrapping_sub(last_time),
        None => tick.time_ms,
    };
    push_zigzag_varint(time_delta, block);
    *previous_time = Some(tick.time_ms);
    encode_decimal(&tick.bid, &mut previous.bid, block)?;
    encode_decimal(&tick.ask, &mut previous.ask, block)?;
    encode_decimal(&tick.last, &mut previous.last, block)?;
    encode_decimal(&tick.volume_real, &mut previous.volume_real, block)?;
    push_varint(tick.volume, block);
    push_varint(u64::from(tick.flags), block);
    Ok(())
}

fn encode_decimal(
    text: &str,
    previous_mantissa: &mut i64,
    block: &mut Vec<u8>,
) -> Result<(), TickBlockError> {
    let decimal = Decimal::from_str_exact(text).map_err(|_| TickBlockError::InexactDecimal)?;
    if decimal.to_string() != text {
        return Err(TickBlockError::InexactDecimal);
    }
    let mantissa = i64::try_from(decimal.mantissa()).map_err(|_| TickBlockError::InexactDecimal)?;
    let scale = u8::try_from(decimal.scale()).map_err(|_| TickBlockError::InexactDecimal)?;
    block.push(scale);
    let delta = mantissa.wrapping_sub(*previous_mantissa);
    push_zigzag_varint(delta, block);
    *previous_mantissa = mantissa;
    Ok(())
}

pub(super) fn decode(block: &[u8]) -> Option<Vec<MarketTick>> {
    if block.len() < MIN_BLOCK_BYTES {
        return None;
    }
    let checksum_start = block.len().checked_sub(CHECKSUM_BYTES)?;
    let (payload, checksum_bytes) = block.split_at(checksum_start);
    let checksum: [u8; CHECKSUM_BYTES] = checksum_bytes.try_into().ok()?;
    if fnv1a_checksum(payload) != u64::from_le_bytes(checksum) {
        return None;
    }
    let header = payload.get(..HEADER_BYTES)?;
    let (version, count_bytes) = header.split_first()?;
    if *version != BLOCK_VERSION {
        return None;
    }
    let count_bytes: [u8; COUNT_BYTES] = count_bytes.try_into().ok()?;
    let count = usize::try_from(u32::from_le_bytes(count_bytes)).ok()?;
    let body = payload.get(HEADER_BYTES..)?;
    if count > body.len() / MIN_TICK_BYTES {
        return None;
    }
    let mut reader = BlockReader::new(body);
    let mut ticks = Vec::with_capacity(count);
    let mut previous_time: Option<i64> = None;
    let mut previous = PreviousMantissas::default();
    for _ in 0..count {
        ticks.push(decode_tick(&mut reader, &mut previous_time, &mut previous)?);
    }
    if !reader.is_empty() {
        return None;
    }
    Some(ticks)
}

fn decode_tick(
    reader: &mut BlockReader<'_>,
    previous_time: &mut Option<i64>,
    previous: &mut PreviousMantissas,
) -> Option<MarketTick> {
    let base_time = (*previous_time).unwrap_or_default();
    let time_ms = base_time.wrapping_add(reader.zigzag_varint()?);
    if matches!(*previous_time, Some(last_time) if time_ms < last_time) {
        return None;
    }
    *previous_time = Some(time_ms);
    let bid = decode_decimal(reader, &mut previous.bid)?;
    let ask = decode_decimal(reader, &mut previous.ask)?;
    let last = decode_decimal(reader, &mut previous.last)?;
    let volume_real = decode_decimal(reader, &mut previous.volume_real)?;
    let volume = reader.varint()?;
    let flags = u32::try_from(reader.varint()?).ok()?;
    Some(MarketTick {
        time_ms,
        bid,
        ask,
        last,
        volume,
        volume_real,
        flags,
    })
}

fn decode_decimal(reader: &mut BlockReader<'_>, previous_mantissa: &mut i64) -> Option<String> {
    let scale = reader.take()?;
    if scale > MAX_DECIMAL_SCALE {
        return None;
    }
    let mantissa = (*previous_mantissa).wrapping_add(reader.zigzag_varint()?);
    *previous_mantissa = mantissa;
    let decimal = Decimal::try_from_i128_with_scale(i128::from(mantissa), u32::from(scale)).ok()?;
    Some(decimal.to_string())
}

#[derive(Default)]
struct PreviousMantissas {
    bid: i64,
    ask: i64,
    last: i64,
    volume_real: i64,
}

struct BlockReader<'a> {
    bytes: &'a [u8],
}

impl<'a> BlockReader<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        Self { bytes }
    }

    fn take(&mut self) -> Option<u8> {
        let (&byte, rest) = self.bytes.split_first()?;
        self.bytes = rest;
        Some(byte)
    }

    fn varint(&mut self) -> Option<u64> {
        let mut value = 0u64;
        let mut shift = 0u32;
        for index in 0..VARINT_MAX_BYTES {
            let byte = self.take()?;
            let payload = u64::from(byte & VARINT_PAYLOAD_MASK);
            if shift == LAST_VARINT_SHIFT && payload > LAST_VARINT_PAYLOAD {
                return None;
            }
            value |= payload << shift;
            if byte & VARINT_CONTINUATION == 0 {
                if byte == 0 && index > 0 {
                    return None;
                }
                return Some(value);
            }
            shift += VARINT_PAYLOAD_BITS;
        }
        None
    }

    fn zigzag_varint(&mut self) -> Option<i64> {
        Some(zigzag_decode(self.varint()?))
    }

    fn is_empty(&self) -> bool {
        self.bytes.is_empty()
    }
}

fn push_zigzag_varint(value: i64, block: &mut Vec<u8>) {
    push_varint(zigzag_encode(value), block);
}

fn push_varint(mut value: u64, block: &mut Vec<u8>) {
    loop {
        let payload = u8::try_from(value & u64::from(VARINT_PAYLOAD_MASK)).unwrap_or_default();
        value >>= VARINT_PAYLOAD_BITS;
        if value == 0 {
            block.push(payload);
            return;
        }
        block.push(payload | VARINT_CONTINUATION);
    }
}

fn zigzag_encode(value: i64) -> u64 {
    let magnitude = value.unsigned_abs();
    if value < 0 {
        magnitude.wrapping_shl(1).wrapping_sub(1)
    } else {
        magnitude.wrapping_shl(1)
    }
}

fn zigzag_decode(value: u64) -> i64 {
    let magnitude = value >> 1;
    if value & 1 == 0 {
        i64::from_ne_bytes(magnitude.to_ne_bytes())
    } else {
        i64::from_ne_bytes((!magnitude).to_ne_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tick_at(time_ms: i64) -> MarketTick {
        MarketTick {
            time_ms,
            bid: "1.0850".to_owned(),
            ask: "1.0851".to_owned(),
            last: "1.0850".to_owned(),
            volume: 7,
            volume_real: "12.50".to_owned(),
            flags: 0,
        }
    }

    #[test]
    fn round_trips_negative_zero_scales_and_extreme_values() {
        let mut ticks = vec![tick_at(0), tick_at(0), tick_at(2_500_000_000_000)];
        ticks[0].bid = "-12.3400".to_owned();
        ticks[0].last = "0".to_owned();
        ticks[0].volume = 0;
        ticks[0].volume_real = "0.0000000001".to_owned();
        ticks[1].bid = "12.34".to_owned();
        ticks[1].ask = "0.000001".to_owned();
        ticks[1].volume = u64::MAX;
        ticks[1].flags = u32::MAX;
        ticks[2].last = "0.000000000000000000".to_owned();
        ticks[2].volume_real = "-9999999999.99999999".to_owned();
        let block = encode(&ticks).expect("valid ticks should encode");
        assert_eq!(decode(&block), Some(ticks));
    }

    #[test]
    fn round_trips_an_empty_tick_list() {
        let block = encode(&[]).expect("an empty list should encode");
        assert_eq!(decode(&block), Some(Vec::new()));
    }

    #[test]
    fn refuses_inexact_decimal_and_falling_time() {
        let mut not_exact = tick_at(1_000);
        not_exact.ask = "1.2345678901234567890123456789012".to_owned();
        assert_eq!(encode(&[not_exact]), Err(TickBlockError::InexactDecimal));

        let mut text_changed = tick_at(1_000);
        text_changed.last = "01.0".to_owned();
        assert_eq!(encode(&[text_changed]), Err(TickBlockError::InexactDecimal));

        let mut too_wide = tick_at(1_000);
        too_wide.bid = "99999999999999999999".to_owned();
        assert_eq!(encode(&[too_wide]), Err(TickBlockError::InexactDecimal));

        let falling = [tick_at(2_000), tick_at(1_000)];
        assert_eq!(encode(&falling), Err(TickBlockError::FallingTime));
    }

    #[test]
    fn refuses_every_damaged_or_truncated_two_tick_block() {
        let block = encode(&[tick_at(1_000), tick_at(2_000)]).expect("valid ticks should encode");
        let flipped_all_rejected = (0..block.len()).all(|position| {
            let mut damaged = block.clone();
            damaged[position] ^= 1;
            decode(&damaged).is_none()
        });
        assert!(
            flipped_all_rejected,
            "every single byte flip must be rejected"
        );
        let truncated_all_rejected =
            (0..block.len()).all(|length| decode(&block[..length]).is_none());
        assert!(
            truncated_all_rejected,
            "every shorter length must be rejected"
        );
    }

    fn block_with_count(count: u32) -> Vec<u8> {
        let mut payload = vec![BLOCK_VERSION];
        payload.extend_from_slice(&count.to_le_bytes());
        sealed(payload)
    }

    #[test]
    fn refuses_maximum_count_with_matching_checksum() {
        assert_eq!(decode(&block_with_count(u32::MAX)), None);
    }

    fn sealed(mut payload: Vec<u8>) -> Vec<u8> {
        let checksum = fnv1a_checksum(&payload);
        payload.extend_from_slice(&checksum.to_le_bytes());
        payload
    }

    #[test]
    fn the_smallest_tick_takes_the_minimum_size() {
        let smallest = MarketTick {
            time_ms: 0,
            bid: "0".to_owned(),
            ask: "0".to_owned(),
            last: "0".to_owned(),
            volume: 0,
            volume_real: "0".to_owned(),
            flags: 0,
        };
        let block = encode(std::slice::from_ref(&smallest)).expect("a valid tick should encode");
        assert_eq!(block.len(), MIN_BLOCK_BYTES + MIN_TICK_BYTES);
        assert_eq!(decode(&block), Some(vec![smallest]));
    }

    #[test]
    fn round_trips_the_longest_decimal_scale() {
        let mut tick = tick_at(0);
        tick.volume_real = "0.0000000000000000000000000001".to_owned();
        let block = encode(std::slice::from_ref(&tick)).expect("a valid tick should encode");
        assert_eq!(decode(&block), Some(vec![tick]));
    }

    #[test]
    fn refuses_bytes_after_the_last_tick() {
        let block = encode(&[tick_at(0)]).expect("a valid tick should encode");
        let mut payload = block[..block.len() - CHECKSUM_BYTES].to_vec();
        payload.push(0);
        assert_eq!(decode(&sealed(payload)), None);
    }

    #[test]
    fn refuses_a_number_that_is_too_large_or_padded() {
        let mut too_large = vec![0xff; VARINT_MAX_BYTES - 1];
        too_large.push(2);
        assert_eq!(BlockReader::new(&too_large).varint(), None);
        assert_eq!(BlockReader::new(&[0x80, 0]).varint(), None);
        assert_eq!(BlockReader::new(&[0]).varint(), Some(0));
    }
}
