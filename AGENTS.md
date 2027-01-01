# AGENTS.md

Instructions for agents working in this repository. They apply throughout the
project tree unless a nested directory contains its own `AGENTS.md`.

## Project Purpose

Better Charts is a desktop trading terminal built with React, Lightweight
Charts, Tauri/Rust, and an MQL5 Expert Advisor. The app receives data from
MetaTrader 5 through a local, versioned TCP protocol and has an active order
submission pipeline. The software operates on account state, so execution
safety and contract compatibility take priority over implementation convenience.

## Repository Map and Responsibility Boundaries

- `apps/desktop/src/` — React + TypeScript features, shared UI/contracts, chart
  adapter, and overlays. The frontend does not connect directly to MT5; it uses
  Tauri commands and events.
- `apps/desktop/src-tauri/` — application process, bridge TCP server,
  transport, execution journal, order queue, and MT5 process management.
- `crates/trading-core/` — UI- and OS-independent domain models, validation,
  risk calculations, volume profile, and execution state machine. Do not add
  Tauri, React, or system API dependencies here.
- `mql5/bridge/` — EA running inside MT5; it is the local TCP client and the
  only layer that calls the MT5 trading API.
- `docs/protocol/bridge-v1.md` — EA ↔ Rust contract specification.
- `apps/desktop/unit/` — Vitest unit tests of hooks and components; shared
  setup lives in `unit/helpers/`.
- `apps/desktop/e2e/` — Playwright tests run in a browser with the Tauri v2
  stub in `e2e/helpers/tauriStub.ts`.
- `scripts/` — bridge mock, diagnostic tools, and startup scripts.

Do not bypass these boundaries for convenience. Domain logic shared by
transport and UI belongs in `trading-core`, not a React component or Tauri
handler.

## Sources of Truth

1. Current scope and feature state: `docs/CURRENT_STATE.md`.
2. Intended protocol format and semantics: `docs/protocol/bridge-v1.md`.
   Shared configuration both languages read at compile time — currently the
   timeframes in `config/timeframes.json`, the transfer limits in
   `config/bridge.json`, and the required MQL5 component versions in
   `config/mq5-versions.json` — is contract, not a copy.
3. Current runtime behavior: production code and regression tests.
4. Other architecture and performance notes provide supporting context; check
   their dates and scope before treating them as descriptions of current
   behavior.

If the snapshot, contract, and implementation disagree, do not silently choose
one version. Determine the intended behavior, preserve compatibility, and
synchronize code, tests, and documentation in the same task.

## Absolute Trading-Safety Rules

- Treat every execution change as high risk. Do not accidentally disable,
  bypass, or weaken any of the three dispatch gates: `DISPATCH_ENABLED`,
  handshake `trading_enabled`, and complete reconciliation.
- Do not change `DISPATCH_ENABLED`, retry semantics, queue draining on session
  changes, or the one-in-flight-order rule without explicit task scope and
  regression tests. The system intentionally does not retry commands
  automatically.
- Never automatically start MT5, the EA, or manual order submission flows
  during agent work. Use them only when the user explicitly asks.
- By default use unit tests, the mock, and a demo account. Testing on a real
  account is outside the normal scope and requires explicit user consent.
- `OrderCheck`, risk preview, and reconciliation are observations, not proof
  that an order was not executed. The absence of a broker record cannot by
  itself determine a command's state.
- The journal is append-only and fail-closed. Do not rename or remove stored
  fields or variants without a migration and `SCHEMA_VERSION` update. Replay of
  old journals must remain deterministic.
- Do not log or commit tokens, account data, local captures, `.set` files,
  `.env` files, MT5 logs, or `.ex5` artifacts.

## Protocol Invariants

- Protocol v1 framing: 4-byte big-endian length + UTF-8 JSON; payload size must
  be `1..=1 MiB`.
- Amounts, prices, and volumes remain decimal strings. Do not convert them to
  `f32`/`f64` or silently change their serialization.
- Preserve `request_id`, `session_id`, account binding, and last-wins/stale
  response semantics. Reject data from an old session or symbol.
- A contract change usually requires synchronizing at least:
  `crates/trading-core/src/protocol.rs`, Tauri backend,
  `apps/desktop/src/shared/bridge/types.ts`, MQL5 EA, protocol docs, mock, and E2E
  stubs/tests. Do not stop after updating one layer.
- Prefer additive extensions. Do not silently change existing field names,
  casing, or the meaning of `null`. Follow the serde and TypeScript conventions
  already used at each boundary.

## Working Practices

1. Before editing, read the files directly related to the change, their tests,
   and the relevant section of `docs/protocol/bridge-v1.md`.
2. Check `git status`; preserve user changes and do not format or clean up
   unrelated areas.
3. Make the smallest coherent change. For a bug, first add or strengthen a
   regression test at the lowest sensible layer.
4. For public behavior changes, update the contract, docs, and stubs in the
   same task.
