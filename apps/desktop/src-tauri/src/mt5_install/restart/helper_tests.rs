//! Tests of the restart module's private helpers. Harmless system programs stand in for wine and MT5.
use super::super::test_support::TempFolder;
use super::*;
use std::fs::File;

#[test]
fn a_single_path_component_never_leaves_its_folder() {
    assert!(is_single_path_component("Demo-Server"));
    for value in ["", ".", "..", "a/b", "a\\b", "a\nb"] {
        assert!(!is_single_path_component(value), "{value:?}");
    }
}

#[test]
fn an_ini_value_cannot_start_another_key() {
    assert!(is_safe_ini_value("EURUSD"));
    for value in ["", "a=b", "a\nb", "a\rb"] {
        assert!(!is_safe_ini_value(value), "{value:?}");
    }
}

#[test]
fn the_active_server_is_the_server_key_of_the_common_section() {
    let text = "[Other]\nServer=Wrong\n[Common]\nTitle=Chart [1]\nLogin=5\nServer=Demo\n";
    assert_eq!(active_server_from_common_ini(text).as_deref(), Some("Demo"));
    assert_eq!(
        active_server_from_common_ini("[Common]\nServer=a/b\n"),
        None
    );
}

/// Writes one synced history file of `symbol` below `history`, last written at `seconds`.
fn write_history(history: &Path, symbol: &str, file: &str, seconds: u64) {
    let folder = history.join(symbol);
    fs::create_dir_all(&folder).unwrap();
    let file = File::create(folder.join(file)).unwrap();
    file.set_modified(UNIX_EPOCH + Duration::from_secs(seconds))
        .unwrap();
}

#[test]
fn a_symbol_was_synced_when_its_newest_history_file_was_written() {
    // Both orders, because a folder lists its files in no fixed order.
    for (first, second) in [(100, 200), (200, 100)] {
        let fixture = TempFolder::new("newest-history");
        write_history(fixture.path(), "NAS", "2025.hcc", first);
        write_history(fixture.path(), "NAS", "2026.hcc", second);
        assert_eq!(
            newest_hcc_modified(&fixture.path().join("NAS")),
            Some(UNIX_EPOCH + Duration::from_secs(200))
        );
    }
}

#[test]
fn a_symbol_folder_that_is_no_ini_value_is_skipped() {
    let fixture = TempFolder::new("unsafe-symbol");
    write_history(fixture.path(), "NAS", "2026.hcc", 100);
    write_history(fixture.path(), "A=B", "2026.hcc", 100);
    let symbols: Vec<String> = synced_symbols_in(fixture.path())
        .into_iter()
        .map(|(symbol, _)| symbol)
        .collect();
    assert_eq!(symbols, ["NAS"]);
}

#[test]
fn the_active_broker_is_not_among_the_other_brokers() {
    let fixture = TempFolder::new("other-brokers");
    for (broker, symbol) in [("Active", "NAS"), ("Other", "EURUSD")] {
        let history = fixture.path().join(broker).join(HISTORY_FOLDER);
        write_history(&history, symbol, "2026.hcc", 100);
    }
    assert_eq!(
        other_broker_symbol_sets(fixture.path(), "Active"),
        [HashSet::from(["EURUSD".to_string()])]
    );
}

/// A terminal that answers `checks` in turn, then stays with the last, and counts the waits between polls.
struct PolledTerminal {
    checks: std::cell::RefCell<Vec<ProcessCheck>>,
    pauses: std::cell::Cell<u32>,
}

impl PolledTerminal {
    fn answering(checks: &[ProcessCheck]) -> Self {
        Self {
            checks: std::cell::RefCell::new(checks.iter().rev().copied().collect()),
            pauses: std::cell::Cell::new(0),
        }
    }
}

