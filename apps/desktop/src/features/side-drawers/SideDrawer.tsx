import type { ReactNode } from 'react';
import { useSideDrawerOpen, type SideDrawerId } from './SideDrawerProvider';
import { CompanionTitleBar } from './CompanionTitleBar';
import { useSideDrawerDock, type CompanionDock } from './companionDock';
import { SIDE_DRAWERS } from './sideDrawerCatalog';
import { SIDE_DRAWER_MIN_WIDTH_PX } from './sideDrawerWidth';
import { useSideDrawerResize } from './useSideDrawerResize';

/**
 * The grip standing beside the open drawer, the way a charting panel's edge does. It reports its own
 * place's width to assistive technology and resizes that place's panel by drag or by the arrow keys.
 * Its `data-place` keeps it at its own panel's resizing edge, wherever the stylesheet stands that
 * place; its `data-dock` keeps the companion's grip beside the edge that dock resizes from.
 */
function SideDrawerResizeHandle({ drawer, dock }: { drawer: SideDrawerId; dock: CompanionDock | undefined }) {
  const { place, resizeLabel } = SIDE_DRAWERS[drawer];
  const { width, maxWidth, onPointerDown, onKeyDown } = useSideDrawerResize(drawer);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={resizeLabel}
      aria-valuemin={SIDE_DRAWER_MIN_WIDTH_PX}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      tabIndex={0}
      data-place={place}
      data-dock={dock}
      className="side-drawer-resize-handle"
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}

/**
 * Right-side drawer chrome for `drawer`: fixed below the topbar, with its resize handle on its
 * resizing edge while that drawer is open. The place it carries in `data-place` decides where the
 * stylesheets stand it and how wide it is: the trade place keeps the strip, the companion place
 * stands where its dock puts it. The companion alone carries that dock in `data-dock`, on the panel
 * and on its handle; the trade place carries none. Closed, it is translated off-screen AND
 * visibility-hidden (see the stylesheet), so it cannot catch pointer events, focus, or Playwright hits.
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
  const { place } = SIDE_DRAWERS[drawer];
  const dock = useSideDrawerDock(place);
  return (
    <>
      <aside
        className={`side-drawer ${className}${open ? ' open' : ''}`}
        data-place={place}
        data-dock={dock}
        aria-label={label}
      >
        {open && place === 'companion' ? <CompanionTitleBar drawer={drawer} /> : null}
        {children}
      </aside>
      {/* A sibling, not a child: the drawer is a scroll container, so a child handle would scroll away. */}
      {open && <SideDrawerResizeHandle drawer={drawer} dock={dock} />}
    </>
  );
}
