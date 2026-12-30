//! The ticks a chart read keeps for the page before it, kept as delta-varint encoded chunks: a range
//! read keeps every tick of its series, and the bytes its ticks encode in cost a fraction of the 72
//! bytes a [`PricedTick`] takes.
//!
//! Every tick is one header byte naming the side of its trade and what moved since the tick before
//! it, followed by only the deltas that moved: the instant, the price at its own scale, and the
//! volume its trade moved. Nothing is lost — every tick a chunk was given comes back from
//! [`TickChunk::iter_priced`] bit for bit, its trade included, because a trade whose own instant or
//! price is not its tick's is kept whole beside the bytes.
//!
//! The ticks are held in chunks of at most [`CHUNK_MAX_TICKS`], each sealed once it is full, so a walk
//! over a long series holds the bytes of its ticks and not the room a vector keeps spare.

use std::collections::VecDeque;

use rust_decimal::Decimal;
use trading_core::footprint::{FootprintTick, TickSide};
use trading_core::tick_bars::PricedTick;

/// The most ticks one chunk holds: a chunk wide enough that a page of a chart read stays whole, and
/// narrow enough that sealing one keeps little slack.
const CHUNK_MAX_TICKS: usize = 50_000;

/// The header's code for a tick that carries no trade.
const SIDE_NONE: u8 = 0;
/// The header's code for a trade the feed flagged as a buy.
const SIDE_BUY: u8 = 1;
/// The header's code for a trade the feed flagged as a sell.
const SIDE_SELL: u8 = 2;
/// The header's code for a trade whose side the feed flagged neither, leaving the tick rule to decide
/// it.
const SIDE_UNKNOWN: u8 = 3;
/// The bits of the header byte the side's code fills.
const SIDE_CODE_MASK: u8 = 0x03;

/// The header bit of a tick whose price's scale is not the scale of the tick before it.
const FLAG_PRICE_SCALE_CHANGED: u8 = 0x04;
/// The header bit of a tick whose trade moved a volume.
const FLAG_NONZERO_VOLUME: u8 = 0x08;
/// The header bit of a tick whose trade's volume scale is not the scale of the volume before it.
const FLAG_VOL_SCALE_CHANGED: u8 = 0x10;
/// The header bit of a tick whose trade's volume is not the volume of the tick before it.
const FLAG_VOL_DELTA_NONZERO: u8 = 0x20;
/// The header bit of a tick whose instant is not the instant of the tick before it.
const FLAG_TIME_DELTA_NONZERO: u8 = 0x40;
/// The header bit of a tick whose price's mantissa is not the mantissa of the tick before it.
const FLAG_PRICE_DELTA_NONZERO: u8 = 0x80;

/// The bits of a varint byte that carry its payload, and the bit that says another byte follows.
const VARINT_PAYLOAD_BITS: u32 = 7;
const VARINT_PAYLOAD_MASK: u8 = 0x7f;
const VARINT_CONTINUATION: u8 = 0x80;

/// Maximum bytes an unsigned `u128` varint encodes in: `ceil(128 / 7)` at seven payload bits a byte.
const MAX_VARINT_BYTES: usize = 19;

/// One chunk of a hold's ticks, encoded in the order they were kept.
#[derive(Debug, Clone, Default, PartialEq)]
pub(super) struct TickChunk {
    /// How many ticks the chunk encodes.
    len: usize,
    /// The instant of the oldest tick the chunk encodes, and of the newest.
    first_time_ms: Option<i64>,
    last_time_ms: Option<i64>,
    /// The encoded ticks, each as its header byte and the deltas that moved since the tick before it.
    bytes: Vec<u8>,
    /// The trades that do not stand as their own tick's side and volume, with the index of the tick
    /// each belongs to: every trade whose own instant or price differs from its tick's, in tick order.
    overrides: Vec<(usize, FootprintTick)>,
    /// Whether the chunk keeps a tick to count the next one's deltas from.
    has_tail: bool,
    /// The values of the newest tick kept, which the next tick's deltas are counted from.
    tail_time_ms: i64,
    tail_price_mantissa: i128,
    tail_price_scale: u8,
    tail_vol_mantissa: i128,
    tail_vol_scale: u8,
}

impl TickChunk {
    /// A chunk holding no tick.
    pub(super) fn new() -> Self {
        Self {
            len: 0,
            first_time_ms: None,
            last_time_ms: None,
            bytes: Vec::new(),
            overrides: Vec::new(),
            has_tail: false,
            tail_time_ms: 0,
            tail_price_mantissa: 0,
            tail_price_scale: 0,
            tail_vol_mantissa: 0,
            tail_vol_scale: 0,
        }
    }

    /// The ticks of `ticks`, oldest first, encoded in one chunk and sealed.
    pub(super) fn from_priced(ticks: &[PricedTick]) -> Self {
        let mut chunk = Self::new();
        for tick in ticks {
            chunk.push(tick);
        }
        chunk.seal();
        chunk
    }

    /// Gives the room the chunk holds spare back: a sealed chunk is never added to again, so the
    /// room a growing vector keeps spare is handed back.
    pub(super) fn seal(&mut self) {
        self.bytes.shrink_to_fit();
        self.overrides.shrink_to_fit();
    }

