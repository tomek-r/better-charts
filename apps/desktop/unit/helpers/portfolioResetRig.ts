import { renderHook } from '@testing-library/react';
import type { SetStateAction } from 'react';
import { createSharedBridgeStores } from '../../src/features/bridge/bridgeSessionStores';
import { usePortfolioAccountResetEffect } from '../../src/features/portfolio/usePortfolioAccountResetEffect';
import type { AccountSnapshot, PortfolioSnapshot } from '../../src/shared/bridge/types';

/** The shared portfolio store's setter, as the reset effect receives it. */
export type SetPortfolio = (action: SetStateAction<PortfolioSnapshot | undefined>) => void;

/** The mounted reset effect and the shared portfolio store it clears; a case seeds the store and rerenders the effect. */
export interface PortfolioResetRig {
  /** The store's own setter, which the effect receives unless a case rerenders with another. */
  readonly setter: SetPortfolio;
  /** The portfolio the shared bridge store holds now. */
  portfolio(): PortfolioSnapshot | undefined;
  /** Puts a portfolio into the store without rerendering, as the bridge publishing one would. */
  seed(portfolio: PortfolioSnapshot | undefined): void;
  /** Rerenders the effect for another account; the store's setter stays unless another one is passed. */
  rerender(account: AccountSnapshot | undefined, setPortfolio?: SetPortfolio): void;
  unmount(): void;
}

/** A setter that forwards to `setter`: a rerender given it is a different function that behaves the same. */
export function relayOf(setter: SetPortfolio): SetPortfolio {
  return (action) => {
    setter(action);
  };
}

/** Mounts the reset effect over a fresh shared store; a portfolio given here is in the store before the first run. */
export function mountPortfolioResetRig(
  account: AccountSnapshot | undefined,
  initialPortfolio?: PortfolioSnapshot,
): PortfolioResetRig {
  const stores = createSharedBridgeStores();
  const setter: SetPortfolio = stores.portfolio.setters.setPortfolio;
  if (initialPortfolio !== undefined) {
    setter(initialPortfolio);
  }
  const hook = renderHook(
    (props: { account: AccountSnapshot | undefined; setPortfolio: SetPortfolio }) =>
      usePortfolioAccountResetEffect(props),
    { initialProps: { account, setPortfolio: setter } },
  );
  return {
    setter,
    portfolio: () => stores.portfolio.getState().portfolio,
    seed: (portfolio) => setter(portfolio),
    rerender: (nextAccount, nextSetter = setter) => {
      hook.rerender({ account: nextAccount, setPortfolio: nextSetter });
    },
    unmount: () => hook.unmount(),
  };
}
