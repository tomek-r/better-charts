import { expect, test } from '@playwright/test';
import {
  FAVORITE_DRAWING_TOOLS_KEY,
  createFavoriteDrawingToolsStore,
  loadFavoriteDrawingTools,
} from '../src/features/tools/favorites/favoriteDrawingTools';
import { createInlineTextEditStore } from '../src/features/tools/drawingToolbar/inlineTextEditStore';
import { memoryStorage } from './helpers/memoryStorage';

/**
 * The stores a mounted workspace creates for its drawing tools, checked on their own: two instances share
 * neither the starred tools nor the open text edit, and each one persists its own list. Pure Node, no browser.
 */

test('two favorite stores keep their own starred tools and persist each list alone', () => {
  const firstStorage = memoryStorage();
  const secondStorage = memoryStorage();
  const first = createFavoriteDrawingToolsStore(firstStorage);
  const second = createFavoriteDrawingToolsStore(secondStorage);
  let secondNotifications = 0;
  const unsubscribe = second.subscribe(() => {
    secondNotifications += 1;
  });

  first.getState().toggleFavorite('trendline');
  first.getState().toggleFavorite('ray');

  unsubscribe();
  expect(first.getState().favorites).toEqual(['trendline', 'ray']);
  expect(second.getState().favorites).toEqual([]);
  expect(secondNotifications).toBe(0);
  expect(JSON.parse(firstStorage.getItem(FAVORITE_DRAWING_TOOLS_KEY) ?? 'null')).toEqual(['trendline', 'ray']);
  expect(secondStorage.getItem(FAVORITE_DRAWING_TOOLS_KEY)).toBeNull();
});

test('a store starts from its own storage and saves each starring and unstarring', () => {
  const storage = memoryStorage({ [FAVORITE_DRAWING_TOOLS_KEY]: JSON.stringify(['trendline']) });
  const store = createFavoriteDrawingToolsStore(storage);

  expect(store.getState().favorites).toEqual(['trendline']);
  store.getState().toggleFavorite('ray');
  expect(loadFavoriteDrawingTools(storage)).toEqual(['trendline', 'ray']);

  store.getState().toggleFavorite('trendline');
  expect(store.getState().favorites).toEqual(['ray']);
  expect(loadFavoriteDrawingTools(storage)).toEqual(['ray']);
  // A workspace created later starts from what the last one saved, not from a module-level list.
  expect(createFavoriteDrawingToolsStore(storage).getState().favorites).toEqual(['ray']);
});

test('each inline text edit store holds one request alone, which it opens and closes by its own commands', () => {
  const request = { toolId: 'trendline', drawingId: 'drawing-1', x: 40, y: 25, currentText: 'note' };
  const store = createInlineTextEditStore();
  const other = createInlineTextEditStore();

  expect(store.getState().request).toBeNull();
  store.getState().open(request);
  expect(store.getState().request).toEqual(request);
  expect(other.getState().request).toBeNull();

  store.getState().close();
  expect(store.getState().request).toBeNull();
  expect(other.getState().request).toBeNull();
});
