import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import { createTauriHost, type TauriHost, type TauriReplies } from './tauriHost';

/**
 * Gives every test of the calling file its own simulated Tauri host, and tears it down after the test together
 * with the mounted React tree, so the next test starts on the real module state again. The returned getter
 * reads the host of the running test. `replies` builds the answers each case starts with; a command it does not
 * answer makes the host throw.
 */
export function installTauriHostPerTest(replies: () => TauriReplies = () => ({})): () => TauriHost {
  let host: TauriHost | undefined;
  beforeEach(() => {
    host = createTauriHost(replies());
  });
  afterEach(() => {
    cleanup();
    host?.restore();
  });
  return () => {
    if (host === undefined) {
      throw new Error('The simulated Tauri host exists only while a test runs.');
    }
    return host;
  };
}
