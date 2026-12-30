#!/usr/bin/env python3
"""Fail a mutation run when too large a share of its mutants went unnoticed.

A mutant went unnoticed when no test noticed it: it survived, or no test covered it at all. The limit applies to
all counted mutants of the run together, not to each file or shard on its own: the share is added up over every
mutant the report or the folder holds.

Usage:
    python3 mutation_limit.py stryker apps/desktop/reports/mutation/mutation.json
    python3 mutation_limit.py cargo mutants
    python3 mutation_limit.py --self-test

`stryker` reads a StrykerJS JSON report: Killed and Timeout were noticed, Survived and NoCoverage were not, and
Ignored, CompileError, RuntimeError and Pending are left out of the share.

`cargo` reads every caught.txt, timeout.txt and missed.txt below the folder, at any depth: caught and timed out
mutants were noticed, missed ones were not, and unviable.txt is left out.

The exit code is 1 when the share is over the limit or when a report cannot be counted, and 0 otherwise.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path

# Share of the counted mutants that may go unnoticed, in whole percent. Above it the run fails.
UNNOTICED_LIMIT_PERCENT = 40

PERCENT = 100
# Shares are printed with one decimal, so they are computed in tenths of a percent.
SHARE_TENTHS_PER_PERCENT = 10

STRYKER_NOTICED = frozenset({"Killed", "Timeout"})
STRYKER_UNNOTICED = frozenset({"Survived", "NoCoverage"})
STRYKER_UNCOUNTED = frozenset({"Ignored", "CompileError", "RuntimeError", "Pending"})

CARGO_NOTICED_FILE_NAMES = ("caught.txt", "timeout.txt")
CARGO_UNNOTICED_FILE_NAMES = ("missed.txt",)

USAGE = "usage: mutation_limit.py stryker <mutation.json> | cargo <folder> | --self-test"


class ReportError(Exception):
    """A mutation report that cannot be counted."""


def _read_text(path: Path, description: str) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except OSError as error:
        raise ReportError(f"Cannot read {description} {path}: {error}") from error


def _mutant_statuses(report_path: Path, file_path: str, file_report: object) -> list[str]:
    """The status of every mutant the report holds for one file."""
    mutants = file_report.get("mutants") if isinstance(file_report, dict) else None
    if not isinstance(mutants, list):
        raise ReportError(f"The mutation report {report_path} holds no mutant list for {file_path}.")

    statuses: list[str] = []
    for mutant in mutants:
        status = mutant.get("status") if isinstance(mutant, dict) else None
        if not isinstance(status, str):
            raise ReportError(f"The mutation report {report_path} holds a mutant without a status in {file_path}.")
        statuses.append(status)
    return statuses


def stryker_counts(report_path: Path) -> tuple[int, int]:
    """Count the unnoticed and the counted mutants of a StrykerJS JSON report."""
    try:
        report = json.loads(_read_text(report_path, "the mutation report"))
    except json.JSONDecodeError as error:
        raise ReportError(f"The mutation report {report_path} is not valid JSON: {error}") from error

    if not isinstance(report, dict) or not isinstance(report.get("files"), dict):
        raise ReportError(f'The mutation report {report_path} has no "files" section.')

    unnoticed = 0
    counted = 0
    for file_path, file_report in report["files"].items():
        for status in _mutant_statuses(report_path, file_path, file_report):
            if status in STRYKER_UNNOTICED:
                unnoticed += 1
                counted += 1
            elif status in STRYKER_NOTICED:
                counted += 1
            elif status not in STRYKER_UNCOUNTED:
                raise ReportError(
                    f'The mutation report {report_path} holds the unknown mutant status "{status}" in {file_path}.'
                )
    return unnoticed, counted


def _outcome_files(folder: Path, file_names: tuple[str, ...]) -> list[Path]:
    """Every cargo-mutants outcome file with one of the names, at any depth below the folder."""
    return [path for name in file_names for path in folder.rglob(name) if path.is_file()]


def _line_count(path: Path) -> int:
    """Count the mutants an outcome file lists, one per line."""
    return sum(1 for line in _read_text(path, "the mutant list").splitlines() if line.strip())


def cargo_counts(folder: Path) -> tuple[int, int]:
    """Count the unnoticed and the counted mutants of every cargo-mutants outcome file below a folder."""
    if not folder.is_dir():
        # A diff that matched no mutant leaves no outcome folder behind, which is nothing to fail.
        return 0, 0

    unnoticed = sum(_line_count(path) for path in _outcome_files(folder, CARGO_UNNOTICED_FILE_NAMES))
    noticed = sum(_line_count(path) for path in _outcome_files(folder, CARGO_NOTICED_FILE_NAMES))
    return unnoticed, unnoticed + noticed


def _is_over_limit(unnoticed: int, counted: int) -> bool:
    """Whether the unnoticed share is over the limit, compared in whole numbers."""
    return counted > 0 and unnoticed * PERCENT > UNNOTICED_LIMIT_PERCENT * counted


def _percent_text(unnoticed: int, counted: int) -> str:
    """The unnoticed share as a percentage with one decimal."""
    tenths = unnoticed * PERCENT * SHARE_TENTHS_PER_PERCENT // counted
    return f"{tenths // SHARE_TENTHS_PER_PERCENT}.{tenths % SHARE_TENTHS_PER_PERCENT}"


def _share_line(unnoticed: int, counted: int) -> str:
    """The one-line result of a run that counted mutants."""
    return (
        f"{unnoticed} of {counted} mutants went unnoticed "
        f"({_percent_text(unnoticed, counted)}%), the limit is {UNNOTICED_LIMIT_PERCENT}%"
    )


def _publish(line: str) -> None:
    """Print a result line, and add it to the job summary when GitHub Actions sets one."""
    print(line)
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if not summary_path:
        return
    with open(summary_path, "a", encoding="utf-8") as summary:
        summary.write(f"{line}\n")


def self_test() -> None:
    """Exercise the limit, every mutant status and both report layouts."""

    def report_path(folder: Path, statuses: list[str]) -> Path:
        mutants = [{"status": status} for status in statuses]
        path = folder / "mutation.json"
        path.write_text(json.dumps({"files": {"src/a.ts": {"mutants": mutants}}}), encoding="utf-8")
        return path

    def fails(run: Callable[[], tuple[int, int]], expected_text: str) -> None:
        try:
            run()
        except ReportError as error:
            assert expected_text in str(error), f"expected {expected_text!r} in {error}"
        else:
            raise AssertionError(f"expected a report error naming {expected_text!r}")

    # A share of exactly the limit passes, a larger one fails.
    assert not _is_over_limit(39, 100)
    assert not _is_over_limit(40, 100)
    assert not _is_over_limit(4, 10)
    assert not _is_over_limit(2, 5)
    assert _is_over_limit(401, 1000)
    assert _is_over_limit(41, 100)
    assert _is_over_limit(5, 10)
    # The limit compares whole numbers, so a rounded share cannot tip the result.
    assert not _is_over_limit(399, 1000)
    assert _percent_text(399, 1000) == "39.9"
    assert _is_over_limit(4001, 10000)
    assert _percent_text(4001, 10000) == "40.0"
    # No counted mutant means no share is over the limit.
    assert not _is_over_limit(0, 0)
    assert _share_line(5, 10) == "5 of 10 mutants went unnoticed (50.0%), the limit is 40%"

    with tempfile.TemporaryDirectory() as folder_text:
        folder = Path(folder_text)

        # Each status is noticed, unnoticed, or left out of the share.
        assert stryker_counts(report_path(folder, ["Killed"])) == (0, 1)
        assert stryker_counts(report_path(folder, ["Timeout"])) == (0, 1)
        assert stryker_counts(report_path(folder, ["Survived"])) == (1, 1)
        assert stryker_counts(report_path(folder, ["NoCoverage"])) == (1, 1)
        for left_out in ("Ignored", "CompileError", "RuntimeError", "Pending"):
            assert stryker_counts(report_path(folder, [left_out])) == (0, 0)
        mixed = ["Killed", "Timeout", "Survived", "NoCoverage", "Ignored"]
        assert stryker_counts(report_path(folder, mixed)) == (2, 4)

        # A report that cannot be counted fails instead of passing.
        fails(lambda: stryker_counts(folder / "gone.json"), "gone.json")
        not_json = folder / "not_json.json"
        not_json.write_text("{", encoding="utf-8")
        fails(lambda: stryker_counts(not_json), "not valid JSON")
        no_files = folder / "no_files.json"
        no_files.write_text("{}", encoding="utf-8")
        fails(lambda: stryker_counts(no_files), '"files"')
        no_mutants = folder / "no_mutants.json"
        no_mutants.write_text('{"files": {"src/a.ts": {}}}', encoding="utf-8")
        fails(lambda: stryker_counts(no_mutants), "no mutant list")
        fails(lambda: stryker_counts(report_path(folder, ["Exploded"])), "Exploded")

    with tempfile.TemporaryDirectory() as folder_text:
        root = Path(folder_text)

        # Outcome files straight in the folder; unviable.txt is left out of the share.
        flat = root / "flat"
        flat.mkdir()
        (flat / "caught.txt").write_text("a\nb\n", encoding="utf-8")
        (flat / "timeout.txt").write_text("c\n", encoding="utf-8")
        (flat / "missed.txt").write_text("d\n", encoding="utf-8")
        (flat / "unviable.txt").write_text("e\nf\n", encoding="utf-8")
        assert cargo_counts(flat) == (1, 4)

        # One folder per shard, one directory below the folder the artifacts land in.
        shards = root / "shards"
        for shard, missed in enumerate((2, 0, 1, 0)):
            shard_folder = shards / f"tauri-mutants-{shard}"
            shard_folder.mkdir(parents=True)
            (shard_folder / "caught.txt").write_text("caught\n" * (10 - missed), encoding="utf-8")
            (shard_folder / "timeout.txt").write_text("timeout\n", encoding="utf-8")
            (shard_folder / "missed.txt").write_text("missed\n" * missed, encoding="utf-8")
        assert cargo_counts(shards) == (3, 44)
        assert not _is_over_limit(*cargo_counts(shards))

        # A diff that matched no mutant leaves no folder behind, which passes as nothing counted.
        assert cargo_counts(root / "absent") == (0, 0)


COUNT_BY_TOOL: dict[str, Callable[[Path], tuple[int, int]]] = {
    "stryker": stryker_counts,
    "cargo": cargo_counts,
}


def main(argv: list[str]) -> int:
    if argv and argv[0] == "--self-test":
        self_test()
        print("mutation_limit self-test passed")
        return 0

    if len(argv) != 2 or argv[0] not in COUNT_BY_TOOL:
        print(USAGE, file=sys.stderr)
        return 1

    tool, target = argv[0], Path(argv[1])
    try:
        unnoticed, counted = COUNT_BY_TOOL[tool](target)
    except ReportError as error:
        print(f"::error::{error}")
        return 1

    if counted == 0:
        _publish(f"No counted mutant, so the {UNNOTICED_LIMIT_PERCENT}% limit does not apply.")
        return 0

    _publish(_share_line(unnoticed, counted))
    if not _is_over_limit(unnoticed, counted):
        return 0

    print("::error::Too many mutants went unnoticed: add tests for the mutants the report lists.")
    return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
