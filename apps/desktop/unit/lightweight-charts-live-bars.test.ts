import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { expect, test } from 'vitest';
import { reuseRawItems } from '../vite/reuseRawItems.ts';
import { lightweightChartsLiveBarsPlugin, reuseUnchangedBars } from '../vite/lightweightChartsLiveBars.ts';

interface BarRow {
  _internal_index: number;
  value: number;
}

interface DrawEntry {
  _internal_time: number;
  value: number;
  sourceRow?: BarRow;
}

interface TwoBarSeed {
  firstRow: BarRow;
  secondRow: BarRow;
  entries: DrawEntry[];
  originalEntries: DrawEntry[];
  madeRows: BarRow[];
}

const ITEM_INDEX_KEY = '_internal_time';
const ROW_INDEX_KEY = '_internal_index';
const DEVELOPMENT_FILE_NAME = 'lightweight-charts.development.mjs';
const PRODUCTION_FILE_NAME = 'lightweight-charts.production.mjs';

const DIST_REWRITES = [
  {
    fileName: DEVELOPMENT_FILE_NAME,
    originalSite:
      /this\._internal__items = this\._internal__series\._internal_conflatedBars\(\)\._internal_rows\(\)\s*\.map\(/,
    expectedKeys: "'_internal_time', '_internal_index', ",
  },
  {
    fileName: PRODUCTION_FILE_NAME,
    originalSite: /this\.Ng=this\.le\.Ka\(\)\.Ah\(\)\.map\(/,
    expectedKeys: "'wt', '$n', ",
  },
];

function createRow(index: number, value: number): BarRow {
  return { _internal_index: index, value };
}

function createEntry(row: BarRow): DrawEntry {
  return { _internal_time: row._internal_index, value: row.value };
}

function seedEntries(rows: readonly BarRow[]): DrawEntry[] {
  return rows.map((row) => ({ ...createEntry(row), sourceRow: row }));
}

function seedTwoBars(): TwoBarSeed {
  const firstRow = createRow(0, 10);
  const secondRow = createRow(1, 20);
  const entries = seedEntries([firstRow, secondRow]);
  return { firstRow, secondRow, entries, originalEntries: entries.slice(), madeRows: [] };
}

function reuseWithRecorder(entries: DrawEntry[], rows: readonly BarRow[], madeRows: BarRow[]): DrawEntry[] {
  return reuseRawItems(entries, rows, ITEM_INDEX_KEY, ROW_INDEX_KEY, (row) => {
    madeRows.push(row);
    return createEntry(row);
  });
}

function distFilePath(fileName: string): string {
  return resolve('node_modules/lightweight-charts/dist', fileName);
}

function countMatches(text: string, pattern: RegExp): number {
  return text.match(new RegExp(pattern.source, 'g'))?.length ?? 0;
}

function runTransform(plugin: Plugin, code: string, id: string): unknown {
  const transform = plugin.transform;
  if (typeof transform !== 'function') {
    throw new Error('Expected the lightweight-charts live-bars plugin to define a transform hook.');
  }
  return transform.call(undefined as never, code, id, undefined as never);
}

test('reuses every entry except the changed last row', () => {
  const { firstRow, entries, originalEntries, madeRows } = seedTwoBars();
  const changedSecondRow = createRow(1, 21);

  const updated = reuseWithRecorder(entries, [firstRow, changedSecondRow], madeRows);

  expect(updated).toBe(entries);
  expect(updated[0]).toBe(originalEntries[0]);
  expect(updated[1]).not.toBe(originalEntries[1]);
  expect(updated[1]).toMatchObject({ ...createEntry(changedSecondRow), sourceRow: changedSecondRow });
  expect(madeRows).toEqual([changedSecondRow]);
});

test('makes one entry for an appended row and keeps the others', () => {
  const { firstRow, secondRow, entries, originalEntries, madeRows } = seedTwoBars();
  const appendedRow = createRow(2, 30);

  const updated = reuseWithRecorder(entries, [firstRow, secondRow, appendedRow], madeRows);

  expect(updated).toHaveLength(3);
  expect(updated[0]).toBe(originalEntries[0]);
  expect(updated[1]).toBe(originalEntries[1]);
  expect(updated[2]).toMatchObject({ ...createEntry(appendedRow), sourceRow: appendedRow });
  expect(madeRows).toEqual([appendedRow]);
});

test('remakes the entry of a changed older row', () => {
  const { secondRow, entries, madeRows } = seedTwoBars();
  const thirdRow = createRow(2, 30);
  entries.push(...seedEntries([thirdRow]));
  const originalEntries = entries.slice();
  const changedFirstRow = createRow(0, 11);

  const updated = reuseWithRecorder(entries, [changedFirstRow, secondRow, thirdRow], madeRows);

  expect(updated[0]).not.toBe(originalEntries[0]);
  expect(updated[0]).toMatchObject({ ...createEntry(changedFirstRow), sourceRow: changedFirstRow });
  expect(updated[1]).toBe(originalEntries[1]);
  expect(updated[2]).toBe(originalEntries[2]);
  expect(madeRows).toEqual([changedFirstRow]);
});

test('remakes an entry whose row moves to another index in place', () => {
  const row = createRow(1, 10);
  const entries = seedEntries([row]);
  const originalEntry = entries[0];
  const madeRows: BarRow[] = [];

  row._internal_index = 2;

  const updated = reuseWithRecorder(entries, [row], madeRows);

  expect(updated[0]).not.toBe(originalEntry);
  expect(updated[0]).toMatchObject({ _internal_time: 2, sourceRow: row });
  expect(madeRows).toEqual([row]);
});

test('drops entries of removed rows', () => {
  const { firstRow, entries, originalEntries, madeRows } = seedTwoBars();

  const updated = reuseWithRecorder(entries, [firstRow], madeRows);

  expect(updated).toBe(entries);
  expect(updated).toHaveLength(1);
  expect(updated[0]).toBe(originalEntries[0]);
  expect(madeRows).toEqual([]);
});

test('keeps an entry copied by object spread', () => {
  const { firstRow, secondRow, entries, madeRows } = seedTwoBars();
  const copiedEntries = entries.map((entry) => ({ ...entry }));
  const originalCopiedEntries = copiedEntries.slice();

  const updated = reuseWithRecorder(copiedEntries, [firstRow, secondRow], madeRows);

  expect(updated).toBe(copiedEntries);
  expect(updated[0]).toBe(originalCopiedEntries[0]);
  expect(updated[1]).toBe(originalCopiedEntries[1]);
  expect(madeRows).toEqual([]);
});

test.each(DIST_REWRITES)(
  'rewrites all three live-bar sites in $fileName',
  ({ fileName, originalSite, expectedKeys }) => {
    const filePath = distFilePath(fileName);
    const source = readFileSync(filePath, 'utf8');
    expect(countMatches(source, originalSite)).toBe(3);

    const rewritten = reuseUnchangedBars(filePath, source);

    expect(countMatches(rewritten, originalSite)).toBe(0);
    expect(countMatches(rewritten, /reuseRawItems\(/)).toBe(3);
    expect(rewritten).toContain(expectedKeys);
    const expectedImport = `import { reuseRawItems } from ${JSON.stringify(resolve('vite/reuseRawItems.ts'))};\n`;
    expect(rewritten.startsWith(expectedImport)).toBe(true);
  },
);

test('reuseUnchangedBars throws when a file has no live-bar site', () => {
  const fileName = distFilePath(DEVELOPMENT_FILE_NAME);

  expect(() => reuseUnchangedBars(fileName, 'export const untouched = 1;\n')).toThrow(
    /Lightweight Charts version changed: .*lightweight-charts\.development\.mjs has 0 live-bar sites/,
  );
});

test('plugin transform rewrites a queried dist module id', () => {
  const plugin = lightweightChartsLiveBarsPlugin();
  const filePath = distFilePath(DEVELOPMENT_FILE_NAME);
  const source = readFileSync(filePath, 'utf8');

  const transformed = runTransform(plugin, source, `${filePath}?import`);

  expect(transformed).toMatchObject({ map: null });
  const rewrittenCode = (transformed as { code: string }).code;
  expect(countMatches(rewrittenCode, /reuseRawItems\(/)).toBe(3);
});

test('plugin transform leaves another module id alone', () => {
  const plugin = lightweightChartsLiveBarsPlugin();
  expect(plugin.enforce).toBe('pre');
  expect(runTransform(plugin, 'export const untouched = 1;\n', '/app/src/other.ts')).toBeNull();
});
