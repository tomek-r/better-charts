import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import { checker } from 'vite-plugin-checker';
import pkg from './package.json' with { type: 'json' };
import { palettePlugin } from './vite/paletteCss.ts';
import { lightweightChartsLiveBarsPlugin } from './vite/lightweightChartsLiveBars.ts';

// Cross-language pair: `window_title` in `src-tauri/src/lib.rs` formats the
// native window title the same way.
const appTitle = (version: string) => `Better Charts v${version}`;
const isE2eBundle = process.env.E2E_BUNDLE === '1';
const disableChecker = isE2eBundle || process.env.E2E_NO_CHECKER === '1';

export default defineConfig({
  plugins: [
    // Writes the versioned title into the built HTML so it is right before any JS runs.
    {
      name: 'app-title',
      transformIndexHtml: (html) => html.replace(/<title>[^<]*<\/title>/, `<title>${appTitle(pkg.version)}</title>`),
    },
    // `virtual:palette.css`: the colour custom properties, from palette.ts.
    palettePlugin(),
    // Reuses draw entries of unchanged bars so a live price does not rebuild all loaded bars.
    lightweightChartsLiveBarsPlugin(),
    react(),
    // React Compiler: auto-memoise components and hooks so a re-render can
    // skip a subtree whose inputs are unchanged. React 19 needs no runtime
    // shim (the compiler uses the built-in memo cache). The bundle grows by
    // ~35 kB raw, which is a disk cost here, not a network one. Skipped for
    // the E2E bundle (which has no compiler-dependent assertions) to cut build
    // startup from ~4.5s to <0.5s.
    ...(isE2eBundle ? [] : [babel({ presets: [reactCompilerPreset()] })]),
    // Fail fast on code changes: TS + ESLint diagnostics as a dev overlay.
    // enableBuild is off because `pnpm build` already runs `tsc --noEmit`
    // and `pnpm check` gates ESLint/Prettier.
    ...(disableChecker
      ? []
      : [
          checker({
            typescript: true,
            eslint: { lintCommand: 'eslint .' },
            enableBuild: false,
            // Panel stays collapsed for warnings; it auto-opens only on real errors,
            // so the dev overlay never blocks pointer events under Playwright.
            overlay: { initialIsOpen: 'error' },
          }),
        ]),
  ],
  clearScreen: false,
  // The dev server's dependency bundle skips plugins, so the library must go through them.
  optimizeDeps: { exclude: ['lightweight-charts'] },
  server: { port: 1420, strictPort: true },
  envPrefix: ['VITE_', 'TAURI_'],
  // Emitted file names carry only a content hash, never a component or module name.
  build: {
    // Specs assert CSS values as written, so the E2E bundle keeps the CSS unminified.
    ...(isE2eBundle ? { cssMinify: false } : {}),
    rolldownOptions: {
      ...(isE2eBundle
        ? {
            input: {
              main: resolve(import.meta.dirname, 'index.html'),
              harness: resolve(import.meta.dirname, 'e2e/harness.html'),
            },
          }
        : {}),
      output: {
        entryFileNames: 'assets/[hash].js',
        chunkFileNames: 'assets/[hash].js',
        assetFileNames: 'assets/[hash][extname]',
      },
    },
  },
  // Single source of truth for the version shown in the UI (owner: 'nie
  // hardkoduj' — it is read from package.json at build time).
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
});