5. Run validation appropriate to the scope. In the summary, list exact
   commands, results, and anything you could not verify.
6. Do not commit while any test fails, including failures reproduced on the
   existing baseline. Do not bypass the pre-commit hook with `--no-verify`,
   `HUSKY=0`, or a hooks-path override, or weaken tests to obtain a passing gate.
7. No shortcuts. Implement the whole documented behavior of what you touch.
   Never ship a path that silently answers `na`, an empty value or a default,
   ignores an argument or override, freezes a value that should update, or
   covers only the cases a test happens to check. Where the full behavior is
   genuinely impossible (for example data MT5 does not provide), fail visibly,
   record the gap with its reason in `docs/CURRENT_STATE.md` in the same
   change, and name it in the final report. A code comment or TODO alone is
   not a record, and a passing coverage check does not prove that every
   statement of a section is implemented.
8. Do not overengineer. Before writing a fix, find the smallest change that
   removes the cause, and make that one. Use what the platform, React or this
   repository already offers before adding a hook, registry, store or other new
   concept. A cleanup noticed on the way is a separate proposal, never part of
   the fix. When a fix needs a new concept or spreads to many files, stop and
   show the owner the smaller alternative first. Small means less machinery,
   not less behaviour: rule 7 still holds.

Do not add dependencies without a need. If a dependency is necessary, update
the correct manifest and lockfile (`pnpm-lock.yaml` or `Cargo.lock`). Do not
edit generated `target/`, `dist/`, `node_modules/`, `.vite/`, `test-results/`,
`playwright-report/`, or `src-tauri/gen/` directories.

## Implementation Conventions

- Follow `.editorconfig`: 2 spaces by default, 4 in Rust, 3 in MQL5, LF, and a
  final newline.
- TypeScript uses strict mode. Use existing domain types, avoid `any`, keep
  bridge data transformations in the adapter, and keep chart-rendering logic in
  `features/chart/engine/` domain folders (surface, bars, viewport, timeScale, priceScale, quotes, trading, legend, text, tools, indicators, barCountdown)
  (or, for a drawing tool, in its plugin under `features/tools/<tool>/`; for an
  indicator, in its plugin under `features/indicators/<indicator>/`).
- Drawing tools implement `ChartToolPlugin` from
  `features/chart/engine/tools/toolContract.ts` and register in
  `features/tools/registry.ts`. They reach the bridge only through the read-only
  `MarketDataPort` (no Tauri `invoke`/`listen`, no app stores); the engine never
  imports a concrete tool or the registry.
- Indicators implement `ChartIndicatorPlugin` from
  `features/indicators/chartIndicatorPlugin.ts` and register in
  `features/indicators/registry.ts`. An indicator reads only the bars and
  settings it is given and returns an `IndicatorFrame`; it never touches the
  chart, Tauri or app stores, and its values are display-only, never order
  inputs. The engine's display layer draws frames and never computes; it never
  imports a concrete indicator or the registry.
- Rust must be `rustfmt`-clean and pass Clippy without warnings. Validate at
  boundaries, use typed errors, and keep state transitions deterministic.
  `unsafe_code` is prohibited at workspace level.
- In MQL5, keep buffers bounded, collection limits in place, and validation
  fail-closed. Do not add DLLs; transport must remain local.
- Comments should explain an invariant or reason, not repeat the code.
- Do not change UI copy/layout marked as an owner decision or chart behavior
  without checking the corresponding E2E tests and latest summary.
- The app version is defined once, in `apps/desktop/package.json`. The Tauri
  config reads that file for the bundle (`"version": "../package.json"`, and
  `src-tauri/build.rs` declares it to cargo so a bump rebuilds), and the UI
  reads it at build time. `apps/desktop/src-tauri/Cargo.toml` must carry the
  same version; the `version_tests` guard in `src-tauri/src/lib.rs` fails until
  it does.
- Load every matching skill before doing anything else on a request,
  including resumed or "continue" work and before delegating; never wait to
  be asked. This applies to subagents too: every subagent loads its matching
  skills with the Skill tool as its first step, and its prompt names them and
  says so. Typical matches:
  contracts and Tauri/bridge APIs → `api-and-interface-design`; new behavior
  or bugs → `test-driven-development`; multi-file work →
  `incremental-implementation` (plus `planning-and-task-breakdown` for
  multi-part features); React/UI → `frontend-ui-engineering`,
  `vercel-composition-patterns`, `vercel-react-best-practices`; chart
  rendering and drawing tools → `lightweight-charts-plugin-authoring`; before
  a commit → `code-review-and-quality` and `git-workflow-and-versioning`.
  Agents without a Skill tool (DeepSeek MCP tasks, other external models)
  get the same matching skills: their prompt names each one and tells them to
  read `.agents/skills/<name>/SKILL.md` in full before any other step and to
  follow it while they work.
