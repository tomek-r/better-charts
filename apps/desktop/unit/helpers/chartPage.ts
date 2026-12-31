import type { MarketDataPort } from '../../src/features/bridge/marketDataPort';
import type { ChartOverlayState } from '../../src/features/chart/engine/surface/buildChartPlugins';
import { ChartController } from '../../src/features/chart/engine/surface/chartController';
import type { ChartControllerOptions } from '../../src/features/chart/engine/surface/chartControllerOptions';
import type { ChartTool, ChartToolDefinition } from '../../src/features/chart/engine/tools/toolContract';
import type { Candle } from '../../src/shared/bridge/types';
import { MS_PER_MINUTE, MS_PER_SECOND } from '../../src/shared/time/units';
import { fakePane, newPaneCalls, type PaneCalls } from '../../e2e/helpers/fakePane';

/** The simulated chart page one unit test paints the real library on. */
export interface ChartPage {
  /** The chart host the page attached to the document. */
  readonly host: HTMLDivElement;
  /** The draw calls recorded on one of the chart's canvases. */
  callsOf(canvas: HTMLCanvasElement): PaneCalls;
  /** Runs every animation frame queued so far, including the frames those frames queue. */
  paint(): Promise<void>;
  /** Resizes the simulated layout and fires every ResizeObserver the page installed. */
  resize(width: number, height: number): void;
  /** Dispatches the matching pointer and mouse events at host coordinates on the topmost chart canvas. */
  pointer(type: string, x: number, y: number, init?: PointerEventInit): void;
  /** Puts every replaced global back, destroys the mounted controllers and removes the host. */
  restore(): void;
}

/** What a test may change on each bar `bars` builds: one object, a per-bar list or a per-index change. */
export type CandleChanges =
  | Partial<Candle>
  | readonly (Partial<Candle> | undefined)[]
  | ((index: number, candle: Candle) => Partial<Candle> | undefined);

/** The ChartController options a test may override; every other option starts on a fixture value. */
export type MountChartControllerOptions = Partial<ChartControllerOptions>;

interface SavedProperty {
  readonly owner: object;
  readonly key: string;
  readonly descriptor: PropertyDescriptor | undefined;
}

interface PaneEntry {
  readonly calls: PaneCalls;
  readonly context: CanvasRenderingContext2D;
}

interface Frame {
  readonly id: number;
  readonly callback: FrameRequestCallback;
}

const DEFAULT_PAGE_WIDTH = 800;
const DEFAULT_PAGE_HEIGHT = 400;
const FIRST_BAR_SECOND = 1_700_000_000;
const MAX_PAINT_ROUNDS = 100;
const IDLE_TOOL_ID = 'pointer';
const LAYOUT_PROPERTIES = ['offsetWidth', 'offsetHeight', 'clientWidth', 'clientHeight'] as const;

const pageCleanups = new WeakMap<ChartPage, Array<() => void>>();

function defineSaved(saved: SavedProperty[], owner: object, key: string, descriptor: PropertyDescriptor): void {
  saved.push({ owner, key, descriptor: Object.getOwnPropertyDescriptor(owner, key) });
  Object.defineProperty(owner, key, { configurable: true, ...descriptor });
}

function restoreProperties(saved: SavedProperty[]): void {
  for (const property of saved.splice(0).reverse()) {
    if (property.descriptor === undefined) {
      Reflect.deleteProperty(property.owner, property.key);
      continue;
    }
    Object.defineProperty(property.owner, property.key, property.descriptor);
  }
}

function layoutRect(width: number, height: number): DOMRect {
  const box = { x: 0, y: 0, width, height, top: 0, right: width, bottom: height, left: 0 };
  return { ...box, toJSON: () => box };
}

function resizeObserverEntry(target: Element, width: number, height: number): ResizeObserverEntry {
  const size = { inlineSize: width, blockSize: height };
  return {
    target,
    contentRect: layoutRect(width, height),
    borderBoxSize: [size],
    contentBoxSize: [size],
    devicePixelContentBoxSize: [size],
  };
}

