/** A plain JSON object: an array, null or anything else is no record of named fields. */
export function isRecord(raw: unknown): raw is Readonly<Record<string, unknown>> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}

/** Text with at least one character: an id, a name, a symbol or a timeframe that says something. */
export function isFilledText(raw: unknown): raw is string {
  return typeof raw === 'string' && raw !== '';
}
