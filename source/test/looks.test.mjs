import assert from 'node:assert/strict';

import { test } from 'vite-plus/test';

import {
  colorScaleOf,
  copyLook,
  createLook,
  layerOf,
  legendScales,
  lookPresets,
  on,
  paletteDefaultBounds,
  patchLook,
  ribbonLook,
  passLook,
} from '../looks.ts';
import { sceneLookReference } from '../model/field-scenes.ts';
import { createScene } from '../scenes.ts';

test('looks configure appearance without changing scene sources or threshold policy', () => {
  const scene = createScene('dipole'),
    before = JSON.stringify(scene),
    reference = sceneLookReference('dipole');
  for (const recipe of lookPresets) {
    const look = createLook(recipe.id, reference);
    assert.deepEqual(
      Object.keys(look).filter((key) => !['layers', 'scales', 'effects', 'frame'].includes(key)),
      [],
    );
    assert.equal(JSON.stringify(scene), before);
    patchLook(look, { layers: { analysis: { grid: true } } });
    assert.equal(layerOf(scene.look, 'analysis')?.grid, undefined);
  }
  assert.equal(colorScaleOf(createLook('color-field', reference)).palette, 'berlin');
  assert.equal(layerOf(createLook('color-field', reference), 'contours'), undefined);
});
test('recommended appearance and optional fixed bounds are independent copies', () => {
  const reference = sceneLookReference('ring');
  const fixed = patchLook(reference.look, {
    scale: { colorRange: 'fixed', fixedBounds: { min: -1, max: 1 } },
  });
  const look = createLook('recommended', { ...reference, look: fixed });
  look.scales[0].fixedBounds.min = -2;
  assert.equal(fixed.scales[0].fixedBounds.min, -1);
  assert.equal(layerOf(look, 'field')?.cyclicWeight, undefined);
});
test('one visible scale keeps the other written binding available when the layer separates', () => {
  const subject = { object: 'flow', output: 'velocity' };
  const relative = { from: 'view', derive: [{ op: 'magnitude' }] };
  const pinned = { ...subject, derive: [{ op: 'magnitude' }] };
  const distinct = { ...subject, derive: [{ op: 'divergence' }] };
  const mapped = patchLook(createLook('color-field'), {
    layers: { field: { quantity: relative }, contours: { quantity: pinned, levels: {} } },
    scale: { quantity: pinned, palette: 'magma' },
  });
  const shared = patchLook(mapped, { scale: { quantity: relative, palette: 'berlin' } });
  assert.deepEqual(
    legendScales(shared, subject).map(({ scale }) => scale.palette),
    ['berlin'],
  );
  const fieldMoves = patchLook(shared, { layers: { field: { quantity: distinct } } });
  assert.deepEqual(
    legendScales(fieldMoves, subject).map(({ scale }) => scale.palette),
    ['viridis', 'magma'],
  );
});
test('only the recommended Look requires a scene reference; unreferenced Looks use unsigned defaults', () => {
  assert.throws(() => createLook('recommended'), /requires a scene reference/);
  for (const preset of lookPresets.filter((item) => item.id !== 'recommended')) {
    assert.doesNotThrow(() => createLook(preset.id));
  }
  assert.equal(colorScaleOf(createLook('color-field')).palette, 'viridis');
  assert.equal(colorScaleOf(createLook('color-field', sceneLookReference('dipole'))).palette, 'berlin');
});
test('cyclic looks distinguish phase/direction from magnitude encodings', () => {
  const wave = sceneLookReference('waves');
  assert.equal(layerOf(createLook('wave-phase', wave), 'field').cyclicWeight, 'none');
  assert.equal(layerOf(createLook('phase-amplitude', wave), 'field').cyclicWeight, undefined);
  assert.equal(layerOf(createLook('slope-magnitude', wave), 'field').draw, 'cyclic');
  assert.deepEqual(paletteDefaultBounds('berlin'), { min: -1, max: 1 });
  assert.deepEqual(paletteDefaultBounds('viridis'), { min: 0, max: 1 });
  assert.throws(() => createLook('missing', wave), /Unknown look/);
});
test('absent ribbon settings keep today: true speed and no swirl on flows, even speed and atan(0.8) on slopes', () => {
  const look = (subject) => passLook(createLook('art-flow'), subject).look,
    flow = ribbonLook(look({ object: 'flow', output: 'velocity' }), { object: 'flow', output: 'velocity' }),
    slope = ribbonLook(look({ object: 'leaf', output: 'value' }), { object: 'leaf', output: 'value' });
  assert.deepEqual(
    [flow.follow, flow.swirl, slope.follow, slope.swirl],
    ['true', 0, 'even', (Math.atan(0.8) * 180) / Math.PI],
  );
  assert.deepEqual([slope.count, slope.tail, slope.opacity, slope.glow], [1400, 40, 0.6, 0]);
  // A scene that sets them keeps them through the recommended copy.
  const reference = sceneLookReference('dipole');
  const set = {
    ...reference,
    look: patchLook(reference.look, { layers: { ribbons: { swirl: 90, coloring: 'speed' } } }),
  };
  const recommended = createLook('recommended', set);
  const subject = { object: 'leaf', output: 'value' };
  assert.equal(ribbonLook(passLook(recommended, subject).look, subject).swirl, 90);
  assert.equal(layerOf(recommended, 'ribbons').coloring, 'speed');
});
test('fall keeps its strength and the scene time on a slope, and a Flow, with no slope, follows truly', () => {
  const look = patchLook(createLook('art-flow'), { layers: { ribbons: { follow: 'fall', speed: 2 } } }),
    pass = (subject) => passLook(look, subject).look,
    slopeRef = { object: 'leaf', output: 'value' },
    flowRef = { object: 'flow', output: 'velocity' },
    slope = ribbonLook(pass(slopeRef), slopeRef),
    flow = ribbonLook(pass(flowRef), flowRef);
  assert.deepEqual([slope.follow, slope.strength, slope.speed], ['fall', 1, 1]);
  assert.deepEqual([flow.follow, flow.speed], ['true', 2]);
});
test('plain looks set no ribbon swirl; selected Art Looks use their chosen motion', () => {
  for (const preset of lookPresets.filter((item) => item.id !== 'recommended')) {
    const expected =
      preset.id === 'art-field-lines'
        ? 0
        : preset.id === 'art-contour-flow'
          ? 90
          : preset.group === 'Art'
            ? undefined
            : 0;
    assert.equal(layerOf(createLook(preset.id), 'ribbons')?.swirl, expected, preset.id);
  }
});
test('Art looks add bloom, and only Coverage heat adds brightness among the plain looks', () => {
  const art = lookPresets.filter((item) => item.group === 'Art');
  assert.ok(art.length >= 3);
  for (const preset of art) {
    assert.equal(on(createLook(preset.id).effects?.bloom), true, preset.id);
  }
  for (const preset of lookPresets.filter((item) => item.group !== 'Art' && item.id !== 'recommended')) {
    const look = createLook(preset.id);
    assert.deepEqual(
      look.effects,
      preset.id === 'coverage-heat' ? { brightness: { value: 1.3 } } : undefined,
      preset.id,
    );
    assert.equal(on(layerOf(look, 'ribbons')), false, preset.id);
    assert.equal(on(layerOf(look, 'field')?.relief), false, preset.id);
  }
});
test('Fade unresolved travels with the Look: absent means on, and off survives a copy', () => {
  const look = createLook('color-field');
  assert.equal('fadeUnresolved' in layerOf(look, 'field'), false);
  const off = patchLook(look, { layers: { field: { fadeUnresolved: false } } });
  assert.equal(layerOf(copyLook(off), 'field').fadeUnresolved, false);
  assert.equal(layerOf(copyLook(look), 'field').fadeUnresolved, undefined);
});
