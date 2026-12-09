//! Restart the MT5 terminal with the bridge expert advisor attached.
//!
//! MT5 reads a startup configuration only when it starts, and a running terminal
//! ignores `/config:`, so attaching the advisor means closing the terminal and
//! starting it again with two files this module writes:
//!
//! * `config/BetterChartsStartup.ini` — UTF-16LE behind a byte-order mark, CRLF, one
//!   `[StartUp]` section naming the advisor and the preset. Under wine it sits below
//!   the install folder and is passed as a *relative* Windows path
//!   (`config\BetterChartsStartup.ini`) with the install folder as the working folder,
//!   because wine re-quotes an absolute path whose folders contain a space and MT5
//!   then silently ignores the option. On native Windows it sits below the data folder
//!   instead, because `C:\Program Files` is not writable for a normal user, and is
//!   passed as an absolute path. `Symbol=` and `Period=H1` are written only when a
//!   symbol with locally synced history sits under `bases/<Server>/history/` for the
//!   active `Server=` in `config/common.ini`; otherwise both lines are omitted and MT5
//!   opens its own default chart, whose symbol may belong to another broker.
//! * `<data folder MQL5>/Presets/BetterChartsStartup.set` — UTF-16LE behind a
//!   byte-order mark, CRLF, the three bridge inputs the advisor declares. MT5 has no
//!   `Presets` folder until it saves one, so the write creates it.
//!
//! The preset carries the bridge token, and so does the template the EA saves from the
//! startup chart, so all three files are deleted again: as soon as the restarted
//! terminal has a bridge session of its own, or after a timeout, and at every app start
//! for whatever an interrupted run left behind. There is one fixed set of names
//! precisely so that cleanup can find them.
//!
//! Verified invocation on the owner's Mac (official MT5 application, Wine): working
//! folder = the install folder, program = the wine binary with `WINEPREFIX`, arguments
//! `terminal64.exe /portable /config:config\BetterChartsStartup.ini`; the standard
//! layout passes the same without `/portable`. Native Windows runs `terminal64.exe`
//! itself with the same working folder and the absolute `/config:<data folder>
//! \config\BetterChartsStartup.ini`; that form is not yet verified on a real terminal.
//!
//! Privacy and safety: nothing else below an MT5 folder is written, AutoTrading is
//! never enabled, and the token never reaches a log line or an error message. The
//! process inspection, the stop, and the launch are injected, so the whole sequence is
//! unit-tested without touching a real terminal.

use std::cmp::Reverse;
use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use thiserror::Error;

use super::compile::{decode_log, relative_windows_path};
use super::discover::Mt5Installation;
use super::install::{ensure_no_order_pending, write_atomically};
use super::locate::{default_path, install_dir, DataFolder, HostPlatform, Layout, Mql5File};
use crate::bridge::connection::validate_bind_address;
use crate::execution_adapter::ExecutionQueueView;
use crate::mt5_backend::{inspect_terminal, stop_terminal, ProcessCheck};

/// Startup ini of this app. The name is ours and fixed, so the startup cleanup can
/// find a file an interrupted restart left behind.
pub(crate) const STARTUP_INI_FILE: &str = "BetterChartsStartup.ini";
/// Preset of this app, holding the bridge inputs and therefore the token.
pub(crate) const STARTUP_PRESET_FILE: &str = "BetterChartsStartup.set";
/// Template the EA saves when MT5 started it from the startup ini: `BRIDGE_HANDOFF_TEMPLATE`
/// in the EA plus `.tpl`. It holds the EA inputs, and therefore the token.
pub(crate) const STARTUP_HANDOFF_TEMPLATE_FILE: &str = "BetterChartsBridgeHandoff.tpl";
/// Period of the chart the startup ini opens, so every restart opens the same one.
const STARTUP_PERIOD: &str = "H1";
/// Folder beside the terminal executable that `/config:` paths are read from.
const CONFIG_FOLDER: &str = "config";
/// File below `config` that holds the terminal's own settings, including the broker
/// server it is logged in to.
const COMMON_INI_FILE: &str = "common.ini";
/// Section of `common.ini` that holds those settings.
const COMMON_SECTION: &str = "[common]";
/// Key below `[common]` naming the active broker server.
const SERVER_KEY: &str = "server";
/// Folder below a data folder root holding one history tree per broker server.
const BASES_FOLDER: &str = "bases";
/// Folder below one server's `bases` tree holding one folder per symbol.
const HISTORY_FOLDER: &str = "history";
/// Extension of the history file MT5 writes for a symbol it synced locally.
const HISTORY_FILE_EXTENSION: &str = "hcc";
/// Symbol the startup chart prefers: the pair most brokers list and most traders watch,
/// so a chart for it is very likely to render.
const PREFERRED_STARTUP_SYMBOL: &str = "EURUSD";
/// Folder below `MQL5` holding expert presets.
const PRESETS_FOLDER: &str = "Presets";
/// Folder below `MQL5` holding the profiles MT5 keeps, templates among them.
const PROFILES_FOLDER: &str = "Profiles";
/// Folder below `Profiles` holding the chart templates MT5 saves and applies.
const TEMPLATES_FOLDER: &str = "Templates";
/// Folder below `MQL5` from which MT5 loads expert advisors; `Expert=` is relative to
/// it.
const EXPERTS_FOLDER: &str = "Experts";
/// Windows file name of the terminal executable.
const TERMINAL_EXE_FILE: &str = "terminal64.exe";
/// Option that makes the terminal use the `MQL5` folder beside its executable. Only
/// the portable layout passes it.
const PORTABLE_OPTION: &str = "/portable";
/// Extension of a bundled MQL5 source; `Expert=` takes the path without it.
const SOURCE_EXTENSION: &str = ".mq5";
/// Extension MT5 compiles a source to, and loads beside it.
const COMPILED_EXTENSION: &str = "ex5";
/// Environment variable that points wine at the prefix holding `drive_c`.
const WINEPREFIX_VARIABLE: &str = "WINEPREFIX";
/// Windows helper wine runs inside the prefix; without `/F` it asks the terminal to
/// close itself instead of killing it.
const TASKKILL_EXE_FILE: &str = "taskkill";
/// Option that makes `taskkill` pick the process by image name.
const TASKKILL_IMAGE_OPTION: &str = "/IM";
/// Wine stops its processes asynchronously, so a restart has to wait for the wineserver.
const WINESERVER_FILE: &str = "wineserver";
const WINESERVER_WAIT_ARG: &str = "-w";
const WINESERVER_POLL: Duration = Duration::from_millis(50);
/// Longest the close request itself may take; it only posts `WM_CLOSE` and returns,
/// and a stuck helper must not hold up the restart.
const GRACEFUL_CLOSE_COMMAND_TIMEOUT: Duration = Duration::from_secs(5);
/// Byte-order mark of the UTF-16LE files MT5 writes and reads.
const UTF16_LE_BOM: [u8; 2] = [0xff, 0xfe];
/// Line break both startup files use.
const LINE_BREAK: &str = "\r\n";

