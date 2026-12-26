//! Test doubles the MT5 install tests share: a fixed filesystem and an environment
//! lookup, so every operating-system branch runs on any host without touching this
//! machine's disk or process environment.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use super::discover::InstallProbe;

fn owned_paths<P: AsRef<Path>>(paths: impl IntoIterator<Item = P>) -> BTreeSet<PathBuf> {
    paths
        .into_iter()
        .map(|path| path.as_ref().to_path_buf())
        .collect()
}

/// A filesystem that holds exactly the files and folders it was built with, and
/// lists exactly the folder names it was told about, so the Windows, macOS, and
/// Linux branches are tested on any host.
#[derive(Default)]
pub(super) struct FakeProbe {
    files: BTreeSet<PathBuf>,
    folders: BTreeSet<PathBuf>,
    listings: BTreeMap<PathBuf, Vec<String>>,
}

impl FakeProbe {
    /// Probe where exactly `files` exist as regular files.
    pub(super) fn with_files<P: AsRef<Path>>(files: impl IntoIterator<Item = P>) -> Self {
        Self {
            files: owned_paths(files),
            ..Self::default()
        }
    }

    /// Probe where exactly `folders` exist as folders.
    pub(super) fn with_folders<P: AsRef<Path>>(folders: impl IntoIterator<Item = P>) -> Self {
        Self {
            folders: owned_paths(folders),
            ..Self::default()
        }
    }

    /// Adds `folder`, listing `names` in the name order the real probe produces.
    pub(super) fn listing(mut self, folder: &str, names: &[&str]) -> Self {
        let names = names.iter().map(|name| (*name).to_string()).collect();
        self.listings.insert(PathBuf::from(folder), names);
        self
    }
}

impl InstallProbe for FakeProbe {
    fn is_file(&self, path: &Path) -> bool {
        self.files.contains(path)
    }

    fn is_dir(&self, path: &Path) -> bool {
        self.folders.contains(path)
    }

    fn folder_names(&self, folder: &Path) -> Vec<String> {
        self.listings.get(folder).cloned().unwrap_or_default()
    }
}

/// Environment lookup over `variables`; every other variable reads as unset.
pub(super) fn env_map(variables: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
    let variables: Vec<(String, String)> = variables
        .iter()
        .map(|(name, value)| ((*name).to_string(), (*value).to_string()))
        .collect();
    move |name: &str| {
        variables
            .iter()
            .find(|(variable, _)| variable == name)
            .map(|(_, value)| value.clone())
    }
}

/// Joins a '/'-separated relative constant component by component, so the result
/// uses the host separator and equals the path the code under test builds.
pub(super) fn join_relative(base: &Path, relative: &str) -> PathBuf {
    relative
        .split('/')
        .fold(base.to_path_buf(), |path, part| path.join(part))
}

/// Test folders must be unique: the suite runs in parallel and every test shares
/// the process id. The counter keeps the name unique within one process.
static NEXT_FOLDER: AtomicU64 = AtomicU64::new(0);

/// Temporary folder that removes itself, so a failing assertion leaves no
/// MT5-shaped trees in the system temp folder.
pub(super) struct TempFolder(PathBuf);

impl TempFolder {
    pub(super) fn new(label: &str) -> Self {
        let unique = NEXT_FOLDER.fetch_add(1, Ordering::Relaxed);
        let name = format!("mt5-install-{label}-{}-{unique}", std::process::id());
        let path = std::env::temp_dir().join(name);
        fs::create_dir_all(&path).expect("test folder is creatable");
        Self(path)
    }

    pub(super) fn path(&self) -> &Path {
        &self.0
    }

    /// Creates and returns a folder below the temporary folder.
    pub(super) fn folder(&self, relative: &str) -> PathBuf {
        let folder = join_relative(&self.0, relative);
        create_folder(&folder);
        folder
    }
}

/// Creates `folder`, failing the test when it cannot be created.
pub(super) fn create_folder(folder: &Path) {
    fs::create_dir_all(folder).expect("test folder is creatable");
}

impl Drop for TempFolder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
