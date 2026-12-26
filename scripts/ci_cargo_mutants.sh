#!/usr/bin/env bash
# Runs cargo-mutants in CI with the given arguments and lists the survivors in the job summary.
# Survivors do not make it fail: the workflow decides that from target/mutants.out/missed.txt.
set -euo pipefail

# In a shared build folder parallel mutants overwrite each other's binaries, and the failed start counts as a catch.
unset CARGO_TARGET_DIR

# cargo-mutants shows its progress only in a terminal.
while sleep 60; do
  (
    cd target/mutants.out
    tested=$(cat caught.txt missed.txt timeout.txt unviable.txt | wc -l)
    echo "Progress: $tested of $(jq length mutants.json) mutants tested, $(wc -l < missed.txt) survived"
  ) || true
done &
progress=$!
trap 'kill "$progress"' EXIT

status=0
cargo mutants "$@" || status=$?
# 2 means survivors and 3 means timeouts, but 3 also hides survivors: only the list tells.
case "$status" in 0 | 2 | 3) ;; *) exit "$status" ;; esac

if [ -s target/mutants.out/missed.txt ]; then
  { echo '### Changes no Rust test notices'; echo '```'; cat target/mutants.out/missed.txt; echo '```'; } >> "$GITHUB_STEP_SUMMARY"
fi