/// Why a restart did not happen, or did not finish. Every message is a sentence a
/// trader can act on; the bridge token is never part of one.
#[derive(Debug, Error)]
pub(crate) enum RestartError {
    /// The order guard refused the restart; nothing was written.
    #[error("An order is being sent to MT5; restart MT5 after it settles.")]
    OrderInFlight,
    /// An advisor without the token can only fail its handshake, which reads like a
    /// broken bridge instead of a missing setting.
    #[error("Set the bridge token in App settings first.")]
    TokenMissing,
    #[error("The bridge address {address} cannot be used ({reason}); check the bridge settings.")]
    AddressUnusable { address: String, reason: String },
    /// MT5 would start without the advisor, which then reports nothing at all.
    #[error("Install the EA first.")]
    ExpertNotInstalled,
    #[error("The installed EA sits where MT5 cannot load it: {reason}")]
    ExpertPathUnusable { reason: String },
    #[error(
        "The MT5 installation folder for {path} cannot be resolved; reload the list of \
         installations and try again."
    )]
    InstallFolderMissing { path: String },
    #[error(
        "The MT5 installation has no wine prefix or wine binary; set MT5_WINE_PREFIX and \
         MT5_WINE_BINARY, then try again."
    )]
    WineUnavailable,
    #[error("The MT5 startup file at {} cannot be written: {reason}", path.display())]
    StartupFileUnwritable { path: PathBuf, reason: String },
    #[error("MT5 could not be closed: {reason}")]
    StopFailed { reason: String },
    #[error("MT5 did not close in time; nothing was started. Close MT5 and try again.")]
    StopTimedOut,
    #[error("Whether MT5 is running cannot be determined; nothing was started. Try again.")]
    ProcessStateUnknown,
    #[error("MT5 could not be started: {reason}")]
    LaunchFailed { reason: String },
    #[error("MT5 did not start in time; start MetaTrader 5 manually and try again.")]
    StartTimedOut,
    #[error("MT5 closed right after starting; start MetaTrader 5 manually and try again.")]
    StartFailed,
}

/// The bridge endpoint the preset hands to the advisor: where the app listens, and
/// the token it expects.
#[derive(Clone, PartialEq, Eq)]
pub(super) struct StartupSession {
    host: String,
    port: u16,
    token: String,
}

impl StartupSession {
    /// Endpoint for the address the bridge listens on, split into the host and the
    /// port `SocketConnect` takes.
    ///
    /// The address is parsed the way `run_server` parses it, so an address the bridge
    /// accepts is exactly an address this accepts. The bracketed IPv6 form is what the
    /// parser takes as input; the preset carries the bare address, because that is
    /// what the advisor hands to `SocketConnect`. The token is carried verbatim,
    /// because the bridge compares it verbatim.
    pub(super) fn from_bind_address(address: &str, token: &str) -> Result<Self, RestartError> {
        if token.is_empty() {
            return Err(RestartError::TokenMissing);
        }
        let address = address.trim();
        let parsed =
            validate_bind_address(address).map_err(|reason| RestartError::AddressUnusable {
                address: address.to_string(),
                reason: reason.to_string(),
            })?;
        Ok(Self {
            host: parsed.ip().to_string(),
            port: parsed.port(),
            token: token.to_string(),
        })
    }
}

/// The token stays out of every log line and error message, so the debug form
/// redacts it instead of trusting each caller.
impl std::fmt::Debug for StartupSession {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("StartupSession")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("token", &"<redacted>")
            .finish()
    }
}

