# Mutation testing

A mutation run changes the code in small ways, one at a time (`>` becomes `>=`, a condition becomes `true`), and runs
the tests against each change. A change that no test notices is a *survivor*: that behaviour could break unseen.

The pre-commit hook does not run it. On a pull request, CI runs it for the changed source files only (see
[Pull requests](#pull-requests)).

## Commands

From the repository root:

```bash
cargo install --locked cargo-mutants@27.1.0   # once
pnpm test:mutation         # Rust, then the frontend
pnpm test:mutation:rust
pnpm test:mutation:web
```

A full run takes tens of minutes per side and uses most of the CPU. Limit it to what you are working on:

```bash
pnpm test:mutation:rust -f crates/trading-core/src/tick_bars.rs
pnpm test:mutation:web --mutate src/shared/money.ts
```

Both tools work on a copy, so your checkout is not changed.

## Rust

[cargo-mutants](https://mutants.rs) covers `trading-core` and `sqlite-store`. The Tauri crate is left out of
`pnpm test:mutation:rust` because each of its mutants needs a slow build; run it for one file with
`cargo mutants -p better-charts -f apps/desktop/src-tauri/src/<file>.rs`.

- Unset `CARGO_TARGET_DIR` first. In a shared build folder parallel mutants overwrite each other's binaries, and the
  failed start counts as a catch.
- The report is in `target/mutants.out/`; `missed.txt` lists the survivors.
- Exit code 2 means there are survivors. 3 means a mutant ran into the time limit, and there may be survivors as
  well, so read `missed.txt`. A timeout counts as noticed: the mutant made a loop endless.
- `trading-core` and `sqlite-store` have no survivors and no exceptions. Add a test for a new one, or remove the check
  if it turns out to be redundant. Only a mutant that neither can solve goes into `exclude_re` in
  `.cargo/mutants.toml`, with its reason.

## Frontend

[StrykerJS](https://stryker-mutator.io) runs the unit tests in `apps/desktop/unit` and the specs in `apps/desktop/e2e`
through Vitest, because it has no Playwright runner. `mutation/playwrightShim.ts` stands in for `@playwright/test` and skips every test that takes a
fixture such as `page`.

- The report is `apps/desktop/reports/mutation/mutation.html`.
- Code that only browser tests reach is reported as "no coverage", or as a survivor when a pure test touches it too.
  Check the browser specs before you call it untested.
- Mutants in code that runs once at import are ignored: checking them would need a full run each.

## Pull requests

`.github/workflows/mutation.yml` mutates what the pull request changes: the whole file for `trading-core` and
`sqlite-store`, and only the changed lines for the Tauri crate and the frontend. A pull request that changes only
tests or documentation skips it.

When more than 40% of the mutants of the changed lines survive or have no test covering them, the run fails and asks
for tests. The share is counted over all the changed lines of the pull request together, not per file, so one badly
covered file alone does not fail a pull request whose other changes are well covered; the four Tauri shards are
counted together in one job after them. A mutant that ran into the time limit counts as noticed; ignored mutants
and mutants that did not compile or run are left out. The limit itself is one constant in
`scripts/mutation_limit.py`.

- **Rust** (`trading-core` and `sqlite-store`) stays stricter: one survivor fails the job, whatever the share. Add a
  test, or remove the redundant check it points at.
- **Tauri**: a single survivor does not fail, because some of that code would start MT5 or scan the machine, which no
  test may do. The share does, and the survivors are listed in the job summary.
- **Frontend**: a single survivor does not fail, because code that only browser tests check looks untested to it.
  The share does; the score is in the job summary and the full report is an artifact.
