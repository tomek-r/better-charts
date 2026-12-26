// @ts-check
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier';
import css from '@eslint/css';

// React Compiler rules come from the plugin's documented `recommended-latest`
// preset, downgraded to "warn" as a layer: full diagnostic visibility without
// forcing rewrites of frozen legacy code. The two documented core rules keep
// their preset severities untouched: rules-of-hooks=error, exhaustive-deps=warn
// (existing dependency arrays are frozen — changing them changes behavior).
const CORE_HOOK_RULES = new Set(['react-hooks/rules-of-hooks', 'react-hooks/exhaustive-deps']);
const compilerRulesAsWarn = Object.fromEntries(
  Object.entries(reactHooks.configs.flat['recommended-latest'].rules)
    .filter(([rule]) => !CORE_HOOK_RULES.has(rule))
    .map(([rule]) => [rule, 'warn']),
);

// Shared by the e2e no-restricted-imports rule below: Playwright silently skips node:test specs.
const e2eSpecMessage =
  'Playwright does not run node:test tests, so a failure would pass the gate: use test and expect from @playwright/test.';

export default defineConfig(
  {
    ignores: [
      'dist',
      'node_modules',
      'target',
      'playwright-report',
      'test-results',
      '.e2e-bundle',
      '.stryker-tmp',
      'reports',
      'src-tauri',
      'mql5',
      '.react-profiler',
      '.lighthouse',
    ],
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommended, react.configs.flat['jsx-runtime'], reactHooks.configs.flat.recommended],
    settings: { react: { version: 'detect' } },
    rules: {
      ...compilerRulesAsWarn,
      'no-nested-ternary': 'error',
      'react/prop-types': 'off',
      // `_`-prefixed unused parameters are the sanctioned marker (task contract).
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
  // The chart directory was split out of one 945-line controller. Cap file size
  // so it cannot decay back into one: the largest file is now the orchestrator at
  // a little over 300 counted lines, and a file that outgrows this should be split
  // rather than have the limit raised. Blank lines and comments are free, so the
  // budget is spent on code, and the long option blocks in the factories are not
  // penalised for documenting why each value is what it is.
  {
    files: ['src/features/chart/engine/**/*.ts'],
    rules: {
      'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
    },
  },
  // Chart tools are plugins that run inside the chart: they may read market data only
  // through the host's `MarketDataPort`. A tool that could import Tauri or a bridge
  // module could reach the execution commands (orders, dispatch, modify, close).
  {
    files: ['src/features/tools/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@tauri-apps/*'],
              message: 'chart tools must not reach Tauri or execution commands; use MarketDataPort',
            },
            {
              // Any features/bridge module reached by a relative path, except the port itself.
              regex: '^(\\.\\./)+bridge/(?!marketDataPort$)|(^|/)features/bridge/(?!marketDataPort$)',
              message: 'chart tools must not reach Tauri or execution commands; use MarketDataPort',
            },
            {
              regex: '^(\\.\\./)+bridge/marketDataPort$|(^|/)features/bridge/marketDataPort$',
              allowTypeImports: true,
              message:
                'chart tools must not reach Tauri or execution commands; use MarketDataPort (import its types only)',
            },
          ],
        },
      ],
    },
  },
  // Playwright collects only specs that import its own `test`, so a node:test spec never runs
  // and its failure would pass the gate with a green exit. Keep e2e specs on @playwright/test.
  {
    files: ['e2e/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['node:test', 'node:assert', 'node:assert/strict'].map((moduleName) => ({
            name: moduleName,
            message: e2eSpecMessage,
          })),
        },
      ],
    },
  },
  // Plain CSS linting via the official @eslint/css language plugin. The
  // recommended preset validates at-rules/properties, duplicate imports,
  // empty blocks and Baseline feature support.
  {
    files: ['**/*.css'],
    language: 'css/css',
    extends: [css.configs.recommended],
    rules: {
      // Colour tokens are generated from palette.ts and applied per stylesheet;
      // files are linted independently, so cross-file custom properties cannot
      // be resolved. Property/value validation stays enabled.
      'css/no-invalid-properties': ['error', { allowUnknownVariables: true }],
      // Features used deliberately and shipped by the Tauri WebView targets
      // (WebKit on macOS, WebView2 on Windows) that the bundled Baseline data
      // does not (yet) mark as widely available.
      'css/use-baseline': [
        'error',
        {
          allowProperties: ['scrollbar-width', 'accent-color', 'backdrop-filter'],
          allowPropertyValues: { 'font-family': ['ui-sans-serif'] },
        },
      ],
    },
  },
  // Keep last: disables all formatting-compatible ESLint rules.
  prettier,
  // This clarity rule is intentionally re-enabled after the Prettier config.
  { rules: { curly: ['error', 'all'] } },
);
