import { useLayoutEffect, useRef, type ReactNode } from 'react';

/** Gap the menu keeps between its bottom edge and the window's bottom edge. */
const WINDOW_BOTTOM_MARGIN_PX = 8;

interface RailFlyoutProps {
  readonly label: string;
  readonly children: ReactNode;
}

/**
 * The menu a rail entry opens: the list its head or arrow tab reveals. It stays where the CSS puts it while its
 * bottom edge fits the window; when the bottom would hang past it, the menu rises by just enough to keep
 * `WINDOW_BOTTOM_MARGIN_PX` inside the window, and never above the window's top. Placement follows every
 * layout of the menu and every resize of the window.
 */
export function RailFlyout({ label, children }: RailFlyoutProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (menu === null) {
      return undefined;
    }
    const keepInsideWindow = () => {
      menu.style.transform = '';
      const bounds = menu.getBoundingClientRect();
      const overflow = bounds.bottom + WINDOW_BOTTOM_MARGIN_PX - window.innerHeight;
      if (overflow <= 0) {
        return;
      }
      const rise = Math.min(overflow, Math.max(0, bounds.top));
      menu.style.transform = `translateY(-${rise}px)`;
    };
    keepInsideWindow();
    window.addEventListener('resize', keepInsideWindow);
    return () => {
      window.removeEventListener('resize', keepInsideWindow);
    };
  });
  return (
    <div ref={menuRef} className="tool-flyout" role="menu" aria-label={label}>
      {children}
    </div>
  );
}
