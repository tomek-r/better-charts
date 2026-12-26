//! Optional MT5 process management.
//!
//! Windows launches a configured terminal directly; macOS and Linux use Wine.
//! Installation paths and startup INI files must be explicitly configured.
//! Unknown process state and an active bridge session always suppress startup.

#[cfg(unix)]
use std::os::unix::process::CommandExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, RwLock};
use std::{env, ffi::OsStr};

use serde::{Deserialize, Serialize};

/// Resolve Wine from PATH unless the user supplies `MT5_WINE_BINARY`.
pub(crate) const DEFAULT_WINE_BINARY: &str = "wine";
/// Process pattern matched against full command lines for detection and stop.
const TERMINAL_PROCESS_PATTERN: &str = "terminal64.exe";
/// Background console helpers must not create windows alongside the GUI app.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;
/// `O_EXCL` spawn lock in the Wine prefix or Windows app data; held through spawn and
/// removed on every normal exit path.
const SPAWN_LOCK_FILE: &str = ".mt5-backend-spawn.lock";
/// A lock older than this is considered abandoned by a crashed process and
/// may be stolen (spawn itself takes milliseconds; nothing legitimate holds
/// the lock this long).
const SPAWN_LOCK_STALE_SECS: u64 = 300;

/// Explicit installation settings; Wine fields are ignored on Windows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mt5BackendConfig {
    pub wine_prefix: PathBuf,
    pub wine_binary: PathBuf,
    pub terminal_exe_windows: String,
    /// Windows path of the ini passed as `/config:<path>`; `None` starts the
    /// terminal without a config argument.
    pub config_ini_windows: Option<String>,
    /// Auto-start flag: ON by default, `MT5_BACKEND_ENABLED=0|false|no|off`
    /// opts out.
    pub enabled: bool,
}

/// Trimmed environment value: a blank variable reads as unset, the rule every
/// installation setting below follows.
pub(crate) fn non_empty_env(get: &dyn Fn(&str) -> Option<String>, key: &str) -> Option<String> {
    get(key)
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

/// Whether an environment flag reads as on or off: `1`, `true`, `yes` and `on` are on,
/// `0`, `false`, `no` and `off` are off, and any other value is no flag at all.
pub(crate) fn parse_flag(value: &str) -> Option<bool> {
    match value.trim().to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => Some(true),
        "0" | "false" | "no" | "off" => Some(false),
        _ => None,
    }
}

impl Mt5BackendConfig {
    #[cfg(test)]
    pub fn from_env_with<F>(get: F) -> Self
    where
        F: Fn(&str) -> Option<String>,
    {
        Self::resolve(&get)
    }

    /// Explicit settings only: an unset variable stays empty, so nothing is
    /// discovered here. Installation discovery is a separate module precisely
    /// because these settings gate the automatic terminal start.
    pub(crate) fn resolve(get: &dyn Fn(&str) -> Option<String>) -> Self {
        let non_empty = |key: &str| non_empty_env(get, key);
        let wine_prefix = non_empty("MT5_WINE_PREFIX").map_or_else(PathBuf::new, PathBuf::from);
        let wine_binary = non_empty("MT5_WINE_BINARY")
            .map_or_else(|| PathBuf::from(DEFAULT_WINE_BINARY), PathBuf::from);
        let terminal_exe_windows = non_empty("MT5_TERMINAL_EXE").unwrap_or_default();
        // Never discover an INI from CWD or the build machine's source tree.
        let config_ini_windows = non_empty("MT5_BACKEND_INI");
        let enabled = get("MT5_BACKEND_ENABLED")
            .map(|value| parse_flag(&value) != Some(false))
            .unwrap_or(true);
        Self {
            wine_prefix,
            wine_binary,
            terminal_exe_windows,
            config_ini_windows,
            enabled,
        }
    }
}

/// Health/control status of the MT5 backend process (distinct from the
/// bridge connection state in `BridgeStatus`).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Mt5BackendStatus {
    /// Legacy flag: `Unknown` reads as `false`. Prefer `terminal_process`.
    pub running: bool,
    pub terminal_process: TerminalProcess,
    pub configured: bool,
    pub auto_start_enabled: bool,
}

