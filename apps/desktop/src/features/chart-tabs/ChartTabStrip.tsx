import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { useStore } from 'zustand';
import { useBridgeSessionStores } from '../bridge/BridgeSessionProvider';
import { useBridgeAccountSelector, useBridgeMarketSelector } from '../bridge/bridgeSelectors';
import { accountIdentityKey } from '../bridge/lastChartSelection/lastChartSelection';
import { useChartTabActions, useChartTabs } from '../open-charts/chartTabs';
import { useActiveChart } from '../open-charts/OpenChartsProvider';
import { useSymbolSearchControls } from '../symbol-search/SymbolSearchProvider';
import { ChartTab, type ChartTabControls } from './ChartTab';
import { CloseTabDialog } from './CloseTabDialog';
import { readTabGeometry } from './tabBarGeometry';
import { asksBeforeTabClose } from './tabCloseConfirmation';
import { tabLabel } from './tabLabel';
import { landingIndexAt, moveTabId } from './tabOrder';
import { useTabDrag } from './useTabDrag';

/** One entry of the tab list: what its label and the question before closing it are drawn from. */
type ChartTabEntry = ReturnType<typeof useChartTabs>[number];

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
  readonly shownTabId: string;
  readonly className: string;
  readonly windowControls?: ReactNode;
}

export function ChartTabStrip({ shownTabId, className, windowControls }: ChartTabStripProps) {
  const tabs = useChartTabs();
  const tabActions = useChartTabActions();
  const activeChart = useActiveChart();
  const stores = useBridgeSessionStores();
  const liveSymbol = useBridgeMarketSelector((market) => market.snapshot.symbol);
  const pendingSymbol = useStore(stores.market, (state) => state.historyWaitSymbol);
  const accountKey = useBridgeAccountSelector((account) =>
    accountIdentityKey(account?.accountLogin, account?.brokerServer),
  );
  const activeSymbol = liveSymbol || pendingSymbol || activeChart.session.selection.load(accountKey)?.symbol;
  const { openSearch } = useSymbolSearchControls();
  const [renamingTabId, setRenamingTabId] = useState<string | undefined>(undefined);
  const [closingTabId, setClosingTabId] = useState<string | undefined>(undefined);
  const listRef = useRef<HTMLDivElement | null>(null);
  const tabElements = useRef(new Map<string, HTMLDivElement>());
  const focusAfterMove = useRef<string | undefined>(undefined);

  const readGeometry = useCallback(() => readTabGeometry(listRef.current), []);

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

  /** `gapIndex` counts the dragged tab's own box among the gaps of the bar. */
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

  /** The browser wheels a full bar sideways only, so the usual vertical wheel also moves the tabs. */
  useEffect(() => {
    const list = listRef.current;
    if (list === null) {
      return undefined;
    }
    const scrollOnWheel = (event: WheelEvent): void => {
      const atStart = list.scrollLeft <= 0 && event.deltaY < 0;
      const atEnd = list.scrollLeft + list.clientWidth >= list.scrollWidth && event.deltaY > 0;
      if (event.deltaY === 0 || atStart || atEnd) {
        return;
      }
      event.preventDefault();
      list.scrollLeft += event.deltaY;
    };
    list.addEventListener('wheel', scrollOnWheel, { passive: false });
    return () => list.removeEventListener('wheel', scrollOnWheel);
  }, []);

  useEffect(() => {
    const moved = focusAfterMove.current;
    if (moved !== undefined) {
      focusAfterMove.current = undefined;
      tabElements.current.get(moved)?.focus();
    }
    tabElements.current.get(shownTabId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tabs, shownTabId]);

  const focusTabOf = (groupId: string): void => {
    tabElements.current.get(groupId)?.focus();
  };

  const actOnTabKey = (groupId: string, index: number, event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const step = arrowStepOf(event.key);
    if (step !== 0) {
      event.preventDefault();
      if (event.altKey && event.shiftKey) {
        moveTabTo(groupId, index + step);
        return;
      }
      const nextTab = tabs[index + step];
      if (nextTab !== undefined) {
        focusTabOf(nextTab.groupId);
      }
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

  /** The name a tab reads as, in the list and in the question before it closes. */
  const labelOf = (tab: ChartTabEntry): string =>
    tabLabel(tab, tab.groupId === shownTabId ? activeSymbol : undefined, accountKey);

  const controlsOf = (groupId: string, index: number): ChartTabControls => ({
    show: () => {
      if (drag.consumeDraggedClick()) {
        return;
      }
      tabActions.showTab(groupId);
    },
    close: () => {
      if (asksBeforeTabClose()) {
        setClosingTabId(groupId);
        return;
      }
      tabActions.closeTab(groupId);
    },
    startRename: () => setRenamingTabId(groupId),
    saveName: (text) => {
      // The field takes only a name that fits.
      setRenamingTabId(undefined);
      tabActions.renameTab(groupId, text);
    },
    cancelRename: () => setRenamingTabId(undefined),
    focusTab: () => focusTabOf(groupId),
    pressTab: (event) => drag.beginDrag(groupId, event),
    pressKey: (event) => actOnTabKey(groupId, index, event),
  });

  const tabElementRef =
    (groupId: string) =>
    (element: HTMLDivElement | null): void => {
      if (element === null) {
        tabElements.current.delete(groupId);
        return;
      }
      tabElements.current.set(groupId, element);
    };

  // A tab that left the list meanwhile takes its question with it.
  const closingTab = tabs.find((tab) => tab.groupId === closingTabId);

  return (
    <div className={className} data-tauri-drag-region="">
      <div ref={listRef} className="chart-tab-list" role="tablist" aria-label="Chart tabs">
        {tabs.map((tab, index) => (
          <ChartTab
            key={tab.groupId}
            label={labelOf(tab)}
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
      <div className="chart-tab-drag-spacer" data-tauri-drag-region="" />
      {windowControls}
      {closingTab === undefined ? null : (
        <CloseTabDialog
          key={closingTab.groupId}
          label={labelOf(closingTab)}
          onConfirm={() => {
            // The tab leaves the list, so the dialog unmounts without its dismissal ever running.
            tabActions.closeTab(closingTab.groupId);
            setClosingTabId(undefined);
          }}
          onDismiss={() => setClosingTabId(undefined)}
        />
      )}
    </div>
  );
}
