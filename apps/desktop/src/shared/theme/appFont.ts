/**
 * Loads the font the app ships, for the first render to wait on: text drawn in a substitute font would shift the
 * layout once the bundled one arrives. A font that cannot be loaded must not keep the app closed, so a failure
 * resolves too, and the app draws with the next font of the list.
 */
export async function loadAppFont(fonts: Pick<FontFaceSet, 'load'>): Promise<void> {
  await fonts.load('1em "Inter Variable"').catch(() => undefined);
}
