import { createContext, type Context } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand/vanilla';
import { useRequiredContext } from '../../shared/context/useRequiredContext';

/** The two things a settings module hands on to reach its store: the provider's context, and the hook. */
export interface SettingsContext<TState> {
  /** The context the provider of the mounted workspace injects that workspace's store into. */
  readonly context: Context<StoreApi<TState> | null>;
  /** The settings of this workspace: the same for every caller, whether it reads or changes them. */
  readonly useSettings: () => TState;
}

/**
 * Builds the context and the hook one settings store is reached through, so every settings module of the app
 * keeps its own store behind the same pair. `missingStoreMessage` is what the hook throws outside a provider.
 */
export function settingsContext<TState>(missingStoreMessage: string): SettingsContext<TState> {
  const context = createContext<StoreApi<TState> | null>(null);
  const useSettings = (): TState => useStore(useRequiredContext(context, missingStoreMessage));
  return { context, useSettings };
}
