/** The path calls a paint makes on a recording canvas, each one drawing nothing at all. */
export const SILENT_PATH_CALLS = {
  save: () => undefined,
  restore: () => undefined,
  beginPath: () => undefined,
  moveTo: () => undefined,
  lineTo: () => undefined,
  closePath: () => undefined,
  setLineDash: () => undefined,
};