    /// Whether the chunk encodes no tick at all.
    pub(super) fn is_empty(&self) -> bool {
        self.len == 0
    }

    /// How many ticks the chunk encodes.
    pub(super) fn len(&self) -> usize {
        self.len
    }

    /// The instant of the oldest tick the chunk encodes.
    pub(super) fn first_time_ms(&self) -> Option<i64> {
        self.first_time_ms
    }

    /// The instant of the newest tick the chunk encodes.
    pub(super) fn last_time_ms(&self) -> Option<i64> {
        self.last_time_ms
    }

    /// Keeps `tick` after the ticks the chunk already encodes.
    pub(super) fn push(&mut self, tick: &PricedTick) {
        let index = self.len;
        let header = self.tick_header(tick);
        self.bytes.push(header);
        self.push_time_delta(tick, header);
        self.push_price_delta(tick, header);
        self.push_volume_delta(tick, header);
        self.remember_tail(tick);
        self.len += 1;
        self.first_time_ms.get_or_insert(tick.time_ms);
        self.last_time_ms = Some(tick.time_ms);
        self.keep_override(index, tick);
    }

    /// Appends `ticks` to this chunk and seals it once it reaches [`CHUNK_MAX_TICKS`].
    fn push_slice(&mut self, ticks: &[PricedTick]) {
        for tick in ticks {
            self.push(tick);
        }
        if self.len >= CHUNK_MAX_TICKS {
            self.seal();
        }
    }

    /// The instants and the prices of the ticks the chunk encodes, oldest first.
    pub(super) fn iter_prices(&self) -> impl Iterator<Item = (i64, Decimal)> + '_ {
        self.iter_priced().map(|tick| (tick.time_ms, tick.price))
    }

    /// Every tick the chunk encodes, oldest first, rebuilt as it was kept.
    pub(super) fn iter_priced(&self) -> impl Iterator<Item = PricedTick> + '_ {
        let mut cursor = ChunkTicks::new(self);
        (0..self.len).map(move |index| cursor.read_next(index))
    }

    /// The bytes the chunk is allocated in: the bytes its ticks encode in and the trades kept whole
    /// beside them.
    #[cfg(test)]
    pub(super) fn allocated_bytes(&self) -> usize {
        self.bytes.capacity()
            + self.overrides.capacity() * std::mem::size_of::<(usize, FootprintTick)>()
    }

    /// The header byte of `tick`: the code of its trade's side and the bit of every one of its values
    /// that moved since the tick before it.
    fn tick_header(&self, tick: &PricedTick) -> u8 {
        let mut header = side_code(tick.trade);
        if tick.time_ms.wrapping_sub(self.tail_time_ms) != 0 {
            header |= FLAG_TIME_DELTA_NONZERO;
        }
        // A chunk's first tick names its price's scale outright, so the scale it starts at is never
        // guessed from the nothing the chunk began with.
        if !self.has_tail || scale_u8(tick.price) != self.tail_price_scale {
            header |= FLAG_PRICE_SCALE_CHANGED;
        }
        if tick.price.mantissa().wrapping_sub(self.tail_price_mantissa) != 0 {
            header |= FLAG_PRICE_DELTA_NONZERO;
        }
        let volume = trade_volume(tick.trade);
        if volume != Decimal::ZERO {
            header |= FLAG_NONZERO_VOLUME;
            if scale_u8(volume) != self.tail_vol_scale {
                header |= FLAG_VOL_SCALE_CHANGED;
            }
            if volume.mantissa().wrapping_sub(self.tail_vol_mantissa) != 0 {
                header |= FLAG_VOL_DELTA_NONZERO;
            }
        }
        header
    }

    /// Appends `tick`'s instant delta while `header` says its instant moved.
    fn push_time_delta(&mut self, tick: &PricedTick, header: u8) {
        if header & FLAG_TIME_DELTA_NONZERO == 0 {
            return;
        }
        let delta = i128::from(tick.time_ms.wrapping_sub(self.tail_time_ms));
        push_varint(zigzag_encode(delta), &mut self.bytes);
    }

    /// Appends the scale and the mantissa delta of `tick`'s price, as `header` says they moved.
    fn push_price_delta(&mut self, tick: &PricedTick, header: u8) {
        if header & FLAG_PRICE_SCALE_CHANGED != 0 {
            self.bytes.push(scale_u8(tick.price));
        }
        if header & FLAG_PRICE_DELTA_NONZERO != 0 {
            let delta = tick.price.mantissa().wrapping_sub(self.tail_price_mantissa);
            push_varint(zigzag_encode(delta), &mut self.bytes);
        }
    }

    /// Appends the scale and the mantissa delta of `tick`'s trade volume, while `header` says a
    /// volume moved and the scale or the mantissa with it.
    fn push_volume_delta(&mut self, tick: &PricedTick, header: u8) {
        let volume = trade_volume(tick.trade);
        if header & FLAG_VOL_SCALE_CHANGED != 0 {
            self.bytes.push(scale_u8(volume));
        }
        if header & FLAG_VOL_DELTA_NONZERO != 0 {
            let delta = volume.mantissa().wrapping_sub(self.tail_vol_mantissa);
            push_varint(zigzag_encode(delta), &mut self.bytes);
        }
    }

    /// Keeps the values of `tick` the next tick's deltas are counted from. A tick whose trade moved no
    /// volume writes none, so the volume its next tick counts from is the nothing the reader holds.
    fn remember_tail(&mut self, tick: &PricedTick) {
        let volume = trade_volume(tick.trade);
        self.has_tail = true;
        self.tail_time_ms = tick.time_ms;
        self.tail_price_mantissa = tick.price.mantissa();
        self.tail_price_scale = scale_u8(tick.price);
        if volume == Decimal::ZERO {
            self.tail_vol_mantissa = 0;
            self.tail_vol_scale = 0;
            return;
        }
        self.tail_vol_mantissa = volume.mantissa();
        self.tail_vol_scale = scale_u8(volume);
    }

    /// Keeps `tick`'s trade whole beside the bytes when it does not stand as the side and the volume
    /// the bytes hold: one quoted at another instant or another price than its own tick.
    fn keep_override(&mut self, index: usize, tick: &PricedTick) {
        let Some(trade) = tick.trade else {
            return;
        };
        if trade.time_ms == tick.time_ms && same_price(trade.price, tick.price) {
            return;
        }
        self.overrides.push((index, trade));
    }
}