/// The three files one restart leaves behind: the two this module writes, and the
/// handoff template the EA saves. All are deleted again once the terminal read them,
/// because the preset and the template hold the bridge token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct StartupFiles {
    pub(crate) ini: PathBuf,
    pub(crate) preset: PathBuf,
    pub(crate) handoff_template: PathBuf,
}

/// Root of a data folder: the folder holding its `MQL5` tree.
fn data_folder_root(data_folder: &DataFolder) -> &Path {
    match data_folder.mql5.parent() {
        Some(root) => root,
        None => &data_folder.mql5,
    }
}

/// `<folder>/config/BetterChartsStartup.ini`. The ini location and the startup cleanup
/// are both built from this one join, so they cannot drift apart.
fn config_ini_path(folder: &Path) -> PathBuf {
    folder.join(CONFIG_FOLDER).join(STARTUP_INI_FILE)
}

/// Path of the startup ini: below the install folder under wine, because MT5 resolves
/// the relative `config\BetterChartsStartup.ini` argument from there; below the data
/// folder on native Windows, because the install folder (`C:\Program Files\MetaTrader
/// 5`) is not writable for a normal user.
fn startup_ini_path(
    host: HostPlatform,
    install_folder: &Path,
    data_folder: &DataFolder,
) -> PathBuf {
    match host {
        HostPlatform::Wine => config_ini_path(install_folder),
        HostPlatform::Windows => config_ini_path(data_folder_root(data_folder)),
    }
}

/// Path of the startup preset below the data folder's `MQL5` tree.
fn preset_path(mql5: &Path) -> PathBuf {
    mql5.join(PRESETS_FOLDER).join(STARTUP_PRESET_FILE)
}

/// Path of the handoff template below the data folder's `MQL5` tree, where the EA
/// saves it and MT5 loads it from.
fn handoff_template_path(mql5: &Path) -> PathBuf {
    mql5.join(PROFILES_FOLDER)
        .join(TEMPLATES_FOLDER)
        .join(STARTUP_HANDOFF_TEMPLATE_FILE)
}

pub(super) fn startup_file_paths(
    host: HostPlatform,
    install_folder: &Path,
    data_folder: &DataFolder,
) -> StartupFiles {
    StartupFiles {
        ini: startup_ini_path(host, install_folder, data_folder),
        preset: preset_path(&data_folder.mql5),
        handoff_template: handoff_template_path(&data_folder.mql5),
    }
}

/// Whether `value` names exactly one path component, so joining it cannot reach
/// outside the folder it is appended to.
fn is_single_path_component(value: &str) -> bool {
    const FORBIDDEN_CHARACTERS: [char; 5] = ['\0', '\r', '\n', '/', '\\'];
    if value.is_empty() || value.contains(FORBIDDEN_CHARACTERS) {
        return false;
    }
    let mut components = Path::new(value).components();
    matches!(components.next(), Some(Component::Normal(_))) && components.next().is_none()
}

/// Whether `value` can carry an ini value: a line break would start another key, and
/// `=` would end the value early.
fn is_safe_ini_value(value: &str) -> bool {
    !value.is_empty() && !value.contains(['\r', '\n', '\0', '='])
}

/// `Server=` of the `[common]` section of `common.ini`: the broker server the terminal
/// is logged in to, and therefore the only one whose history is current.
fn active_server_from_common_ini(text: &str) -> Option<String> {
    let mut in_common = false;
    for line in text.lines() {
        let line = line.trim();
        if line.eq_ignore_ascii_case(COMMON_SECTION) {
            in_common = true;
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            in_common = false;
            continue;
        }
        if !in_common {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let value = value.trim();
        if key.trim().eq_ignore_ascii_case(SERVER_KEY) && is_single_path_component(value) {
            return Some(value.to_string());
        }
    }
    None
}

/// Modification time of the most recently written `.hcc` file in `symbol_dir`, which
/// is when the terminal last synced that symbol.
fn newest_hcc_modified(symbol_dir: &Path) -> Option<SystemTime> {
    let mut newest = None;
    for entry in fs::read_dir(symbol_dir).ok()? {
        let entry = entry.ok()?;
        if !entry.file_type().ok()?.is_file() {
            continue;
        }
        let is_history_file = entry
            .path()
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case(HISTORY_FILE_EXTENSION));
        if !is_history_file {
            continue;
        }
        let modified = entry.metadata().ok()?.modified().unwrap_or(UNIX_EPOCH);
        newest = Some(match newest {
            Some(current) if current >= modified => current,
            _ => modified,
        });
    }
    newest
}

/// Symbols the terminal synced for one broker server, each with the time it last wrote
/// a history file for it: the symbol folders below one `bases/<Server>/history` tree
/// that carry at least one `.hcc` file.
///
/// A folder that cannot be read names no symbol, and a folder name that is neither one
/// path component nor a safe ini value is skipped, because that name is written into
/// the startup file.
fn synced_symbols_in(history: &Path) -> Vec<(String, SystemTime)> {
    let mut symbols = Vec::new();
    let Ok(entries) = fs::read_dir(history) else {
        return symbols;
    };
    for entry in entries.flatten() {
        if !entry.file_type().is_ok_and(|file_type| file_type.is_dir()) {
            continue;
        }
        let file_name = entry.file_name();
        let Some(name) = file_name.to_str() else {
            continue;
        };
        if !is_safe_ini_value(name) || !is_single_path_component(name) {
            continue;
        }
        let Some(modified) = newest_hcc_modified(&entry.path()) else {
            continue;
        };
        symbols.push((name.to_string(), modified));
    }
    symbols
}

