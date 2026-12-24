import { PopupMenuPanel } from '../../../shared/ui/popup/PopupMenuPanel';
import { useMenuTrigger } from '../../../shared/ui/popup/useMenuTrigger';
import { CHART_LAYOUTS, DEFAULT_CHART_LAYOUT, type ChartLayout } from '../../chart/layout/chartLayouts';
import { useChangeLayout, useChartGroup } from '../OpenChartsProvider';
import { LayoutIcon } from './LayoutIcon';
import { handleLayoutMenuKey } from './layoutMenuKeys';
import { layoutLabel } from './layoutLabel';
import './layout-menu.css';

interface LayoutMenuRow {
  readonly chartCount: number;
  readonly layouts: readonly ChartLayout[];
}

/** One row per chart count the layouts draw, in the order the layouts come in. */
function layoutMenuRows(): readonly LayoutMenuRow[] {
  const chartCounts = new Set(CHART_LAYOUTS.map((layout) => layout.paneCount));
  return [...chartCounts].map((chartCount) => ({
    chartCount,
    layouts: CHART_LAYOUTS.filter((layout) => layout.paneCount === chartCount),
  }));
}

const LAYOUT_MENU_ROWS = layoutMenuRows();

/** One layout of the menu: its icon, named and ticked when it is the layout the group draws. */
function LayoutChoice({
  layout,
  checked,
  onChoose,
}: {
  readonly layout: ChartLayout;
  readonly checked: boolean;
  readonly onChoose: () => void;
}) {
  const label = layoutLabel(layout);
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      aria-label={label}
      title={label}
      className="layout-menu-choice"
      onClick={onChoose}
    >
      <LayoutIcon layout={layout} />
    </button>
  );
}

/** One chart count row: the count at the left, then the layouts that draw that many charts. */
function LayoutMenuRowView({
  row,
  currentLayoutId,
  onChoose,
}: {
  readonly row: LayoutMenuRow;
  readonly currentLayoutId: string;
  readonly onChoose: (layout: ChartLayout) => void;
}) {
  return (
    <div className="layout-menu-row" data-layout-row={row.chartCount}>
      <span className="layout-menu-count" aria-hidden="true">
        {row.chartCount}
      </span>
      {row.layouts.map((layout) => (
        <LayoutChoice
          key={layout.id}
          layout={layout}
          checked={layout.id === currentLayoutId}
          onChoose={() => onChoose(layout)}
        />
      ))}
    </div>
  );
}

/**
 * The layout button beside the chart's settings: it shows the icon of the layout the group draws and opens the
 * list of the 26 layouts. Choosing one changes the group's layout.
 */
export function ChartLayoutMenu() {
  const group = useChartGroup();
  const changeLayout = useChangeLayout();
  const { open, triggerRef, close, toggle, dismiss } = useMenuTrigger();
  const currentLayout = group?.layout ?? DEFAULT_CHART_LAYOUT;
  const menuOpen = open && group !== undefined;
  const choose = (layout: ChartLayout) => {
    close();
    changeLayout(layout);
  };
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="chart-header-button chart-header-icon-button layout-menu-trigger"
        aria-label="Chart layout"
        title={layoutLabel(currentLayout)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        disabled={group === undefined}
        onClick={toggle}
      >
        <LayoutIcon layout={currentLayout} />
      </button>
      {menuOpen ? (
        <PopupMenuPanel
          triggerRef={triggerRef}
          className="layout-menu"
          label="Chart layout"
          onKeyDown={handleLayoutMenuKey}
          onClose={close}
          onDismiss={dismiss}
        >
          {LAYOUT_MENU_ROWS.map((row) => (
            <LayoutMenuRowView key={row.chartCount} row={row} currentLayoutId={currentLayout.id} onChoose={choose} />
          ))}
        </PopupMenuPanel>
      ) : null}
    </>
  );
}
