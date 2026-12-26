// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { GuideError } from '../src/features/settings/setup/setup-guide-modal/GuideError';
import { LazySetupGuideModal } from '../src/features/settings/setup/setup-guide-modal/LazySetupGuideModal';

/** How often the guide's chunk was loaded: the module factory below counts every import of it. */
const chunkLoads = vi.hoisted(() => ({ count: 0 }));

// The guide's own module is the chunk boundary this file watches, so it answers with a marker text.
vi.mock('../src/features/settings/setup/setup-guide-modal/SetupGuideModal', () => {
  chunkLoads.count += 1;
  return { SetupGuideModal: () => 'Setup guide loaded' };
});

afterEach(cleanup);

// GuideError

test('the guide error shows its message as the alert note of the guide', () => {
  render(<GuideError message="MetaTrader 5 was not found." />);
  const note = screen.getByRole('alert');

  expect(note.tagName).toBe('P');
  expect(note.className).toBe('setup-guide-install-error');
  expect(note.textContent).toBe('MetaTrader 5 was not found.');
});

// LazySetupGuideModal

const GUIDE_PROPS = { onClose: () => undefined, onFinished: () => undefined, finishing: false };

/** Lets the chunk import preload started finish: it settles in microtasks, well inside one timer turn. */
async function letChunkImportSettle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

test('preload asks for the guide chunk once, however often the app calls it', async () => {
  vi.resetModules();
  chunkLoads.count = 0;
  const { preloadSetupGuide } = await import('../src/features/settings/setup/setup-guide-modal/LazySetupGuideModal');

  preloadSetupGuide();
  preloadSetupGuide();
  await letChunkImportSettle();

  expect(chunkLoads.count).toBe(1);
});

test('the guide shows the component its chunk carries once the chunk arrives', async () => {
  render(<LazySetupGuideModal {...GUIDE_PROPS} />);

  expect(await screen.findByText('Setup guide loaded')).toBeTruthy();
});
