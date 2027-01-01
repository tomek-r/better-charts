//! The SQL of the watchlist store: the statements, the rows they answer and the rows they write.
//! A refusal is decided before the first change, so a refused call leaves every row as it was.

use super::{
    error::WatchlistError,
    store::{Watchlist, WatchlistEntry},
};
use sqlite_store::{
    rusqlite::{params, Connection, OptionalExtension},
    Outcome,
};

/// The name the one list of a new account starts with.
const SEEDED_NAME: &str = "Watchlist";

/// The lists of one account in the order the panel shows them.
const SELECT_WATCHLISTS: &str = "\
SELECT watchlist_id, name, is_active
FROM watchlists
WHERE account_key = ?1
ORDER BY position";

const SELECT_WATCHLIST_ENTRIES: &str = "\
SELECT symbol, section_title, is_collapsed
FROM watchlist_entries
WHERE watchlist_id = ?1
ORDER BY position";

/// One list of the account, or none when the list belongs to another account.
const SELECT_WATCHLIST_OF_ACCOUNT: &str =
    "SELECT 1 FROM watchlists WHERE watchlist_id = ?1 AND account_key = ?2";

/// The list just created, which stands at the end of the lists of its account.
const SELECT_APPENDED_WATCHLIST: &str =
    "SELECT watchlist_id FROM watchlists WHERE account_key = ?1 ORDER BY position DESC LIMIT 1";

/// A created or seeded list is the shown one, and it stands after every list of its account.
const INSERT_WATCHLIST: &str = "\
INSERT INTO watchlists (watchlist_id, account_key, name, position, is_active)
VALUES (lower(hex(randomblob(16))), ?1, ?2,
        (SELECT coalesce(max(position) + 1, 0) FROM watchlists WHERE account_key = ?1), 1)";

const DEACTIVATE_WATCHLISTS: &str = "\
UPDATE watchlists SET is_active = 0 WHERE account_key = ?1 AND is_active <> 0";

const ACTIVATE_WATCHLIST: &str =
    "UPDATE watchlists SET is_active = 1 WHERE watchlist_id = ?1 AND account_key = ?2";

const RENAME_WATCHLIST: &str =
    "UPDATE watchlists SET name = ?3 WHERE watchlist_id = ?1 AND account_key = ?2";

const DELETE_WATCHLIST: &str =
    "DELETE FROM watchlists WHERE watchlist_id = ?1 AND account_key = ?2";

const DELETE_WATCHLIST_ENTRIES: &str = "DELETE FROM watchlist_entries WHERE watchlist_id = ?1";

/// The next free position of the list, so the entries stand in the order they were given.
const INSERT_WATCHLIST_ENTRY: &str = "\
INSERT INTO watchlist_entries (watchlist_id, position, symbol, section_title, is_collapsed)
VALUES (?1,
        (SELECT coalesce(max(position) + 1, 0) FROM watchlist_entries WHERE watchlist_id = ?1),
        ?2, ?3, ?4)";

/// A list row as the database keeps it, with the entries of the list in the order it shows them.
struct StoredWatchlist {
    watchlist_id: String,
    name: String,
    is_active: bool,
    entries: Vec<StoredEntry>,
}

/// One entry row: exactly one of `symbol` and `section_title` is set, as the table's CHECK says.
struct StoredEntry {
    symbol: Option<String>,
    section_title: Option<String>,
    is_collapsed: bool,
}

/// The lists of `account_key` with their entries. An account without a list gets the one empty
/// list every account starts with, seeded inside the same write so two windows never seed two
/// lists.
pub(super) fn read_or_seed(
    connection: &Connection,
    account_key: &str,
) -> Outcome<Result<Vec<Watchlist>, WatchlistError>> {
    let stored = read_watchlists(connection, account_key)?;
    if !stored.is_empty() {
        return into_views(stored);
    }
    connection.execute(INSERT_WATCHLIST, params![account_key, SEEDED_NAME])?;
    into_views(read_watchlists(connection, account_key)?)
}

