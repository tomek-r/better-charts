import { RailButton } from '../rail/RailButton';
import { RailControlIcon } from '../rail/RailControlIcon';
import { useKeepDrawing } from './keepDrawingSettings';

/** The switch's name: its accessible name and its title carry these words. */
const KEEP_DRAWING_LABEL = 'Stay in drawing mode';

/**
 * The rail's stay-in-drawing switch: one button with no menu behind it, pressed while a finished drawing keeps
 * its tool active. It stands between the magnet and the lock, beside the switches that do open a menu.
 */
export function KeepDrawingRailButton() {
  const { enabled, toggle } = useKeepDrawing();
  return (
    <div className="tool-rail-group" data-tool-group="keep-drawing">
      <RailButton label={KEEP_DRAWING_LABEL} active={enabled} onPress={toggle}>
        <RailControlIcon name="keep-drawing" />
      </RailButton>
    </div>
  );
}
