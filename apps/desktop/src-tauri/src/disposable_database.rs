//! Opening a SQLite file that only holds data that can be read again.

use std::fs;
use std::path::{Path, PathBuf};

use sqlite_store::{Migration, SqliteDatabase, StoreError};

const WAL_SUFFIX: &str = "-wal";
const SHM_SUFFIX: &str = "-shm";

/// Opens a database that holds only data that can be read again, replacing the file
/// when SQLite cannot use it.
///
/// A file whose contents can be read again from their source may be replaced instead
/// of blocking the user, so corrupt, foreign, unreadable and unsupported files are
/// deleted together with their SQLite sidecars and opened again.
pub(crate) fn open_disposable(
    path: &Path,
    application_id: i32,
    migrations: &'static [Migration],
) -> Result<SqliteDatabase, StoreError> {
    let database = match SqliteDatabase::open(path, application_id, migrations) {
        Ok(database) => database,
        Err(error) if may_recreate(&error) => {
            remove_database(path);
            SqliteDatabase::open(path, application_id, migrations)?
        }
        Err(error) => return Err(error),
    };
    database.set_synchronous_normal()?;
    Ok(database)
}

fn may_recreate(error: &StoreError) -> bool {
    matches!(
        error,
        StoreError::Corrupt
            | StoreError::ForeignFile
            | StoreError::UnsupportedSchema { .. }
            | StoreError::Unreadable
    )
}

fn remove_database(path: &Path) {
    remove_if_present(&sidecar_path(path, WAL_SUFFIX));
    remove_if_present(&sidecar_path(path, SHM_SUFFIX));
    remove_if_present(path);
}

fn sidecar_path(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(suffix);
    PathBuf::from(name)
}

fn remove_if_present(path: &Path) {
    // A failed removal leaves the file for the next open to report.
    let _ = fs::remove_file(path);
}
