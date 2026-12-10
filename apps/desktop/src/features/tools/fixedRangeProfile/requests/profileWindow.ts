/** The window a profile request names, and the backend echoes back on every outcome. */
export interface ProfileWindow {
  readonly symbol: string;
  readonly fromMs: number;
  readonly endMs: number;
}

/** Whether two profile requests or results name the same window of the same symbol. */
export function sameProfileWindow(a: ProfileWindow, b: ProfileWindow): boolean {
  return a.symbol === b.symbol && a.fromMs === b.fromMs && a.endMs === b.endMs;
}
