import type { ReactNode } from 'react';
import { useSideDrawerOpen, type SideDrawerId } from './SideDrawerProvider';
import { SideDrawerResizeHandle } from './SideDrawerResizeHandle';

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
