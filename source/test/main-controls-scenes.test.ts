import { expect, test } from 'vite-plus/test';

import { mainSceneCatalog } from '../app/main-controls';

test('main Scene options append native Flow, orbital, Wi-Fi and wave-pattern scenes with their catalog groups', () => {
  expect(mainSceneCatalog.slice(-9)).toEqual([
    { id: 'field-vortex', name: 'Vortex flow', group: 'Flow fields' },
    { id: 'orbital-superposition', name: 'Moving orbital superposition', group: 'Complex fields' },
    { id: 'wifi-router', name: 'Router in open space', group: 'Wi-Fi' },
    { id: 'wifi-dead-spots', name: 'Two routers and dead spots', group: 'Wi-Fi' },
    { id: 'wave-pulses', name: 'Pulse, burst and chirp', group: 'Wave patterns' },
    { id: 'wave-two-slits', name: 'Two slits', group: 'Wave patterns' },
    { id: 'wave-grating', name: 'Grating', group: 'Wave patterns' },
    { id: 'wave-beam-steering', name: 'Beam steering', group: 'Wave patterns' },
    { id: 'wave-chladni', name: 'Chladni mode', group: 'Wave patterns' },
  ]);
  expect(mainSceneCatalog.some((scene) => scene.id === 'droplets')).toBe(true);
});