/// Symbols each broker below `bases` other than the active one synced, one set per
/// broker, so a symbol can be checked against every account the terminal may log in
/// to. A broker without synced history contributes no set.
fn other_broker_symbol_sets(bases: &Path, active_server: &str) -> Vec<HashSet<String>> {
    let mut sets = Vec::new();
    let Ok(entries) = fs::read_dir(bases) else {
        return sets;
    };
    for entry in entries.flatten() {
        if !entry.file_type().is_ok_and(|file_type| file_type.is_dir()) {
            continue;
        }
        let file_name = entry.file_name();
        let Some(name) = file_name.to_str() else {
            continue;
        };
        if name == active_server || !is_single_path_component(name) {
            continue;
        }
        let symbols: HashSet<String> = synced_symbols_in(&entry.path().join(HISTORY_FOLDER))
            .into_iter()
            .map(|(symbol, _modified)| symbol)
            .collect();
        if !symbols.is_empty() {
            sets.push(symbols);
        }
    }
    sets
}

/// Symbol the startup ini opens a chart for: a symbol the terminal synced for the
/// active broker server, preferring those every other broker below `bases` offers too,
/// then `EURUSD`, and among the rest the one it synced last.
///
/// The chart MT5 shows by default remembers the last symbol it displayed, which may
/// belong to a server the terminal is no longer logged in to; such a chart stays empty
/// and the advisor waits for bars that never arrive. The newest `.hcc` file below
/// `bases/<Server>/history/<symbol>` tells which symbols the terminal really synced for
/// the server named in `config/common.ini`. A symbol only that server lists goes blank
/// as soon as the terminal logs in to another account, which is why one shared with the
/// other brokers and `EURUSD` come first.
pub(super) fn startup_symbol_for_data_folder(data_folder: &DataFolder) -> Option<String> {
    let data_root = data_folder_root(data_folder);
    let common_ini = data_root.join(CONFIG_FOLDER).join(COMMON_INI_FILE);
    let bytes = fs::read(common_ini).ok()?;
    let server = active_server_from_common_ini(&decode_log(&bytes))?;
    let bases = data_root.join(BASES_FOLDER);
    let active_symbols = synced_symbols_in(&bases.join(&server).join(HISTORY_FOLDER));
    let other_sets = other_broker_symbol_sets(&bases, &server);
    active_symbols
        .into_iter()
        .max_by_key(|(name, modified)| {
            // With no other broker on record there is nothing to match, so every
            // synced symbol counts as shared.
            let shared = other_sets.is_empty() || other_sets.iter().all(|set| set.contains(name));
            let is_preferred = name.eq_ignore_ascii_case(PREFERRED_STARTUP_SYMBOL);
            // The newest sync wins, and the alphabetically first name breaks a tie.
            (shared, is_preferred, *modified, Reverse(name.clone()))
        })
        .map(|(name, _modified)| name)
}

/// Lines as MT5 writes them: CRLF after every line, including the last.
fn startup_text(lines: &[&str]) -> String {
    let mut text = String::new();
    for line in lines {
        text.push_str(line);
        text.push_str(LINE_BREAK);
    }
    text
}

/// Body of the startup ini: the advisor to load, the preset that supplies its inputs,
/// and — when a symbol with local history is known — the chart to open.
fn startup_ini_text(expert_path: &str, preset_name: &str, symbol: Option<&str>) -> String {
    let expert_line = format!("Expert={expert_path}");
    let preset_line = format!("ExpertParameters={preset_name}");
    let symbol_line = symbol.map(|symbol| format!("Symbol={symbol}"));
    let period_line = symbol.map(|_| format!("Period={STARTUP_PERIOD}"));
    let mut lines = vec!["[StartUp]", expert_line.as_str(), preset_line.as_str()];
    lines.extend(symbol_line.as_deref());
    lines.extend(period_line.as_deref());
    startup_text(&lines)
}

/// Body of the startup preset: the advisor's three bridge inputs, in declaration
/// order.
fn startup_preset_text(session: &StartupSession) -> String {
    let StartupSession { host, port, token } = session;
    startup_text(&[
        &format!("InpBridgeToken={token}"),
        &format!("InpBridgeHost={host}"),
        &format!("InpBridgePort={port}"),
    ])
}

/// Bytes MT5 expects for both startup files: UTF-16LE behind a byte-order mark.
fn utf16_le_text_bytes(text: &str) -> Vec<u8> {
    let mut bytes = UTF16_LE_BOM.to_vec();
    for code_unit in text.encode_utf16() {
        bytes.extend_from_slice(&code_unit.to_le_bytes());
    }
    bytes
}

pub(super) fn startup_ini_bytes(
    expert_path: &str,
    preset_name: &str,
    symbol: Option<&str>,
) -> Vec<u8> {
    utf16_le_text_bytes(&startup_ini_text(expert_path, preset_name, symbol))
}

pub(super) fn startup_preset_bytes(session: &StartupSession) -> Vec<u8> {
    utf16_le_text_bytes(&startup_preset_text(session))
}