/// Appends `name` holding `entries` as the shown list and answers it as it was saved.
pub(super) fn create(
    connection: &Connection,
    account_key: &str,
    name: &str,
    entries: &[WatchlistEntry],
) -> Outcome<Result<Watchlist, WatchlistError>> {
    deactivate(connection, account_key)?;
    connection.execute(INSERT_WATCHLIST, params![account_key, name])?;
    let watchlist_id: String =
        connection.query_row(SELECT_APPENDED_WATCHLIST, params![account_key], |row| {
            row.get(0)
        })?;
    insert_entries(connection, &watchlist_id, entries)?;
    Ok(Ok(Watchlist {
        watchlist_id,
        name: name.to_owned(),
        is_active: true,
        entries: entries.to_vec(),
    }))
}

pub(super) fn rename(
    connection: &Connection,
    account_key: &str,
    watchlist_id: &str,
    name: &str,
) -> Outcome<Result<(), WatchlistError>> {
    if !belongs_to_account(connection, account_key, watchlist_id)? {
        return Ok(Err(WatchlistError::UnknownWatchlist));
    }
    connection.execute(RENAME_WATCHLIST, params![watchlist_id, account_key, name])?;
    Ok(Ok(()))
}

pub(super) fn activate(
    connection: &Connection,
    account_key: &str,
    watchlist_id: &str,
) -> Outcome<Result<(), WatchlistError>> {
    if !belongs_to_account(connection, account_key, watchlist_id)? {
        return Ok(Err(WatchlistError::UnknownWatchlist));
    }
    deactivate(connection, account_key)?;
    connection.execute(ACTIVATE_WATCHLIST, params![watchlist_id, account_key])?;
    Ok(Ok(()))
}

/// Deletes one list of the account. The shown list hands its flag to the next list in position
/// order, or to the one before it when it is the last list; the last list stays, so an account
/// always has a list to show.
pub(super) fn delete(
    connection: &Connection,
    account_key: &str,
    watchlist_id: &str,
) -> Outcome<Result<(), WatchlistError>> {
    let watchlists = read_watchlist_rows(connection, account_key)?;
    let Some(index) = watchlists
        .iter()
        .position(|list| list.watchlist_id == watchlist_id)
    else {
        return Ok(Err(WatchlistError::UnknownWatchlist));
    };
    let takeover = match successor(&watchlists, index) {
        Some(list) if watchlists[index].is_active => Some(list.watchlist_id.clone()),
        None => return Ok(Err(WatchlistError::LastWatchlistStays)),
        Some(_) => None,
    };
    connection.execute(DELETE_WATCHLIST, params![watchlist_id, account_key])?;
    if let Some(takeover) = takeover {
        connection.execute(ACTIVATE_WATCHLIST, params![takeover, account_key])?;
    }
    Ok(Ok(()))
}

/// Replaces every entry of the list with `entries`.
pub(super) fn replace_entries(
    connection: &Connection,
    account_key: &str,
    watchlist_id: &str,
    entries: &[WatchlistEntry],
) -> Outcome<Result<(), WatchlistError>> {
    if !belongs_to_account(connection, account_key, watchlist_id)? {
        return Ok(Err(WatchlistError::UnknownWatchlist));
    }
    connection.execute(DELETE_WATCHLIST_ENTRIES, params![watchlist_id])?;
    insert_entries(connection, watchlist_id, entries)?;
    Ok(Ok(()))
}

/// The list that takes the shown flag over when the list at `index` goes: the next one in position
/// order, or the one before it. `None` means the account has no other list, so this was the last.
fn successor(watchlists: &[StoredWatchlist], index: usize) -> Option<&StoredWatchlist> {
    let (earlier, from_deleted) = watchlists.split_at(index);
    from_deleted.get(1).or_else(|| earlier.last())
}