/// The ticks one chunk encodes, read back in the order they were kept: the cursors keep the bytes
/// and the trades kept whole each walk once, and the values the deltas are counted from, so every
/// tick costs its header byte and the deltas that moved since the tick before it.
struct ChunkTicks<'chunk> {
    chunk: &'chunk TickChunk,
    /// Where in the chunk's bytes the next tick's header stands.
    byte_cursor: usize,
    /// Where in the chunk's overrides the next trade kept whole stands.
    override_cursor: usize,
    /// The values of the tick read before, which the next tick's deltas are counted from.
    prev_time_ms: i64,
    prev_price_mantissa: i128,
    prev_price_scale: u8,
    prev_vol_mantissa: i128,
    prev_vol_scale: u8,
}

impl<'chunk> ChunkTicks<'chunk> {
    /// The reader of `chunk`, at its first tick.
    fn new(chunk: &'chunk TickChunk) -> Self {
        Self {
            chunk,
            byte_cursor: 0,
            override_cursor: 0,
            prev_time_ms: 0,
            prev_price_mantissa: 0,
            prev_price_scale: 0,
            prev_vol_mantissa: 0,
            prev_vol_scale: 0,
        }
    }

    /// The instant of the tick `header` opens: the instant before it, moved by the delta the bytes
    /// hold while `header` says it moved.
    fn read_time(&mut self, header: u8) -> i64 {
        if header & FLAG_TIME_DELTA_NONZERO == 0 {
            return self.prev_time_ms;
        }
        let delta = zigzag_decode(read_varint(&self.chunk.bytes, &mut self.byte_cursor));
        self.prev_time_ms = self.prev_time_ms.wrapping_add(time_delta_i64(delta));
        self.prev_time_ms
    }

    /// The price of the tick `header` opens: the mantissa and the scale before it, moved by what the
    /// bytes hold while `header` says they moved.
    fn read_price(&mut self, header: u8) -> Decimal {
        if header & FLAG_PRICE_SCALE_CHANGED != 0 {
            self.prev_price_scale = self.chunk.bytes[self.byte_cursor];
            self.byte_cursor += 1;
        }
        if header & FLAG_PRICE_DELTA_NONZERO != 0 {
            let delta = zigzag_decode(read_varint(&self.chunk.bytes, &mut self.byte_cursor));
            self.prev_price_mantissa = self.prev_price_mantissa.wrapping_add(delta);
        }
        decimal_of(self.prev_price_mantissa, self.prev_price_scale)
    }

    /// The volume the tick's trade moved: nothing while `header` says no volume moved, and otherwise
    /// the mantissa and the scale before it, moved by what the bytes hold.
    fn read_volume(&mut self, header: u8) -> Decimal {
        if header & FLAG_NONZERO_VOLUME == 0 {
            self.prev_vol_mantissa = 0;
            self.prev_vol_scale = 0;
            return Decimal::ZERO;
        }
        if header & FLAG_VOL_SCALE_CHANGED != 0 {
            self.prev_vol_scale = self.chunk.bytes[self.byte_cursor];
            self.byte_cursor += 1;
        }
        if header & FLAG_VOL_DELTA_NONZERO != 0 {
            let delta = zigzag_decode(read_varint(&self.chunk.bytes, &mut self.byte_cursor));
            self.prev_vol_mantissa = self.prev_vol_mantissa.wrapping_add(delta);
        }
        decimal_of(self.prev_vol_mantissa, self.prev_vol_scale)
    }

    /// The trade of the tick at `index`, quoted at `time_ms` and `price`: a trade kept whole beside
    /// the bytes wins, and every other trade stands as the side `header` names and the volume it
    /// moved, or as no trade at all while the tick carries none.
    fn trade_at(
        &mut self,
        index: usize,
        time_ms: i64,
        price: Decimal,
        header: u8,
        volume: Decimal,
    ) -> Option<FootprintTick> {
        if let Some(&(at, trade)) = self.chunk.overrides.get(self.override_cursor) {
            if at == index {
                // The trades kept whole stand in tick order, so the cursor walks them once.
                self.override_cursor += 1;
                return Some(trade);
            }
        }
        let side = side_of(header & SIDE_CODE_MASK)?;
        Some(FootprintTick {
            time_ms,
            price,
            volume,
            side,
        })
    }

