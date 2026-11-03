import { expect, test } from 'vite-plus/test';

import { mainSceneCatalog } from '../app/main-controls';

test('main Scene options append native Flow and orbital scenes with their catalog groups', () => {
  expect(mainSceneCatalog.slice(-2)).toEqual([
    { id: 'field-vortex', name: 'Vortex with tracers', group: 'Flow fields' },
    { id: 'orbital-superposition', name: 'Moving orbital superposition', group: 'Complex fields' },
  ]);
  expect(mainSceneCatalog.some((scene) => scene.id === 'droplets')).toBe(true);
});
