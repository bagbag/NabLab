import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import { copyLook, createLook, lookPresets, paletteDefaultBounds, ribbonLook } from '../looks.ts';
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
test('absent ribbon settings keep today: true speed and no swirl on flows, even speed and atan(0.8) on slopes', () => {
  const look = createLook('art-flow'),
    flow = ribbonLook(look, { object: 'flow', kind: 'vector', output: 'velocity' }),
    slope = ribbonLook(look, { object: 'leaf', kind: 'scalar', output: 'value' });
  assert.deepEqual(
    [flow.follow, flow.swirl, slope.follow, slope.swirl],
    ['true', 0, 'even', (Math.atan(0.8) * 180) / Math.PI],
  );
  assert.deepEqual([slope.count, slope.tail, slope.opacity, slope.glow], [1400, 40, 0.6, 0]);
  // A preset or scene that sets them keeps them through the recommended copy.
  const scene = createScene('dipole');
  scene.ribbonSwirl = 90;
  scene.ribbonColoring = 'speed';
  const recommended = createLook('recommended', scene);
  assert.equal(ribbonLook(recommended, { object: 'leaf', kind: 'scalar', output: 'value' }).swirl, 90);
  assert.equal(recommended.ribbonColoring, 'speed');
});
test('fall keeps its strength and the scene time on a slope, and a Flow, with no slope, follows truly', () => {
  const look = { ...createLook('art-flow'), ribbonFollow: 'fall', ribbonSpeed: 2 },
    slope = ribbonLook(look, { object: 'leaf', kind: 'scalar', output: 'value' }),
    flow = ribbonLook(look, { object: 'flow', kind: 'vector', output: 'velocity' });
  assert.deepEqual([slope.follow, slope.strength, slope.speed], ['fall', 1, 1]);
  assert.deepEqual([flow.follow, flow.speed], ['true', 2]);
});
test('plain looks set no ribbon swirl, so ribbons follow the field; Art looks keep the default turn', () => {
  for (const preset of lookPresets.filter((item) => item.id !== 'recommended')) {
    assert.equal(createLook(preset.id).ribbonSwirl, preset.group === 'Art' ? undefined : 0, preset.id);
  }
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
test('Fade unresolved travels with the Look: old Looks leave it out, which means on, and off survives a copy', () => {
  const look = createLook('color-field');
  assert.equal('fadeUnresolved' in look, false);
  assert.equal(copyLook({ ...look, fadeUnresolved: false }).fadeUnresolved, false);
  assert.equal(copyLook(look).fadeUnresolved, undefined);
});