    /// Reads the tick at `index` from the chunk's byte cursor.
    fn read_next(&mut self, index: usize) -> PricedTick {
        let header = self.chunk.bytes[self.byte_cursor];
        self.byte_cursor += 1;
        let time_ms = self.read_time(header);
        let price = self.read_price(header);
        let volume = self.read_volume(header);
        let trade = self.trade_at(index, time_ms, price, header, volume);
        PricedTick {
            time_ms,
            price,
            trade,
        }
    }
}

/// The ticks a read keeps for the page before it, kept in sealed chunks of encoded ticks instead of as
/// a vector of ticks: a range read keeps every tick of its series, so the hold costs the bytes its
/// ticks encode in and not the whole tick a [`PricedTick`] is.
pub(super) struct HeldTicks {
    /// The chunks the ticks are kept in, oldest first.
    chunks: VecDeque<TickChunk>,
    /// How many ticks every chunk together holds.
    total_len: usize,
}

impl HeldTicks {
    /// No ticks at all.
    pub(super) fn new() -> Self {
        Self {
            chunks: VecDeque::new(),
            total_len: 0,
        }
    }

    /// How many ticks are held.
    pub(super) fn len(&self) -> usize {
        self.total_len
    }

    /// Whether no tick is held at all.
    pub(super) fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// The instant of the oldest tick held.
    pub(super) fn first_time_ms(&self) -> Option<i64> {
        self.chunks.front().and_then(TickChunk::first_time_ms)
    }

    /// The instant of the newest tick held.
    pub(super) fn last_time_ms(&self) -> Option<i64> {
        self.chunks.back().and_then(TickChunk::last_time_ms)
    }

    /// Forgets every tick held.
    pub(super) fn clear(&mut self) {
        self.chunks.clear();
        self.total_len = 0;
    }

    /// The ticks of `ticks`, oldest first, held in chunks of at most [`CHUNK_MAX_TICKS`].
    pub(super) fn from_priced(ticks: Vec<PricedTick>) -> Self {
        let mut held = Self::new();
        held.extend_from_priced(&ticks);
        held
    }

    /// Keeps `ticks`, oldest first, after the ticks already held: the newest chunk takes what it still
    /// holds room for, every full chunk is sealed, and the ticks past it open chunks of their own.
    pub(super) fn extend_from_priced(&mut self, ticks: &[PricedTick]) {
        let mut rest = ticks;
        if let Some(chunk) = self.chunks.back_mut() {
            let room = CHUNK_MAX_TICKS.saturating_sub(chunk.len());
            let taken = rest.len().min(room);
            chunk.push_slice(&rest[..taken]);
            self.total_len += taken;
            rest = &rest[taken..];
        }
        for piece in rest.chunks(CHUNK_MAX_TICKS) {
            let mut chunk = TickChunk::new();
            chunk.push_slice(piece);
            self.total_len += piece.len();
            self.chunks.push_back(chunk);
        }
    }

    /// Puts the ticks of `pages` — newest chunk first — in front of the ticks held, oldest first: a
    /// chunk is sealed already and its bytes are the ticks it holds, so a page moves in whole and no
    /// tick is encoded again.
    pub(super) fn prepend_chunks(&mut self, pages_newest_first: Vec<TickChunk>) {
        for chunk in pages_newest_first {
            if chunk.is_empty() {
                continue;
            }
            self.total_len += chunk.len();
            self.chunks.push_front(chunk);
        }
    }

    /// The ticks of `pages` — newest chunk first — held oldest first.
    pub(super) fn from_chunks_newest_first(pages_newest_first: Vec<TickChunk>) -> Self {
        let mut held = Self::new();
        held.prepend_chunks(pages_newest_first);
        held
    }

    /// The instants and the prices of the ticks held, oldest first.
    pub(super) fn iter_prices(&self) -> impl Iterator<Item = (i64, Decimal)> + '_ {
        self.iter_priced().map(|tick| (tick.time_ms, tick.price))
    }

    /// Every tick held, oldest first, rebuilt as it was kept.
    pub(super) fn iter_priced(&self) -> impl Iterator<Item = PricedTick> + '_ {
        self.chunks.iter().flat_map(|chunk| chunk.iter_priced())
    }

    /// Every tick held, oldest first, rebuilt as it was kept.
    pub(super) fn to_priced_ticks(&self) -> Vec<PricedTick> {
        let mut ticks = Vec::with_capacity(self.total_len);
        ticks.extend(self.iter_priced());
        ticks
    }

    /// The bytes the ticks are allocated in: the chunk slots the deque holds, and every chunk's own
    /// bytes and trades kept whole, so a performance report measures what a read really retains.
    #[cfg(test)]
    pub(super) fn allocated_bytes(&self) -> usize {
        let chunk_slots = self.chunks.capacity() * std::mem::size_of::<TickChunk>();
        self.chunks
            .iter()
            .map(|chunk| chunk.allocated_bytes())
            .fold(chunk_slots, |total, chunk| total.saturating_add(chunk))
    }

    /// The bytes the ticks encode in, before the room the chunk slots keep spare: what a tick costs
    /// the hold, which a case reads to hold the bytes a feed whose trades weigh nothing pays.
    #[cfg(test)]
    pub(super) fn encoded_bytes(&self) -> usize {
        self.chunks.iter().map(|chunk| chunk.bytes.len()).sum()
    }

    /// The trades kept whole beside the bytes, which only a trade off its own tick needs.
    #[cfg(test)]
    pub(super) fn overrides_len(&self) -> usize {
        self.chunks.iter().map(|chunk| chunk.overrides.len()).sum()
    }
}