function matchMediaList(query: string) {
  return {
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => true,
  };
}

function paneContext(canvas: HTMLCanvasElement, calls: PaneCalls): CanvasRenderingContext2D {
  const context = fakePane(calls);
  Object.assign(context, {
    canvas,
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
  });
  return context;
}

function eventTypesOf(type: string): readonly string[] {
  if (type === 'click') {
    return ['click'];
  }
  if (type.startsWith('pointer')) {
    return [type, `mouse${type.slice('pointer'.length)}`];
  }
  if (type.startsWith('mouse')) {
    return [`pointer${type.slice('mouse'.length)}`, type];
  }
  return [`pointer${type}`, `mouse${type}`];
}

function eventOf(type: string, init: PointerEventInit): Event {
  if (type.startsWith('pointer') && typeof window.PointerEvent === 'function') {
    return new window.PointerEvent(type, init);
  }
  const event = new MouseEvent(type, init);
  if (type.startsWith('pointer')) {
    Object.assign(event, {
      pointerId: init.pointerId ?? 1,
      pointerType: init.pointerType ?? 'mouse',
      isPrimary: init.isPrimary ?? true,
      pressure: init.pressure ?? 0.5,
      width: init.width ?? 1,
      height: init.height ?? 1,
      tiltX: init.tiltX ?? 0,
      tiltY: init.tiltY ?? 0,
      twist: init.twist ?? 0,
    });
  }
  return event;
}

function pressChangeOf(type: string): 'down' | 'up' | undefined {
  const eventType = eventTypesOf(type)[0] ?? type;
  if (eventType.endsWith('down')) {
    return 'down';
  }
  if (eventType.endsWith('up') || eventType.endsWith('cancel')) {
    return 'up';
  }
  return undefined;
}

function zIndexOf(canvas: HTMLCanvasElement): number {
  const zIndex = Number.parseInt(canvas.style.zIndex, 10);
  return Number.isFinite(zIndex) ? zIndex : 0;
}

function dimensionOf(styleSize: string, attribute: number): number {
  const styleValue = Number.parseFloat(styleSize);
  return Number.isFinite(styleValue) && styleValue > 0 ? styleValue : attribute;
}

function areaOf(canvas: HTMLCanvasElement): number {
  return dimensionOf(canvas.style.width, canvas.width) * dimensionOf(canvas.style.height, canvas.height);
}

function topmostCanvas(host: HTMLElement): HTMLCanvasElement {
  const canvases = [...host.querySelectorAll('canvas')];
  const first = canvases[0];
  if (first === undefined) {
    throw new Error('The chart has no canvas to dispatch pointer events on');
  }
  // The pane's top overlay canvas carries the higher z-index and, without one, the larger buffer than an axis.
  let top = first;
  let topZ = zIndexOf(first);
  let topArea = areaOf(first);
  for (const canvas of canvases.slice(1)) {
    const z = zIndexOf(canvas);
    const area = areaOf(canvas);
    if (z > topZ || (z === topZ && area >= topArea)) {
      top = canvas;
      topZ = z;
      topArea = area;
    }
  }
  return top;
}

function changeAt(changes: CandleChanges | undefined, index: number, candle: Candle): Partial<Candle> {
  if (changes === undefined) {
    return {};
  }
  if (typeof changes === 'function') {
    return changes(index, candle) ?? {};
  }
  if ('length' in changes) {
    return changes[index] ?? {};
  }
  return changes;
}

/** Rising one-minute candles from 1_700_000_000 s, with optional per-bar changes merged in. */
export function bars(count: number, changes?: CandleChanges): Candle[] {
  const candles: Candle[] = [];
  for (let index = 0; index < count; index += 1) {
    const open = 100 + index;
    const close = open + 1;
    const candle: Candle = {
      timeMs: FIRST_BAR_SECOND * MS_PER_SECOND + index * MS_PER_MINUTE,
      open: String(open),
      high: String(close + 1),
      low: String(open - 1),
      close: String(close),
      tickVolume: 100,
      spread: 0,
      realVolume: 100,
    };
    candles.push({ ...candle, ...changeAt(changes, index, candle) });
  }
  return candles;
}

