import type { ReactNode } from 'react';
import { useSideDrawerOpen, type SideDrawerId } from './SideDrawerProvider';
import { sideDrawerMaxWidth, SIDE_DRAWER_MIN_WIDTH_PX } from './sideDrawerWidth';
import { useSideDrawerWidth } from './sideDrawerWidthStore';
import { useSideDrawerResize } from './useSideDrawerResize';

/**
 * The grip standing in the gap left of the open drawer, the way a charting panel's
 * edge does. It reports the shared drawer width to assistive technology and resizes
 * it by drag or by the arrow keys.
 */
function SideDrawerResizeHandle({ drawer }: { drawer: SideDrawerId }) {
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

/**
 * Right-side drawer chrome for `drawer`: fixed to the strip's inner edge below the
 * topbar, with its resize handle on the left edge while that drawer is open.
 * Closed, it is translated off-screen AND visibility-hidden (see the stylesheet),
 * so it cannot catch pointer events, focus, or Playwright hits.
 */
export function SideDrawer({
  drawer,
  className,
  label,
  children,
}: {
  drawer: SideDrawerId;
  className: string;
  label?: string;
  children?: ReactNode;
}) {
  const open = useSideDrawerOpen(drawer);
  return (
    <>
      <aside className={`side-drawer ${className}${open ? ' open' : ''}`} aria-label={label}>
        {children}
      </aside>
      {/* A sibling, not a child: the drawer is a scroll container, so a child handle would scroll away. */}
      {open && <SideDrawerResizeHandle drawer={drawer} />}
    </>
  );
}
