// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import {
  createBridgeSessionStores,
  createSharedBridgeStores,
  type BridgeSessionStores,
} from '../src/features/bridge/bridgeSessionStores';
import {
  createOrderTicketStores,
  type OrderTicketDraftStore,
  type OrderTicketStores,
} from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketSizingActions } from '../src/features/order-ticket/sizing/useOrderTicketSizingActions';
import type { RiskUnitsMode, UnitsMode } from '../src/features/order-ticket/sizing/unitsMode';
import type { BrokerSymbol, RiskSide } from '../src/shared/bridge/types';
import { brokerSymbolOf } from './helpers/tradingData';

type EnableRiskStopLoss = (side: RiskSide, entry: number, overwrite?: boolean) => string | undefined;
type RiskAmountWriter = (input: string) => void;
type UnitsModeApplier = (mode: UnitsMode) => void;

const SIZING_CALLBACKS = ['applyUnitsMode', 'setRiskAmountFromInput'] as const;

/** A five-digit symbol whose minimum volume fills the Units field after a mode reset. */
const VOLUME_INSTRUMENT: BrokerSymbol = brokerSymbolOf({
  volumeMin: '0.10',
  volumeMax: '100.00',
  tickValueProfit: undefined,
  tickValueLoss: undefined,
  tickValueCurrency: undefined,
});

/** The draft a new ticket starts from; a mode reset returns every field this hook owns to it. */
const DEFAULT_DRAFT: OrderTicketDraftStore = createOrderTicketStores().draft.getState();

/** Every sizing field differs from a new ticket, so a reset is visible in each of them. */
const DIRTY_DRAFT: Partial<OrderTicketDraftStore> = {
  unitsMode: 'equity',
  orderVolume: '0.50',
  volumeManual: true,
  riskAmount: '100.00',
  slOn: true,
  tpOn: true,
  stopLoss: '1.08000',
  takeProfit: '1.09000',
};

/** A market buy staged on the chart in money mode, ready to size its risk amount. */
const STAGED_RISK_DRAFT: Partial<OrderTicketDraftStore> = {
  stagedOnChart: true,
  riskSide: 'buy',
  orderKind: 'market',
  entry: '1.08500',
  limitPrice: '1.07100',
  unitsMode: 'money',
  riskAmount: '5.00',
};

type RiskStopLossCall = readonly [side: RiskSide, entry: number];
const BUY_ENTRY: RiskStopLossCall = ['buy', 1.085];
const SELL_LIMIT_ENTRY: RiskStopLossCall = ['sell', 1.071];

/** A full draft with the new-ticket defaults overridden by the fields a case names. */
function draftState(fields: Partial<OrderTicketDraftStore>): OrderTicketDraftStore {
  return Object.assign({ ...DEFAULT_DRAFT }, fields);
}

interface RiskInputCase {
  readonly name: string;
  /** Draft fields overriding the staged money ticket the case starts from. */
  readonly draft: Partial<OrderTicketDraftStore>;
  readonly input: string;
  /** The risk amount the draft holds after the input is written. */
  readonly riskAmount: string;
  /** The exact stop-loss calls the input earns. */
  readonly stopLossCalls: readonly RiskStopLossCall[];
}

const RISK_INPUT_CASES: readonly RiskInputCase[] = [
  {
    name: 'a money amount stays unclamped and enables the stop loss',
    draft: {},
    input: '150',
    riskAmount: '150',
    stopLossCalls: [BUY_ENTRY],
  },
  {
    name: 'an equity percentage above 100 clamps to 100 and enables the stop loss',
    draft: { unitsMode: 'equity' },
    input: '150',
    riskAmount: '100',
    stopLossCalls: [BUY_ENTRY],
  },
  {
    name: 'a negative equity percentage clamps to zero and enables no stop loss',
    draft: { unitsMode: 'equity' },
    input: '-5',
    riskAmount: '0',
    stopLossCalls: [],
  },
  {
    name: 'the highest equity percentage stays as typed and enables the stop loss',
    draft: { unitsMode: 'equity' },
    input: '100',
    riskAmount: '100',
    stopLossCalls: [BUY_ENTRY],
  },
  {
    name: 'an unreadable equity percentage clears the amount and enables no stop loss',
    draft: { unitsMode: 'equity' },
    input: 'not-a-number',
    riskAmount: '',
    stopLossCalls: [],
  },
  {
    name: 'a units quantity stays unclamped and enables no stop loss',
    draft: { unitsMode: 'units' },
    input: '150',
    riskAmount: '150',
    stopLossCalls: [],
  },
  {
    name: 'a money amount off the chart enables no stop loss',
    draft: { stagedOnChart: false },
    input: '150',
    riskAmount: '150',
    stopLossCalls: [],
  },
  {
    name: 'a zero risk amount enables no stop loss',
    draft: {},
    input: '0',
    riskAmount: '0',
    stopLossCalls: [],
  },
  {
    name: 'a staged stop-limit sell sizes from its limit price',
    draft: { orderKind: 'stop_limit', riskSide: 'sell' },
    input: '200',
    riskAmount: '200',
    stopLossCalls: [SELL_LIMIT_ENTRY],
  },
];

