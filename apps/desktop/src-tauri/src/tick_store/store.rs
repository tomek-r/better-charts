use std::collections::BTreeMap;
use std::io;
use std::num::NonZeroU64;
use std::path::Path;

use sqlite_store::{rusqlite, Migration, SqliteDatabase, StoreError};
use thiserror::Error;
use trading_core::footprint::TradeRule;
use trading_core::protocol::{MarketTick, TickHistoryRequest, TickHistorySnapshot};
use trading_core::tick_bars::PricedTick;

use super::block::{decode, decode_priced_range, decode_range, encode, TickBlockError};
use super::size_limit::SizeLimit;
use crate::disposable_database::open_disposable;

const APPLICATION_ID: i32 = 0x4243_5431;
const SCHEMA_VERSION: u32 = 1;
const REQUEST_ID: &str = "tick-store";
/// The file beside the database that keeps the store's size limit, outside the
/// database because the database file is replaced when SQLite cannot use it.
const SIZE_LIMIT_FILE_NAME: &str = "tick-store-limit.json";
/// The limit is trimmed to nine tenths of itself once the store is over it: the
/// freed room holds the next pages, so a full store does not delete on every save.
const TRIM_TARGET_NUMERATOR: u64 = 9;
const TRIM_TARGET_DENOMINATOR: u64 = 10;

/// The ticks one block answers: its kept ticks, how many raw ticks of the query it answered, and
/// whether it held a query tick past the limit.
type DecodedBlock<T> = Option<(Vec<T>, usize, bool)>;

const SCHEMA_SQL: &str = "\
CREATE TABLE tick_blocks (
    account_key TEXT NOT NULL,
    symbol TEXT NOT NULL,
    from_ms INTEGER NOT NULL,
    to_ms INTEGER NOT NULL,
    tick_size TEXT NOT NULL,
    ticks BLOB NOT NULL,
    PRIMARY KEY (account_key, symbol, from_ms),
    CHECK (from_ms < to_ms)
) STRICT";

const MIGRATIONS: &[Migration] = &[Migration {
    target_version: SCHEMA_VERSION,
    apply: create_tick_schema,
}];

const SELECT_OVERLAPPING_RANGES_SQL: &str = "\
SELECT from_ms, to_ms FROM tick_blocks
WHERE account_key = ?1 AND symbol = ?2 AND to_ms > ?3 AND from_ms < ?4
ORDER BY from_ms";

const SELECT_OVERLAPPING_BLOCKS_SQL: &str = "\
SELECT from_ms, to_ms, tick_size, ticks FROM tick_blocks
WHERE account_key = ?1 AND symbol = ?2 AND to_ms > ?3 AND from_ms < ?4
ORDER BY from_ms";

const HAS_OTHER_TICK_SIZE_SQL: &str = "\
SELECT EXISTS(
    SELECT 1 FROM tick_blocks
    WHERE account_key = ?1 AND symbol = ?2 AND tick_size <> ?3
)";

const DELETE_SYMBOL_BLOCKS_SQL: &str = "\
DELETE FROM tick_blocks WHERE account_key = ?1 AND symbol = ?2";

const DELETE_DAMAGED_BLOCK_SQL: &str = "\
DELETE FROM tick_blocks
WHERE account_key = ?1 AND symbol = ?2 AND from_ms = ?3 AND ticks = ?4";

const DELETE_ALL_BLOCKS_SQL: &str = "DELETE FROM tick_blocks";

/// Deletes the blocks whose account key belongs to the queried server, cut out
/// the same way as `broker_server`; equality keeps `%` and `_` literal.
const DELETE_BROKER_BLOCKS_SQL: &str = "\
DELETE FROM tick_blocks
WHERE substr(account_key, instr(account_key, '@') + 1) = ?1";

const INSERT_BLOCK_SQL: &str = "\
INSERT INTO tick_blocks (account_key, symbol, from_ms, to_ms, tick_size, ticks)
VALUES (?1, ?2, ?3, ?4, ?5, ?6)";

const TOTAL_TICK_BYTES_SQL: &str = "SELECT coalesce(sum(length(ticks)), 0) FROM tick_blocks";

const OLDEST_BLOCK_BYTES_SQL: &str = "\
SELECT rowid, length(ticks) FROM tick_blocks
ORDER BY from_ms, rowid";

const DELETE_BLOCK_BY_ROWID_SQL: &str = "DELETE FROM tick_blocks WHERE rowid = ?1";