- Use only tools and commands that run without a permission prompt: read,
  search and list files with the Read/Grep/Glob tools and edit with
  Edit/Write. Bash is for one plain command per call (gates, `git
  status`/`diff`), with no pipes, chains, redirects, `$()`, heredocs or inline
  interpreter code (`python3 -c`, `node -e`). Where Grep/Glob are not
  available (some subagents lack them), list files with `git ls-files <path>`
  and search with `git grep -n "<literal text>" -- <path>`. Subagent prompts
  must state the same rule, allow these two commands, and give the key file
  paths up front.

## Validation

The full baseline gate, run from the repository root:

```bash
cargo fmt --all -- --check
cargo test --workspace --offline
cargo clippy --workspace --all-targets --offline -- -D warnings
pnpm check
pnpm test:unit
pnpm build
pnpm test:e2e
python3 -m py_compile scripts/mock_mt5_bridge.py scripts/capture_reconcile_snapshot.py
```

Frontend tooling is enforced with `pnpm check` (typecheck + ESLint + Prettier +
jscpd duplicate detection) from both workspace levels. During `pnpm dev`, vite-plugin-checker shows
TypeScript and ESLint errors in an overlay. The pre-commit hook (husky +
lint-staged) formats and lints staged files, then runs the full typecheck, the
duplicate check, offline Rust workspace tests, frontend unit tests, browser E2E suite, tick-reader check, and Python
tool self-tests. Any failure aborts the commit.

The duplicate gate is `pnpm --filter better-charts dup` (config:
`apps/desktop/.jscpd.json`; scans `apps/desktop/src`, `e2e`, `unit`, `scripts` and
the root `scripts/`). It allows zero clones: any block of 6+ lines and 40+ tokens
repeated anywhere fails the run. Fix a clone by extracting a helper or shared
fixture; only a deliberately independent copy may be wrapped in
`// jscpd:ignore-start` / `// jscpd:ignore-end` with a one-line reason. Never
raise `threshold`, `minLines` or `minTokens`, and never add path ignores to get
green.

Python is pinned to 3.12 in `.python-version`. When uv is installed, run the
Python commands as `uv run --no-project python …` (the hook does this and falls
back to `python3`); on Windows `python3` may resolve to the Microsoft Store stub.

Choose the minimum checks appropriate to the change:

- Documentation only: inspect the diff, links, filenames, and consistency with
  the code.
- `trading-core`: `cargo fmt --all -- --check`, the relevant package tests, and
  Clippy; run the full workspace for public type changes.
- Tauri backend/protocol/execution: full Rust gate, frontend build, and
  relevant E2E tests.
- React, CSS, or chart: `pnpm test:unit`, `pnpm build` and `pnpm test:e2e`.
- Mock/Python scripts: `py_compile` and any relevant self-test.
- MQL5: in addition to Rust/TS checks, compile in MetaEditor with 0 errors / 0
  warnings. If that environment is unavailable, report it explicitly.

Playwright builds the app with its dev test hooks and serves the bundle on port `1421`, and starts its own
Vite on `1423` for the specs that load source modules into the page (both `--strictPort`, never reusing a
running server, so neither collides with `pnpm tauri dev` on `1420`); it uses the browser Tauri stub. It does
not replace testing in the real Tauri/MT5 runtime. Installing Chromium
(`npx playwright install chromium`) requires network access and is a one-time
environment setup, not part of normal code changes.

## Commits, PRs and Worktrees

- PR titles use `<type>(<scope>): <what it does>`; bodies use only the sections of
  `.github/PULL_REQUEST_TEMPLATE.md`. Public PR text describes the behaviour itself and never compares it to
  another product.
- If the token cannot create a PR, push and hand over the compare link
  (`https://github.com/<owner>/<repo>/pull/new/<branch>`) with the title and body.
- Before a commit run `pnpm --filter better-charts exec eslint src e2e --max-warnings=0`: `pnpm check` passes
  with warnings, but the checker overlay then intercepts clicks in the hook's E2E run.
- In a cargo test log, look for `error:` / `could not compile` and the expected binaries and test counts, not
  only `FAILED`; run a new module's tests explicitly.
- A new `git worktree` has no `node_modules` or `.husky/_`, so its commits skip the hook silently: run
  `pnpm install --frozen-lockfile --prefer-offline` first and check `.husky/_/pre-commit` exists. A commit that
  finishes in seconds was ungated; redo it.
- Worktrees may gate in parallel with `E2E_BUNDLE_PORT` / `E2E_DEV_SERVER_PORT` overrides and their own
  `CARGO_TARGET_DIR` (a shared one mixes stale crates). Remove the worktree, its branch and its target dir once
  its work is merged.
- Before committing a generated baseline (golden file, known-differences list), spot-check one entry of every
  category against the sources.

## Completion Criteria

A change is ready when it respects architecture boundaries and execution
invariants, includes a regression test for new behavior, synchronizes all
affected contract layers, leaves no unrecorded shortcut, and passes the
appropriate gates. The final report should be brief and say what changed, what
was verified, and any known risk or missing manual verification.
