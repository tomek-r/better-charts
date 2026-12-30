//! The trades one bar folds in, kept as the delta-varint encoded ticks a chart read already holds:
//! a bar's trades cost about six bytes a trade instead of the forty-eight bytes a [`FootprintTick`]
//! takes, and every trade comes back bit for bit, the scales of its price and its volume included.

use trading_core::footprint::FootprintTick;
use trading_core::tick_bars::PricedTick;

use super::held_ticks::TickChunk;

/// The trades of one bar, encoded in the chunks a chart read keeps its ticks in.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct BarTrades {
    /// The trades of the bar, each kept as the tick of its own trade, oldest first.
    ticks: TickChunk,
}

impl BarTrades {
    /// Keeps `trade` after the trades the bar already folds in.
    pub(crate) fn push(&mut self, trade: FootprintTick) {
        self.ticks.push(&PricedTick {
            time_ms: trade.time_ms,
            price: trade.price,
            trade: Some(trade),
        });
    }

    /// Gives the room the bar's trades hold spare back: a sealed bar is never added to again, so
    /// the room its vector keeps spare is handed back.
    pub(crate) fn seal(&mut self) {
        self.ticks.seal();
    }

    /// How many trades the bar folds in.
    pub(crate) fn len(&self) -> usize {
        self.ticks.len()
    }

    /// Replaces `trades` with every trade the bar folds in, oldest first.
    pub(crate) fn read_into(&self, trades: &mut Vec<FootprintTick>) {
        trades.clear();
        trades.extend(self.ticks.iter_priced().filter_map(|tick| tick.trade));
    }

    /// Every trade the bar folds in, oldest first.
    #[cfg(test)]
    pub(super) fn to_vec(&self) -> Vec<FootprintTick> {
        let mut trades = Vec::with_capacity(self.len());
        self.read_into(&mut trades);
        trades
    }

    /// The bytes the bar's trades are allocated in.
    #[cfg(test)]
    pub(crate) fn allocated_bytes(&self) -> usize {
        self.ticks.allocated_bytes()
    }
}