/// Whether a trade quotes the very price its tick does: the same number at the same scale, so the
/// tick's own price rebuilds the trade's price unchanged. `Decimal`'s equality reads two prices of
/// one value at different scales as equal, which would hand the trade back at its tick's scale.
fn same_price(trade_price: Decimal, price: Decimal) -> bool {
    trade_price == price && trade_price.scale() == price.scale()
}

/// The header's code for `trade`: the side the trade took, or [`SIDE_NONE`] when the tick carries no
/// trade.
fn side_code(trade: Option<FootprintTick>) -> u8 {
    match trade.map(|trade| trade.side) {
        None => SIDE_NONE,
        Some(TickSide::Buy) => SIDE_BUY,
        Some(TickSide::Sell) => SIDE_SELL,
        Some(TickSide::Unknown) => SIDE_UNKNOWN,
    }
}

/// The side the header's `code` names, or `None` when the tick trades nothing.
fn side_of(code: u8) -> Option<TickSide> {
    match code {
        SIDE_BUY => Some(TickSide::Buy),
        SIDE_SELL => Some(TickSide::Sell),
        SIDE_UNKNOWN => Some(TickSide::Unknown),
        _ => None,
    }
}

/// The volume the trade of a tick moved, or nothing when the tick carries no trade.
fn trade_volume(trade: Option<FootprintTick>) -> Decimal {
    trade.map_or(Decimal::ZERO, |trade| trade.volume)
}

/// The scale of `value` as the byte a chunk keeps a scale in: a decimal keeps at most 28 of them.
fn scale_u8(value: Decimal) -> u8 {
    u8::try_from(value.scale()).unwrap_or_default()
}

/// The decimal `mantissa` at `scale` reads as: the encoder writes the mantissa and the scale of a
/// decimal it was given, so only a damaged chunk fails this.
fn decimal_of(mantissa: i128, scale: u8) -> Decimal {
    Decimal::try_from_i128_with_scale(mantissa, u32::from(scale)).unwrap_or(Decimal::ZERO)
}

/// The `i64` a time delta holds: the encoder writes the difference of two `i64` instants, so a delta
/// past that range means a damaged chunk, and the instant then stays at the end of its range.
fn time_delta_i64(delta: i128) -> i64 {
    i64::try_from(delta).unwrap_or(if delta.is_negative() {
        i64::MIN
    } else {
        i64::MAX
    })
}

/// Appends `value` to `bytes` as an unsigned varint: seven bits a byte, the top bit set while more
/// bytes follow.
fn push_varint(mut value: u128, bytes: &mut Vec<u8>) {
    for _ in 0..MAX_VARINT_BYTES {
        let payload = u8::try_from(value & u128::from(VARINT_PAYLOAD_MASK)).unwrap_or_default();
        value >>= VARINT_PAYLOAD_BITS;
        if value == 0 {
            bytes.push(payload);
            return;
        }
        bytes.push(payload | VARINT_CONTINUATION);
    }
}

/// The unsigned varint `bytes` holds at `cursor`, moving the cursor past it.
fn read_varint(bytes: &[u8], cursor: &mut usize) -> u128 {
    let mut value = 0u128;
    let mut shift = 0u32;
    for _ in 0..MAX_VARINT_BYTES {
        let byte = bytes[*cursor];
        *cursor += 1;
        value |= u128::from(byte & VARINT_PAYLOAD_MASK) << shift;
        if byte & VARINT_CONTINUATION == 0 {
            return value;
        }
        shift += VARINT_PAYLOAD_BITS;
    }
    value
}

/// The zigzag encoding of `value`: a signed value folded so a small magnitude of either sign makes a
/// small unsigned varint — `-1` folds to `1` and `1` to `2` — with the sign in the low bit.
fn zigzag_encode(value: i128) -> u128 {
    let magnitude = value.unsigned_abs();
    if value < 0 {
        magnitude.wrapping_shl(1).wrapping_sub(1)
    } else {
        magnitude.wrapping_shl(1)
    }
}

