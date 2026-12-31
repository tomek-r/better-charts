import { defineConfig, devices } from '@playwright/test';

/**
 * A port the environment may move, so a second worktree can run the suite beside this one; anything that is not a
 * whole number from 1 to 65535 keeps the default.
 */
function portFromEnv(name: string, fallback: number): number {
  const port = Number(process.env[name]);
  return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : fallback;
}

/** Serves the pre-built bundle; not the 1420 of `pnpm tauri dev`. Override it with E2E_BUNDLE_PORT to run beside another worktree. */
const E2E_BUNDLE_PORT = portFromEnv('E2E_BUNDLE_PORT', 1421);
const E2E_BUNDLE_URL = `http://localhost:${E2E_BUNDLE_PORT}`;
const E2E_BUNDLE_DIR = '.e2e-bundle';
const E2E_BUNDLE_COMMAND =
  `pnpm exec vite build --mode development --outDir ${E2E_BUNDLE_DIR} --emptyOutDir && ` +
  `pnpm exec vite preview --outDir ${E2E_BUNDLE_DIR} --port ${E2E_BUNDLE_PORT} --strictPort`;

/**
 * Playwright smoke config for the desktop web UI.
 * Serves a pre-built bundle on its own port (strictPort), including the
 * lightweight `/e2e/harness.html` multi-page entry for component harnesses, so
 * every browser spec runs against static assets without booting a Vite dev
 * server or `vite-plugin-checker`. Never reuses a running server, so tests
 * always exercise the code in this checkout.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  // 85% of cores (12 of 14): with the Vite dev server and checker removed, static `vite preview`
  // leaves headroom for extra workers without saturating every core under browser contention.
  workers: '85%',
  reporter: [['list']],
  use: {
    // Recording a trace for every test, only to keep the failing ones, cost 28% of the browser specs' run time
    // and left extra workers idle. CI keeps no artifacts, so a failure is rerun locally with `--trace on`.
    trace: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], baseURL: E2E_BUNDLE_URL },
    },
  ],
  webServer: [
    // Rebuilt on every run (<1s with React Compiler skipped via E2E_BUNDLE=1), so it is never stale;
    // NODE_ENV development keeps the dev test hooks and React's development build. The JavaScript is
    // minified, which makes every page load cheaper; vite.config.ts keeps the CSS unminified so CSS values
    // stay as written.
    {
      command: E2E_BUNDLE_COMMAND,
      url: E2E_BUNDLE_URL,
      env: { NODE_ENV: 'development', E2E_BUNDLE: '1' },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
