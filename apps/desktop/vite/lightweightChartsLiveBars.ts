import { resolve } from 'node:path';
import type { Plugin } from 'vite';

interface RewriteSpec {
  readonly fileNameSuffix: string;
  readonly itemsExpression: string;
  readonly rowsExpression: string;
  readonly itemIndexKey: string;
  readonly rowIndexKey: string;
  readonly sitePattern: RegExp;
}

const EXPECTED_SITE_COUNT = 3;
const REUSE_RAW_ITEMS_PATH = resolve(import.meta.dirname, './reuseRawItems.ts');
const REUSE_RAW_ITEMS_IMPORT = `import { reuseRawItems } from ${JSON.stringify(REUSE_RAW_ITEMS_PATH)};\n`;

const REWRITE_SPECS: readonly RewriteSpec[] = [
  {
    fileNameSuffix: 'lightweight-charts.development.mjs',
    itemsExpression: 'this._internal__items',
    rowsExpression: 'this._internal__series._internal_conflatedBars()._internal_rows()',
    itemIndexKey: '_internal_time',
    rowIndexKey: '_internal_index',
    sitePattern:
      /this\._internal__items = this\._internal__series\._internal_conflatedBars\(\)\._internal_rows\(\)\s*\.map\(/g,
  },
  {
    fileNameSuffix: 'lightweight-charts.production.mjs',
    itemsExpression: 'this.kg',
    rowsExpression: 'this.ae.Ua().Bh()',
    itemIndexKey: 'wt',
    rowIndexKey: '$n',
    sitePattern: /this\.kg=this\.ae\.Ua\(\)\.Bh\(\)\.map\(/g,
  },
];

export function reuseUnchangedBars(fileName: string, code: string): string {
  const spec = findRewriteSpec(fileName);
  if (spec === undefined) {
    throw unknownFileError(fileName);
  }
  const siteCount = countSites(code, spec.sitePattern);
  if (siteCount !== EXPECTED_SITE_COUNT) {
    throw sitesError(fileName, siteCount);
  }

  return `${REUSE_RAW_ITEMS_IMPORT}${rewriteSites(code, spec)}`;
}

export function lightweightChartsLiveBarsPlugin(): Plugin {
  return {
    name: 'lightweight-charts-live-bars',
    enforce: 'pre',
    transform(code, id) {
      const modulePath = stripQuery(id);
      if (!isLiveBarsDistPath(modulePath)) {
        return null;
      }
      return {
        code: reuseUnchangedBars(modulePath, code),
        map: null,
      };
    },
  };
}

/** The build a file name belongs to: the only thing that decides whether and how a file is rewritten. */
function findRewriteSpec(fileName: string): RewriteSpec | undefined {
  return REWRITE_SPECS.find((spec) => fileName.endsWith(spec.fileNameSuffix));
}

function countSites(code: string, sitePattern: RegExp): number {
  return code.match(sitePattern)?.length ?? 0;
}

function rewriteSites(code: string, spec: RewriteSpec): string {
  const { itemsExpression, rowsExpression, itemIndexKey, rowIndexKey } = spec;
  const replacement =
    `${itemsExpression} = reuseRawItems(${itemsExpression}, ${rowsExpression}, ` +
    `'${itemIndexKey}', '${rowIndexKey}', `;
  return code.replace(spec.sitePattern, () => replacement);
}

function sitesError(fileName: string, siteCount: number): Error {
  return new Error(
    `Lightweight Charts version changed: ${fileName} has ${siteCount} live-bar sites, ` +
      `expected ${EXPECTED_SITE_COUNT}.`,
  );
}

function unknownFileError(fileName: string): Error {
  return new Error(`Lightweight Charts live-bar rewrite: ${fileName} is not a development or production build.`);
}

function stripQuery(moduleId: string): string {
  const queryStart = moduleId.indexOf('?');
  return queryStart === -1 ? moduleId : moduleId.slice(0, queryStart);
}

function isLiveBarsDistPath(modulePath: string): boolean {
  return findRewriteSpec(modulePath) !== undefined;
}