/// What the process inspection found, as the frontend reads it: unlike `running`, a
/// failed inspection stays distinguishable from a stopped terminal.
///
/// Tri-state process inspection feeding the spawn gates: only
/// [`ProcessCheck::NotRunning`] may lead to a spawn — a failed inspection
/// (missing `pgrep`, permissions, unexpected exit status) is `Unknown` and
/// biases the caller away from spawning.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProcessCheck {
    Running,
    NotRunning,
    Unknown,
}

/// The inspection outcome under the name the backend status reports it by.
pub type TerminalProcess = ProcessCheck;

/// Optional startup arguments, shared by native Windows and Wine launches.
fn terminal_args(config: &Mt5BackendConfig) -> Vec<String> {
    let mut args = Vec::new();
    if let Some(ini) = &config.config_ini_windows {
        args.push(format!("/config:{ini}"));
    }
    args
}

/// Environment variables for the Wine invocation. Pure helper for tests.
fn terminal_env(config: &Mt5BackendConfig) -> Vec<(String, String)> {
    if cfg!(windows) {
        Vec::new()
    } else {
        vec![(
            "WINEPREFIX".to_string(),
            config.wine_prefix.to_string_lossy().into_owned(),
        )]
    }
}

/// Runs every Wine child in a process group of its own: a terminal Ctrl+C reaches
/// the whole foreground group, and Wine's interrupt handler crashes on MT5's
/// window thread. Native Windows GUI programs receive no console Ctrl+C.
pub(crate) fn run_in_own_process_group(command: &mut Command) {
    #[cfg(unix)]
    {
        command.process_group(0);
    }
    #[cfg(not(unix))]
    {
        let _ = command;
    }
}

/// Spawns `command` and reaps the child on a background thread.
///
/// MT5 outlives the call, yet an exited child nobody waits for stays a zombie that
/// `inspect_terminal` takes for a running MT5.
pub(crate) fn spawn_reaped(command: &mut Command) -> std::io::Result<u32> {
    let mut child = command.spawn()?;
    let id = child.id();
    let reaper = std::thread::Builder::new()
        .name("mt5-terminal-reaper".to_owned())
        .spawn(move || {
            let _ = child.wait();
        });
    if let Err(error) = reaper {
        eprintln!("[mt5-backend] failed to start terminal reaper thread: {error}");
    }
    Ok(id)
}

/// Detects a running `terminal64.exe` for the read-only status/stop paths
/// (`Unknown` collapses to `false`, preserving their historical semantics).
pub fn is_terminal_running() -> bool {
    matches!(inspect_terminal(), ProcessCheck::Running)
}

/// Uses PowerShell `Get-Process` on Windows and `pgrep` from PATH on Unix. Failed
/// inspection always returns `Unknown`.
pub(crate) fn inspect_terminal() -> ProcessCheck {
    inspect_terminal_with(|| {
        #[cfg(windows)]
        {
            // Exit codes avoid localized tasklist output and code-page decoding.
            let output = Command::new("powershell.exe")
                .creation_flags(CREATE_NO_WINDOW)
                .args([
                    "-NoProfile", "-NonInteractive", "-Command",
                    "$ErrorActionPreference = 'Stop'; try { if (Get-Process | Where-Object { $_.ProcessName -eq 'terminal64' }) { exit 0 }; exit 1 } catch { exit 2 }",
                ])
                .output()?;
            Ok(process_check_from_exit_code(output.status.code()))
        }
        #[cfg(not(windows))]
        {
            let output = Command::new("pgrep")
                .arg("-f")
                .arg(TERMINAL_PROCESS_PATTERN)
                .output()?;
            Ok(process_check_from_exit_code(output.status.code()))
        }
    })
}

fn process_check_from_exit_code(code: Option<i32>) -> ProcessCheck {
    match code {
        Some(0) => ProcessCheck::Running,
        Some(1) => ProcessCheck::NotRunning,
        _ => ProcessCheck::Unknown,
    }
}

/// Runner-injected core of [`inspect_terminal`] so tests can fake the
/// process check without spawning anything; an inspection error degrades to
/// `Unknown` — never to `NotRunning`.
fn inspect_terminal_with<F>(run: F) -> ProcessCheck
where
    F: FnOnce() -> std::io::Result<ProcessCheck>,
{
    run().unwrap_or(ProcessCheck::Unknown)
}

