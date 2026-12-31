const BYTES_PER_MB = 1024 * 1024;
const MB_PER_GB = 1024;
export const BYTES_PER_GB = BYTES_PER_MB * MB_PER_GB;
const DISPLAY_DECIMALS = 1;
const SMALLEST_DISPLAYED_MB = 0.1;
const SMALLEST_DISPLAYED_BYTES = SMALLEST_DISPLAYED_MB * BYTES_PER_MB;

/** Formats a stored-tick size in MB below one GB, and in GB from one GB up. */
export function formatByteSize(bytes: number): string {
  if (bytes === 0) {
    return '0 MB';
  }
  if (bytes < SMALLEST_DISPLAYED_BYTES) {
    return 'Less than 0.1 MB';
  }
  const megabytes = bytes / BYTES_PER_MB;
  if (megabytes < MB_PER_GB) {
    return `${megabytes.toFixed(DISPLAY_DECIMALS)} MB`;
  }
  return `${(megabytes / MB_PER_GB).toFixed(DISPLAY_DECIMALS)} GB`;
}
