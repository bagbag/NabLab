import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { createLook, lookPresets, paletteDefaultBounds } from '../looks.ts';
import { createScene } from '../scenes.ts';

test('looks configure appearance without changing scene sources or threshold policy', () => {
  const scene = createScene('dipole'),
    before = JSON.stringify(scene);
  for (const recipe of lookPresets) {
    const look = createLook(recipe.id, scene);
    assert.ok(!('sources' in look));
    assert.ok(!('threshold' in look));
    assert.ok(!('motion' in look));
    assert.equal(JSON.stringify(scene), before);
    look.overlays.grid = true;
    assert.equal(scene.overlays.grid, false);
  }
  assert.equal(createLook('color-field', scene).palette, 'berlin');
  assert.equal(createLook('color-field', scene).overlays.contour, false);
});
test('recommended appearance and optional fixed bounds are independent copies', () => {
  const scene = createScene('ring');
  scene.colorRange = 'fixed';
  scene.fixedColorBounds = { min: -1, max: 1 };
  const look = createLook('recommended', scene);
  look.fixedColorBounds.min = -2;
  assert.equal(scene.fixedColorBounds.min, -1);
  assert.equal(look.cyclicIntensity, 'magnitude');
});
test('only the recommended Look requires a scene reference; unreferenced Looks use unsigned defaults', () => {
  assert.throws(() => createLook('recommended'), /requires a scene reference/);
  for (const preset of lookPresets.filter((item) => item.id !== 'recommended')) {
    assert.doesNotThrow(() => createLook(preset.id));
  }
  assert.equal(createLook('color-field').palette, 'viridis');
  assert.equal(createLook('color-field', createScene('dipole')).palette, 'berlin');
});
test('cyclic looks distinguish phase/direction from magnitude encodings', () => {
  const wave = createScene('waves');
  assert.equal(createLook('wave-phase', wave).cyclicIntensity, 'validity');
  assert.equal(createLook('phase-amplitude', wave).cyclicIntensity, 'magnitude');
  assert.equal(createLook('slope-magnitude', wave).shading, 'direction');
  assert.deepEqual(paletteDefaultBounds('berlin'), { min: -1, max: 1 });
  assert.deepEqual(paletteDefaultBounds('viridis'), { min: 0, max: 1 });
  assert.throws(() => createLook('missing', wave), /Unknown look/);
});
test('Art looks add effects, and every other look stays plain', () => {
  const art = lookPresets.filter((item) => item.group === 'Art');
  assert.ok(art.length >= 3);
  const effects = ['relief', 'bloom', 'particles', 'bloomLine', 'brightness'];
  for (const preset of art) {
    assert.equal(createLook(preset.id).bloom, true, preset.id);
  }
  for (const preset of lookPresets.filter((item) => item.group !== 'Art' && item.id !== 'recommended')) {
    const look = createLook(preset.id);
    for (const key of effects) {
      assert.equal(look[key], undefined, `${preset.id} ${key}`);
    }
  }
});
