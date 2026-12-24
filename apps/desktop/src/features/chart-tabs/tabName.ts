/** The most UTF-8 bytes the backend takes for a tab's name. */
const MAX_TAB_NAME_BYTES = 256;

/** How many UTF-8 bytes `text` takes, the way the backend counts a tab's name. */
function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Whether the backend takes `text` as a tab's name: text past its byte limit is not taken. */
export function fitsTabName(text: string): boolean {
  return utf8ByteLength(text) <= MAX_TAB_NAME_BYTES;
}