fn insert_entries(
    connection: &Connection,
    watchlist_id: &str,
    entries: &[WatchlistEntry],
) -> Outcome<()> {
    for entry in entries {
        match entry {
            WatchlistEntry::Symbol { symbol } => {
                connection.execute(
                    INSERT_WATCHLIST_ENTRY,
                    params![watchlist_id, symbol, None::<&str>, false],
                )?;
            }
            WatchlistEntry::Section {
                title,
                is_collapsed,
            } => {
                connection.execute(
                    INSERT_WATCHLIST_ENTRY,
                    params![watchlist_id, None::<&str>, title, is_collapsed],
                )?;
            }
        }
    }
    Ok(())
}

fn read_watchlists(connection: &Connection, account_key: &str) -> Outcome<Vec<StoredWatchlist>> {
    let mut watchlists = read_watchlist_rows(connection, account_key)?;
    for watchlist in &mut watchlists {
        watchlist.entries = read_entries(connection, &watchlist.watchlist_id)?;
    }
    Ok(watchlists)
}

fn read_watchlist_rows(
    connection: &Connection,
    account_key: &str,
) -> Outcome<Vec<StoredWatchlist>> {
    let mut statement = connection.prepare(SELECT_WATCHLISTS)?;
    let mut rows = statement.query(params![account_key])?;
    let mut watchlists = Vec::new();
    while let Some(row) = rows.next()? {
        watchlists.push(StoredWatchlist {
            watchlist_id: row.get(0)?,
            name: row.get(1)?,
            is_active: row.get(2)?,
            entries: Vec::new(),
        });
    }
    Ok(watchlists)
}

fn read_entries(connection: &Connection, watchlist_id: &str) -> Outcome<Vec<StoredEntry>> {
    let mut statement = connection.prepare(SELECT_WATCHLIST_ENTRIES)?;
    let mut rows = statement.query(params![watchlist_id])?;
    let mut entries = Vec::new();
    while let Some(row) = rows.next()? {
        entries.push(StoredEntry {
            symbol: row.get(0)?,
            section_title: row.get(1)?,
            is_collapsed: row.get(2)?,
        });
    }
    Ok(entries)
}

fn into_views(stored: Vec<StoredWatchlist>) -> Outcome<Result<Vec<Watchlist>, WatchlistError>> {
    Ok(stored.into_iter().map(StoredWatchlist::into_view).collect())
}

impl StoredWatchlist {
    fn into_view(self) -> Result<Watchlist, WatchlistError> {
        let entries = self
            .entries
            .into_iter()
            .map(StoredEntry::into_view)
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Watchlist {
            watchlist_id: self.watchlist_id,
            name: self.name,
            is_active: self.is_active,
            entries,
        })
    }
}

impl StoredEntry {
    /// A row holding neither a symbol nor a section title is a database this build cannot trust.
    fn into_view(self) -> Result<WatchlistEntry, WatchlistError> {
        match (self.symbol, self.section_title) {
            (Some(symbol), None) => Ok(WatchlistEntry::Symbol { symbol }),
            (None, Some(title)) => Ok(WatchlistEntry::Section {
                title,
                is_collapsed: self.is_collapsed,
            }),
            _ => Err(WatchlistError::Unreadable),
        }
    }
}

fn deactivate(connection: &Connection, account_key: &str) -> Outcome<()> {
    connection.execute(DEACTIVATE_WATCHLISTS, params![account_key])?;
    Ok(())
}

fn belongs_to_account(
    connection: &Connection,
    account_key: &str,
    watchlist_id: &str,
) -> Outcome<bool> {
    let found: Option<i64> = connection
        .query_row(
            SELECT_WATCHLIST_OF_ACCOUNT,
            params![watchlist_id, account_key],
            |row| row.get(0),
        )
        .optional()?;
    Ok(found.is_some())
}
