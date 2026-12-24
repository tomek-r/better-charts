import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useBridgeAccountSelector, useBridgeMarketSelector } from '../bridge/bridgeSelectors';
import { accountIdentityKey } from '../bridge/lastChartSelection/lastChartSelection';
import { useChartTabActions, useChartTabs } from '../open-charts/chartTabs';
import { useSymbolSearchControls } from '../symbol-search/SymbolSearchProvider';
import { ChartTab, type ChartTabControls } from './ChartTab';
import { readTabGeometry } from './tabBarGeometry';
import { tabLabel } from './tabLabel';
import { landingIndexAt, moveTabId } from './tabOrder';
import { useTabDrag } from './useTabDrag';

/** How far the arrow `key` walks along the tablist: back for the left arrow, on for the right, nowhere otherwise. */
function arrowStepOf(key: string): number {
  if (key === 'ArrowLeft') {
    return -1;
  }
  if (key === 'ArrowRight') {
    return 1;
  }
  return 0;
}

interface ChartTabStripProps {
  /** The tab the window shows, which the strip marks as selected and keeps in view. */
  readonly shownTabId: string;
}

/** The drawn bar: one tab per saved group, scrollable along the bar, with the button that opens a new one. */
export function ChartTabStrip({ shownTabId }: ChartTabStripProps) {
  const tabs = useChartTabs();
  const tabActions = useChartTabActions();
  const liveSymbol = useBridgeMarketSelector((market) => market.snapshot.symbol);
  const accountKey = useBridgeAccountSelector((account) =>
    accountIdentityKey(account?.accountLogin, account?.brokerServer),
  );
  const { openSearch } = useSymbolSearchControls();
  const [renamingTabId, setRenamingTabId] = useState<string | undefined>(undefined);
  const listRef = useRef<HTMLDivElement | null>(null);
  const tabElements = useRef(new Map<string, HTMLDivElement>());
  const focusAfterMove = useRef<string | undefined>(undefined);

  const readGeometry = useCallback(() => readTabGeometry(listRef.current), []);

  /** Puts the tab `tabId` at `index` among the other tabs, the focus following it once it moves. */
  const moveTabTo = useCallback(
    (tabId: string, index: number) => {
      const groupIds = tabs.map((tab) => tab.groupId);
      const reordered = moveTabId(groupIds, tabId, index);
      if (reordered === groupIds) {
        return;
      }
      focusAfterMove.current = tabId;
      tabActions.reorderTabs(reordered);
    },
    [tabs, tabActions],
  );

  /** Drops the dragged `tabId` into the gap `gapIndex` of the bar, the tab's own box counted among the gap's. */
  const dropTabAt = useCallback(
    (tabId: string, gapIndex: number) => {
      const tabSlot = tabs.findIndex((tab) => tab.groupId === tabId);
      if (tabSlot < 0) {
        return;
      }
      moveTabTo(tabId, landingIndexAt(gapIndex, tabSlot));
    },
    [tabs, moveTabTo],
  );

  const drag = useTabDrag(readGeometry, dropTabAt);

  /** The wheel scrolls a full bar sideways, so the tabs also move on the usual vertical wheel. */
  useEffect(() => {
    const list = listRef.current;
    if (list === null) {
      return undefined;
    }
    const scrollOnWheel = (event: WheelEvent): void => {
      const heldAtStart = list.scrollLeft <= 0 && event.deltaY < 0;
      const heldAtEnd = list.scrollLeft + list.clientWidth >= list.scrollWidth && event.deltaY > 0;
      if (event.deltaY === 0 || heldAtStart || heldAtEnd) {
        return;
      }
      event.preventDefault();
      list.scrollLeft += event.deltaY;
    };
    list.addEventListener('wheel', scrollOnWheel, { passive: false });
    return () => list.removeEventListener('wheel', scrollOnWheel);
  }, []);

  /** Keeps the bar on its tabs: the moved tab holds the focus, and the tab on screen scrolls into view. */
  useEffect(() => {
    const moved = focusAfterMove.current;
    if (moved !== undefined) {
      focusAfterMove.current = undefined;
      tabElements.current.get(moved)?.focus();
    }
    tabElements.current.get(shownTabId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tabs, shownTabId]);

  /** Puts the focus on the tab of `groupId`, when the bar draws it. */
  const focusTabOf = (groupId: string): void => {
    tabElements.current.get(groupId)?.focus();
  };

  const focusTabAt = (index: number): void => {
    const tab = tabs[index];
    if (tab !== undefined) {
      focusTabOf(tab.groupId);
    }
  };

  /** Saves the typed text as the tab's name and ends the edit; the field takes only a name that fits. */
  const saveName = (groupId: string, text: string): void => {
    setRenamingTabId(undefined);
    tabActions.renameTab(groupId, text);
  };

  const actOnTabKey = (groupId: string, index: number, event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const step = arrowStepOf(event.key);
    if (step !== 0 && event.altKey && event.shiftKey) {
      event.preventDefault();
      moveTabTo(groupId, index + step);
      return;
    }
    if (step !== 0) {
      event.preventDefault();
      focusTabAt(index + step);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      tabActions.showTab(groupId);
      return;
    }
    if (event.key === 'F2') {
      event.preventDefault();
      setRenamingTabId(groupId);
    }
  };

  /** What the tab at `index` does to the window, the drag deciding whether a release counts as a click. */
  const controlsOf = (groupId: string, index: number): ChartTabControls => ({
    show: () => {
      if (drag.consumeDraggedClick()) {
        return;
      }
      tabActions.showTab(groupId);
    },
    close: () => tabActions.closeTab(groupId),
    startRename: () => setRenamingTabId(groupId),
    saveName: (text) => saveName(groupId, text),
    cancelRename: () => setRenamingTabId(undefined),
    focusTab: () => focusTabOf(groupId),
    pressTab: (event) => drag.beginDrag(groupId, event),
    pressKey: (event) => actOnTabKey(groupId, index, event),
  });

  /** Files the tab's element under its group, so focus and scrolling can reach it by id. */
  const tabElementRef =
    (groupId: string) =>
    (element: HTMLDivElement | null): void => {
      if (element === null) {
        tabElements.current.delete(groupId);
      } else {
        tabElements.current.set(groupId, element);
      }
    };

  return (
    <div className="chart-tab-bar">
      <div ref={listRef} className="chart-tab-list" role="tablist" aria-label="Chart tabs">
        {tabs.map((tab, index) => (
          <ChartTab
            key={tab.groupId}
            label={tabLabel(tab, tab.groupId === shownTabId ? liveSymbol : undefined, accountKey)}
            shown={tab.groupId === shownTabId}
            closeShown={tabs.length > 1}
            editedName={tab.groupId === renamingTabId ? (tab.name ?? '') : undefined}
            tabIndex={tab.groupId === shownTabId ? 0 : -1}
            elementRef={tabElementRef(tab.groupId)}
            controls={controlsOf(tab.groupId, index)}
          />
        ))}
        {drag.dragged !== undefined ? (
          <span className="chart-tab-landing" aria-hidden="true" style={{ left: drag.dragged.markAt }} />
        ) : null}
      </div>
      <button type="button" className="chart-tab-add" aria-label="New tab" onClick={() => openSearch('newTab')}>
        +
      </button>
    </div>
  );
}
