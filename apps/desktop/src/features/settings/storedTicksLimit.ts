import { BYTES_PER_GB } from './formatByteSize';

export type LimitEntry = { readonly kind: 'limit'; readonly maxBytes: number | null } | { readonly kind: 'invalid' };

const GIGABYTES_PATTERN = /^\d+(?:[.,]\d+)?$/;
const COMMA_DECIMAL_MARK = ',';
const POINT_DECIMAL_MARK = '.';
const MINIMUM_LIMIT_BYTES = 1;
const LIMIT_DECIMALS = 6;
const TRAILING_DECIMAL_ZEROS = /\.?0+$/;
/** A real limit is never shown as 0, so anything below the shown precision shows the smallest shown size. */
const SMALLEST_SHOWN_GIGABYTES = 0.000001;
const SMALLEST_SHOWN_TEXT = '0.000001';

/** Parses the gigabytes text of the limit field: empty means no limit, unusable text has kind 'invalid'. */
export function parseLimitGigabytes(text: string): LimitEntry {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return { kind: 'limit', maxBytes: null };
  }
  if (!GIGABYTES_PATTERN.test(trimmed)) {
    return { kind: 'invalid' };
  }
  const gigabytes = Number(trimmed.replace(COMMA_DECIMAL_MARK, POINT_DECIMAL_MARK));
  const maxBytes = Math.round(gigabytes * BYTES_PER_GB);
  if (maxBytes < MINIMUM_LIMIT_BYTES || maxBytes > Number.MAX_SAFE_INTEGER) {
    return { kind: 'invalid' };
  }
  return { kind: 'limit', maxBytes };
}

/** Formats a stored limit as plain gigabytes for the text field, rounded to six places without trailing zeros. */
export function formatLimitGigabytes(maxBytes: number | null): string {
  if (maxBytes === null) {
    return '';
  }
  const gigabytes = maxBytes / BYTES_PER_GB;
  if (gigabytes < SMALLEST_SHOWN_GIGABYTES) {
    return SMALLEST_SHOWN_TEXT;
  }
  return gigabytes.toFixed(LIMIT_DECIMALS).replace(TRAILING_DECIMAL_ZEROS, '');
}
