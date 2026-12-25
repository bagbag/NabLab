import { expect, test } from 'vite-plus/test';

import { mainSceneCatalog } from '../app/main-controls';
import { badSceneIds, mainSceneId, sceneVersionGroups, sceneVersions } from '../model/scene-catalog';

// Main scenes are listed with their variants, so a repeat also means a main that is a variant or Bad.
test('Bad and version lists name existing scenes, each once', () => {
  const known = new Set(mainSceneCatalog.map(({ id }) => id));
  const listed = [...badSceneIds, ...sceneVersionGroups.flatMap((group) => Object.keys(group))];
  expect(listed.filter((id) => !known.has(id))).toEqual([]);
  expect(listed.filter((id, index) => listed.indexOf(id) !== index)).toEqual([]);
});

test('the first version is the main scene and a lone scene has no versions', () => {
  expect(mainSceneId('dipole')).toBe('charge-dance');
  expect(sceneVersions('dipole')[0].value).toBe('charge-dance');
  expect(sceneVersions('ring')).toEqual([]);
});
