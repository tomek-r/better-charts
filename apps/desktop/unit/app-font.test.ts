import { expect, test, vi } from 'vitest';
import { loadAppFont } from '../src/shared/theme/appFont';

test('waits until the bundled font is loaded', async () => {
  let finishLoading: (fonts: FontFace[]) => void = () => undefined;
  const load = vi.fn(() => new Promise<FontFace[]>((resolve) => (finishLoading = resolve)));
  let isDone = false;

  const loading = loadAppFont({ load }).then(() => (isDone = true));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(load).toHaveBeenCalledExactlyOnceWith('1em "Inter Variable"');
  expect(isDone).toBe(false);

  finishLoading([]);
  await loading;
  expect(isDone).toBe(true);
});

test('lets the app open when the font cannot be loaded', async () => {
  const load = () => Promise.reject(new Error('font file missing'));

  await expect(loadAppFont({ load })).resolves.toBeUndefined();
});
