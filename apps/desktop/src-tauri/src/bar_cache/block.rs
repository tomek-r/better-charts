use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use thiserror::Error;

const BLOCK_VERSION: u8 = 1;
const VERSION_BYTES: usize = 1;
const BAR_COUNT_BYTES: usize = 4;
const HEADER_BYTES: usize = VERSION_BYTES + BAR_COUNT_BYTES;
const DECIMAL_BYTES: usize = 16;
const TIME_MS_BYTES: usize = 8;
const TICK_VOLUME_BYTES: usize = 8;
const SPREAD_BYTES: usize = 4;
const REAL_VOLUME_BYTES: usize = 8;
const PRICE_COUNT: usize = 4;
const BAR_BYTES: usize = TIME_MS_BYTES
    + PRICE_COUNT * DECIMAL_BYTES
    + TICK_VOLUME_BYTES
    + SPREAD_BYTES
    + REAL_VOLUME_BYTES;
const CHECKSUM_BYTES: usize = 8;
const MIN_BLOCK_BYTES: usize = HEADER_BYTES + CHECKSUM_BYTES;
const FNV_OFFSET_BASIS: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;

/// A single history window never needs more bars than this.
pub(super) const MAX_CACHED_BARS: usize = 1000;

/// A bar kept across launches so history redraws before the feed returns.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CachedBar {
    pub(crate) time_ms: i64,
    pub(crate) open: String,
    pub(crate) high: String,
    pub(crate) low: String,
    pub(crate) close: String,
    pub(crate) tick_volume: u64,
    pub(crate) spread: u32,
    pub(crate) real_volume: u64,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub(super) enum BlockError {
    #[error("The block must contain at least one bar.")]
    NoBars,
    #[error("The block contains more bars than a history window can hold.")]
    TooManyBars,
    #[error("A price is not an exact decimal.")]
    InvalidPrice,
    #[error("Bars must be in strictly rising time order.")]
    TimeNotStrictlyRising,
}

/// The trailing checksum keeps a partial write from being replayed.
pub(super) fn encode(bars: &[CachedBar]) -> Result<Vec<u8>, BlockError> {
    validate_bars(bars)?;
    let total_bytes = encoded_len(bars.len()).ok_or(BlockError::TooManyBars)?;
    let mut block = Vec::with_capacity(total_bytes);
    block.push(BLOCK_VERSION);
    let count = u32::try_from(bars.len()).map_err(|_| BlockError::TooManyBars)?;
    block.extend_from_slice(&count.to_le_bytes());
    for bar in bars {
        encode_bar(bar, &mut block)?;
    }
    let checksum = fnv1a_checksum(&block);
    block.extend_from_slice(&checksum.to_le_bytes());
    Ok(block)
}

fn validate_bars(bars: &[CachedBar]) -> Result<(), BlockError> {
    if bars.is_empty() {
        return Err(BlockError::NoBars);
    }
    if bars.len() > MAX_CACHED_BARS {
        return Err(BlockError::TooManyBars);
    }
    let has_non_rising_pair = bars
        .windows(2)
        .any(|pair| pair[0].time_ms >= pair[1].time_ms);
    if has_non_rising_pair {
        return Err(BlockError::TimeNotStrictlyRising);
    }
    Ok(())
}

fn encode_bar(bar: &CachedBar, block: &mut Vec<u8>) -> Result<(), BlockError> {
    block.extend_from_slice(&bar.time_ms.to_le_bytes());
    for price in [&bar.open, &bar.high, &bar.low, &bar.close] {
        let decimal = Decimal::from_str_exact(price).map_err(|_| BlockError::InvalidPrice)?;
        block.extend_from_slice(&decimal.serialize());
    }
    block.extend_from_slice(&bar.tick_volume.to_le_bytes());
    block.extend_from_slice(&bar.spread.to_le_bytes());
    block.extend_from_slice(&bar.real_volume.to_le_bytes());
    Ok(())
}

/// Accepts only blocks whose version, size and checksum agree, so truncated or edited bytes
/// never reach the chart.
pub(super) fn decode(block: &[u8]) -> Option<Vec<CachedBar>> {
    if block.len() < MIN_BLOCK_BYTES {
        return None;
    }
    let version = *block.first()?;
    if version != BLOCK_VERSION {
        return None;
    }
    let count_bytes: [u8; BAR_COUNT_BYTES] =
        block.get(VERSION_BYTES..HEADER_BYTES)?.try_into().ok()?;
    let count = usize::try_from(u32::from_le_bytes(count_bytes)).ok()?;
    if count == 0 || count > MAX_CACHED_BARS {
        return None;
    }
    if encoded_len(count)? != block.len() {
        return None;
    }
    let checksum_start = block.len().checked_sub(CHECKSUM_BYTES)?;
    let payload = block.get(..checksum_start)?;
    let checksum_bytes: [u8; CHECKSUM_BYTES] = block.get(checksum_start..)?.try_into().ok()?;
    if fnv1a_checksum(payload) != u64::from_le_bytes(checksum_bytes) {
        return None;
    }
    let mut bars = Vec::with_capacity(count);
    let mut offset = HEADER_BYTES;
    for _ in 0..count {
        let (bar, next_offset) = decode_bar(payload, offset)?;
        bars.push(bar);
        offset = next_offset;
    }
    Some(bars)
}