impl ProcessControl for PolledTerminal {
    fn inspect(&self) -> ProcessCheck {
        let mut checks = self.checks.borrow_mut();
        if checks.len() > 1 {
            checks.pop().unwrap()
        } else {
            checks[0]
        }
    }
    fn stop(&self) -> Result<(), String> {
        Ok(())
    }
    fn launch(&self, _command: &TerminalCommand) -> Result<(), String> {
        Ok(())
    }
    fn pause(&self, _duration: Duration) {
        self.pauses.set(self.pauses.get() + 1);
    }
}

/// A policy that polls three times and lets the started terminal settle.
fn three_polls() -> RestartPolicy {
    RestartPolicy {
        start_poll: Duration::from_millis(1),
        start_timeout: Duration::from_millis(3),
        start_settle: Duration::from_millis(1),
        ..RestartPolicy::default()
    }
}

#[test]
fn polling_waits_between_two_looks_and_not_after_the_last() {
    let absent = PolledTerminal::answering(&[ProcessCheck::NotRunning]);
    assert!(!terminal_appears(&absent, &three_polls()).unwrap());
    assert_eq!(absent.pauses.get(), 2);

    let open = PolledTerminal::answering(&[ProcessCheck::Running]);
    let millisecond = Duration::from_millis(1);
    assert!(matches!(
        wait_until_gone_within(&open, millisecond, 3 * millisecond),
        Err(RestartError::StopTimedOut)
    ));
    assert_eq!(open.pauses.get(), 2);
}

#[test]
fn a_started_terminal_is_given_time_to_settle() {
    let running = PolledTerminal::answering(&[ProcessCheck::Running]);
    wait_until_running(&running, &three_polls()).unwrap();
    assert_eq!(running.pauses.get(), 1);
}

#[test]
fn a_terminal_without_a_close_request_is_not_asked_and_polls_really_wait() {
    struct Plain;
    impl ProcessControl for Plain {
        fn inspect(&self) -> ProcessCheck {
            ProcessCheck::NotRunning
        }
        fn stop(&self) -> Result<(), String> {
            Ok(())
        }
        fn launch(&self, _command: &TerminalCommand) -> Result<(), String> {
            Ok(())
        }
    }
    let command = program("unused", &[]);
    assert!(!Plain.graceful_close(&command, Duration::ZERO));
    let started = Instant::now();
    Plain.pause(Duration::from_millis(20));
    assert!(started.elapsed() >= Duration::from_millis(20));
}

/// `name` run in the temporary folder.
fn program(name: &str, args: &[&str]) -> TerminalCommand {
    ProcessCommand {
        program: PathBuf::from(name),
        args: args.iter().map(|arg| (*arg).to_string()).collect(),
        working_directory: std::env::temp_dir(),
        env: vec![],
    }
}

/// Long enough that only a wait which ignores the program's exit reaches it.
#[cfg(unix)]
const LONG: Duration = Duration::from_secs(30);

#[cfg(unix)]
#[test]
fn a_helper_is_awaited_until_it_exits() {
    let started = Instant::now();
    SystemTerminal.wait_for_teardown(&program("sleep", &["0.2"]), LONG);
    let waited = started.elapsed();
    assert!(
        waited >= Duration::from_millis(200) && waited < LONG,
        "{waited:?}"
    );
}

#[cfg(unix)]
#[test]
fn a_stuck_helper_is_given_up_after_its_time() {
    let limit = Duration::from_millis(200);
    let started = Instant::now();
    SystemTerminal.wait_for_teardown(&program("sleep", &["30"]), limit);
    let waited = started.elapsed();
    assert!(waited >= limit && waited < LONG, "{waited:?}");
}

#[cfg(unix)]
#[test]
fn the_close_request_and_the_launch_report_a_program_that_cannot_start() {
    let missing = program("/nonexistent/wine", &[]);
    assert!(!SystemTerminal.graceful_close(&missing, LONG));
    assert!(SystemTerminal.launch(&missing).is_err());

    let present = program("true", &[]);
    assert!(SystemTerminal.graceful_close(&present, LONG));
    assert!(SystemTerminal.launch(&present).is_ok());
}
