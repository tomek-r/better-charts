// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { HiddenCanvasMemory } from '../src/features/chart/engine/surface/hiddenCanvasMemory';

type Size = readonly [width: number, height: number];

function resizeCanvas(canvas: HTMLCanvasElement, [width, height]: Size): void {
  canvas.width = width;
  canvas.height = height;
}

function createCanvas(size: Size): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  resizeCanvas(canvas, size);
  return canvas;
}

function createHost(...sizes: Size[]): HTMLDivElement {
  const host = document.createElement('div');
  host.append(...sizes.map((size) => createCanvas(size)));
  document.body.replaceChildren(host);
  return host;
}

function releasedHost(...sizes: Size[]): { host: HTMLDivElement; memory: HiddenCanvasMemory } {
  const host = createHost(...sizes);
  const memory = new HiddenCanvasMemory(host);
  memory.release();
  return { host, memory };
}

function sizesIn(host: HTMLElement): Size[] {
  return Array.from(host.querySelectorAll('canvas'), (canvas): Size => [canvas.width, canvas.height]);
}

function firstCanvas(host: HTMLElement): HTMLCanvasElement {
  const canvas = host.querySelector('canvas');
  if (canvas === null) {
    throw new Error('the host holds no canvas');
  }
  return canvas;
}

function flushMutationObservers(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(() => resolve(), 0);
  });
}

test('release empties every canvas of the host', () => {
  const { host } = releasedHost([300, 150], [120, 80]);

  expect(sizesIn(host)).toEqual([
    [0, 0],
    [0, 0],
  ]);
});

test('restore gives each canvas its size back and returns true', () => {
  const { host, memory } = releasedHost([300, 150], [120, 80]);

  expect(memory.restore()).toBe(true);
  expect(sizesIn(host)).toEqual([
    [300, 150],
    [120, 80],
  ]);
});

test('restore without a release returns false and changes nothing', () => {
  const host = createHost([300, 150]);
  const memory = new HiddenCanvasMemory(host);

  expect(memory.restore()).toBe(false);
  expect(sizesIn(host)).toEqual([[300, 150]]);
});

test('a canvas resized while released is emptied again and restore gives it the new size', async () => {
  const { host, memory } = releasedHost([300, 150]);

  resizeCanvas(firstCanvas(host), [640, 480]);
  await vi.waitFor(() => {
    expect(sizesIn(host)).toEqual([[0, 0]]);
  });

  expect(memory.restore()).toBe(true);
  expect(sizesIn(host)).toEqual([[640, 480]]);
});

test('a canvas added while released is emptied and restored', async () => {
  const { host, memory } = releasedHost([300, 150]);

  host.append(createCanvas([200, 100]));
  await vi.waitFor(() => {
    expect(sizesIn(host)).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  expect(memory.restore()).toBe(true);
  expect(sizesIn(host)).toEqual([
    [300, 150],
    [200, 100],
  ]);
});

test('a canvas given a size in the same task just before restore keeps it', () => {
  const { host, memory } = releasedHost([300, 150]);

  resizeCanvas(firstCanvas(host), [400, 200]);

  expect(memory.restore()).toBe(true);
  expect(sizesIn(host)).toEqual([[400, 200]]);
});

test('a second release and restore round works', () => {
  const { host, memory } = releasedHost([300, 150]);
  expect(memory.restore()).toBe(true);

  memory.release();
  expect(sizesIn(host)).toEqual([[0, 0]]);

  expect(memory.restore()).toBe(true);
  expect(sizesIn(host)).toEqual([[300, 150]]);
});

test('after destroy a canvas that gets a size keeps it', async () => {
  const { host, memory } = releasedHost([300, 150]);
  memory.destroy();

  resizeCanvas(firstCanvas(host), [640, 480]);
  await flushMutationObservers();

  expect(sizesIn(host)).toEqual([[640, 480]]);
});
