#!/usr/bin/env python3
"""Turn `git diff -U0` output into StrykerJS `--mutate` line ranges.

StrykerJS understands the pattern `path:startLine-endLine` (1-based, inclusive)
in its `--mutate` option, so a pull request can be mutated on the lines it
actually touched instead of every line of every changed file.

The input is the unified diff printed by `git diff --relative -U0` (zero
context lines, so each hunk covers exactly the added or modified lines of the
new file). File paths are read from the `+++ b/<path>` headers, so the ranges
are relative to the directory the diff was produced in. Deleted files
(`+++ /dev/null`) and deletion-only hunks (`+start,0`) contribute nothing,
because they leave no line in the new file to mutate.

Usage:
    git diff --relative -U0 "$BASE...HEAD" -- 'src/*.ts' | python3 stryker_diff_ranges.py
    python3 stryker_diff_ranges.py diff.patch
    python3 stryker_diff_ranges.py --self-test

Each range is printed on its own line, in file order, e.g.:

    src/foo.ts:12-13
    src/foo.ts:40-40
    src/bar.tsx:7-19
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

FILE_HEADER_RE = re.compile(r"^\+\+\+ b/(?P<path>.+)$")
HUNK_HEADER_RE = re.compile(r"^@@ -\d+(?:,\d+)? \+(?P<start>\d+)(?:,(?P<count>\d+))? @@")


def _merge_ranges(ranges: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """Sort ranges and merge the ones that overlap or sit directly next to each other."""
    merged: list[tuple[int, int]] = []
    for start, end in sorted(ranges):
        if merged and start <= merged[-1][1] + 1:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def diff_to_ranges(diff_text: str) -> list[str]:
    """Convert `git diff -U0` text into `path:start-end` mutate ranges."""
    ranges_by_path: dict[str, list[tuple[int, int]]] = {}
    current_path: str | None = None

    for raw_line in diff_text.splitlines():
        line = raw_line.rstrip("\r")

        if line.startswith("+++ "):
            header = FILE_HEADER_RE.match(line)
            current_path = header.group("path") if header else None
            if current_path is not None:
                # Keep the order in which the file first appears in the diff.
                ranges_by_path.setdefault(current_path, [])
            continue

        if current_path is None:
            continue

        hunk = HUNK_HEADER_RE.match(line)
        if hunk is None:
            continue

        start = int(hunk.group("start"))
        count = int(hunk.group("count")) if hunk.group("count") is not None else 1
        if count == 0:
            # Deletion-only hunk: no line survives in the new file.
            continue

        ranges_by_path[current_path].append((start, start + count - 1))

    mutations: list[str] = []
    for path, ranges in ranges_by_path.items():
        for start, end in _merge_ranges(ranges):
            mutations.append(f"{path}:{start}-{end}")
    return mutations


def self_test() -> None:
    """Exercise the range extraction against small hand-written diffs."""

    def diff(*lines: str) -> str:
        return "\n".join(lines) + "\n"

    assert diff_to_ranges("") == []

    # A single added line.
    assert diff_to_ranges(diff("+++ b/src/a.ts", "@@ -11,0 +12 @@", "+x")) == [
        "src/a.ts:12-12"
    ]

    # A hunk that adds several lines.
    assert diff_to_ranges(
        diff("+++ b/src/b.ts", "@@ -6,0 +10,4 @@", "+1", "+2", "+3", "+4")
    ) == ["src/b.ts:10-13"]

    # Pure deletion: nothing to mutate.
    assert diff_to_ranges(diff("+++ b/src/c.ts", "@@ -9,4 +9,0 @@", "-gone")) == []

    # Deleted file.
    assert (
        diff_to_ranges(
            diff(
                "diff --git a/src/gone.ts b/src/gone.ts",
                "deleted file mode 100644",
                "--- a/src/gone.ts",
                "+++ /dev/null",
                "@@ -1,3 +0,0 @@",
                "-gone",
            )
        )
        == []
    )

    # Two separate hunks in one file stay separate.
    assert diff_to_ranges(
        diff(
            "+++ b/src/d.ts",
            "@@ -1,0 +3 @@",
            "+first",
            "@@ -20,0 +25,2 @@",
            "+second",
            "+third",
        )
    ) == ["src/d.ts:3-3", "src/d.ts:25-26"]

    # Directly adjacent hunks (5-6 and 7-7) collapse into a single range.
    assert diff_to_ranges(
        diff(
            "+++ b/src/e.ts",
            "@@ -1,0 +5,2 @@",
            "+a",
            "+b",
            "@@ -4,0 +7 @@",
            "+c",
        )
    ) == ["src/e.ts:5-7"]

    # Overlapping hunks (10-13 and 12-16) collapse into a single range.
    assert diff_to_ranges(
        diff(
            "+++ b/src/f.ts",
            "@@ -1,0 +10,4 @@",
            "+a",
            "@@ -1,0 +12,5 @@",
            "+b",
        )
    ) == ["src/f.ts:10-16"]

    # Several files keep the order in which the diff introduces them.
    assert diff_to_ranges(
        diff(
            "+++ b/src/z.ts",
            "@@ -1,0 +2 @@",
            "+z",
            "+++ b/src/a.ts",
            "@@ -1,0 +4,3 @@",
            "+a",
            "+++ b/src/m.ts",
            "@@ -8,0 +9 @@",
            "+m",
        )
    ) == ["src/z.ts:2-2", "src/a.ts:4-6", "src/m.ts:9-9"]

    # CRLF diffs parse the same way as LF diffs.
    crlf = "\r\n".join(["+line", "+++ b/src/g.ts", "@@ -1,0 +8,2 @@", "+g"]) + "\r\n"
    assert diff_to_ranges(crlf) == ["src/g.ts:8-9"]


def main(argv: list[str]) -> int:
    if argv and argv[0] == "--self-test":
        self_test()
        print("stryker_diff_ranges self-test passed")
        return 0

    if argv:
        diff_text = Path(argv[0]).read_text(encoding="utf-8")
    else:
        diff_text = sys.stdin.read()

    for mutation in diff_to_ranges(diff_text):
        print(mutation)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