/// One row per account key: the bytes its stored blocks hold. Grouping by the
/// bare key lets SQLite walk the primary-key index and take each blob's length
/// from its row header; grouping by a computed server key sorts every row whole,
/// tick blobs included.
const ACCOUNT_SIZES_SQL: &str = "\
SELECT account_key, coalesce(sum(length(ticks)), 0)
FROM tick_blocks
GROUP BY account_key";

/// Errors raised while reading or writing stored ticks.
#[derive(Debug, Error)]
pub(super) enum TickStoreError {
    #[error(transparent)]
    Block(#[from] TickBlockError),
    #[error(transparent)]
    Store(#[from] StoreError),
    #[error("Could not save the size limit of the stored ticks: {0}")]
    SizeLimit(io::Error),
}

/// The bytes the stored ticks of one broker server hold.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BrokerTickSize {
    pub(crate) server: String,
    pub(crate) bytes: u64,
}

/// One answered page of stored ticks, priced and traded as the chart's tick walk reads them: the raw
/// ticks are never written back out as wire text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PricedTickPage {
    pub(crate) request_id: String,
    pub(crate) symbol: String,
    pub(crate) from_ms: i64,
    pub(crate) to_ms: i64,
    pub(crate) complete: bool,
    /// How many raw ticks of the query the page answered, the priced ticks some of them dropped
    /// included.
    pub(crate) answered_ticks: usize,
    pub(crate) priced: Vec<PricedTick>,
}

/// Raw ticks stored as binary blocks in a disposable SQLite file.
pub(super) struct TickStore {
    database: SqliteDatabase,
    size_limit: SizeLimit,
}

impl TickStore {
    /// Opens the store, replacing the file when SQLite cannot use it, and loads the
    /// size limit kept beside it.
    pub(super) fn open(path: &Path) -> Result<Self, StoreError> {
        let database = open_disposable(path, APPLICATION_ID, MIGRATIONS)?;
        let size_limit = SizeLimit::load(path.with_file_name(SIZE_LIMIT_FILE_NAME));
        Ok(Self {
            database,
            size_limit,
        })
    }

    /// Stores the ticks of the range the page certifies, cut at the settled time.
    ///
    /// A complete page certifies its whole range; a cut page may end inside its last
    /// millisecond, so it certifies only up to its last tick. A page without ticks
    /// certifies nothing, complete or not: it may come from a terminal that has not
    /// loaded that history yet, so silence is certified only around ticks of the
    /// same page.
    pub(super) fn save(
        &self,
        account_key: &str,
        page: &TickHistorySnapshot,
        settled_before_ms: i64,
    ) -> Result<(), TickStoreError> {
        let Some(range) = certified_range(page, settled_before_ms) else {
            return Ok(());
        };
        let mut encode_error: Option<TickBlockError> = None;
        self.database.write(|connection| {
            let tick_size_changed = has_other_tick_size(connection, account_key, page)?;
            let covered = if tick_size_changed {
                Vec::new()
            } else {
                overlapping_ranges(connection, account_key, page, range)?
            };
            let blocks = match encode_gap_blocks(&page.ticks, &uncovered_gaps(range, &covered)) {
                Ok(blocks) => blocks,
                Err(error) => {
                    encode_error = Some(error);
                    return Ok(());
                }
            };
            if tick_size_changed {
                delete_symbol_blocks(connection, account_key, page.symbol.as_str())?;
            }
            insert_blocks(connection, account_key, page, &blocks)?;
            if blocks.is_empty() {
                return Ok(());
            }
            if let Some(max_bytes) = self.size_limit.max_bytes() {
                // SQLite reuses the freed pages, so no space reclaim is needed here.
                delete_oldest_over(connection, max_bytes)?;
            }
            Ok(())
        })?;
        match encode_error {
            Some(error) => Err(error.into()),
            None => Ok(()),
        }
    }

