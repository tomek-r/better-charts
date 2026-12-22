import type { ChartToolPlugin } from '../chartToolPlugin';
import { profileToolPluginOf } from '../fixedRangeProfile/profileToolPlugin';
import { anchoredVolumeProfileKind } from './anchoredVolumeProfileKind';

export const anchoredVolumeProfilePlugin: ChartToolPlugin<'anchoredVolumeProfile'> = profileToolPluginOf({
  id: 'anchoredVolumeProfile',
  label: 'Anchored volume profile',
  iconPaths: (
    <>
      <path d="M6 4v19" />
      <circle cx="6" cy="20" r="1.5" />
      <path d="M9 6.5h9v2H9m0 1.5h5v2H9m0 1.5h11v2H9m0 1.5h7v2H9" />
    </>
  ),
  kind: anchoredVolumeProfileKind,
});
