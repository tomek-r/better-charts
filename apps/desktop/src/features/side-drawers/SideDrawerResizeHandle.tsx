import type { SideDrawerId } from './SideDrawerProvider';
import { sideDrawerMaxWidth, SIDE_DRAWER_MIN_WIDTH_PX } from './sideDrawerWidth';
import { useSideDrawerWidth } from './sideDrawerWidthStore';
import { useSideDrawerResize } from './useSideDrawerResize';

/**
 * The grip standing in the gap left of the open drawer, the way a charting panel's
 * edge does. It reports the shared drawer width to assistive technology and resizes
 * it by drag or by the arrow keys.
 */
export function SideDrawerResizeHandle({ drawer }: { drawer: SideDrawerId }) {
  const width = useSideDrawerWidth();
  const { onPointerDown, onKeyDown } = useSideDrawerResize(drawer);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize side panel"
      aria-valuemin={SIDE_DRAWER_MIN_WIDTH_PX}
      aria-valuemax={sideDrawerMaxWidth(window.innerWidth)}
      aria-valuenow={width}
      tabIndex={0}
      className="side-drawer-resize-handle"
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}