    /// Answers the request from the stored blocks, or None when they leave a hole.
    ///
    /// Decoding stops once the range holds more ticks than the request allows. A block
    /// that does not decode or holds a tick outside its own range is deleted.
    pub(super) fn answer(
        &self,
        account_key: &str,
        request: &TickHistoryRequest,
    ) -> Result<Option<TickHistorySnapshot>, TickStoreError> {
        let collected = self.stored_page(
            account_key,
            request,
            |block, valid_range, query_range, allowed| {
                let (ticks, truncated) = decode_range(block, valid_range, query_range, allowed)?;
                let answered_ticks = ticks.len();
                Some((ticks, answered_ticks, truncated))
            },
        )?;
        let Some(collected) = collected else {
            return Ok(None);
        };
        Ok(Some(TickHistorySnapshot {
            request_id: REQUEST_ID.to_owned(),
            symbol: request.symbol.clone(),
            from_ms: request.from_ms,
            to_ms: request.to_ms,
            tick_size: collected.tick_size,
            complete: collected.complete,
            synchronized: true,
            ticks: collected.ticks,
        }))
    }

    /// Answers `request` with the stored ticks priced and traded for `rule`, or None when the blocks
    /// leave a hole. A block that does not decode or holds a tick outside its own range is deleted,
    /// exactly as in [`Self::answer`].
    pub(super) fn answer_priced(
        &self,
        account_key: &str,
        request: &TickHistoryRequest,
        rule: TradeRule,
    ) -> Result<Option<PricedTickPage>, TickStoreError> {
        let collected = self.stored_page(
            account_key,
            request,
            |block, valid_range, query_range, allowed| {
                decode_priced_range(block, valid_range, query_range, allowed, rule)
            },
        )?;
        let Some(collected) = collected else {
            return Ok(None);
        };
        Ok(Some(PricedTickPage {
            request_id: REQUEST_ID.to_owned(),
            symbol: request.symbol.clone(),
            from_ms: request.from_ms,
            to_ms: request.to_ms,
            complete: collected.complete,
            answered_ticks: collected.answered_ticks,
            priced: collected.ticks,
        }))
    }

    /// Returns the bytes each broker server holds over all its accounts and
    /// symbols, sorted by server.
    pub(super) fn broker_sizes(&self) -> Result<Vec<BrokerTickSize>, StoreError> {
        self.database.read(|connection| {
            let mut statement = connection.prepare(ACCOUNT_SIZES_SQL)?;
            let mut rows = statement.query([])?;
            let mut bytes_per_server: BTreeMap<String, u64> = BTreeMap::new();
            while let Some(row) = rows.next()? {
                let account_key: String = row.get(0)?;
                let bytes = u64::try_from(row.get::<_, i64>(1)?).unwrap_or_default();
                *bytes_per_server
                    .entry(broker_server(&account_key).to_owned())
                    .or_default() += bytes;
            }
            Ok(bytes_per_server
                .into_iter()
                .map(|(server, bytes)| BrokerTickSize { server, bytes })
                .collect())
        })
    }

    /// Deletes every stored block and reclaims the disk space they used.
    pub(super) fn clear(&self) -> Result<(), StoreError> {
        self.delete_blocks(DELETE_ALL_BLOCKS_SQL, rusqlite::params![])
    }

    /// Deletes the blocks of every account on `server` and reclaims their disk space.
    pub(super) fn clear_broker(&self, server: &str) -> Result<(), StoreError> {
        self.delete_blocks(DELETE_BROKER_BLOCKS_SQL, rusqlite::params![server])
    }

    /// Answers the maximum bytes the stored ticks may hold, or None when the store
    /// has no limit.
    pub(super) fn size_limit(&self) -> Option<NonZeroU64> {
        self.size_limit.max_bytes()
    }

    /// Stores `max_bytes` as the maximum bytes the stored ticks may hold, trimming
    /// the stored ticks at once and reclaiming their disk space; None removes the
    /// limit and deletes nothing.
    pub(super) fn set_size_limit(
        &self,
        max_bytes: Option<NonZeroU64>,
    ) -> Result<(), TickStoreError> {
        self.size_limit
            .replace(max_bytes)
            .map_err(TickStoreError::SizeLimit)?;
        let Some(max_bytes) = max_bytes else {
            return Ok(());
        };
        let trimmed = self
            .database
            .write(|connection| Ok(delete_oldest_over(connection, max_bytes)?))?;
        if trimmed {
            self.database.reclaim_space()?;
        }
        Ok(())
    }

    fn delete_blocks(&self, sql: &str, params: &[&dyn rusqlite::ToSql]) -> Result<(), StoreError> {
        self.database.write(|connection| {
            connection.execute(sql, params)?;
            Ok(())
        })?;
        self.database.reclaim_space()
    }