/// The signed value `encoded` folds, the inverse of [`zigzag_encode`].
fn zigzag_decode(encoded: u128) -> i128 {
    let magnitude = encoded >> 1;
    if encoded & 1 == 0 {
        i128::from_ne_bytes(magnitude.to_ne_bytes())
    } else {
        i128::from_ne_bytes((!magnitude).to_ne_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The instant the cases' first tick arrives at: a whole second of epoch milliseconds, so the
    /// deltas of ticks a millisecond apart are whole milliseconds too.
    const FIRST_TICK_MS: i64 = 1_715_680_800_000;
    /// The ticks the byte-budget case holds: one chunk full, as a page of a range read carries.
    const REALISTIC_TICKS: usize = 50_000;
    /// The bytes a held tick may cost the read, which the encoded chunks must stay under.
    const HELD_TICK_BYTE_BUDGET: usize = 8;

    /// The decimal `text` writes, at the scale it writes it.
    fn dec(text: &str) -> Decimal {
        text.parse().expect("a decimal")
    }

    /// A tick at `time_ms` quoting `price`, carrying no trade.
    fn priced_tick(time_ms: i64, price: &str) -> PricedTick {
        PricedTick {
            time_ms,
            price: dec(price),
            trade: None,
        }
    }

    /// `count` ticks a millisecond apart from `first_ms`, all quoting `price` and carrying no trade.
    fn ticks_apart(count: i64, first_ms: i64, price: &str) -> Vec<PricedTick> {
        (0..count)
            .map(|offset| priced_tick(first_ms + offset, price))
            .collect()
    }

    /// The trade `side` reports at its own tick's instant and price, moving `volume`.
    fn trade_at(time_ms: i64, price: &str, volume: &str, side: TickSide) -> FootprintTick {
        FootprintTick {
            time_ms,
            price: dec(price),
            volume: dec(volume),
            side,
        }
    }

    /// Asserts that `ticks` come back from `held` bit for bit: the same ticks in the same order, with
    /// every decimal at the scale it was kept at.
    fn assert_round_trips(held: &HeldTicks, ticks: &[PricedTick]) {
        let rebuilt = held.to_priced_ticks();
        assert_eq!(rebuilt, ticks, "every tick comes back as it was kept");
        let price_scales = |ticks: &[PricedTick]| -> Vec<u32> {
            ticks.iter().map(|tick| tick.price.scale()).collect()
        };
        assert_eq!(
            price_scales(&rebuilt),
            price_scales(ticks),
            "every price keeps its scale"
        );
        let trade_scales = |ticks: &[PricedTick]| -> Vec<(i64, u32, u32)> {
            ticks
                .iter()
                .filter_map(|tick| {
                    let trade = tick.trade?;
                    Some((trade.time_ms, trade.price.scale(), trade.volume.scale()))
                })
                .collect()
        };
        assert_eq!(
            trade_scales(&rebuilt),
            trade_scales(ticks),
            "every trade keeps the scales of its price and its volume"
        );
    }

    #[test]
    fn an_empty_hold_keeps_no_tick() {
        let held = HeldTicks::from_priced(Vec::new());

        assert!(held.is_empty());
        assert_eq!(held.len(), 0);
        assert_eq!(held.first_time_ms(), None);
        assert_eq!(held.last_time_ms(), None);
        assert!(held.to_priced_ticks().is_empty());
        assert_eq!(held.allocated_bytes(), 0);
    }

    #[test]
    fn a_chunk_round_trips_a_single_tick_and_its_trade() {
        let ticks = [PricedTick {
            time_ms: FIRST_TICK_MS,
            price: dec("25001.75"),
            trade: Some(trade_at(FIRST_TICK_MS, "25001.75", "1.25", TickSide::Buy)),
        }];

        let chunk = TickChunk::from_priced(&ticks);
        let held = HeldTicks::from_priced(ticks.to_vec());

        assert_eq!(chunk.len(), 1);
        assert_eq!(chunk.first_time_ms(), Some(FIRST_TICK_MS));
        assert_eq!(chunk.last_time_ms(), Some(FIRST_TICK_MS));
        assert_eq!(chunk.iter_priced().collect::<Vec<_>>(), ticks);
        assert_eq!(
            chunk.iter_prices().collect::<Vec<_>>(),
            vec![(FIRST_TICK_MS, dec("25001.75"))]
        );
        assert_round_trips(&held, &ticks);
    }

    #[test]
    fn trade_count_ticks_of_every_side_round_trip_with_no_volume() {
        let sides = [TickSide::Buy, TickSide::Sell, TickSide::Unknown];
        let mut ticks = ticks_apart(9, FIRST_TICK_MS, "25001.75");
        for (index, tick) in ticks.iter_mut().enumerate() {
            tick.trade = Some(FootprintTick {
                time_ms: tick.time_ms,
                price: tick.price,
                volume: Decimal::ZERO,
                side: sides[index % sides.len()],
            });
        }

        let held = HeldTicks::from_priced(ticks.clone());

        assert_eq!(
            held.iter_priced()
                .filter(|tick| tick.trade.is_some())
                .count(),
            ticks.len(),
            "every tick keeps the trade it carried"
        );
        assert_round_trips(&held, &ticks);
    }

    #[test]
    fn real_volume_trades_round_trip_with_the_scales_their_volumes_carry() {
        let prices = ["25001.75", "25001.80", "25001.70", "25001.90"];
        let volumes = ["0.25", "3.50", "100", "0.0001"];
        let ticks: Vec<PricedTick> = prices
            .iter()
            .zip(volumes)
            .enumerate()
            .map(|(index, (&price, volume))| {
                let time_ms =
                    FIRST_TICK_MS + i64::try_from(index).expect("a tick index an i64 counts");
                PricedTick {
                    time_ms,
                    price: dec(price),
                    trade: Some(trade_at(time_ms, price, volume, TickSide::Sell)),
                }
            })
            .collect();

        let held = HeldTicks::from_priced(ticks.clone());

        assert_round_trips(&held, &ticks);
    }

    #[test]
    fn ticks_of_mixed_scales_and_extreme_mantissas_round_trip() {
        // A decimal's widest price, and the widest below zero: the deltas between them run past what
        // an `i64` mantissa could carry.
        let widest = "79228162514264337593543950335";
        let smallest = "0.0000000000000000000000000001";
        let ticks = vec![
            PricedTick {
                time_ms: FIRST_TICK_MS,
                price: dec(smallest),
                trade: Some(trade_at(FIRST_TICK_MS, smallest, smallest, TickSide::Buy)),
            },
            PricedTick {
                time_ms: FIRST_TICK_MS + 1,
                price: dec(widest),
                trade: Some(trade_at(FIRST_TICK_MS + 1, widest, widest, TickSide::Sell)),
            },
            PricedTick {
                time_ms: FIRST_TICK_MS + 2,
                price: dec(&format!("-{widest}")),
                trade: None,
            },
            PricedTick {
                time_ms: FIRST_TICK_MS + 3,
                price: dec("1.0"),
                trade: Some(trade_at(
                    FIRST_TICK_MS + 3,
                    "1.0",
                    smallest,
                    TickSide::Unknown,
                )),
            },
        ];

        let held = HeldTicks::from_priced(ticks.clone());

        assert_round_trips(&held, &ticks);
    }

    #[test]
    fn a_trade_off_its_own_tick_is_kept_whole_and_comes_back_unchanged() {
        let ticks = vec![
            PricedTick {
                time_ms: FIRST_TICK_MS,
                price: dec("25001.75"),
                trade: Some(trade_at(FIRST_TICK_MS, "25001.75", "1.25", TickSide::Buy)),
            },
            // A trade reporting another instant than its tick's.
            PricedTick {
                time_ms: FIRST_TICK_MS + 1,
                price: dec("25002.00"),
                trade: Some(trade_at(
                    FIRST_TICK_MS + 5,
                    "25002.00",
                    "2.50",
                    TickSide::Sell,
                )),
            },
            PricedTick {
                time_ms: FIRST_TICK_MS + 2,
                price: dec("25002.00"),
                trade: Some(trade_at(
                    FIRST_TICK_MS + 2,
                    "25002.00",
                    "1",
                    TickSide::Unknown,
                )),
            },
            // A trade quoting its tick's value at another scale, which its tick cannot rebuild.
            PricedTick {
                time_ms: FIRST_TICK_MS + 3,
                price: dec("25002.25"),
                trade: Some(trade_at(
                    FIRST_TICK_MS + 3,
                    "25002.2500",
                    "3",
                    TickSide::Buy,
                )),
            },
            priced_tick(FIRST_TICK_MS + 4, "25002.25"),
        ];

        let held = HeldTicks::from_priced(ticks.clone());

        assert_eq!(
            held.chunks
                .iter()
                .map(|chunk| chunk.overrides.len())
                .sum::<usize>(),
            2,
            "the trades off their own tick are kept whole beside the bytes"
        );
        assert_round_trips(&held, &ticks);
    }

    #[test]
    fn ticks_past_a_chunk_s_room_go_on_in_a_second_chunk() {
        let ticks = ticks_apart(
            i64::try_from(CHUNK_MAX_TICKS).expect("a chunk's tick count an i64 counts") + 5,
            FIRST_TICK_MS,
            "25001.75",
        );

        let held = HeldTicks::from_priced(ticks.clone());

        assert_eq!(held.len(), ticks.len());
        assert_eq!(
            held.chunks.len(),
            2,
            "the ticks past one chunk's room open a second"
        );
        assert_eq!(held.first_time_ms(), ticks.first().map(|tick| tick.time_ms));
        assert_eq!(held.last_time_ms(), ticks.last().map(|tick| tick.time_ms));
        assert_round_trips(&held, &ticks);
    }

    #[test]
    fn prepended_chunks_stand_oldest_first_in_front_of_the_ticks_already_held() {
        let held_ticks = ticks_apart(2, FIRST_TICK_MS, "25002.00");
        let newer_page = ticks_apart(2, FIRST_TICK_MS - 1_000, "25001.75");
        let oldest_page = ticks_apart(2, FIRST_TICK_MS - 2_000, "25001.50");
        let appended = ticks_apart(2, FIRST_TICK_MS + 1_000, "25002.25");
        let mut held = HeldTicks::from_priced(held_ticks.clone());

        // The older pages come newest first, as an older range walk collects them.
        held.prepend_chunks(vec![
            TickChunk::from_priced(&newer_page),
            TickChunk::from_priced(&oldest_page),
        ]);
        held.extend_from_priced(&appended);

        let mut expected = oldest_page;
        expected.extend(newer_page);
        expected.extend(held_ticks);
        expected.extend(appended);
        assert_eq!(held.len(), expected.len());
        assert_round_trips(&held, &expected);
    }

    #[test]
    fn clearing_a_hold_forgets_every_tick_it_kept() {
        let mut held = HeldTicks::from_priced(ticks_apart(4, FIRST_TICK_MS, "25001.75"));

        held.clear();

        assert!(held.is_empty());
        assert_eq!(held.len(), 0);
        assert_eq!(held.first_time_ms(), None);
        assert_eq!(held.last_time_ms(), None);
        assert!(held.to_priced_ticks().is_empty());
    }

    /// The ticks the byte-budget case holds: a realistic feed's page, each tick a few milliseconds
    /// after the one before it, moving a quarter of a point every tick and a lot or two of volume.
    fn realistic_ticks(count: i64) -> Vec<PricedTick> {
        (0..count)
            .map(|index| {
                let price = dec("25000.00") + dec("0.25") * Decimal::from(index % 100);
                let time_ms = FIRST_TICK_MS + index * 7;
                let side = if index % 2 == 0 {
                    TickSide::Buy
                } else {
                    TickSide::Sell
                };
                PricedTick {
                    time_ms,
                    price,
                    trade: Some(FootprintTick {
                        time_ms,
                        price,
                        volume: Decimal::from(1 + index % 3),
                        side,
                    }),
                }
            })
            .collect()
    }

    #[test]
    fn fifty_thousand_realistic_ticks_are_held_in_less_than_eight_bytes_a_tick() {
        let ticks =
            realistic_ticks(i64::try_from(REALISTIC_TICKS).expect("a tick count an i64 counts"));

        let held = HeldTicks::from_priced(ticks.clone());

        assert_eq!(held.len(), REALISTIC_TICKS);
        assert_round_trips(&held, &ticks);
        let allocated = held.allocated_bytes();
        assert!(
            allocated < HELD_TICK_BYTE_BUDGET * REALISTIC_TICKS,
            "{REALISTIC_TICKS} ticks take {allocated} bytes, past {HELD_TICK_BYTE_BUDGET} bytes a tick"
        );
    }

    #[test]
    fn prepending_an_empty_chunk_leaves_held_chunks_unchanged() {
        let mut held = HeldTicks::from_priced(ticks_apart(2, FIRST_TICK_MS, "25001.75"));

        held.prepend_chunks(vec![TickChunk::new()]);

        assert_eq!(
            held.chunks.len(),
            1,
            "a chunk holding no tick is not put in front of the ticks held"
        );
        assert_eq!(held.len(), 2);
        assert_eq!(held.first_time_ms(), Some(FIRST_TICK_MS));
    }

    #[test]
    fn full_chunk_seals_and_partial_trailing_chunk_stays_open_for_extend() {
        let full = ticks_apart(
            i64::try_from(CHUNK_MAX_TICKS).expect("a chunk's tick count an i64 counts"),
            FIRST_TICK_MS,
            "25001.75",
        );
        let mut sealed = HeldTicks::new();
        sealed.extend_from_priced(&full);

        assert_eq!(sealed.chunks.len(), 1);
        let (sealed_bytes, sealed_capacity) = held_chunk_bytes(&sealed);
        assert_eq!(
            sealed_capacity, sealed_bytes,
            "a chunk full of ticks is sealed and hands the room it kept spare back"
        );

        let mut partial = HeldTicks::new();
        partial.extend_from_priced(&ticks_apart(20, FIRST_TICK_MS, "25001.75"));

        assert_eq!(partial.chunks.len(), 1);
        let (held_bytes, capacity) = held_chunk_bytes(&partial);
        assert!(
            capacity > held_bytes,
            "the chunk a walk is still filling keeps room spare: {capacity} bytes for {held_bytes}"
        );

        partial.extend_from_priced(&ticks_apart(5, FIRST_TICK_MS + 20, "25001.75"));

        assert_eq!(
            partial.chunks.len(),
            1,
            "the newest chunk still holds room, so the ticks stay in it"
        );
        assert_eq!(partial.len(), 25);
    }

    /// The bytes the only chunk of `held` encodes in, and the room it is allocated in.
    fn held_chunk_bytes(held: &HeldTicks) -> (usize, usize) {
        let bytes = &held.chunks[0].bytes;
        (bytes.len(), bytes.capacity())
    }

    #[test]
    fn time_delta_clamps_out_of_range_values_to_their_signed_bound() {
        assert_eq!(
            time_delta_i64(i128::from(i64::MIN) - 1),
            i64::MIN,
            "a delta below the range of an i64 stays at the earliest instant"
        );
        assert_eq!(
            time_delta_i64(i128::from(i64::MAX) + 1),
            i64::MAX,
            "a delta above the range of an i64 stays at the latest instant"
        );
    }

    #[test]
    fn zigzag_encodes_and_decodes_zero_and_signed_values() {
        assert_eq!(zigzag_encode(0), 0);
        assert_eq!(zigzag_decode(0), 0);
        assert_eq!(zigzag_encode(-1), 1);
        assert_eq!(zigzag_encode(1), 2);
    }
}