interface UnitsModeCase {
  readonly name: string;
  /** The draft the ticket holds before the mode is applied. */
  readonly draft: Partial<OrderTicketDraftStore>;
  /** The market symbol loaded before the mode is applied. */
  readonly instrument?: BrokerSymbol;
  /** The automatic risk mode held before the mode is applied. */
  readonly autoMode: RiskUnitsMode;
  /** The mode the user picks. */
  readonly mode: UnitsMode;
  /** The draft the ticket holds after the mode is applied. */
  readonly expectedDraft: OrderTicketDraftStore;
  /** The automatic risk mode held after the mode is applied. */
  readonly expectedAutoMode: RiskUnitsMode;
}

const UNITS_MODE_CASES: readonly UnitsModeCase[] = [
  {
    name: 'resets the ticket fields when the mode changes',
    draft: DIRTY_DRAFT,
    instrument: VOLUME_INSTRUMENT,
    autoMode: 'equity',
    mode: 'money',
    expectedDraft: draftState({ orderVolume: '0.1', unitsMode: 'money' }),
    expectedAutoMode: 'money',
  },
  {
    name: 'resets the volume to the fallback without symbol metadata',
    draft: DIRTY_DRAFT,
    autoMode: 'equity',
    mode: 'money',
    expectedDraft: draftState({ unitsMode: 'money' }),
    expectedAutoMode: 'money',
  },
  {
    name: 'leaves the draft alone when the mode does not change',
    draft: DIRTY_DRAFT,
    instrument: VOLUME_INSTRUMENT,
    autoMode: 'money',
    mode: 'equity',
    expectedDraft: draftState(DIRTY_DRAFT),
    expectedAutoMode: 'equity',
  },
  {
    name: 'resets the ticket but leaves the automatic mode alone when units are picked',
    draft: DIRTY_DRAFT,
    instrument: VOLUME_INSTRUMENT,
    autoMode: 'equity',
    mode: 'units',
    expectedDraft: draftState({ orderVolume: '0.1', unitsMode: 'units' }),
    expectedAutoMode: 'equity',
  },
];

interface SizingSetup {
  readonly stores?: OrderTicketStores;
  readonly bridgeStores?: BridgeSessionStores;
  readonly enableRiskStopLoss?: EnableRiskStopLoss;
}

interface HookArguments {
  readonly stores: OrderTicketStores;
  readonly bridgeStores: BridgeSessionStores;
  readonly enableRiskStopLoss: EnableRiskStopLoss;
}

interface SizingRig {
  readonly stores: OrderTicketStores;
  /** The sizing callbacks of the render that committed last. */
  readonly sizing: () => ReturnType<typeof useOrderTicketSizingActions>;
  /** Re-renders the hook with the setup a case names, keeping the rest of the previous setup. */
  readonly rerender: (next: SizingSetup) => void;
}

interface DependencyProbe<Callback> {
  readonly setup: SizingSetup;
  /** Calls the rebuilt callback and asserts what the swapped dependency made it do. */
  readonly verify: (rebuilt: Callback) => void;
}

interface DependencyCase<Callback> {
  readonly name: string;
  /** Builds the setup that swaps only the named dependency, and the check on the rebuilt callback. */
  readonly prepare: (base: HookArguments) => DependencyProbe<Callback>;
}

