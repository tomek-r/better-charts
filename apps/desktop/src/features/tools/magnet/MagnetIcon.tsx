import { RailControlIcon } from '../rail/RailControlIcon';
import type { MagnetMode } from '../../chart/engine/tools/magnet';

interface MagnetIconProps {
  readonly mode: MagnetMode;
  readonly size: number;
}

/** The horseshoe magnet of one mode, in the rail's icon box: the two modes differ by the strong bands. */
export function MagnetIcon({ mode, size }: MagnetIconProps) {
  return <RailControlIcon name={mode === 'strong' ? 'magnet-strong' : 'magnet-weak'} size={size} />;
}
