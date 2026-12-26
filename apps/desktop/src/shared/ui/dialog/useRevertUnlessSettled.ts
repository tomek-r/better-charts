import { useRef } from 'react';
import { useEventCallback } from '../../identity/useEventCallback';
import { useLifetimeEffect } from '../../identity/useLifetimeEffect';

/**
 * Keeps a preview from outliving its dialog. The returned mark says the dialog left through OK or Cancel,
 * which have settled the preview themselves; a dialog that unmounts without it — its subject was removed
 * from under it, so no close ever came — calls `onRevert` instead, which drops the preview.
 */
export function useRevertUnlessSettled(onRevert: () => void): () => void {
  const settled = useRef(false);
  const revertUnlessSettled = useEventCallback(() => {
    if (!settled.current) {
      onRevert();
    }
  });
  useLifetimeEffect(() => revertUnlessSettled);
  return () => {
    settled.current = true;
  };
}