    /// The stored ticks `decode_block` reads from the blocks covering `request`, or `None` when the
    /// blocks leave a hole. A block that does not decode or holds a tick outside its own range is
    /// deleted.
    fn stored_page<T>(
        &self,
        account_key: &str,
        request: &TickHistoryRequest,
        decode_block: impl Fn(&[u8], (i64, i64), (i64, i64), usize) -> DecodedBlock<T>,
    ) -> Result<Option<CollectedTicks<T>>, TickStoreError> {
        if request.from_ms >= request.to_ms {
            return Ok(None);
        }
        match self.scan(account_key, request, decode_block)? {
            ScanOutcome::Uncovered => Ok(None),
            ScanOutcome::Damaged {
                from_ms,
                block_bytes,
            } => {
                delete_damaged_block(
                    &self.database,
                    account_key,
                    request.symbol.as_str(),
                    from_ms,
                    &block_bytes,
                )?;
                Ok(None)
            }
            ScanOutcome::Covered(collected) => Ok(Some(collected)),
        }
    }

    /// Reads the blocks covering `request` through `decode_block`, which answers each block's kept
    /// ticks, how many raw ticks of the query the block answered, and whether the block held a query
    /// tick past the limit.
    ///
    /// The coverage checks and the `tick_size` consistency check are the same for every kind of tick
    /// read, so every block of the request is read before any answer is built.
    fn scan<T>(
        &self,
        account_key: &str,
        request: &TickHistoryRequest,
        decode_block: impl Fn(&[u8], (i64, i64), (i64, i64), usize) -> DecodedBlock<T>,
    ) -> Result<ScanOutcome<T>, StoreError> {
        self.database.read(|connection| {
            let mut statement = connection.prepare(SELECT_OVERLAPPING_BLOCKS_SQL)?;
            let mut rows = statement.query(rusqlite::params![
                account_key,
                request.symbol.as_str(),
                request.from_ms,
                request.to_ms,
            ])?;
            let max_ticks = usize::try_from(request.max_ticks).unwrap_or(usize::MAX);
            let mut cursor_ms = request.from_ms;
            let mut tick_size: Option<String> = None;
            let mut ticks: Vec<T> = Vec::new();
            let mut answered_ticks = 0usize;
            let mut complete = true;
            while let Some(row) = rows.next()? {
                let row_from_ms: i64 = row.get(0)?;
                let row_to_ms: i64 = row.get(1)?;
                let row_tick_size: String = row.get(2)?;
                let row_range = (row_from_ms, row_to_ms);
                let Some(covered_to_ms) = extend_coverage(cursor_ms, row_range) else {
                    return Ok(ScanOutcome::Uncovered);
                };
                match tick_size.as_deref() {
                    Some(seen) if seen != row_tick_size.as_str() => {
                        return Ok(ScanOutcome::Uncovered);
                    }
                    Some(_) => {}
                    None => tick_size = Some(row_tick_size),
                }
                let block_bytes: Vec<u8> = row.get(3)?;
                let span = (cursor_ms.max(request.from_ms), row_to_ms.min(request.to_ms));
                let block_ticks_allowed = max_ticks.saturating_sub(answered_ticks);
                let Some((block_ticks, block_answered, truncated)) =
                    decode_block(&block_bytes, row_range, span, block_ticks_allowed)
                else {
                    return Ok(ScanOutcome::Damaged {
                        from_ms: row_from_ms,
                        block_bytes,
                    });
                };
                ticks.extend(block_ticks);
                answered_ticks += block_answered;
                cursor_ms = covered_to_ms;
                if truncated {
                    complete = false;
                    break;
                }
                if cursor_ms >= request.to_ms {
                    break;
                }
            }
            if complete && cursor_ms < request.to_ms {
                return Ok(ScanOutcome::Uncovered);
            }
            let Some(tick_size) = tick_size else {
                return Ok(ScanOutcome::Uncovered);
            };
            Ok(ScanOutcome::Covered(CollectedTicks {
                tick_size,
                ticks,
                answered_ticks,
                complete,
            }))
        })
    }
}

enum ScanOutcome<T> {
    Covered(CollectedTicks<T>),
    Uncovered,
    Damaged { from_ms: i64, block_bytes: Vec<u8> },
}

struct CollectedTicks<T> {
    tick_size: String,
    ticks: Vec<T>,
    answered_ticks: usize,
    complete: bool,
}

struct GapBlock {
    from_ms: i64,
    to_ms: i64,
    block_bytes: Vec<u8>,
}