/// Stops every running `terminal64.exe` process with `taskkill` on Windows and
/// `pkill` on Unix; stopping an already-stopped terminal is a no-op success.
///
/// The one stop mechanism of the app: the manual `stop` command and the
/// restart-with-EA command both need it, and a second implementation would drift
/// from this one.
pub(crate) fn stop_terminal() -> Result<(), String> {
    if !is_terminal_running() {
        return Ok(());
    }
    #[cfg(windows)]
    let output = Command::new("taskkill")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["/IM", TERMINAL_PROCESS_PATTERN])
        .output();
    #[cfg(not(windows))]
    let output = Command::new("pkill")
        .args(["-f", TERMINAL_PROCESS_PATTERN])
        .output();
    let output = output.map_err(|error| format!("failed to stop MT5 terminal: {error}"))?;
    if !output.status.success() && is_terminal_running() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("failed to stop MT5 terminal: {}", stderr.trim()));
    }
    Ok(())
}

/// Creates the lockfile exclusively (`O_EXCL|O_CREAT`, mode 0600 on unix).
fn create_exclusive(path: &Path) -> std::io::Result<std::fs::File> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

fn spawn_lock_error(error: &std::io::Error) -> String {
    if error.kind() == std::io::ErrorKind::AlreadyExists {
        "spawn already in progress (lock held)".to_string()
    } else {
        format!("spawn lock unavailable: {error}")
    }
}

fn spawn_lock_is_stale(path: &Path) -> bool {
    let Ok(metadata) = std::fs::metadata(path) else {
        return false;
    };
    let Ok(modified) = metadata.modified() else {
        return false;
    };
    modified
        .elapsed()
        .map(|age| age.as_secs() >= SPAWN_LOCK_STALE_SECS)
        .unwrap_or(false)
}

/// Exclusive spawn guard: an `O_EXCL` file in the platform lock directory, held from
/// the pre-spawn checks until the child is spawned and removed on drop (every
/// exit path), so two racers can never both pass the spawn section. A lock
/// abandoned by a crashed process is stolen once it is older than
/// [`SPAWN_LOCK_STALE_SECS`].
#[derive(Debug)]
struct SpawnLock {
    path: PathBuf,
    file: Option<std::fs::File>,
}

impl SpawnLock {
    fn acquire(directory: &Path) -> Result<Self, String> {
        let path = directory.join(SPAWN_LOCK_FILE);
        let file = match create_exclusive(&path) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                if !spawn_lock_is_stale(&path) {
                    return Err(spawn_lock_error(&error));
                }
                let _ = std::fs::remove_file(&path);
                create_exclusive(&path).map_err(|retry| spawn_lock_error(&retry))?
            }
            Err(error) => return Err(spawn_lock_error(&error)),
        };
        Ok(Self {
            path,
            file: Some(file),
        })
    }
}