fn decode_bar(block: &[u8], offset: usize) -> Option<(CachedBar, usize)> {
    let bar_end = offset.checked_add(BAR_BYTES)?;
    let bar_bytes = block.get(offset..bar_end)?;
    let mut cursor = 0;
    let time_ms = i64::from_le_bytes(take_bytes::<TIME_MS_BYTES>(bar_bytes, &mut cursor)?);
    let open = take_price(bar_bytes, &mut cursor)?;
    let high = take_price(bar_bytes, &mut cursor)?;
    let low = take_price(bar_bytes, &mut cursor)?;
    let close = take_price(bar_bytes, &mut cursor)?;
    let tick_volume = u64::from_le_bytes(take_bytes::<TICK_VOLUME_BYTES>(bar_bytes, &mut cursor)?);
    let spread = u32::from_le_bytes(take_bytes::<SPREAD_BYTES>(bar_bytes, &mut cursor)?);
    let real_volume = u64::from_le_bytes(take_bytes::<REAL_VOLUME_BYTES>(bar_bytes, &mut cursor)?);
    let decoded = CachedBar {
        time_ms,
        open,
        high,
        low,
        close,
        tick_volume,
        spread,
        real_volume,
    };
    Some((decoded, bar_end))
}

fn take_bytes<const LENGTH: usize>(source: &[u8], cursor: &mut usize) -> Option<[u8; LENGTH]> {
    let end = (*cursor).checked_add(LENGTH)?;
    let slice = source.get(*cursor..end)?;
    *cursor = end;
    slice.try_into().ok()
}

/// The block checksum has already accepted these bytes, so deserializing cannot fail.
fn take_price(source: &[u8], cursor: &mut usize) -> Option<String> {
    let bytes = take_bytes::<DECIMAL_BYTES>(source, cursor)?;
    Some(Decimal::deserialize(bytes).to_string())
}

fn encoded_len(bar_count: usize) -> Option<usize> {
    bar_count
        .checked_mul(BAR_BYTES)?
        .checked_add(MIN_BLOCK_BYTES)
}

pub(crate) fn fnv1a_checksum(bytes: &[u8]) -> u64 {
    bytes.iter().fold(FNV_OFFSET_BASIS, |hash, &byte| {
        (hash ^ u64::from(byte)).wrapping_mul(FNV_PRIME)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bar_at(time_ms: i64) -> CachedBar {
        CachedBar {
            time_ms,
            open: "1.0850".to_owned(),
            high: "1.0900".to_owned(),
            low: "1.0800".to_owned(),
            close: "1.0850".to_owned(),
            tick_volume: 42,
            spread: 5,
            real_volume: 100,
        }
    }

    #[test]
    fn round_trips_exact_prices_with_trailing_zeros_and_sign() {
        let mut bars = vec![bar_at(1_000), bar_at(2_000)];
        bars[0].open = "-12.3400".to_owned();
        let block = encode(&bars).expect("valid bars should encode");
        assert_eq!(decode(&block), Some(bars));
    }

    #[test]
    fn refuses_no_bars() {
        assert!(matches!(encode(&[]), Err(BlockError::NoBars)));
    }

    #[test]
    fn refuses_bars_beyond_window_capacity() {
        let bars = (0..=MAX_CACHED_BARS)
            .map(|index| bar_at(i64::try_from(index).expect("index fits in i64")))
            .collect::<Vec<_>>();
        assert!(matches!(encode(&bars), Err(BlockError::TooManyBars)));
    }

    #[test]
    fn refuses_inexact_price() {
        let mut bars = vec![bar_at(1_000)];
        bars[0].close = "1.2345678901234567890123456789012".to_owned();
        assert!(matches!(encode(&bars), Err(BlockError::InvalidPrice)));
    }

    #[test]
    fn refuses_non_rising_times() {
        let equal = vec![bar_at(1_000), bar_at(1_000)];
        let falling = vec![bar_at(2_000), bar_at(1_000)];
        assert!(matches!(
            encode(&equal),
            Err(BlockError::TimeNotStrictlyRising)
        ));
        assert!(matches!(
            encode(&falling),
            Err(BlockError::TimeNotStrictlyRising)
        ));
    }

    #[test]
    fn rejects_unknown_version() {
        let mut block = encode(&[bar_at(1_000)]).expect("valid bar should encode");
        block[0] = BLOCK_VERSION + 1;
        assert_eq!(decode(&block), None);
    }

    #[test]
    fn rejects_every_single_byte_flip() {
        let block = encode(&[bar_at(1_000), bar_at(2_000)]).expect("valid bars should encode");
        for position in 0..block.len() {
            let mut corrupted = block.clone();
            corrupted[position] ^= 1;
            assert_eq!(decode(&corrupted), None, "byte {position} must be rejected");
        }
    }

    #[test]
    fn rejects_every_shorter_length() {
        let block = encode(&[bar_at(1_000), bar_at(2_000)]).expect("valid bars should encode");
        for length in 0..block.len() {
            assert_eq!(
                decode(&block[..length]),
                None,
                "length {length} must be rejected"
            );
        }
    }

    #[test]
    fn rejects_empty_block() {
        assert_eq!(decode(&[]), None);
    }

    #[test]
    fn round_trips_a_full_window() {
        let bars = (0i64..)
            .take(MAX_CACHED_BARS)
            .map(bar_at)
            .collect::<Vec<_>>();
        let block = encode(&bars).expect("a full window should encode");
        assert_eq!(decode(&block), Some(bars));
    }

    #[test]
    fn rejects_a_block_without_bars() {
        let mut block = vec![BLOCK_VERSION, 0, 0, 0, 0];
        let checksum = fnv1a_checksum(&block);
        block.extend_from_slice(&checksum.to_le_bytes());
        assert_eq!(decode(&block), None);
    }
}