class IdleChartTool implements ChartTool {}

function idleToolDefinition(id: string): ChartToolDefinition {
  return { id, placesDrawings: false, toolClass: IdleChartTool };
}

function idleMarketDataPort(): MarketDataPort {
  const stop = (): void => undefined;
  return {
    requestTickProfile: stop,
    cancelTickProfile: stop,
    releaseLiveTickProfile: stop,
    onTickProfile: () => stop,
    onTickProfileLive: () => stop,
    onTickProfileCancelled: () => stop,
    onTickProfileError: () => stop,
  };
}

/** The overlay state of a chart with no draft, no position and no quote yet. */
export function emptyOverlayState(): ChartOverlayState {
  return {
    positions: { positions: [], orders: [], digits: 2, drag: null, hit: {} },
    staged: { order: null, digits: 2, hit: {} },
    priceLines: { digits: 2, hit: {} },
  };
}

function controllerOptions(options: MountChartControllerOptions): ChartControllerOptions {
  const toolDefinitions = options.toolDefinitions?.length
    ? options.toolDefinitions
    : [idleToolDefinition(options.defaultToolId ?? IDLE_TOOL_ID)];
  const defaultToolId = options.defaultToolId ?? toolDefinitions[0]?.id ?? IDLE_TOOL_ID;
  return {
    ...options,
    currentMarket: options.currentMarket ?? { symbol: () => undefined, quote: () => undefined },
    marketDataPort: options.marketDataPort ?? idleMarketDataPort(),
    notifyError: options.notifyError ?? (() => undefined),
    toolDefinitions,
    indicatorDefinitions: options.indicatorDefinitions ?? [],
    indicatorLegendWords:
      options.indicatorLegendWords ?? ((definitionId: string) => ({ shortTitle: definitionId, inputs: '' })),
    defaultToolId,
  };
}

