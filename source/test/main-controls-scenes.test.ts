import { expect, test } from 'vite-plus/test';

import { mainSceneCatalog } from '../app/main-controls';
import { fieldScenePresets } from '../model/field-scenes';

// field-scenes.test.ts owns the list of field scenes; this checks only that the catalog appends them whole, in order,
// with their groups, so a new scene needs no edit here.
test('main Scene options append every field scene with its catalog group', () => {
  const entry = ({ id, name, group }: { id: string; name: string; group: string }) => ({ id, name, group });
  expect(mainSceneCatalog.slice(-fieldScenePresets.length).map(entry)).toEqual(fieldScenePresets.map(entry));
  expect(mainSceneCatalog.some((scene) => scene.id === 'droplets')).toBe(true);
});

test('every catalog scene has a try-this line', () => {
  for (const scene of mainSceneCatalog) {
    expect(scene.tryThis, scene.id).toBeTruthy();
  }
});
