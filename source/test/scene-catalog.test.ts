import { expect, test } from 'vite-plus/test';

import { mainSceneCatalog } from '../app/main-controls';
import {
  badSceneIds,
  featuredSceneIds,
  isBadScene,
  mainSceneId,
  sceneVersionGroups,
  sceneVersions,
} from '../model/scene-catalog';

// Main scenes are listed with their variants, so a repeat also means a main that is a variant or Bad.
test('Bad and version lists name existing scenes, each once', () => {
  const known = new Set(mainSceneCatalog.map(({ id }) => id));
  const listed = [...badSceneIds, ...sceneVersionGroups.flatMap((group) => Object.keys(group))];
  expect(listed.filter((id) => !known.has(id))).toEqual([]);
  expect(listed.filter((id, index) => listed.indexOf(id) !== index)).toEqual([]);
});

test('featured scenes exist, have a card of their own and are not Bad', () => {
  const known = new Set(mainSceneCatalog.map(({ id }) => id));
  expect(featuredSceneIds.filter((id) => !known.has(id) || mainSceneId(id) !== id || isBadScene(id))).toEqual(
    [],
  );
  expect(new Set(featuredSceneIds).size).toBe(featuredSceneIds.length);
});

test('the first version is the main scene and a lone scene has no versions', () => {
  expect(mainSceneId('dipole')).toBe('charge-dance');
  expect(sceneVersions('dipole')[0].value).toBe('charge-dance');
  expect(sceneVersions('ring')).toEqual([]);
});

test('every scene has a picture and every picture a scene', () => {
  const pictures = Object.keys(import.meta.glob('../public/previews/*.webp'));
  expect(pictures.map((path) => path.slice('../public/previews/'.length, -'.webp'.length)).sort()).toEqual(
    mainSceneCatalog.map(({ id }) => id).sort(),
  );
});