/** Bridge stores whose market holds the instrument a case names. */
function bridgeStoresWith(instrument: BrokerSymbol | undefined): BridgeSessionStores {
  const stores = createBridgeSessionStores(createSharedBridgeStores());
  stores.market.setState({ instrument });
  return stores;
}

/** Mounts the hook on real ticket and bridge stores, with the stop-loss callback a case passes. */
function renderSizing(setup: SizingSetup = {}): SizingRig {
  const initial: Required<SizingSetup> = {
    stores: setup.stores ?? createOrderTicketStores(),
    bridgeStores: setup.bridgeStores ?? bridgeStoresWith(VOLUME_INSTRUMENT),
    enableRiskStopLoss: setup.enableRiskStopLoss ?? (() => undefined),
  };
  let current = initial;
  const hook = renderHook(
    (props: Required<SizingSetup>) =>
      useOrderTicketSizingActions(props.stores, props.bridgeStores, props.enableRiskStopLoss),
    { initialProps: initial },
  );
  return {
    stores: initial.stores,
    sizing: () => hook.result.current,
    rerender: (next) => {
      current = {
        stores: next.stores ?? current.stores,
        bridgeStores: next.bridgeStores ?? current.bridgeStores,
        enableRiskStopLoss: next.enableRiskStopLoss ?? current.enableRiskStopLoss,
      };
      hook.rerender(current);
    },
  };
}

/** Fresh hook arguments with the draft state a dependency case starts from. */
function freshBase(draft: Partial<OrderTicketDraftStore>): HookArguments {
  const stores = createOrderTicketStores();
  stores.draft.setState(draft);
  return {
    stores,
    bridgeStores: bridgeStoresWith(VOLUME_INSTRUMENT),
    enableRiskStopLoss: vi.fn<EnableRiskStopLoss>(() => undefined),
  };
}

/** A dependency probe whose stores write their draft through fresh setters; `verify` gets the rebuilt callback and those stores. */
function draftSettersProbe<Callback>(
  stores: OrderTicketStores,
  verify: (rebuilt: Callback, other: OrderTicketStores) => void,
): DependencyProbe<Callback> {
  const other = createOrderTicketStores();
  const nextStores: OrderTicketStores = { ...stores, setters: { ...stores.setters, draft: other.setters.draft } };
  return { setup: { stores: nextStores }, verify: (rebuilt) => verify(rebuilt, other) };
}

const RISK_DEPENDENCY_CASES: readonly DependencyCase<RiskAmountWriter>[] = [
  {
    name: 'the draft store',
    prepare: ({ stores }) => {
      const other = createOrderTicketStores();
      other.draft.setState({ ...STAGED_RISK_DRAFT, unitsMode: 'equity' });
      const nextStores: OrderTicketStores = { ...stores, draft: other.draft };
      return {
        setup: { stores: nextStores },
        verify: (rebuilt) => {
          rebuilt('150');
          expect(stores.draft.getState().riskAmount).toBe('100');
        },
      };
    },
  },
  {
    name: 'the draft setters',
    prepare: ({ stores }) =>
      draftSettersProbe<RiskAmountWriter>(stores, (rebuilt, other) => {
        rebuilt('10');
        expect(other.draft.getState().riskAmount).toBe('10');
        expect(stores.draft.getState().riskAmount).toBe('5.00');
      }),
  },
  {
    name: 'the stop-loss callback',
    prepare: () => {
      const next = vi.fn<EnableRiskStopLoss>(() => undefined);
      return {
        setup: { enableRiskStopLoss: next },
        verify: (rebuilt) => {
          rebuilt('10');
          expect(next.mock.calls).toStrictEqual([['buy', 1.085]]);
        },
      };
    },
  },
];

