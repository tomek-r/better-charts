import { expect, test } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { darkPalette, lightPalette, paletteVariableName } from '../src/shared/theme/palette';
import { paletteCss } from '../vite/paletteCss';
import { gotoWithStub } from './helpers/tauriStub';

const sourceRoot = fileURLToPath(new URL('../src', import.meta.url));

function sourceFiles(directory: string, extensions: readonly string[]): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(path, extensions);
    }
    return extensions.some((extension) => entry.name.endsWith(extension)) ? [path] : [];
  });
}

// Pure node-fs guard (no browser): the palette is the only place a colour is defined.
test('every var(--color-*) used in src resolves to a palette entry', () => {
  const generated = new Set(Object.keys(darkPalette).map(paletteVariableName));
  const missing: string[] = [];
  for (const file of sourceFiles(sourceRoot, ['.css', '.tsx'])) {
    for (const [, name] of readFileSync(file, 'utf8').matchAll(/var\(\s*(--color-[a-z0-9-]+)/g)) {
      if (!generated.has(name)) {
        missing.push(`${file}: ${name}`);
      }
    }
  }
  expect(missing).toEqual([]);
});

test('no stylesheet under src defines a --color-* variable', () => {
  const definitions: string[] = [];
  for (const file of sourceFiles(sourceRoot, ['.css'])) {
    for (const [, name] of readFileSync(file, 'utf8').matchAll(/(--color-[a-z0-9-]+)\s*:/g)) {
      definitions.push(`${file}: ${name}`);
    }
  }
  expect(definitions).toEqual([]);
});

function expectBlockContainsPalette(block: string | undefined, expected: Readonly<Record<string, string>>): void {
  expect(block).toBeDefined();
  for (const [key, value] of Object.entries(expected)) {
    expect(block).toContain(`  ${paletteVariableName(key)}: ${value};\n`);
  }
}

test('the generated stylesheet declares every palette entry once', () => {
  expect(Object.keys(lightPalette)).toEqual(Object.keys(darkPalette));
  const css = paletteCss();
  const [darkBlock, lightBlock] = css.split("\n\n:root[data-theme='light'] ");
  expect(darkBlock).toContain(':root {\n  color-scheme: dark;\n');
  expect(lightBlock).toContain('{\n  color-scheme: light;\n');
  expectBlockContainsPalette(`${darkBlock}\n`, darkPalette);
  expectBlockContainsPalette(lightBlock, lightPalette);
  expect(css.match(/--color-[a-z0-9-]+:/g)).toHaveLength(Object.keys(darkPalette).length * 2);
});

test('the page exposes the palette values as computed custom properties', async ({ page }) => {
  await gotoWithStub(page);
  const variableNames = Object.keys(darkPalette).map(paletteVariableName);
  const readComputed = (names: string[]) => {
    const style = getComputedStyle(document.documentElement);
    return names.map((name) => style.getPropertyValue(name).trim());
  };

  const darkComputed = await page.evaluate(readComputed, variableNames);
  expect(darkComputed).toEqual(Object.values(darkPalette));

  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'light';
  });
  const lightComputed = await page.evaluate(readComputed, variableNames);
  expect(lightComputed).toEqual(Object.values(lightPalette));
});
