#!/usr/bin/env bash
# Runs cargo-mutants in CI with the given arguments and lists the survivors in the job summary.
# Survivors do not make it fail: the workflow decides that from target/mutants.out/missed.txt.
set -euo pipefail

# In a shared build folder parallel mutants overwrite each other's binaries, and the failed start counts as a catch.
unset CARGO_TARGET_DIR

# cargo-mutants shows its progress only in a terminal.
(
  sleep_pid=
  trap 'if [ -n "$sleep_pid" ]; then kill "$sleep_pid" 2>/dev/null || true; fi; exit 0' TERM INT
  while true; do
    sleep 60 &
    sleep_pid=$!
    wait "$sleep_pid" || break
    (
      cd target/mutants.out
      tested=$(cat caught.txt missed.txt timeout.txt unviable.txt | wc -l)
      echo "Progress: $tested of $(jq length mutants.json) mutants tested, $(wc -l < missed.txt) survived"
    ) || true
  done
) &
progress=$!
stop_progress() {
  kill "$progress" 2>/dev/null || true
  wait "$progress" 2>/dev/null || true
}
trap stop_progress EXIT

# Prefer killing a runaway mutant test over the CI runner when Linux hits OOM.
status=0
(
  if [ -w /proc/self/oom_score_adj ]; then
    echo 500 > /proc/self/oom_score_adj || true
  fi
  exec cargo mutants "$@"
) || status=$?
# 2 means survivors and 3 means timeouts, but 3 also hides survivors: only the list tells.
case "$status" in 0 | 2 | 3) ;; *) exit "$status" ;; esac

if [ -f target/mutants.out/missed.txt ]; then
  tested=$(cat target/mutants.out/caught.txt target/mutants.out/missed.txt target/mutants.out/timeout.txt target/mutants.out/unviable.txt | wc -l | tr -d ' ')
  total=$(jq length target/mutants.out/mutants.json)
  survived=$(wc -l < target/mutants.out/missed.txt | tr -d ' ')
  echo "Result: $tested of $total mutants tested, $survived survived"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    if [ "$survived" -gt 0 ]; then
      { echo "### Changes no Rust test notices ($survived survived)"; echo '```'; cat target/mutants.out/missed.txt; echo '```'; } >> "$GITHUB_STEP_SUMMARY"
    else
      echo '### Changes no Rust test notices (0 survived)' >> "$GITHUB_STEP_SUMMARY"
    fi
  fi
fi