fn create_tick_schema(transaction: &rusqlite::Transaction<'_>) -> rusqlite::Result<()> {
    transaction.execute_batch(SCHEMA_SQL)?;
    Ok(())
}

/// Returns the half-open span the page certifies, cut at the settled time.
///
/// A page that was not synchronized certifies nothing: MT5 may have returned
/// only part of what the history holds. A page without ticks certifies nothing,
/// complete or not: it may come from a terminal that has not loaded that
/// history yet.
fn certified_range(page: &TickHistorySnapshot, settled_before_ms: i64) -> Option<(i64, i64)> {
    if !page.synchronized {
        return None;
    }
    let last_tick = page.ticks.last()?;
    let certified_to_ms = if page.complete {
        page.to_ms
    } else {
        last_tick.time_ms
    };
    let to_ms = certified_to_ms.min(settled_before_ms);
    if page.from_ms >= to_ms {
        return None;
    }
    Some((page.from_ms, to_ms))
}

/// Returns the spans of the range that no covered span touches.
fn uncovered_gaps(range: (i64, i64), covered: &[(i64, i64)]) -> Vec<(i64, i64)> {
    let (range_from, range_to) = range;
    let mut gaps = Vec::new();
    let mut cursor_ms = range_from;
    for &(from_ms, to_ms) in covered {
        if from_ms > cursor_ms {
            gaps.push((cursor_ms, from_ms.min(range_to)));
        }
        cursor_ms = cursor_ms.max(to_ms);
        if cursor_ms >= range_to {
            break;
        }
    }
    if cursor_ms < range_to {
        gaps.push((cursor_ms, range_to));
    }
    gaps
}

fn encode_gap_blocks(
    ticks: &[MarketTick],
    gaps: &[(i64, i64)],
) -> Result<Vec<GapBlock>, TickBlockError> {
    gaps.iter()
        .map(|&(from_ms, to_ms)| {
            Ok(GapBlock {
                from_ms,
                to_ms,
                block_bytes: encode(ticks_between(ticks, (from_ms, to_ms)))?,
            })
        })
        .collect()
}

fn ticks_between(ticks: &[MarketTick], (from_ms, to_ms): (i64, i64)) -> &[MarketTick] {
    let start = ticks.partition_point(|tick| tick.time_ms < from_ms);
    let remaining = &ticks[start..];
    let end = remaining.partition_point(|tick| tick.time_ms < to_ms);
    &remaining[..end]
}

/// Whether every tick of `ticks` falls in the half-open `range` a block certifies. The store reads a
/// block through [`decode_range`], which checks each tick against its own block's range as it
/// decodes it, so this whole-block check stays for the store's tests.
#[allow(dead_code)]
fn within_range(ticks: &[MarketTick], (from_ms, to_ms): (i64, i64)) -> bool {
    ticks
        .iter()
        .all(|tick| tick.time_ms >= from_ms && tick.time_ms < to_ms)
}

/// The whole block of `block_bytes` when every tick of it lies in `range`: the read the store's tests
/// compare [`decode_range`]'s ticks against.
#[allow(dead_code)]
fn valid_block_ticks(block_bytes: &[u8], range: (i64, i64)) -> Option<Vec<MarketTick>> {
    let ticks = decode(block_bytes)?;
    within_range(&ticks, range).then_some(ticks)
}

fn extend_coverage(cursor_ms: i64, (from_ms, to_ms): (i64, i64)) -> Option<i64> {
    if from_ms > cursor_ms {
        return None;
    }
    Some(cursor_ms.max(to_ms))
}

/// The server of an account key: the part after its first `@`, or the whole key
/// when it holds none.
fn broker_server(account_key: &str) -> &str {
    account_key
        .split_once('@')
        .map_or(account_key, |(_login, server)| server)
}

fn has_other_tick_size(
    connection: &rusqlite::Connection,
    account_key: &str,
    page: &TickHistorySnapshot,
) -> rusqlite::Result<bool> {
    connection.query_row(
        HAS_OTHER_TICK_SIZE_SQL,
        rusqlite::params![account_key, page.symbol.as_str(), page.tick_size.as_str()],
        |row| row.get(0),
    )
}