impl From<&[FootprintTick]> for BarTrades {
    /// The bar of `trades`, oldest first, sealed once every trade is encoded.
    fn from(trades: &[FootprintTick]) -> Self {
        let mut bar_trades = Self::default();
        for &trade in trades {
            bar_trades.push(trade);
        }
        bar_trades.seal();
        bar_trades
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use rust_decimal::Decimal;
    use trading_core::footprint::TickSide;

    /// The instant the cases' first trade arrives at: a whole second of epoch milliseconds, so the
    /// deltas of trades a millisecond apart are whole milliseconds too.
    const FIRST_TRADE_MS: i64 = 1_715_680_800_000;
    /// The trades the byte-budget case holds.
    const TRADE_COUNT: usize = 10_000;
    /// The bytes a trade may cost the encoded bar, which the case must stay under.
    const TRADE_BYTE_BUDGET: usize = 8;
    /// The price the byte-budget case's first trade carries, in the price's own scale's units.
    const PRICE_BASE_MANTISSA: i64 = 2_500_000;
    /// How many price steps the byte-budget case's prices move through.
    const PRICE_STEPS: i64 = 100;
    /// The scale of the byte-budget case's prices.
    const PRICE_SCALE: u32 = 2;
    /// The volume every trade of the byte-budget case moves, in the volume's own scale's units.
    const VOLUME_MANTISSA: i64 = 25;
    /// The scale of the byte-budget case's volumes.
    const VOLUME_SCALE: u32 = 1;
    /// The sides a trade of the byte-budget case cycles through.
    const SIDE_COUNT: usize = 3;

    /// The decimal `text` writes, at the scale it writes it.
    fn dec(text: &str) -> Decimal {
        text.parse().expect("a decimal")
    }

    /// The trade `side` reports at `time_ms`, quoting `price` and moving `volume`.
    fn trade_at(time_ms: i64, price: &str, volume: &str, side: TickSide) -> FootprintTick {
        FootprintTick {
            time_ms,
            price: dec(price),
            volume: dec(volume),
            side,
        }
    }

    /// The instant, price scale and volume scale of every trade, oldest first.
    fn trade_scales(trades: &[FootprintTick]) -> Vec<(i64, u32, u32)> {
        trades
            .iter()
            .map(|trade| (trade.time_ms, trade.price.scale(), trade.volume.scale()))
            .collect()
    }

    #[test]
    fn an_empty_bar_folds_in_no_trade() {
        let bar_trades = BarTrades::default();

        assert_eq!(bar_trades.len(), 0);
        assert!(bar_trades.to_vec().is_empty());
    }

    #[test]
    fn every_side_volume_and_price_scale_round_trips_in_order() {
        let shared_ms = FIRST_TRADE_MS + 10;
        let trades = vec![
            trade_at(FIRST_TRADE_MS, "1.0", "0", TickSide::Buy),
            trade_at(FIRST_TRADE_MS + 1, "1.00", "0.25", TickSide::Sell),
            trade_at(FIRST_TRADE_MS + 2, "25001.7500", "3.50", TickSide::Unknown),
            trade_at(shared_ms, "1.0", "0", TickSide::Buy),
            trade_at(shared_ms, "1.00", "0.0001", TickSide::Sell),
            trade_at(shared_ms, "25001.7500", "3.50", TickSide::Unknown),
            // A trade stamped earlier than the trade before it.
            trade_at(FIRST_TRADE_MS, "1.00", "0.25", TickSide::Sell),
        ];
        let mut bar_trades = BarTrades::default();
        for &trade in &trades {
            bar_trades.push(trade);
        }
        bar_trades.seal();

        let read_back = bar_trades.to_vec();

        assert_eq!(bar_trades.len(), trades.len());
        assert_eq!(read_back, trades, "every trade comes back as it was pushed");
        assert_eq!(
            trade_scales(&read_back),
            trade_scales(&trades),
            "every price and volume keeps the scale it was pushed at"
        );
    }

    #[test]
    fn from_slice_seals_the_trades_and_read_into_replaces_the_output() {
        let trades = vec![
            trade_at(FIRST_TRADE_MS, "25001.75", "1.25", TickSide::Buy),
            trade_at(FIRST_TRADE_MS + 1, "25002.00", "0", TickSide::Sell),
        ];

        let bar_trades = BarTrades::from(trades.as_slice());
        let stale_trade = trade_at(FIRST_TRADE_MS - 1, "1.0", "0.25", TickSide::Unknown);
        let mut read = vec![stale_trade];
        bar_trades.read_into(&mut read);

        assert_eq!(
            read, trades,
            "the stale trade is cleared and the trades stand in order"
        );
        assert_eq!(bar_trades.to_vec(), trades);
    }

    #[test]
    fn ten_thousand_trades_a_tick_apart_cost_under_eight_bytes_each_once_sealed() {
        let trades: Vec<FootprintTick> = (0..TRADE_COUNT)
            .map(|index| {
                let offset = i64::try_from(index).expect("a trade index an i64 counts");
                let price = Decimal::new(PRICE_BASE_MANTISSA + offset % PRICE_STEPS, PRICE_SCALE);
                let side = match index % SIDE_COUNT {
                    0 => TickSide::Buy,
                    1 => TickSide::Sell,
                    _ => TickSide::Unknown,
                };
                FootprintTick {
                    time_ms: FIRST_TRADE_MS + offset,
                    price,
                    volume: Decimal::new(VOLUME_MANTISSA, VOLUME_SCALE),
                    side,
                }
            })
            .collect();
        let mut bar_trades = BarTrades::default();
        for &trade in &trades {
            bar_trades.push(trade);
        }
        bar_trades.seal();

        assert_eq!(bar_trades.len(), TRADE_COUNT);
        assert_eq!(
            bar_trades.to_vec(),
            trades,
            "every trade comes back bit for bit"
        );
        let allocated = bar_trades.allocated_bytes();
        assert!(
            allocated < TRADE_BYTE_BUDGET * TRADE_COUNT,
            "{TRADE_COUNT} trades take {allocated} bytes, past {TRADE_BYTE_BUDGET} bytes a trade"
        );
    }
}
