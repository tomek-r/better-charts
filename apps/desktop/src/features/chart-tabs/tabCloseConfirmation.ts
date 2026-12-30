import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

import { readStoredJson, writeStoredJson } from '../../shared/storedValue';

const TAB_CLOSE_CONFIRMATION_STORAGE_KEY = 'better-charts.confirmTabClose.v1';

type TabCloseConfirmationState = {
  readonly asks: boolean;
};

/** Fail-safe: only an explicit stored `false` turns the question off, so an unreadable value keeps asking. */
function readAsksBeforeTabClose(): boolean {
  return readStoredJson(TAB_CLOSE_CONFIRMATION_STORAGE_KEY) !== false;
}

const tabCloseConfirmationStore = createStore<TabCloseConfirmationState>(() => ({
  asks: readAsksBeforeTabClose(),
}));

export function asksBeforeTabClose(): boolean {
  return tabCloseConfirmationStore.getState().asks;
}

export function setAsksBeforeTabClose(asks: boolean): void {
  writeStoredJson(TAB_CLOSE_CONFIRMATION_STORAGE_KEY, asks);
  tabCloseConfirmationStore.setState({ asks });
}

export function useAsksBeforeTabClose(): boolean {
  return useStore(tabCloseConfirmationStore, (state) => state.asks);
}