const UNITS_DEPENDENCY_CASES: readonly DependencyCase<UnitsModeApplier>[] = [
  {
    name: 'the draft store',
    prepare: ({ stores }) => {
      const other = createOrderTicketStores();
      other.draft.setState({ unitsMode: 'money' });
      const nextStores: OrderTicketStores = { ...stores, draft: other.draft };
      return {
        setup: { stores: nextStores },
        verify: (rebuilt) => {
          rebuilt('money');
          expect(stores.draft.getState()).toStrictEqual(draftState({ ...DIRTY_DRAFT, unitsMode: 'money' }));
        },
      };
    },
  },
  {
    name: 'the bridge stores',
    prepare: ({ stores }) => ({
      setup: { bridgeStores: bridgeStoresWith(undefined) },
      verify: (rebuilt) => {
        rebuilt('money');
        expect(stores.draft.getState()).toStrictEqual(draftState({ unitsMode: 'money' }));
      },
    }),
  },
  {
    name: 'the draft setters',
    prepare: ({ stores }) =>
      draftSettersProbe<UnitsModeApplier>(stores, (rebuilt, other) => {
        rebuilt('money');
        expect(other.draft.getState()).toStrictEqual(draftState({ orderVolume: '0.1', unitsMode: 'money' }));
        expect(stores.draft.getState()).toStrictEqual(draftState(DIRTY_DRAFT));
      }),
  },
  {
    name: 'the automatic mode ref',
    prepare: ({ stores }) => {
      const baseRef = stores.coordination.unitsAutoMode;
      const other = createOrderTicketStores();
      const nextRef = other.coordination.unitsAutoMode;
      const nextStores: OrderTicketStores = {
        ...stores,
        coordination: { ...stores.coordination, unitsAutoMode: nextRef },
      };
      return {
        setup: { stores: nextStores },
        verify: (rebuilt) => {
          rebuilt('equity');
          expect(nextRef.current).toBe('equity');
          expect(baseRef.current).toBe('money');
        },
      };
    },
  },
];

/** Registers one test per dependency of a callback, each re-rendering with that dependency changed. */
function dependencyTests<Callback>(
  callbackName: string,
  draft: Partial<OrderTicketDraftStore>,
  read: (sizing: ReturnType<typeof useOrderTicketSizingActions>) => Callback,
  cases: readonly DependencyCase<Callback>[],
): void {
  for (const dependency of cases) {
    test(`${callbackName} is rebuilt when ${dependency.name} changes`, () => {
      const base = freshBase(draft);
      const rig = renderSizing(base);
      const first = read(rig.sizing());
      const changed = dependency.prepare(base);

      rig.rerender(changed.setup);
      const rebuilt = read(rig.sizing());

      expect(rebuilt).not.toBe(first);
      changed.verify(rebuilt);
    });
  }
}

afterEach(cleanup);

test('the sizing hook hands back the risk amount writer and the units mode applier', () => {
  const { sizing } = renderSizing();

  expect(Object.keys(sizing()).sort()).toEqual([...SIZING_CALLBACKS]);
  for (const name of SIZING_CALLBACKS) {
    expect(typeof sizing()[name], name).toBe('function');
  }
});

for (const riskCase of RISK_INPUT_CASES) {
  test(`setRiskAmountFromInput: ${riskCase.name}`, () => {
    const enable = vi.fn<EnableRiskStopLoss>(() => undefined);
    const rig = renderSizing({ enableRiskStopLoss: enable });
    rig.stores.draft.setState({ ...STAGED_RISK_DRAFT, ...riskCase.draft });

    rig.sizing().setRiskAmountFromInput(riskCase.input);

    expect(rig.stores.draft.getState().riskAmount).toBe(riskCase.riskAmount);
    expect(enable.mock.calls).toStrictEqual(riskCase.stopLossCalls);
  });
}

for (const modeCase of UNITS_MODE_CASES) {
  test(`applyUnitsMode: ${modeCase.name}`, () => {
    const rig = renderSizing({ bridgeStores: bridgeStoresWith(modeCase.instrument) });
    rig.stores.draft.setState(modeCase.draft);
    rig.stores.coordination.unitsAutoMode.current = modeCase.autoMode;

    rig.sizing().applyUnitsMode(modeCase.mode);

    expect(rig.stores.draft.getState()).toStrictEqual(modeCase.expectedDraft);
    expect(rig.stores.coordination.unitsAutoMode.current).toBe(modeCase.expectedAutoMode);
  });
}

dependencyTests(
  'setRiskAmountFromInput',
  STAGED_RISK_DRAFT,
  (sizing) => sizing.setRiskAmountFromInput,
  RISK_DEPENDENCY_CASES,
);

dependencyTests('applyUnitsMode', DIRTY_DRAFT, (sizing) => sizing.applyUnitsMode, UNITS_DEPENDENCY_CASES);