fn overlapping_ranges(
    connection: &rusqlite::Connection,
    account_key: &str,
    page: &TickHistorySnapshot,
    range: (i64, i64),
) -> rusqlite::Result<Vec<(i64, i64)>> {
    let mut statement = connection.prepare(SELECT_OVERLAPPING_RANGES_SQL)?;
    let mut rows = statement.query(rusqlite::params![
        account_key,
        page.symbol.as_str(),
        range.0,
        range.1,
    ])?;
    let mut ranges = Vec::new();
    while let Some(row) = rows.next()? {
        ranges.push((row.get(0)?, row.get(1)?));
    }
    Ok(ranges)
}

fn delete_symbol_blocks(
    connection: &rusqlite::Connection,
    account_key: &str,
    symbol: &str,
) -> rusqlite::Result<()> {
    connection.execute(
        DELETE_SYMBOL_BLOCKS_SQL,
        rusqlite::params![account_key, symbol],
    )?;
    Ok(())
}

fn insert_blocks(
    connection: &rusqlite::Connection,
    account_key: &str,
    page: &TickHistorySnapshot,
    blocks: &[GapBlock],
) -> rusqlite::Result<()> {
    for block in blocks {
        connection.execute(
            INSERT_BLOCK_SQL,
            rusqlite::params![
                account_key,
                page.symbol.as_str(),
                block.from_ms,
                block.to_ms,
                page.tick_size.as_str(),
                block.block_bytes.as_slice(),
            ],
        )?;
    }
    Ok(())
}

fn total_stored_bytes(connection: &rusqlite::Connection) -> rusqlite::Result<u64> {
    let total: i64 = connection.query_row(TOTAL_TICK_BYTES_SQL, [], |row| row.get(0))?;
    Ok(u64::try_from(total).unwrap_or_default())
}

/// Nine tenths of `limit`, rounded down.
fn trim_target(limit: u64) -> u64 {
    let whole_tenths = limit / TRIM_TARGET_DENOMINATOR;
    let partial_tenths =
        limit % TRIM_TARGET_DENOMINATOR * TRIM_TARGET_NUMERATOR / TRIM_TARGET_DENOMINATOR;
    whole_tenths * TRIM_TARGET_NUMERATOR + partial_tenths
}

/// Deletes the oldest whole blocks, across every account and symbol, until the
/// stored ticks fit the trim target, and answers whether it deleted any.
fn delete_oldest_over(
    connection: &rusqlite::Connection,
    max_bytes: NonZeroU64,
) -> rusqlite::Result<bool> {
    let stored_bytes = total_stored_bytes(connection)?;
    if stored_bytes <= max_bytes.get() {
        return Ok(false);
    }
    let rowids = oldest_rowids_over(connection, stored_bytes, trim_target(max_bytes.get()))?;
    delete_blocks_by_rowid(connection, &rowids)?;
    Ok(true)
}

/// The rowids of the oldest blocks whose removal brings the stored total down to
/// `target_bytes`, collected before any of them is deleted.
fn oldest_rowids_over(
    connection: &rusqlite::Connection,
    stored_bytes: u64,
    target_bytes: u64,
) -> rusqlite::Result<Vec<i64>> {
    let mut statement = connection.prepare(OLDEST_BLOCK_BYTES_SQL)?;
    let mut rows = statement.query([])?;
    let mut remaining_bytes = stored_bytes;
    let mut rowids = Vec::new();
    while remaining_bytes > target_bytes {
        let Some(row) = rows.next()? else {
            break;
        };
        let rowid: i64 = row.get(0)?;
        let block_bytes = u64::try_from(row.get::<_, i64>(1)?).unwrap_or_default();
        rowids.push(rowid);
        remaining_bytes = remaining_bytes.saturating_sub(block_bytes);
    }
    Ok(rowids)
}

fn delete_blocks_by_rowid(
    connection: &rusqlite::Connection,
    rowids: &[i64],
) -> rusqlite::Result<()> {
    for &rowid in rowids {
        connection.execute(DELETE_BLOCK_BY_ROWID_SQL, rusqlite::params![rowid])?;
    }
    Ok(())
}

fn delete_damaged_block(
    database: &SqliteDatabase,
    account_key: &str,
    symbol: &str,
    from_ms: i64,
    block_bytes: &[u8],
) -> Result<(), StoreError> {
    database.write(|connection| {
        connection.execute(
            DELETE_DAMAGED_BLOCK_SQL,
            rusqlite::params![account_key, symbol, from_ms, block_bytes],
        )?;
        Ok(())
    })?;
    Ok(())
}

#[cfg(test)]
mod tests;
