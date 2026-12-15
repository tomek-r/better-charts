import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

import { readStoredJson, writeStoredJson } from '../../shared/storedValue';

const ONE_CLICK_TRADING_STORAGE_KEY = 'better-charts.oneClickTrading.v1';

type OneClickTradingState = {
  readonly enabled: boolean;
};

/** Fail-closed: only an explicit stored `true` turns one-click trading on. */
function readStoredOneClickTrading(): boolean {
  return readStoredJson(ONE_CLICK_TRADING_STORAGE_KEY) === true;
}

const oneClickTradingStore = createStore<OneClickTradingState>(() => ({
  enabled: readStoredOneClickTrading(),
}));

export function getOneClickTrading(): boolean {
  return oneClickTradingStore.getState().enabled;
}

export function setOneClickTrading(enabled: boolean): void {
  writeStoredJson(ONE_CLICK_TRADING_STORAGE_KEY, enabled);
  oneClickTradingStore.setState({ enabled });
}

export function useOneClickTrading(): boolean {
  return useStore(oneClickTradingStore, (state) => state.enabled);
}
