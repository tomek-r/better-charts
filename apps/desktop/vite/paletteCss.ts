import type { Plugin } from 'vite';
import { darkPalette, lightPalette, paletteVariableName } from '../src/shared/theme/palette.ts';

const MODULE_ID = 'virtual:palette.css';
// The trailing `.css` makes Vite run the module through its CSS pipeline (dev
// style injection, build-time CSS extraction); the `\0` prefix marks it virtual.
const RESOLVED_ID = `\0${MODULE_ID}.css`;

function paletteBlock(
  selector: string,
  colorScheme: 'dark' | 'light',
  colors: Readonly<Record<string, string>>,
): string {
  const declarations = [
    `  color-scheme: ${colorScheme};`,
    ...Object.entries(colors).map(([key, value]) => `  ${paletteVariableName(key)}: ${value};`),
  ];
  return `${selector} {\n${declarations.join('\n')}\n}`;
}

/** The `:root` and `:root[data-theme='light']` rules exposing every palette entry as `--color-*` properties. */
export function paletteCss(
  darkColors: Readonly<Record<string, string>> = darkPalette,
  lightColors: Readonly<Record<string, string>> = lightPalette,
): string {
  const darkBlock = paletteBlock(':root', 'dark', darkColors);
  const lightBlock = paletteBlock(":root[data-theme='light']", 'light', lightColors);
  return `${darkBlock}\n\n${lightBlock}\n`;
}

/**
 * Serves `virtual:palette.css`, generated from `src/shared/theme/palette.ts`.
 * palette.ts is imported by the Vite config, so editing it restarts the dev
 * server and the regenerated variables reach the page.
 */
export function palettePlugin(): Plugin {
  return {
    name: 'palette-css',
    resolveId: (id) => (id === MODULE_ID ? RESOLVED_ID : undefined),
    load: (id) => (id === RESOLVED_ID ? paletteCss() : undefined),
  };
}
