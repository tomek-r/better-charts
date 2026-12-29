//! The open database behind one mutex and the lock of this app instance.

use super::{
    connection::{open_database, open_in_memory, WAL_JOURNAL_MODE},
    error::{Fault, Outcome, StoreError},
    file::{acquire_exclusive_lock, create_parent_directory, ExclusiveLock},
    schema::Migration,
};
use rusqlite::{Connection, TransactionBehavior};
use std::{path::Path, sync::Mutex};

const VACUUM_SQL: &str = "VACUUM";
const WAL_CHECKPOINT_SQL: &str = "PRAGMA wal_checkpoint(TRUNCATE)";
const JOURNAL_MODE_PRAGMA: &str = "journal_mode";
const SYNCHRONOUS_PRAGMA: &str = "synchronous";
const SYNCHRONOUS_NORMAL: &str = "NORMAL";

/// One database file, opened and migrated, with one writer at a time.
pub struct SqliteDatabase {
    connection: Mutex<Connection>,
    /// Held for as long as the database is open, so a second app instance fails with `Locked`.
    _lock: Option<ExclusiveLock>,
}

impl SqliteDatabase {
    /// Opens, checks and migrates the file at `path`. A refused file is never written to.
    pub fn open(
        path: &Path,
        application_id: i32,
        migrations: &[Migration],
    ) -> Result<Self, StoreError> {
        create_parent_directory(path)?;
        let lock = acquire_exclusive_lock(path)?;
        let connection = open_database(path, application_id, migrations)?;
        Ok(Self::holding(connection, Some(lock)))
    }

    /// A database that lives and dies with this value; the tests of a store use it.
    pub fn in_memory(application_id: i32, migrations: &[Migration]) -> Result<Self, StoreError> {
        let connection = open_in_memory(application_id, migrations)?;
        Ok(Self::holding(connection, None))
    }

    /// Runs one read; nothing is written, so an unreadable file is never modified.
    pub fn read<T>(&self, work: impl FnOnce(&Connection) -> Outcome<T>) -> Result<T, StoreError> {
        let connection = self.connection.lock().map_err(|_| StoreError::Unreadable)?;
        work(&connection).map_err(|fault| fault.into_error(StoreError::Unreadable))
    }

    /// Runs one write in a single `IMMEDIATE` transaction, which commits only when the
    /// closure succeeds: a refused write leaves every row as it was.
    pub fn write<T>(&self, work: impl FnOnce(&Connection) -> Outcome<T>) -> Result<T, StoreError> {
        let mut connection = self
            .connection
            .lock()
            .map_err(|_| StoreError::WriteFailed)?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|error| Fault::from(error).into_error(StoreError::WriteFailed))?;
        let value =
            work(&transaction).map_err(|fault| fault.into_error(StoreError::WriteFailed))?;
        transaction
            .commit()
            .map_err(|error| Fault::from(error).into_error(StoreError::WriteFailed))?;
        Ok(value)
    }

    /// Rewrites the file into the smallest size its rows need. Deleting rows alone keeps the
    /// file as large as it was, because SQLite reuses the freed pages.
    pub fn reclaim_space(&self) -> Result<(), StoreError> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| StoreError::WriteFailed)?;
        reclaim_file(&connection).map_err(|fault| fault.into_error(StoreError::WriteFailed))
    }

    /// Sets the connection's `synchronous` pragma to `NORMAL`: a crash may lose the last
    /// transaction, which only a store whose data can be read again from its source can afford.
    pub fn set_synchronous_normal(&self) -> Result<(), StoreError> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| StoreError::WriteFailed)?;
        connection
            .pragma_update(None, SYNCHRONOUS_PRAGMA, SYNCHRONOUS_NORMAL)
            .map_err(|error| Fault::from(error).into_error(StoreError::WriteFailed))
    }

    fn holding(connection: Connection, lock: Option<ExclusiveLock>) -> Self {
        Self {
            connection: Mutex::new(connection),
            _lock: lock,
        }
    }
}

/// VACUUM cannot run inside a transaction, so it is issued directly on the connection.
/// A write-ahead log also keeps every page it has ever written until it is truncated.
fn reclaim_file(connection: &Connection) -> Outcome<()> {
    connection.execute_batch(VACUUM_SQL)?;
    if is_write_ahead_log(connection)? {
        let _: i64 = connection.query_row(WAL_CHECKPOINT_SQL, [], |row| row.get(0))?;
    }
    Ok(())
}

fn is_write_ahead_log(connection: &Connection) -> Outcome<bool> {
    let mode: String =
        connection.pragma_query_value(None, JOURNAL_MODE_PRAGMA, |row| row.get(0))?;
    Ok(mode.eq_ignore_ascii_case(WAL_JOURNAL_MODE))
}
