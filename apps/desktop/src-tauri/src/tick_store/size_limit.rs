//! The optional maximum size of the stored ticks, kept in a file beside the
//! database.

use std::fs;
use std::io;
use std::num::NonZeroU64;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::mt5_install::write_atomically;

/// The file keeps the limit as `{"maxBytes": <number or null>}`.
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct LimitFile {
    max_bytes: Option<NonZeroU64>,
}

/// The maximum bytes the stored ticks may hold, or no limit when none is set.
pub(super) struct SizeLimit {
    path: PathBuf,
    max_bytes: Mutex<Option<NonZeroU64>>,
}

impl SizeLimit {
    /// Reads the limit from `path`. A missing file is no limit; a file that cannot
    /// be read or parsed is no limit too, with a warning naming why.
    pub(super) fn load(path: PathBuf) -> Self {
        let max_bytes = read_limit(&path);
        Self {
            path,
            max_bytes: Mutex::new(max_bytes),
        }
    }

    /// Answers the maximum bytes the stored ticks may hold, or None when the
    /// store has no limit.
    pub(super) fn max_bytes(&self) -> Option<NonZeroU64> {
        *self
            .max_bytes
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Writes `max_bytes` to the limit file and only then stores it in memory, so
    /// a failed write leaves the previous limit in force.
    pub(super) fn replace(&self, max_bytes: Option<NonZeroU64>) -> io::Result<()> {
        let contents = serde_json::to_vec(&LimitFile { max_bytes })
            .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
        write_atomically(&self.path, &contents)?;
        *self
            .max_bytes
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = max_bytes;
        Ok(())
    }
}

fn read_limit(path: &Path) -> Option<NonZeroU64> {
    let contents = match fs::read_to_string(path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return None,
        Err(error) => {
            eprintln!("[tick store] WARN reading the size limit failed: {error}");
            return None;
        }
    };
    match serde_json::from_str::<LimitFile>(&contents) {
        Ok(limit) => limit.max_bytes,
        Err(error) => {
            eprintln!("[tick store] WARN the size limit file is malformed: {error}");
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    const LIMIT_BYTES: u64 = 4_096;
    const OTHER_LIMIT_BYTES: u64 = 2_048;

    fn temporary_path() -> PathBuf {
        static NEXT_SEQUENCE: AtomicU64 = AtomicU64::new(0);
        let sequence = NEXT_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| elapsed.as_nanos())
            .unwrap_or_default();
        std::env::temp_dir().join(format!(
            "tick-limit-{}-{stamp}-{sequence}.json",
            std::process::id()
        ))
    }

    fn limit(bytes: u64) -> NonZeroU64 {
        NonZeroU64::new(bytes).expect("the limit is above zero")
    }

    #[test]
    fn a_missing_file_is_no_limit() {
        let size_limit = SizeLimit::load(temporary_path());
        assert!(size_limit.max_bytes().is_none());
    }

    #[test]
    fn a_malformed_file_is_no_limit() {
        let path = temporary_path();
        fs::write(&path, b"not json").expect("write malformed limit file");
        let size_limit = SizeLimit::load(path.clone());
        assert!(size_limit.max_bytes().is_none());
        let _ = fs::remove_file(path);
    }

    #[test]
    fn a_zero_limit_is_no_limit() {
        let path = temporary_path();
        fs::write(&path, br#"{"maxBytes":0}"#).expect("write zero limit file");
        let size_limit = SizeLimit::load(path.clone());
        assert!(size_limit.max_bytes().is_none());
        let _ = fs::remove_file(path);
    }

    #[test]
    fn a_replaced_limit_is_loaded_again() {
        let path = temporary_path();
        let size_limit = SizeLimit::load(path.clone());
        size_limit
            .replace(Some(limit(LIMIT_BYTES)))
            .expect("replace the limit");
        assert_eq!(size_limit.max_bytes(), Some(limit(LIMIT_BYTES)));
        assert_eq!(
            SizeLimit::load(path.clone()).max_bytes(),
            Some(limit(LIMIT_BYTES))
        );
        let _ = fs::remove_file(path);
    }

    #[test]
    fn a_removed_limit_is_stored_and_loaded_as_no_limit() {
        let path = temporary_path();
        let size_limit = SizeLimit::load(path.clone());
        size_limit
            .replace(Some(limit(LIMIT_BYTES)))
            .expect("set the limit");
        size_limit.replace(None).expect("remove the limit");
        assert!(size_limit.max_bytes().is_none());
        assert!(SizeLimit::load(path.clone()).max_bytes().is_none());
        let _ = fs::remove_file(path);
    }

    #[test]
    fn a_failed_write_is_an_error_that_keeps_the_old_limit() {
        let folder = temporary_path().with_extension("folder");
        fs::create_dir_all(&folder).expect("create the limit folder");
        let path = folder.join("tick-store-limit.json");
        let size_limit = SizeLimit::load(path.clone());
        size_limit
            .replace(Some(limit(LIMIT_BYTES)))
            .expect("write the initial limit");
        fs::remove_dir_all(&folder).expect("clear the limit folder");
        fs::write(&folder, b"plain file").expect("block the limit folder");

        let failed = size_limit.replace(Some(limit(OTHER_LIMIT_BYTES)));

        assert!(failed.is_err());
        assert_eq!(size_limit.max_bytes(), Some(limit(LIMIT_BYTES)));
        let _ = fs::remove_file(folder);
    }
}
