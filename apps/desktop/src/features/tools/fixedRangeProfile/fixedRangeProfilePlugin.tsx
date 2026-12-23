import type { ChartToolPlugin } from '../chartToolPlugin';
import { fixedRangeKind } from './profileRangeKind';
import { profileToolPluginOf } from './profileToolPlugin';

export const fixedRangeProfilePlugin: ChartToolPlugin<'fixedRangeProfile'> = profileToolPluginOf({
  id: 'fixedRangeProfile',
  label: 'Fixed range volume profile',
  iconPaths: (
    <>
      <path d="M4.5 4.5v16M21.5 6.5V22" />
      <circle cx="4.5" cy="22" r="1.5" />
      <circle cx="21.5" cy="5" r="1.5" />
      <path d="M4.5 7.5H13v2H4.5m0 1.5h6v2h-6m0 1.5h11v2h-11m0 1.5h7v2h-7" />
    </>
  ),
  kind: fixedRangeKind,
});
