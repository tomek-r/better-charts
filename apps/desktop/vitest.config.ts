import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const configUrl = import.meta.url;
// Stryker runs a copy of this package in a nested sandbox, so the repository root is found by path, not by depth.
const repositoryRoot = fileURLToPath(configUrl.slice(0, configUrl.indexOf('/apps/desktop/') + 1));

export default defineConfig({
  resolve: {
    alias: [
      { find: '@playwright/test', replacement: fileURLToPath(new URL('./mutation/playwrightShim.ts', configUrl)) },
      { find: /^(?:\.\.\/)+config\//, replacement: `${repositoryRoot}config/` },
    ],
  },
  // Unit tests of hooks and components ask for the simulated page themselves: `// @vitest-environment jsdom`.
  test: {
    include: ['unit/**/*.test.{ts,tsx}', 'e2e/**/*.spec.ts'],
    environment: 'node',
    setupFiles: ['unit/helpers/canvasSetup.ts'],
    // Tests provoke errors on purpose, and React and the Tauri mock log them: only a failing test shows its output.
    silent: 'passed-only',
  },
});