/// `path` without the extension of a bundled source, which is the form `Expert=`
/// takes.
fn without_source_extension(path: &str) -> &str {
    match path.strip_suffix(SOURCE_EXTENSION) {
        Some(stem) => stem,
        None => path,
    }
}

/// `Expert=` value: the path of the advisor the install wrote, below `MQL5\Experts`
/// and without its extension, e.g. `Advisors\BetterChartsBridge`.
///
/// Refuses when that copy or the compiled `.ex5` beside it is missing: an older copy
/// elsewhere below `Experts` is not the one the install wrote, and MT5 would start
/// without the advisor, which reports nothing and looks like a bridge that cannot
/// connect.
pub(super) fn expert_startup_path(mql5: &Path) -> Result<String, RestartError> {
    let Some(installed) = default_path(mql5, Mql5File::ExpertAdvisor) else {
        return Err(RestartError::ExpertNotInstalled);
    };
    if !installed.is_file() || !installed.with_extension(COMPILED_EXTENSION).is_file() {
        return Err(RestartError::ExpertNotInstalled);
    }
    let experts = mql5.join(EXPERTS_FOLDER);
    let relative = relative_windows_path(&experts, &installed).map_err(|error| {
        RestartError::ExpertPathUnusable {
            reason: error.to_string(),
        }
    })?;
    Ok(without_source_extension(&relative).to_string())
}

fn write_startup_file(path: &Path, bytes: &[u8]) -> Result<(), RestartError> {
    write_atomically(path, bytes).map_err(|error| RestartError::StartupFileUnwritable {
        path: path.to_path_buf(),
        reason: error.to_string(),
    })
}

/// Writes both startup files, preset first: the ini names the preset, and MT5 reads
/// both at launch, so an ini whose preset is missing would start the advisor with its
/// defaults — and without a token.
fn write_startup_files(
    files: &StartupFiles,
    expert_path: &str,
    session: &StartupSession,
    symbol: Option<&str>,
) -> Result<(), RestartError> {
    write_startup_file(&files.preset, &startup_preset_bytes(session))?;
    let ini_bytes = startup_ini_bytes(expert_path, STARTUP_PRESET_FILE, symbol);
    write_startup_file(&files.ini, &ini_bytes)
}

fn remove_file(path: &Path) {
    let _ = fs::remove_file(path);
}

/// Deletes every startup file. A file that is already gone is not an error, so the
/// cleanup runs on every path without having to know which files exist.
pub(crate) fn remove_startup_files(files: &StartupFiles) {
    remove_file(&files.ini);
    remove_file(&files.preset);
    remove_file(&files.handoff_template);
}

/// Deletes whatever an interrupted restart left behind for one installation and the
/// data folders located under it: the ini below the install folder and, per data
/// folder, the ini below its root's `config`, the preset and the handoff template.
/// Both ini locations are swept because the host decides which one a restart writes.
/// Best effort: a folder that cannot be read or written is not the startup hook's
/// problem, so nothing is reported.
pub(crate) fn remove_startup_files_in(installation: &Mt5Installation, data_folders: &[DataFolder]) {
    if let Some(install_folder) = install_dir(installation) {
        // The wine location, and where earlier Windows builds also tried to write.
        remove_file(&config_ini_path(&install_folder));
    }
    for data_folder in data_folders {
        remove_file(&config_ini_path(data_folder_root(data_folder)));
        remove_file(&preset_path(&data_folder.mql5));
        remove_file(&handoff_template_path(&data_folder.mql5));
    }
}

/// One terminal launch as plain data: program, arguments, working folder, and
/// environment, so a test compares it without starting anything.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TerminalCommand {
    pub(crate) program: PathBuf,
    pub(crate) args: Vec<String>,
    pub(crate) working_directory: PathBuf,
    pub(crate) env: Vec<(String, String)>,
}

/// Text form of a host path in a command argument.
fn argument_text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// The `/config:` argument naming `ini`: a relative Windows path under wine, which is
/// the only form wine passes through unchanged, and the absolute path on native
/// Windows, where the ini lives outside the install folder.
fn ini_argument(host: HostPlatform, ini: &Path) -> String {
    match host {
        HostPlatform::Wine => format!("/config:{CONFIG_FOLDER}\\{STARTUP_INI_FILE}"),
        HostPlatform::Windows => format!("/config:{}", argument_text(ini)),
    }
}

/// Command that starts the terminal with the startup ini at `ini`, for the host the
/// installation's paths are resolved on.
///
/// Under wine the terminal is wine's first argument, at the relative name, with the
/// prefix in `WINEPREFIX`; on Windows the terminal is the program itself. The working
/// folder is the install folder in both cases, which is what makes the relative
/// `/config:` and terminal arguments resolve.
pub(super) fn startup_command(
    installation: &Mt5Installation,
    install_folder: &Path,
    layout: Layout,
    ini: &Path,
) -> Result<TerminalCommand, RestartError> {
    let mut args = Vec::new();
    let (program, env) = match installation.host {
        HostPlatform::Windows => (install_folder.join(TERMINAL_EXE_FILE), Vec::new()),
        HostPlatform::Wine => {
            let binary = installation.wine_binary.clone();
            let prefix = installation.wine_prefix.clone();
            let (Some(binary), Some(prefix)) = (binary, prefix) else {
                return Err(RestartError::WineUnavailable);
            };
            // Wine takes the terminal at the relative name, because it re-quotes an
            // absolute one whose folders contain a space.
            args.push(TERMINAL_EXE_FILE.to_string());
            let prefix = argument_text(&prefix);
            (binary, vec![(WINEPREFIX_VARIABLE.to_string(), prefix)])
        }
    };
    if layout == Layout::Portable {
        args.push(PORTABLE_OPTION.to_string());
    }
    args.push(ini_argument(installation.host, ini));
    Ok(TerminalCommand {
        program,
        args,
        working_directory: install_folder.to_path_buf(),
        env,
    })
}

