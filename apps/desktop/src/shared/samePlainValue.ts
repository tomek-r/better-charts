/**
 * Whether two plain values hold the same data: primitives by value, arrays entry by entry and objects field
 * by field, recursively. Fields held undefined are ignored on both sides, so an object built without a field
 * matches one that holds it undefined. Settings and appearance objects are plain data built by the settings
 * readers, which is what this compares; it is not a general-purpose deep equal for class instances or dates.
 */
export function samePlainValue(first: unknown, second: unknown): boolean {
  if (first === second) {
    return true;
  }
  if (Array.isArray(first) || Array.isArray(second)) {
    return (
      Array.isArray(first) &&
      Array.isArray(second) &&
      first.length === second.length &&
      first.every((entry, index) => samePlainValue(entry, second[index]))
    );
  }
  if (typeof first !== 'object' || typeof second !== 'object' || first === null || second === null) {
    return false;
  }
  const firstFields = Object.keys(first).filter((field) => Reflect.get(first, field) !== undefined);
  const secondFields = Object.keys(second).filter((field) => Reflect.get(second, field) !== undefined);
  return (
    firstFields.length === secondFields.length &&
    firstFields.every((field) => samePlainValue(Reflect.get(first, field), Reflect.get(second, field)))
  );
}

/** Whether two objects hold the same plain value in every named field. */
export function samePlainFields(first: object, second: object, fields: readonly string[]): boolean {
  return fields.every((field) => samePlainValue(Reflect.get(first, field), Reflect.get(second, field)));
}
