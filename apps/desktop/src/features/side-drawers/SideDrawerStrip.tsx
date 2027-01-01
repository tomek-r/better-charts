import { useSavedBarsShown } from '../bridge/bridgeSelectors';
import { useChartDrawn } from '../chart/useChartDrawn';
import { useSideDrawerActions, useSideDrawerOpen } from './SideDrawerProvider';
import { SIDE_DRAWER_ORDER, SIDE_DRAWERS, type SideDrawerId } from './sideDrawerCatalog';
import { useAppliedSideDrawerWidth } from './sideDrawerWidthStore';

/** One strip button, pressed while the drawer it names stands open in its own place. */
function SideDrawerStripButton({ drawer }: { readonly drawer: SideDrawerId }) {
  const { label, Icon } = SIDE_DRAWERS[drawer];
  const open = useSideDrawerOpen(drawer);
  const { toggleDrawer } = useSideDrawerActions();
  return (
    <button
      type="button"
      className={`tool-rail-btn${open ? ' active' : ''}`}
      aria-pressed={open}
      aria-label={label}
      title={label}
      onClick={() => toggleDrawer(drawer)}
    >
      <Icon />
    </button>
  );
}

/**
 * Right-edge icon strip mirroring the tool rail: it sits below the topbar and
 * toggles the drawer of each place. Hidden while no chart is drawn yet, so it
 * cannot open drawers over a workspace that is still loading.
 */
export function SideDrawerStrip() {
  const chartDrawn = useChartDrawn();
  const savedBarsShown = useSavedBarsShown();
  const stripWaiting = !chartDrawn && !savedBarsShown;
  const stripInert = !chartDrawn && savedBarsShown;
  // Each place's applied width lives on the document root, so this once-mounted strip is its one writer.
  useAppliedSideDrawerWidth('trade');
  useAppliedSideDrawerWidth('companion');
  return (
    <nav
      className={`side-drawer-strip${stripWaiting ? ' side-drawer-strip-waiting' : ''}`}
      aria-label="Side panels"
      inert={stripInert}
    >
      {SIDE_DRAWER_ORDER.map((drawer) => (
        <SideDrawerStripButton key={drawer} drawer={drawer} />
      ))}
    </nav>
  );
}