/// Seam over the running terminal, so the restart sequence is tested without
/// starting or stopping anything. The real implementation is the only one that
/// touches processes.
pub(crate) trait ProcessControl {
    fn inspect(&self) -> ProcessCheck;
    /// Closes the running terminal; the caller then waits for it to be gone.
    fn stop(&self) -> Result<(), String>;
    /// Starts the terminal and returns without waiting for it to exit.
    fn launch(&self, command: &TerminalCommand) -> Result<(), String>;
    /// Asks the running terminal to close itself and reports whether the request was
    /// made; the caller then waits for it to be gone. A test that does not provide a
    /// close request leaves this at the default, so the forced stop is exercised.
    fn graceful_close(&self, _command: &TerminalCommand, _timeout: Duration) -> bool {
        false
    }
    /// Waits between two polls; a test shortens this to nothing.
    fn pause(&self, duration: Duration) {
        std::thread::sleep(duration);
    }
    /// Blocks until `command` finished or `timeout` passed; best effort only.
    fn wait_for_teardown(&self, _command: &TerminalCommand, _timeout: Duration) {}
}

/// The command that waits for a stopped Wine prefix's wineserver to exit, so the
/// terminal is not started while the prefix is still tearing itself down.
pub(super) fn wineserver_wait_command(
    installation: &Mt5Installation,
    install_folder: &Path,
) -> Option<TerminalCommand> {
    if installation.host != HostPlatform::Wine {
        return None;
    }
    let binary = installation.wine_binary.as_ref()?;
    let prefix = installation.wine_prefix.as_ref()?;
    Some(TerminalCommand {
        program: binary.with_file_name(WINESERVER_FILE),
        args: vec![WINESERVER_WAIT_ARG.to_string()],
        working_directory: install_folder.to_path_buf(),
        env: vec![(WINEPREFIX_VARIABLE.to_string(), argument_text(prefix))],
    })
}

/// The command that asks the running terminal to close itself: wine's `taskkill`
/// without `/F`, which posts `WM_CLOSE` instead of terminating the process.
///
/// MT5 only writes `config/common.ini` — the file naming the broker it is logged in to
/// — while it shuts down on its own, so killing it loses the login and the next start
/// asks for the account again.
pub(super) fn wine_graceful_close_command(
    installation: &Mt5Installation,
    install_folder: &Path,
) -> Option<TerminalCommand> {
    if installation.host != HostPlatform::Wine {
        return None;
    }
    let binary = installation.wine_binary.as_ref()?;
    let prefix = installation.wine_prefix.as_ref()?;
    Some(TerminalCommand {
        program: binary.clone(),
        args: vec![
            TASKKILL_EXE_FILE.to_string(),
            TASKKILL_IMAGE_OPTION.to_string(),
            TERMINAL_EXE_FILE.to_string(),
        ],
        working_directory: install_folder.to_path_buf(),
        env: vec![(WINEPREFIX_VARIABLE.to_string(), argument_text(prefix))],
    })
}

fn build_command(command: &TerminalCommand) -> Command {
    let mut process = Command::new(&command.program);
    process
        .args(&command.args)
        .current_dir(&command.working_directory)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    for (key, value) in &command.env {
        process.env(key, value);
    }
    process
}