impl Drop for SpawnLock {
    fn drop(&mut self) {
        // Windows cannot unlink an open lock file.
        drop(self.file.take());
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Spawns the configured terminal natively on Windows or through Wine on Unix.
///
/// Refuses (as `Err`) when a terminal is already running, when the process
/// inspection fails, while another racer holds the spawn lock, or when the
/// wine binary / prefix is missing; never panics.
pub fn start_terminal(config: &Mt5BackendConfig) -> Result<u32, String> {
    start_terminal_with(config, inspect_terminal)
}

/// Refuses a spawn the inspection does not prove safe: a running terminal is never
/// started twice, and a failed inspection is never read as a stopped terminal.
fn ensure_not_running(check: ProcessCheck) -> Result<(), String> {
    match check {
        ProcessCheck::Running => Err("MT5 terminal is already running".to_string()),
        ProcessCheck::Unknown => Err("cannot inspect processes; not spawning".to_string()),
        ProcessCheck::NotRunning => Ok(()),
    }
}

/// Spawn core of [`start_terminal`] with an injected running-check so the
/// guard rails are testable without real processes. The check runs twice —
/// before acquiring the [`SpawnLock`] and again while holding it — so a
/// racer that already spawned and released the lock cannot be double-started.
fn start_terminal_with<F>(config: &Mt5BackendConfig, inspect: F) -> Result<u32, String>
where
    F: Fn() -> ProcessCheck,
{
    ensure_not_running(inspect())?;
    if !is_configured(config) {
        return Err("MT5 installation is unconfigured: set MT5_TERMINAL_EXE and, on Unix, a valid wine binary and wine prefix".to_string());
    }
    #[cfg(windows)]
    let lock_directory = {
        let directory = crate::execution_journal::app_data_dir()
            .ok_or_else(|| "MT5 spawn lock needs an application data directory".to_string())?;
        std::fs::create_dir_all(&directory)
            .map_err(|error| format!("MT5 spawn lock directory unavailable: {error}"))?;
        directory
    };
    #[cfg(not(windows))]
    let lock_directory = config.wine_prefix.clone();
    let _lock = SpawnLock::acquire(&lock_directory)?;
    ensure_not_running(inspect())?;
    #[cfg(windows)]
    let mut command = Command::new(&config.terminal_exe_windows);
    #[cfg(not(windows))]
    let mut command = {
        let binary = resolve_wine_binary(&config.wine_binary)
            .ok_or_else(|| "MT5 wine binary is unavailable".to_string())?;
        let mut command = Command::new(binary);
        command.arg(&config.terminal_exe_windows);
        command
    };
    for (key, value) in terminal_env(config) {
        command.env(key, value);
    }
    run_in_own_process_group(&mut command);
    spawn_reaped(
        command
            .args(terminal_args(config))
            .stdout(Stdio::null())
            .stderr(Stdio::null()),
    )
    .map_err(|error| format!("failed to start MT5 terminal: {error}"))
}

/// Point-in-time backend status for the status command.
pub fn status(config: &Mt5BackendConfig) -> Mt5BackendStatus {
    status_with(config, inspect_terminal())
}

/// Status core with an injected inspection so the shape is testable.
fn status_with(config: &Mt5BackendConfig, check: ProcessCheck) -> Mt5BackendStatus {
    Mt5BackendStatus {
        running: check == ProcessCheck::Running,
        terminal_process: check,
        configured: is_configured(config),
        auto_start_enabled: config.enabled,
    }
}

/// A native executable on Windows, or an explicit Wine installation on Unix.
pub(crate) fn is_configured(config: &Mt5BackendConfig) -> bool {
    is_configured_with_path(config, env::var_os("PATH").as_deref())
}

fn is_configured_with_path(config: &Mt5BackendConfig, search_path: Option<&OsStr>) -> bool {
    if config.terminal_exe_windows.is_empty() {
        return false;
    }
    if cfg!(windows) {
        Path::new(&config.terminal_exe_windows).is_absolute()
            && Path::new(&config.terminal_exe_windows).is_file()
    } else {
        resolve_wine_binary_with_path(&config.wine_binary, search_path).is_some()
            && config.wine_prefix.is_absolute()
            && config.wine_prefix.is_dir()
    }
}

#[cfg(not(windows))]
fn resolve_wine_binary(binary: &Path) -> Option<PathBuf> {
    resolve_wine_binary_with_path(binary, env::var_os("PATH").as_deref())
}

/// Resolve a bare executable name using the supplied PATH. Explicit paths,
/// including relative paths containing separators, retain Command's CWD
/// semantics and are checked directly.
pub(crate) fn resolve_wine_binary_with_path(
    binary: &Path,
    search_path: Option<&OsStr>,
) -> Option<PathBuf> {
    resolve_executable_with_path(binary, search_path, Path::is_file)
}

/// Core of [`resolve_wine_binary_with_path`] with an injected existence check, so
/// installation discovery resolves `wine` through its own read-only probe.
pub(crate) fn resolve_executable_with_path(
    binary: &Path,
    search_path: Option<&OsStr>,
    is_file: impl Fn(&Path) -> bool,
) -> Option<PathBuf> {
    let is_bare_name = binary.file_name() == Some(binary.as_os_str()) && !binary.is_absolute();
    if !is_bare_name {
        return is_file(binary).then(|| binary.to_path_buf());
    }
    env::split_paths(search_path?)
        .map(|directory| directory.join(binary))
        .find(|candidate| is_file(candidate))
}

/// What the startup hook will do, resolved from injected facts (pure, unit
/// tested): active bridge session first, then the process inspection —
/// `Unknown` never reaches a spawn — then the opt-out flag, then the on-disk
/// configuration, then the locked spawn section.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AutoStartPlan {
    SessionActive,
    AlreadyRunning,
    InspectUnknown,
    Disabled,
    Unconfigured,
    Start,
}

fn auto_start_plan(
    bridge_session_active: bool,
    inspect: impl FnOnce() -> ProcessCheck,
    enabled: bool,
    configured: bool,
) -> AutoStartPlan {
    if bridge_session_active {
        return AutoStartPlan::SessionActive;
    }
    if !enabled {
        return AutoStartPlan::Disabled;
    }
    match inspect() {
        ProcessCheck::Running => AutoStartPlan::AlreadyRunning,
        // Inspection failed: unknown must never bias toward spawning.
        ProcessCheck::Unknown => AutoStartPlan::InspectUnknown,
        ProcessCheck::NotRunning if !configured => AutoStartPlan::Unconfigured,
        ProcessCheck::NotRunning => AutoStartPlan::Start,
    }
}

/// Tauri-managed backend state; holds the resolved config and exposes the
/// health/control operations behind the `mt5_backend` commands. Clones share the
/// config, so a settings save reconfigures every holder at once.
#[derive(Debug, Clone)]
pub struct Mt5BackendState {
    config: Arc<RwLock<Mt5BackendConfig>>,
}

impl Mt5BackendState {
    pub fn new(config: Mt5BackendConfig) -> Self {
        Self {
            config: Arc::new(RwLock::new(config)),
        }
    }