/** Installs the simulated page: canvas contexts, matchMedia, layout, ResizeObserver and animation frames. */
export function installChartPage(): ChartPage {
  const saved: SavedProperty[] = [];
  const cleanups: Array<() => void> = [];
  const panes = new Map<HTMLCanvasElement, PaneEntry>();
  const observers = new Set<PageResizeObserver>();
  let pageWidth = DEFAULT_PAGE_WIDTH;
  let pageHeight = DEFAULT_PAGE_HEIGHT;
  let frames: Frame[] = [];
  let nextFrameId = 1;
  let pointerPressed = false;

  const requestFrame = (callback: FrameRequestCallback): number => {
    const id = nextFrameId;
    nextFrameId += 1;
    frames.push({ id, callback });
    return id;
  };
  const cancelFrame = (id: number): void => {
    frames = frames.filter((frame) => frame.id !== id);
  };
  const contextFor = (canvas: HTMLCanvasElement): CanvasRenderingContext2D => {
    const existing = panes.get(canvas);
    if (existing !== undefined) {
      return existing.context;
    }
    const calls = newPaneCalls();
    const context = paneContext(canvas, calls);
    panes.set(canvas, { calls, context });
    return context;
  };

  class PageResizeObserver implements ResizeObserver {
    private readonly targets = new Set<Element>();

    constructor(private readonly callback: ResizeObserverCallback) {
      observers.add(this);
    }

    observe(target: Element): void {
      this.targets.add(target);
    }

    unobserve(target: Element): void {
      this.targets.delete(target);
    }

    disconnect(): void {
      this.targets.clear();
    }

    notify(): void {
      if (this.targets.size === 0) {
        return;
      }
      const entries = [...this.targets].map((target) => resizeObserverEntry(target, pageWidth, pageHeight));
      this.callback(entries, this);
    }
  }

  const host = document.createElement('div');
  document.body.append(host);

  for (const globalObject of [globalThis, window]) {
    defineSaved(saved, globalObject, 'matchMedia', { value: matchMediaList, writable: true });
    defineSaved(saved, globalObject, 'ResizeObserver', { value: PageResizeObserver, writable: true });
    defineSaved(saved, globalObject, 'requestAnimationFrame', { value: requestFrame, writable: true });
    defineSaved(saved, globalObject, 'cancelAnimationFrame', { value: cancelFrame, writable: true });
  }
  for (const property of LAYOUT_PROPERTIES) {
    const vertical = property === 'offsetHeight' || property === 'clientHeight';
    defineSaved(saved, HTMLElement.prototype, property, {
      get: () => (vertical ? pageHeight : pageWidth),
    });
  }
  defineSaved(saved, HTMLElement.prototype, 'getBoundingClientRect', {
    value: () => layoutRect(pageWidth, pageHeight),
  });
  defineSaved(saved, HTMLCanvasElement.prototype, 'getContext', {
    value: function (this: HTMLCanvasElement, contextId: string): CanvasRenderingContext2D | null {
      if (contextId !== '2d') {
        return null;
      }
      return contextFor(this);
    },
  });

  const resize = (width: number, height: number): void => {
    pageWidth = width;
    pageHeight = height;
    for (const observer of [...observers]) {
      observer.notify();
    }
  };

  const paint = async (): Promise<void> => {
    for (let round = 0; round < MAX_PAINT_ROUNDS; round += 1) {
      await Promise.resolve();
      if (frames.length === 0) {
        return;
      }
      const queued = frames;
      frames = [];
      const timestamp = performance.now();
      for (const frame of queued) {
        frame.callback(timestamp);
      }
    }
    throw new Error(`The chart still queued frames after ${MAX_PAINT_ROUNDS} paint rounds`);
  };

  const pointer = (type: string, x: number, y: number, init: PointerEventInit = {}): void => {
    const canvas = topmostCanvas(host);
    const bounds = host.getBoundingClientRect();
    const pressChange = pressChangeOf(type);
    if (pressChange === 'down') {
      pointerPressed = true;
    } else if (pressChange === 'up') {
      pointerPressed = false;
    }
    const eventInit: PointerEventInit = {
      ...init,
      pointerId: init.pointerId ?? 1,
      pointerType: init.pointerType ?? 'mouse',
      isPrimary: init.isPrimary ?? true,
      clientX: bounds.left + x,
      clientY: bounds.top + y,
      screenX: bounds.left + x,
      screenY: bounds.top + y,
      buttons: init.buttons ?? (pointerPressed ? 1 : 0),
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    for (const eventType of eventTypesOf(type)) {
      canvas.dispatchEvent(eventOf(eventType, eventInit));
    }
  };

  const callsOf = (canvas: HTMLCanvasElement): PaneCalls => {
    contextFor(canvas);
    const entry = panes.get(canvas);
    if (entry === undefined) {
      throw new Error('The canvas has no simulated pane');
    }
    return entry.calls;
  };

  const page: ChartPage = {
    host,
    callsOf,
    paint,
    resize,
    pointer,
    restore(): void {
      try {
        for (const cleanup of cleanups.splice(0).reverse()) {
          cleanup();
        }
      } finally {
        host.remove();
        frames = [];
        panes.clear();
        observers.clear();
        restoreProperties(saved);
      }
    },
  };
  pageCleanups.set(page, cleanups);
  return page;
}

/** Mounts a real ChartController on the page's host; restore() destroys it with the page. */
export function mountChartController(page: ChartPage, options: MountChartControllerOptions = {}): ChartController {
  const cleanups = pageCleanups.get(page);
  if (cleanups === undefined) {
    throw new Error('mountChartController needs a page from installChartPage');
  }
  const controller = new ChartController(page.host, emptyOverlayState(), controllerOptions(options));
  cleanups.push(() => controller.destroy());
  return controller;
}
