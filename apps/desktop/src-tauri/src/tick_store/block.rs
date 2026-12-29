use std::fmt::Write;

use crate::bar_cache::fnv1a_checksum;
use rust_decimal::Decimal;
use thiserror::Error;
use trading_core::footprint::{footprint_trade_decimals, DecimalTick, TradeRule};
use trading_core::protocol::MarketTick;
use trading_core::tick_bars::{priced_tick_from_decimals, PricedTick};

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
    let mut formatted = StackDecimalText::new();
    write!(&mut formatted, "{decimal}").map_err(|_| TickBlockError::InexactDecimal)?;
    if formatted.as_bytes() != text.as_bytes() {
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

/// The text a decimal writes itself as, held on the stack: a block encodes four decimals a tick, so
/// writing them into a `String` would allocate four times a tick.
///
/// A `Decimal` writes at most its sign, its 29 mantissa digits and the point that scales them, so
/// these 48 bytes hold every text it can write. A text that would outgrow them fails the write, and
/// the block refuses that decimal as inexact instead of encoding a damaged one.
struct StackDecimalText {
    buf: [u8; 48],
    len: usize,
}

impl StackDecimalText {
    /// An empty text to write a decimal into.
    fn new() -> Self {
        Self {
            buf: [0; 48],
            len: 0,
        }
    }

    /// The text written so far.
    fn as_bytes(&self) -> &[u8] {
        self.buf.get(..self.len).unwrap_or_default()
    }
}

impl std::fmt::Write for StackDecimalText {
    fn write_str(&mut self, s: &str) -> std::fmt::Result {
        let bytes = s.as_bytes();
        let end = self.len.checked_add(bytes.len()).ok_or(std::fmt::Error)?;
        let dst = self.buf.get_mut(self.len..end).ok_or(std::fmt::Error)?;
        dst.copy_from_slice(bytes);
        self.len = end;
        Ok(())
    }
}

/// Every tick a block holds, validated: no tick of the block is left out, and no range holds it.
///
/// The store reads a block through [`decode_range`], which skips the ticks no query asked for; this
/// is the whole block, which a block's tests compare a query's ticks against.
#[allow(dead_code)]
pub(super) fn decode(block: &[u8]) -> Option<Vec<MarketTick>> {
    let (body, count) = checked_body(block)?;
    let mut reader = BlockReader::new(body);
    let mut ticks = Vec::with_capacity(count);
    let mut previous_time: Option<i64> = None;
    let mut previous = PreviousMantissas::default();
    for _ in 0..count {
        let tick = decode_tick(&mut reader, &mut previous_time, &mut previous)?;
        ticks.push(tick.into_market_tick());
    }
    if !reader.is_empty() {
        return None;
    }
    Some(ticks)
}

/// The ticks of `block` that fall in `query_range`, up to `max_ticks` of them, and whether the query
/// held a tick past that limit.
///
/// Every tick the block holds is validated, the ones the query drops included: its varints, its
/// decimal scales and mantissas, its rising time and its place inside `valid_range`, so a block that
/// is damaged anywhere in it fails whole. Only the ticks the query keeps have their decimals written
/// out as text, so a block whose ticks mostly lie outside the query builds no tick it drops.
pub(super) fn decode_range(
    block: &[u8],
    valid_range: (i64, i64),
    query_range: (i64, i64),
    max_ticks: usize,
) -> Option<(Vec<MarketTick>, bool)> {
    let (body, count) = checked_body(block)?;
    let mut reader = BlockReader::new(body);
    let mut ticks = Vec::with_capacity(max_ticks.min(count));
    let mut truncated = false;
    let mut previous_time: Option<i64> = None;
    let mut previous = PreviousMantissas::default();
    for _ in 0..count {
        let tick = decode_tick(&mut reader, &mut previous_time, &mut previous)?;
        if !in_range(tick.time_ms, valid_range) {
            return None;
        }
        if !in_range(tick.time_ms, query_range) {
            continue;
        }
        if ticks.len() >= max_ticks {
            truncated = true;
            continue;
        }
        ticks.push(tick.into_market_tick());
    }
    if !reader.is_empty() {
        return None;
    }
    Some((ticks, truncated))
}

/// The priced ticks of `block` that fall in `query_range`, the raw ticks of the query it answered
/// up to `max_ticks`, and whether the query held a tick past that limit.
///
/// Every tick the block holds is validated, the ones the query drops included, exactly as
/// [`decode_range`] validates them: its varints, its decimal scales and mantissas, its rising time
/// and its place inside `valid_range`, so a block that is damaged anywhere in it fails whole. A kept
/// tick is priced and traded straight from its decoded decimals, so no price or volume is written out
/// as text and parsed again.
pub(super) fn decode_priced_range(
    block: &[u8],
    valid_range: (i64, i64),
    query_range: (i64, i64),
    max_ticks: usize,
    rule: TradeRule,
) -> Option<(Vec<PricedTick>, usize, bool)> {
    let (body, count) = checked_body(block)?;
    let mut reader = BlockReader::new(body);
    let mut priced = Vec::with_capacity(max_ticks.min(count));
    let mut answered_ticks = 0usize;
    let mut truncated = false;
    let mut previous_time: Option<i64> = None;
    let mut previous = PreviousMantissas::default();
    for _ in 0..count {
        let tick = decode_tick(&mut reader, &mut previous_time, &mut previous)?;
        if !in_range(tick.time_ms, valid_range) {
            return None;
        }
        if !in_range(tick.time_ms, query_range) {
            continue;
        }
        if answered_ticks >= max_ticks {
            truncated = true;
            continue;
        }
        answered_ticks += 1;
        let RawTick {
            time_ms,
            bid,
            ask,
            last,
            volume_real,
            volume,
            flags,
        } = tick;
        let decimal_tick = DecimalTick {
            time_ms,
            bid,
            ask,
            last,
            volume,
            volume_real,
            flags,
        };
        let trade = footprint_trade_decimals(&decimal_tick, rule);
        if let Some(priced_tick) = priced_tick_from_decimals(&decimal_tick, rule.basis, trade) {
            priced.push(priced_tick);
        }
    }
    if !reader.is_empty() {
        return None;
    }
    Some((priced, answered_ticks, truncated))
}

/// The ticks body of a block and the count its header names, once the checksum, the header, the
/// version and the count all check out.
fn checked_body(block: &[u8]) -> Option<(&[u8], usize)> {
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
    Some((body, count))
}

/// Whether an instant falls in the half-open range `(from_ms, to_ms)`.
fn in_range(time_ms: i64, (from_ms, to_ms): (i64, i64)) -> bool {
    time_ms >= from_ms && time_ms < to_ms
}

/// One tick a block holds, validated: the instant it falls at and the decimals it quotes, whose wire
/// text is written out only for a tick the caller keeps.
struct RawTick {
    time_ms: i64,
    bid: Decimal,
    ask: Decimal,
    last: Decimal,
    volume_real: Decimal,
    volume: u64,
    flags: u32,
}

impl RawTick {
    /// The tick as the wire reports it, its decimals written out as text.
    fn into_market_tick(self) -> MarketTick {
        MarketTick {
            time_ms: self.time_ms,
            bid: self.bid.to_string(),
            ask: self.ask.to_string(),
            last: self.last.to_string(),
            volume: self.volume,
            volume_real: self.volume_real.to_string(),
            flags: self.flags,
        }
    }
}

fn decode_tick(
    reader: &mut BlockReader<'_>,
    previous_time: &mut Option<i64>,
    previous: &mut PreviousMantissas,
) -> Option<RawTick> {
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
    Some(RawTick {
        time_ms,
        bid,
        ask,
        last,
        volume_real,
        volume,
        flags,
    })
}

fn decode_decimal(reader: &mut BlockReader<'_>, previous_mantissa: &mut i64) -> Option<Decimal> {
    let scale = reader.take()?;
    if scale > MAX_DECIMAL_SCALE {
        return None;
    }
    let mantissa = (*previous_mantissa).wrapping_add(reader.zigzag_varint()?);
    *previous_mantissa = mantissa;
    Decimal::try_from_i128_with_scale(i128::from(mantissa), u32::from(scale)).ok()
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
    use trading_core::footprint::TradeWeighting;
    use trading_core::protocol::PriceBasis;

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
    fn a_twenty_eight_digit_decimal_round_trips_or_is_refused_cleanly() {
        // The widest texts a tick can quote: twenty-eight significant digits, whole and scaled, on
        // either side of zero. Each either comes back bit for bit or fails as inexact, never
        // written damaged and never panicking the stack writer.
        let texts = [
            "1234567890123456789012345678",
            "-1234567890123456789012345678",
            "0.1234567890123456789012345678",
        ];
        for text in texts {
            let mut tick = tick_at(0);
            tick.volume_real = text.to_owned();
            match encode(std::slice::from_ref(&tick)) {
                Ok(block) => assert_eq!(
                    decode(&block),
                    Some(vec![tick]),
                    "{text} round trips bit for bit"
                ),
                Err(error) => assert_eq!(
                    error,
                    TickBlockError::InexactDecimal,
                    "{text} is refused as inexact rather than written damaged"
                ),
            }
        }
    }

    #[test]
    fn refuses_bytes_after_the_last_tick() {
        let block = encode(&[tick_at(0)]).expect("a valid tick should encode");
        let mut payload = block[..block.len() - CHECKSUM_BYTES].to_vec();
        payload.push(0);
        assert_eq!(decode(&sealed(payload)), None);
    }

    /// The ticks of `block` that fall in `query_range`, as the whole block reads them.
    fn decoded_in(block: &[u8], query_range: (i64, i64)) -> Vec<MarketTick> {
        decode(block)
            .expect("a valid block decodes")
            .into_iter()
            .filter(|tick| tick.time_ms >= query_range.0 && tick.time_ms < query_range.1)
            .collect()
    }

    /// Ticks a thousand milliseconds apart, `1..=6` thousands on.
    fn ticks_every_thousand() -> Vec<MarketTick> {
        (1..=6).map(|index| tick_at(index * 1_000)).collect()
    }

    #[test]
    fn decode_range_keeps_the_queried_ticks_alone() {
        let block = encode(&ticks_every_thousand()).expect("valid ticks should encode");
        let query_range = (2_000, 5_000);

        let (kept, truncated) = decode_range(&block, (0, 7_000), query_range, usize::MAX)
            .expect("a valid block decodes");

        assert_eq!(kept, decoded_in(&block, query_range));
        assert_eq!(
            kept.iter().map(|tick| tick.time_ms).collect::<Vec<_>>(),
            vec![2_000, 3_000, 4_000],
            "only the ticks the query covers are kept"
        );
        assert!(!truncated, "the query holds no tick past the limit");
    }

    #[test]
    fn decode_range_truncates_the_ticks_past_the_limit_the_query_allows() {
        let block = encode(&ticks_every_thousand()).expect("valid ticks should encode");
        let query_range = (2_000, 5_000);

        let (kept, truncated) =
            decode_range(&block, (0, 7_000), query_range, 2).expect("a valid block decodes");

        assert_eq!(kept, decoded_in(&block, query_range)[..2]);
        assert!(truncated, "the query holds a tick past the limit");

        let (kept, truncated) =
            decode_range(&block, (0, 7_000), query_range, 3).expect("a valid block decodes");
        assert_eq!(kept.len(), 3, "the query's ticks all fit");
        assert!(!truncated, "no queried tick lies past the limit");
    }

    #[test]
    fn decode_range_refuses_a_block_holding_a_tick_outside_its_own_range() {
        let block = encode(&ticks_every_thousand()).expect("valid ticks should encode");

        assert_eq!(
            decode_range(&block, (0, 4_000), (1_000, 4_000), 10),
            None,
            "the tick at 4_000 lies outside the range the block certifies"
        );
    }

    #[test]
    fn decode_range_refuses_a_damaged_tick_the_query_skips() {
        let ticks = [tick_at(0), tick_at(1_000)];
        let block = encode(&ticks).expect("valid ticks should encode");
        let mut payload = block[..block.len() - CHECKSUM_BYTES].to_vec();
        // The first tick starts right after the header: its time delta is one byte, and the scale of
        // its bid is the byte after it.
        payload[HEADER_BYTES + 1] = MAX_DECIMAL_SCALE + 1;
        let damaged = sealed(payload);

        assert_eq!(
            decode_range(&damaged, (0, 2_000), (1_000, 2_000), 10),
            None,
            "a corrupt tick the query leaves out still fails the block"
        );
    }

    /// The rule the priced ranges of these tests decode under: the bid-built read of a feed that
    /// counts whole trades.
    fn bid_trade_count_rule() -> TradeRule {
        TradeRule {
            basis: PriceBasis::Bid,
            weighting: TradeWeighting::TradeCount,
        }
    }

    #[test]
    fn decode_priced_range_keeps_queried_ticks_and_truncates_past_the_limit() {
        let block = encode(&ticks_every_thousand()).expect("valid ticks should encode");
        let query_range = (2_000, 5_000);
        let rule = bid_trade_count_rule();

        let within_limit = decode_priced_range(&block, (0, 7_000), query_range, 10, rule);
        let (kept, answered_ticks, truncated) = within_limit.expect("a valid block decodes");

        assert_eq!(kept.len(), 3, "only the ticks the query covers are kept");
        assert_eq!(answered_ticks, 3, "the query answered three raw ticks");
        assert!(!truncated, "the query holds no tick past the limit");

        let past_limit = decode_priced_range(&block, (0, 7_000), query_range, 2, rule);
        let (kept, answered_ticks, truncated) = past_limit.expect("a valid block decodes");

        assert_eq!(kept.len(), 2, "the query keeps no tick past the limit");
        assert_eq!(answered_ticks, 2, "the query answered two raw ticks");
        assert!(truncated, "the query holds a tick past the limit");
    }

    #[test]
    fn decode_priced_range_refuses_a_block_holding_a_tick_outside_its_own_range() {
        let block = encode(&ticks_every_thousand()).expect("valid ticks should encode");
        let rule = bid_trade_count_rule();
        let refused = decode_priced_range(&block, (0, 4_000), (1_000, 4_000), 10, rule);

        assert_eq!(
            refused, None,
            "the tick at 4_000 lies outside the range the block itself certifies"
        );
    }

    #[test]
    fn decode_priced_range_refuses_bytes_after_the_last_tick() {
        let block = encode(&[tick_at(0)]).expect("a valid tick should encode");
        let mut payload = block[..block.len() - CHECKSUM_BYTES].to_vec();
        payload.push(0);
        let rule = bid_trade_count_rule();
        let refused = decode_priced_range(&sealed(payload), (0, 1_000), (0, 1_000), 10, rule);

        assert_eq!(
            refused, None,
            "bytes after the last tick leave the block unreadable to every query"
        );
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