    /// Replaces the installation settings; the next start, stop or status uses them.
    pub fn reconfigure(&self, config: Mt5BackendConfig) {
        *self.config.write().expect("backend config lock poisoned") = config;
    }

    pub(crate) fn config(&self) -> Mt5BackendConfig {
        self.config
            .read()
            .expect("backend config lock poisoned")
            .clone()
    }

    pub fn status(&self) -> Mt5BackendStatus {
        status(&self.config())
    }

    /// Manual control op: allowed regardless of the auto-start flag; refuses
    /// to double-start an already-running terminal.
    pub fn start(&self) -> Result<Mt5BackendStatus, String> {
        start_terminal(&self.config())?;
        Ok(self.status())
    }

    /// Manual control op: uses `taskkill` on Windows, `pkill` on Unix; stopping an
    /// already-stopped backend is a no-op success.
    pub fn stop(&self) -> Result<Mt5BackendStatus, String> {
        stop_terminal()?;
        Ok(self.status())
    }

    /// Best-effort boot hook run once at app startup: ensures the terminal
    /// runs unless a bridge session is already active, a `terminal64.exe` is
    /// already on the machine, auto-start is opted out, or the install paths
    /// are unconfigured. Every outcome is logged with the `[mt5-backend]`
    /// prefix (`started`, `already running`, `skipped (…)`, `failed: …`) to
    /// stderr — the app has no logging framework, and `tauri dev` captures
    /// stderr — and no outcome ever panics the app. Idempotent: a second call
    /// observes the running terminal and reports `already running`.
    pub fn auto_start_best_effort(&self, bridge_session_active: bool) {
        let config = self.config();
        let plan = auto_start_plan(
            bridge_session_active,
            inspect_terminal,
            config.enabled,
            is_configured(&config),
        );
        let line = match plan {
            AutoStartPlan::SessionActive => "skipped (bridge session active)".to_string(),
            AutoStartPlan::AlreadyRunning => "already running".to_string(),
            AutoStartPlan::InspectUnknown => "skipped (cannot inspect processes)".to_string(),
            AutoStartPlan::Disabled => "skipped (disabled by MT5_BACKEND_ENABLED)".to_string(),
            AutoStartPlan::Unconfigured => "skipped (unconfigured installation)".to_string(),
            AutoStartPlan::Start => match start_terminal(&config) {
                Ok(pid) => {
                    eprintln!("[mt5-backend] auto-start: started (pid {pid})");
                    return;
                }
                // Spec log vocabulary: a held lock or a failed inspection is
                // a skip, not a failure.
                Err(error) if error.starts_with("spawn already in progress") => {
                    "skipped (spawn already in progress)".to_string()
                }
                Err(error) if error.starts_with("cannot inspect processes") => {
                    "skipped (cannot inspect processes)".to_string()
                }
                Err(error) => format!("failed: {error}"),
            },
        };
        eprintln!("[mt5-backend] auto-start: {line}");
    }
}

#[cfg(test)]
pub(crate) mod tests;