/// Starts the terminal with no standard streams: wine is noisy on all three
/// descriptors, and nothing is waited for, so MT5 outlives this call.
fn spawn_terminal(command: &TerminalCommand) -> Result<(), String> {
    match build_command(command).spawn() {
        Ok(_child) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

/// Waits for a spawned helper to exit, killing it once `timeout` passed.
///
/// Best effort: a stuck helper must never block a restart.
fn wait_for_child_exit(mut child: std::process::Child, timeout: Duration) {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if matches!(child.try_wait(), Ok(Some(_)) | Err(_)) {
            return;
        }
        std::thread::sleep(WINESERVER_POLL);
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Runs `command` and waits for it, giving up after `timeout`.
fn wait_for_command(command: &TerminalCommand, timeout: Duration) {
    let Ok(child) = build_command(command).spawn() else {
        return;
    };
    wait_for_child_exit(child, timeout);
}

/// The real terminal: the backend's own process inspection and stop mechanism, and a
/// detached launch.
pub(crate) struct SystemTerminal;

impl ProcessControl for SystemTerminal {
    fn wait_for_teardown(&self, command: &TerminalCommand, timeout: Duration) {
        wait_for_command(command, timeout);
    }

    fn graceful_close(&self, command: &TerminalCommand, timeout: Duration) -> bool {
        let Ok(child) = build_command(command).spawn() else {
            return false;
        };
        wait_for_child_exit(child, timeout.min(GRACEFUL_CLOSE_COMMAND_TIMEOUT));
        true
    }

    fn inspect(&self) -> ProcessCheck {
        inspect_terminal()
    }

    fn stop(&self) -> Result<(), String> {
        stop_terminal()
    }

    fn launch(&self, command: &TerminalCommand) -> Result<(), String> {
        spawn_terminal(command)
    }
}

/// Waits the restart sequence uses, passed as data so a test runs the whole sequence
/// without sleeping.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct RestartPolicy {
    /// How often the closing terminal is polled.
    pub(crate) stop_poll: Duration,
    /// How long a closing terminal has to be gone before the launch is abandoned.
    pub(crate) stop_timeout: Duration,
    /// How long the terminal has to close itself after the close request, before it is
    /// force stopped.
    pub(crate) graceful_stop_timeout: Duration,
    /// How often the cleanup looks for the restarted terminal's bridge session.
    pub(crate) cleanup_poll: Duration,
    /// How long the startup files may stay before the cleanup deletes them anyway.
    pub(crate) cleanup_timeout: Duration,
    /// How long a stopped Wine prefix's wineserver may take to exit.
    pub(crate) wine_teardown_timeout: Duration,
    /// How often the freshly launched terminal is polled.
    pub(crate) start_poll: Duration,
    /// How long the freshly launched terminal has to appear.
    pub(crate) start_timeout: Duration,
    /// How long the terminal has to survive before the start counts as successful.
    pub(crate) start_settle: Duration,
}

impl Default for RestartPolicy {
    fn default() -> Self {
        Self {
            stop_poll: Duration::from_millis(250),
            stop_timeout: Duration::from_secs(30),
            graceful_stop_timeout: Duration::from_secs(10),
            cleanup_poll: Duration::from_millis(250),
            cleanup_timeout: Duration::from_secs(120),
            wine_teardown_timeout: Duration::from_secs(5),
            start_poll: Duration::from_millis(250),
            start_timeout: Duration::from_secs(15),
            start_settle: Duration::from_millis(1500),
        }
    }
}

/// Number of polls a wait of `timeout` performs at `poll` intervals. Never zero, so
/// every wait observes the state at least once.
pub(crate) fn poll_count(poll: Duration, timeout: Duration) -> u32 {
    let interval = poll.as_millis().max(1);
    let total = timeout.as_millis() / interval;
    u32::try_from(total).unwrap_or(u32::MAX).max(1)
}

/// Polls the terminal until it is gone, and gives up once `timeout` passed.
///
/// `Unknown` ends the wait immediately: a failed inspection says nothing about
/// whether the old terminal is still there, and starting a second one would make both
/// fight over the same data folder.
fn wait_until_gone_within(
    control: &dyn ProcessControl,
    poll: Duration,
    timeout: Duration,
) -> Result<(), RestartError> {
    let polls = poll_count(poll, timeout);
    for count in 1..=polls {
        match control.inspect() {
            ProcessCheck::NotRunning => return Ok(()),
            ProcessCheck::Unknown => return Err(RestartError::ProcessStateUnknown),
            ProcessCheck::Running if count == polls => break,
            ProcessCheck::Running => control.pause(poll),
        }
    }
    Err(RestartError::StopTimedOut)
}

/// Polls the terminal until it is gone, within the stop wait the policy sets.
fn wait_until_gone(
    control: &dyn ProcessControl,
    policy: &RestartPolicy,
) -> Result<(), RestartError> {
    wait_until_gone_within(control, policy.stop_poll, policy.stop_timeout)
}

/// Closes the running terminal and waits for it to be gone.
///
/// A terminal that accepts the close request is not force stopped: MT5 flushes
/// `config/common.ini` while it shuts itself down, and that file is what keeps the
/// saved broker login. Only a terminal that ignores the request is stopped the hard
/// way.
///
/// Returns whether a running terminal was stopped, so the caller knows whether a
/// Wine teardown still has to be awaited before the terminal is started again.
fn close_terminal(
    control: &dyn ProcessControl,
    installation: &Mt5Installation,
    install_folder: &Path,
    policy: &RestartPolicy,
) -> Result<bool, RestartError> {
    match control.inspect() {
        ProcessCheck::NotRunning => return Ok(false),
        ProcessCheck::Unknown => return Err(RestartError::ProcessStateUnknown),
        ProcessCheck::Running => {}
    }
    let close_requested = match wine_graceful_close_command(installation, install_folder) {
        Some(command) => control.graceful_close(&command, policy.graceful_stop_timeout),
        None => false,
    };
    if close_requested {
        match wait_until_gone_within(control, policy.stop_poll, policy.graceful_stop_timeout) {
            Ok(()) => return Ok(true),
            Err(RestartError::StopTimedOut) => {}
            Err(other) => return Err(other),
        }
    }
    control
        .stop()
        .map_err(|reason| RestartError::StopFailed { reason })?;
    wait_until_gone(control, policy)?;
    Ok(true)
}

/// Polls the terminal until it reports that it is running, or the start times out.
fn terminal_appears(
    control: &dyn ProcessControl,
    policy: &RestartPolicy,
) -> Result<bool, RestartError> {
    let polls = poll_count(policy.start_poll, policy.start_timeout);
    for poll in 0..polls {
        match control.inspect() {
            ProcessCheck::Running => return Ok(true),
            ProcessCheck::Unknown => return Err(RestartError::ProcessStateUnknown),
            ProcessCheck::NotRunning => {
                if poll + 1 < polls {
                    control.pause(policy.start_poll);
                }
            }
        }
    }
    Ok(false)
}

/// Waits until the launched terminal is running and stays running.
fn wait_until_running(
    control: &dyn ProcessControl,
    policy: &RestartPolicy,
) -> Result<(), RestartError> {
    if !terminal_appears(control, policy)? {
        return Err(RestartError::StartTimedOut);
    }
    if !policy.start_settle.is_zero() {
        control.pause(policy.start_settle);
    }
    match control.inspect() {
        ProcessCheck::Running => Ok(()),
        ProcessCheck::NotRunning => Err(RestartError::StartFailed),
        ProcessCheck::Unknown => Err(RestartError::ProcessStateUnknown),
    }
}

/// Lets a stopped Wine prefix's wineserver exit before the terminal is started again.
fn wait_for_wine_teardown(
    control: &dyn ProcessControl,
    installation: &Mt5Installation,
    install_folder: &Path,
    policy: &RestartPolicy,
) {
    let Some(teardown) = wineserver_wait_command(installation, install_folder) else {
        return;
    };
    control.wait_for_teardown(&teardown, policy.wine_teardown_timeout);
}

/// Whether the cleanup may delete the startup files: the bridge is connected and its
/// session is not the one the restart replaced.
///
/// Waiting for a *new* session keeps the files on disk until MT5 has read them, even
/// while the session that is being replaced is still reported as connected.
pub(crate) fn new_session_live(
    connected: bool,
    session: Option<&str>,
    replaced: Option<&str>,
) -> bool {
    connected && session.is_some() && session != replaced
}

/// What one restart works from: the matched installation and data folder, and the
/// bridge settings its preset carries.
///
/// Deliberately without a `Debug` form: it holds the bridge token, and no debug
/// output may print it.
pub(crate) struct RestartRequest {
    pub(crate) installation: Mt5Installation,
    pub(crate) data_folder: DataFolder,
    /// Bind address the bridge listens on, as `run_server` reads it.
    pub(crate) address: String,
    /// Token the advisor has to present.
    pub(crate) token: String,
}

/// Restarts the terminal with the bridge advisor attached and reports the two files it
/// wrote together with the handoff template the EA saves, so the caller can delete
/// them once the terminal has read them.
///
/// Refuses before the first write while an order is queued or in flight, when the
/// bridge settings are unusable, when the advisor is not installed, and when the
/// launch command cannot be built; a failure after the writes deletes them again. A
/// stopped Wine prefix is given time to tear down, the terminal is only started once
/// the old process is observed to be gone, and the restart only succeeds once the new
/// one is observed to stay running.
pub(crate) fn restart_with_expert(
    request: &RestartRequest,
    queue: &ExecutionQueueView,
    control: &dyn ProcessControl,
    policy: &RestartPolicy,
) -> Result<StartupFiles, RestartError> {
    // The terminal is about to close, so nothing may be written while an order could
    // still be lost.
    ensure_no_order_pending(queue).map_err(|_error| RestartError::OrderInFlight)?;
    let session = StartupSession::from_bind_address(&request.address, &request.token)?;
    let install_folder =
        install_dir(&request.installation).ok_or_else(|| RestartError::InstallFolderMissing {
            path: request.installation.terminal_exe_windows.clone(),
        })?;
    // Checked before the first write, so an installation without the advisor keeps its
    // `config` and `Presets` folders untouched.
    let expert_path = expert_startup_path(&request.data_folder.mql5)?;
    let files = startup_file_paths(
        request.installation.host,
        &install_folder,
        &request.data_folder,
    );
    // MT5's own default chart may show a symbol the active broker server does not
    // offer, so a locally synced one is preferred whenever there is one.
    let symbol = startup_symbol_for_data_folder(&request.data_folder);
    // Built before the terminal is closed: a missing wine binary must not leave the
    // user without a running terminal.
    let command = startup_command(
        &request.installation,
        &install_folder,
        request.data_folder.layout,
        &files.ini,
    )?;
    write_startup_files(&files, &expert_path, &session, symbol.as_deref())?;
    let stopped = match close_terminal(control, &request.installation, &install_folder, policy) {
        Ok(stopped) => stopped,
        Err(error) => {
            remove_startup_files(&files);
            return Err(error);
        }
    };
    if stopped {
        wait_for_wine_teardown(control, &request.installation, &install_folder, policy);
    }
    // A terminal that closed itself flushed `config/common.ini` on the way out, so the
    // broker it is logged in to — and with it the symbol to chart — is only known now.
    let refreshed_symbol = startup_symbol_for_data_folder(&request.data_folder);
    if refreshed_symbol != symbol {
        let ini_bytes = startup_ini_bytes(
            &expert_path,
            STARTUP_PRESET_FILE,
            refreshed_symbol.as_deref(),
        );
        if let Err(error) = write_startup_file(&files.ini, &ini_bytes) {
            remove_startup_files(&files);
            return Err(error);
        }
    }
    if let Err(reason) = control.launch(&command) {
        remove_startup_files(&files);
        return Err(RestartError::LaunchFailed { reason });
    }
    if let Err(error) = wait_until_running(control, policy) {
        remove_startup_files(&files);
        return Err(error);
    }
    Ok(files)
}
