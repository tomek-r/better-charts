//! Tests of the compile module's private helpers. Harmless system programs stand in for MetaEditor.
use super::super::test_support::TempFolder;
use super::*;

#[test]
fn a_log_is_utf16_only_when_most_of_its_units_are_ascii() {
    assert!(looks_like_utf16_le(b"o\0k\0"));
    assert!(!looks_like_utf16_le(b""));
    assert!(!looks_like_utf16_le(b"o\0k"), "half a unit is left over");
    assert!(!looks_like_utf16_le(b"o\0kk"), "only half of the units");
}

#[test]
fn a_log_that_cannot_be_read_or_removed_is_not_taken_for_a_missing_one() {
    let folder = TempFolder::new("log-is-a-folder");
    assert!(matches!(
        remove_stale_log(folder.path()),
        Err(CompileError::LogUnreadable { .. })
    ));
    assert!(matches!(
        read_compile_log(folder.path()),
        Err(CompileError::LogUnreadable { .. })
    ));
}

#[cfg(unix)]
#[test]
fn the_editor_is_awaited_until_it_exits_or_its_time_is_up() {
    let run = |program: &str, args: &[&str], timeout: Duration| {
        let command = ProcessCommand {
            program: PathBuf::from(program),
            args: args.iter().map(|arg| (*arg).to_string()).collect(),
            working_directory: std::env::temp_dir(),
            env: vec![],
        };
        ProcessRunner { timeout }.run(&command, Path::new("unused.log"))
    };
    let long = Duration::from_secs(30);
    assert!(run("true", &[], long).is_ok());
    assert!(matches!(
        run("sleep", &["30"], Duration::from_millis(50)),
        Err(CompileError::TimedOut)
    ));
    assert!(matches!(
        run("/nonexistent/editor", &[], long),
        Err(CompileError::LaunchFailed { .. })
    ));
}
