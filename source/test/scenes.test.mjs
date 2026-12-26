import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

import { test } from 'vite-plus/test';

import { gradientQuantity, layerOf, passLook, patchLook } from '../looks.ts';
import { level, lines, ribbons, trails } from '../model/scene-play.ts';
import { readLegacySource } from './legacy-source.mjs';

const model = runInNewContext(
  stripTypeScriptTypes(
    readLegacySource(new URL('../field.ts', import.meta.url), 'utf8') +
      '\n' +
      readLegacySource(new URL('../composition.ts', import.meta.url), 'utf8') +
      '\n' +
      readLegacySource(new URL('../visuals.ts', import.meta.url), 'utf8') +
      '\n' +
      readLegacySource(new URL('../colors.ts', import.meta.url), 'utf8') +
      '\n' +
      readLegacySource(new URL('../palettes.ts', import.meta.url), 'utf8') +
      '\n' +
      readLegacySource(new URL('../scenes.ts', import.meta.url), 'utf8') +
      '\n({createScene,scenePresets,sourceFormulas,sampleLivingField,advanceSourceActors,fieldPalette,paletteIndex,defaultMotionSettings,orbitalPosition,advanceComposition,compositionLeaves,compositionSources,findCompositionNode,validateComposition})',
  ),
  // scenes.ts imports these, which the loader strips; the real ones stand in.
  { Function: undefined, eval: undefined, patchLook, gradientQuantity, level, lines, ribbons, trails },
);
const {
  createScene,
  scenePresets,
  sourceFormulas,
  sampleLivingField,
  advanceSourceActors,
  fieldPalette,
  paletteIndex,
  defaultMotionSettings,
  orbitalPosition,
  advanceComposition,
  compositionLeaves,
  compositionSources,
  findCompositionNode,
  validateComposition,
} = model;
const plain = (value) => JSON.parse(JSON.stringify(value));
// A scene's Look reaches the renderer as the flat settings of `passLook`; these tests pin what a scene shows there.
const subject = { object: 'field', output: 'value' };
const flat = (scene) => passLook(scene.look, subject).look;
// The Field's colour scale of that flat Look.
const scale = (scene) => flat(scene).fieldScale;
const curated = (scene) => {
  const look = flat(scene),
    { contour, grid, points, values, markers, orbitPaths } = look.overlays;
  return {
    shading: look.shading,
    palette: look.fieldScale.palette,
    colorRange: look.fieldScale.colorRange,
    levelCount: look.levelCount,
    arrowDensity: look.arrowDensity,
    colorBoost: look.fieldScale.boost,
    // The scene's setting; the flat Look turns it off where the heatmap paints the levels' own quantity.
    coloredLevels: layerOf(scene.look, 'contours')?.levels?.colored !== false,
    relief: look.relief,
    bloom: look.bloom,
    particles: look.particles,
    mixMode: look.mixMode,
    levels: look.levels,
    gradient: look.gradient,
    ...(look.ribbonFollow === undefined ? {} : { ribbonFollow: look.ribbonFollow }),
    ...(look.ribbonStart === undefined ? {} : { ribbonStart: look.ribbonStart }),
    ...(look.ribbonColoring === undefined ? {} : { ribbonColoring: look.ribbonColoring }),
    ...(look.ribbonCount === undefined ? {} : { ribbonCount: look.ribbonCount }),
    ...(look.ribbonOpacity === undefined ? {} : { ribbonOpacity: look.ribbonOpacity }),
    ...(look.ribbonStrength === undefined ? {} : { ribbonStrength: look.ribbonStrength }),
    overlays: { contour, grid, points, values, markers, orbitPaths },
  };
};
const ids = [
  'droplets',
  'kaleido-droplets',
  'nucleus',
  'cluster',
  'ring',
  'noise',
  'signed-noise',
  'terrain',
  'signed-terrain',
  'waves',
  'noisy-waves',
  'holes',
  'random',
  'vortex',
  'whirlpool',
  'walls',
  'nebula',
  'field-lines',
  'flow-garden',
  'dipole',
  'contour-lab',
  'moving-dipole',
  'quadrupole',
  'charge-dance',
  'standing-waves',
  'crossing-waves',
  'ripple-interference',
  'charge-merging',
  'falling-wells',
  'cyclotron',
  'exb-drift',
];
const movingCharges = ['moving-dipole', 'quadrupole', 'charge-dance'];
const waveScenes = ['standing-waves', 'crossing-waves', 'ripple-interference'];
const pairLawScenes = ['charge-merging', 'falling-wells', 'cyclotron', 'exb-drift'];

function signedRegions(field, high) {
  const n = field.length,
    seen = new Uint8Array(n * n);
  let count = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const start = y * n + x;
      if (seen[start] || field[y][x] >= 0 !== high) {
        continue;
      }
      count++;
      const queue = [start];
      seen[start] = 1;
      for (let i = 0; i < queue.length; i++) {
        const px = queue[i] % n,
          py = Math.floor(queue[i] / n);
        for (const [nx, ny] of [
          [px - 1, py],
          [px + 1, py],
          [px, py - 1],
          [px, py + 1],
        ]) {
          if (nx < 0 || nx >= n || ny < 0 || ny >= n || seen[ny * n + nx] || field[ny][nx] >= 0 !== high) {
            continue;
          }
          seen[ny * n + nx] = 1;
          queue.push(ny * n + nx);
        }
      }
    }
  }
  return count;
}

test('scene catalog covers its named presets with explicit baseline settings', () => {
  assert.deepEqual(plain(scenePresets.map((p) => p.id)), ids);
  for (const preset of scenePresets) {
    assert.ok(preset.name && preset.description);
    const scene = createScene(preset.id);
    assert.deepEqual(
      Object.keys(scene).toSorted(),
      [
        'root',
        'sources',
        'n',
        'method',
        'threshold',
        'autoThreshold',
        'autoRule',
        'autoFraction',
        'bounds',
        'motion',
        'motionSettings',
        'speed',
        'look',
        'running',
        'inspect',
        'ambiguity',
        'description',
      ].toSorted(),
    );
    assert.equal(scene.description, preset.description);
    assert.ok([17, 64, 128].includes(scene.n));
    assert.ok(['sum', 'mean', 'max', 'min', 'product', 'rss', 'subtract'].includes(scene.method));
    assert.ok(
      [
        'drift',
        'attract',
        'repel',
        'orbit',
        'cursor',
        'still',
        'vortex',
        'flow',
        'wander',
        'gravity',
        'coulomb',
      ].includes(scene.motion),
    );
    assert.deepEqual(
      Object.keys(scene.motionSettings)
        .filter((key) => key !== 'bz')
        .toSorted(),
      Object.keys(defaultMotionSettings).toSorted(),
    );
    const { collision, release, ...numeric } = scene.motionSettings;
    assert.ok(Object.values(numeric).every(Number.isFinite));
    assert.ok(['off', 'bounce', 'merge'].includes(collision));
    assert.ok(['stop', 'throw', 'slingshot'].includes(release));
    assert.ok(['solid', 'heatmap', 'mix', 'phase'].includes(flat(scene).shading));
    assert.ok(Number.isFinite(scene.speed) && scene.speed > 0 && scene.speed <= 3);
    assert.ok(Number.isFinite(scene.bounds.min) && Number.isFinite(scene.bounds.max));
    assert.ok(scene.bounds.min < scene.threshold && scene.threshold < scene.bounds.max);
    assert.equal(typeof scene.autoThreshold, 'boolean');
    assert.ok(['otsu', 'relative', 'zero'].includes(scene.autoRule));
    assert.ok(Number.isFinite(scene.autoFraction) && scene.autoFraction >= 0 && scene.autoFraction <= 1);
    assert.equal(typeof flat(scene).levels, 'boolean');
    assert.equal(typeof flat(scene).gradient, 'boolean');
    assert.equal(fieldPalette(scale(scene).palette).id, scale(scene).palette);
    assert.ok(['field', 'threshold', 'fixed'].includes(scale(scene).colorRange));
    assert.ok(
      Number.isInteger(flat(scene).arrowDensity) &&
        flat(scene).arrowDensity >= 1 &&
        flat(scene).arrowDensity <= 5,
    );
    assert.ok(scale(scene).boost >= 0 && scale(scene).boost <= 1);
    assert.equal(typeof flat(scene).coloredLevels, 'boolean');
    assert.ok(
      Number.isInteger(flat(scene).levelCount) && flat(scene).levelCount >= 2 && flat(scene).levelCount <= 16,
    );
    assert.ok(['weighted', 'additive'].includes(flat(scene).mixMode));
    assert.equal(typeof scene.running, 'boolean');
    assert.equal(typeof scene.inspect, 'boolean');
    assert.equal(scene.ambiguity, 'center');
    assert.deepEqual(
      Object.keys(flat(scene).overlays).toSorted(),
      [
        'contour',
        'grid',
        'points',
        'values',
        'markers',
        'orbitPaths',
        'criticalPoints',
        'phaseSingularities',
        'readout',
      ].toSorted(),
    );
    assert.ok(Object.values(flat(scene).overlays).every((value) => typeof value === 'boolean'));
    assert.ok(scene.sources.length > 0 && scene.sources.length <= 32);
    for (const [i, source] of scene.sources.entries()) {
      assert.equal(source.id, `source-${i + 1}`);
      assert.ok(source.name && /^#[0-9a-f]{6}$/i.test(source.color));
      const extent = preset.id === 'droplets' ? source.radius * Math.sqrt(0.12) : source.radius;
      assert.ok(Number.isFinite(source.x) && source.x >= extent && source.x <= 1 - extent);
      assert.ok(Number.isFinite(source.y) && source.y >= extent && source.y <= 1 - extent);
      assert.ok(Number.isFinite(source.radius) && source.radius > 0 && source.radius <= 0.5);
      assert.ok([source.vx, source.vy, source.strength, source.softness].every(Number.isFinite));
      const native = sourceFormulas.find((f) => f.id === source.shape);
      assert.ok(native, `${preset.id}: ${source.shape} is a native preset`);
      assert.equal(source.evaluate, native.evaluate);
    }
  }
});

test('every preset supplies its complete curated reset profile', () => {
  const common = {
    n: 64,
    method: 'sum',
    threshold: 0.5,
    autoThreshold: true,
    autoRule: 'otsu',
    autoFraction: 0.5,
    bounds: { min: 0, max: 3 },
    motion: 'drift',
    motionSettings: plain(defaultMotionSettings),
    speed: 1,
    shading: 'solid',
    palette: 'viridis',
    colorRange: 'threshold',
    levelCount: 8,
    arrowDensity: 3,
    colorBoost: 0,
    coloredLevels: true,
    relief: false,
    bloom: false,
    particles: false,
    mixMode: 'weighted',
    running: true,
    inspect: false,
    ambiguity: 'center',
    levels: false,
    gradient: false,
  };
  const defaults = {
    contour: true,
    grid: false,
    points: false,
    values: false,
    markers: true,
    orbitPaths: false,
  };
  const profiles = {
    droplets: {
      threshold: 0.25,
      autoThreshold: false,
      bounds: { min: -0.85, max: 1 },
      palette: 'blue-sand-rust',
      colorRange: 'field',
    },
    'kaleido-droplets': { autoThreshold: false },
    nucleus: {
      n: 64,
      method: 'max',
      threshold: 0.25,
      autoRule: 'relative',
      autoFraction: 0.25,
      bounds: { min: 0, max: 1 },
      motion: 'wander',
      shading: 'heatmap',
      palette: 'inferno',
      colorRange: 'field',
    },
    cluster: {
      threshold: 1.2,
      bounds: { min: 0, max: 4 },
      motion: 'attract',
      motionSettings: { ...plain(defaultMotionSettings), spacing: 1.5, activity: 0.45 },
      speed: 0.5,
      shading: 'heatmap',
      colorRange: 'field',
      levels: true,
      gradient: true,
    },
    ring: {
      bounds: { min: 0, max: 1.5 },
      autoRule: 'relative',
      motion: 'still',
      shading: 'heatmap',
      colorRange: 'field',
      levels: true,
      gradient: true,
      running: false,
    },
    noise: { bounds: { min: 0, max: 1 }, motion: 'still', shading: 'heatmap', colorRange: 'field' },
    terrain: {
      n: 128,
      bounds: { min: 0, max: 1 },
      motion: 'still',
      shading: 'heatmap',
      colorRange: 'field',
      levels: true,
      palette: 'batlow',
    },
    'signed-noise': {
      threshold: 0,
      autoRule: 'zero',
      bounds: { min: -0.5, max: 0.5 },
      motion: 'still',
      shading: 'heatmap',
      palette: 'berlin',
      colorRange: 'field',
    },
    'signed-terrain': {
      n: 128,
      threshold: -0.39,
      autoThreshold: false,
      autoRule: 'zero',
      bounds: { min: -0.8, max: -0.05 },
      motion: 'still',
      running: false,
      shading: 'heatmap',
      palette: 'batlow',
      colorRange: 'fixed',
      levels: true,
      levelCount: 11,
    },
    waves: {
      n: 128,
      threshold: 1,
      autoRule: 'relative',
      bounds: { min: 0, max: 2 },
      motion: 'still',
      shading: 'phase',
      gradient: false,
    },
    'noisy-waves': {
      n: 128,
      threshold: 0,
      autoRule: 'zero',
      bounds: { min: -1.5, max: 1.5 },
      motion: 'still',
      shading: 'heatmap',
      palette: 'berlin',
      colorRange: 'field',
      levels: true,
    },
    holes: {
      method: 'subtract',
      bounds: { min: -1, max: 2 },
      motion: 'still',
      shading: 'heatmap',
      palette: 'berlin',
      colorRange: 'field',
    },
    random: { bounds: { min: 0, max: 6 }, shading: 'mix' },
    vortex: { bounds: { min: 0, max: 2 }, motion: 'vortex', speed: 0.8, shading: 'mix' },
    whirlpool: {
      n: 128,
      threshold: 0,
      autoRule: 'zero',
      bounds: { min: -1, max: 1.2 },
      motion: 'still',
      shading: 'heatmap',
      palette: 'berlin',
      particles: true,
      colorRange: 'field',
      levels: true,
    },
    walls: {
      n: 128,
      threshold: 0,
      autoRule: 'zero',
      bounds: { min: -1, max: 1.2 },
      motion: 'still',
      shading: 'heatmap',
      palette: 'berlin',
      colorRange: 'field',
      levels: true,
    },
    'field-lines': {
      n: 128,
      threshold: 0,
      autoRule: 'zero',
      bounds: { min: -1, max: 1.2 },
      motion: 'still',
      shading: 'heatmap',
      palette: 'berlin',
      colorRange: 'field',
      levels: true,
    },
    nebula: {
      n: 128,
      threshold: 0,
      autoRule: 'zero',
      bounds: { min: -1, max: 1.2 },
      motion: 'still',
      shading: 'heatmap',
      palette: 'berlin',
      colorRange: 'field',
      levels: true,
    },
    'flow-garden': { n: 128, motion: 'flow', speed: 0.7, shading: 'mix' },
    dipole: {
      threshold: 0,
      autoRule: 'zero',
      bounds: { min: -1, max: 1 },
      motion: 'still',
      shading: 'heatmap',
      palette: 'berlin',
      colorRange: 'field',
      running: false,
      levels: true,
      gradient: true,
    },
    'contour-lab': {
      n: 17,
      autoThreshold: false,
      bounds: { min: 0, max: 2.6 },
      motion: 'still',
      shading: 'heatmap',
      colorRange: 'field',
      running: false,
      inspect: true,
    },
    'moving-dipole': {
      n: 128,
      threshold: 0,
      autoRule: 'zero',
      bounds: { min: -1, max: 1.2 },
      motion: 'orbit',
      shading: 'heatmap',
      palette: 'berlin',
      colorRange: 'field',
      levels: true,
      gradient: true,
      levelCount: 6,
    },
    quadrupole: {
      n: 128,
      threshold: 0,
      autoRule: 'zero',
      bounds: { min: -2, max: 2 },
      motion: 'flow',
      speed: 0.8,
      shading: 'heatmap',
      palette: 'berlin',
      colorRange: 'field',
      levels: true,
      gradient: true,
    },
    'charge-dance': {
      relief: true,
      bloom: true,
      particles: true,
      gradient: false,
      n: 128,
      threshold: 0,
      autoRule: 'zero',
      bounds: { min: -3, max: 3 },
      motion: 'orbit',
      speed: 0.85,
      shading: 'heatmap',
      palette: 'berlin',
      colorRange: 'field',
      levels: true,
      levelCount: 10,
    },
    'standing-waves': {
      n: 128,
      threshold: 1,
      autoRule: 'relative',
      bounds: { min: 0, max: 2 },
      motion: 'still',
      shading: 'heatmap',
      colorRange: 'field',
      levels: true,
    },
    'crossing-waves': {
      n: 128,
      threshold: 1,
      autoRule: 'relative',
      bounds: { min: 0, max: 2 },
      motion: 'still',
      shading: 'phase',
      colorRange: 'field',
      gradient: true,
    },
    'ripple-interference': {
      n: 128,
      threshold: 1.5,
      autoRule: 'relative',
      bounds: { min: 0, max: 3 },
      motion: 'still',
      shading: 'phase',
      colorRange: 'field',
    },
    'charge-merging': {
      n: 128,
      threshold: 0,
      autoRule: 'zero',
      bounds: { min: -1.5, max: 1.5 },
      motion: 'coulomb',
      motionSettings: {
        ...plain(defaultMotionSettings),
        collision: 'merge',
        forceStrength: 0.3,
        damping: 0,
      },
      speed: 0.5,
      shading: 'heatmap',
      palette: 'berlin',
      colorRange: 'field',
      levels: true,
      particles: true,
      ribbonStart: 'sources',
      ribbonColoring: 'sign',
    },
    cyclotron: {
      n: 128,
      threshold: 0,
      autoRule: 'zero',
      bounds: { min: -1.5, max: 1.5 },
      motion: 'coulomb',
      motionSettings: {
        ...plain(defaultMotionSettings),
        forceStrength: 0.7071067811865476,
        bz: 2.1213203435596424,
      },
      speed: 1,
      shading: 'heatmap',
      palette: 'berlin',
      colorRange: 'field',
      levels: true,
    },
    'exb-drift': {
      n: 128,
      threshold: 0,
      autoRule: 'zero',
      bounds: { min: -1.5, max: 1.5 },
      motion: 'coulomb',
      motionSettings: { ...plain(defaultMotionSettings), bz: 3 },
      speed: 1,
      shading: 'heatmap',
      palette: 'berlin',
      colorRange: 'field',
      levels: true,
    },
    'falling-wells': {
      n: 128,
      threshold: -0.5,
      autoThreshold: false,
      speed: 0.6,
      bounds: { min: -1.5, max: 0 },
      motion: 'gravity',
      motionSettings: {
        ...plain(defaultMotionSettings),
        collision: 'bounce',
        restitution: 0.99,
        damping: 0,
      },
      shading: 'heatmap',
      palette: 'inferno',
      levels: true,
      relief: true,
      particles: true,
      ribbonFollow: 'fall',
      ribbonCount: 200,
      ribbonOpacity: 0.45,
      ribbonStrength: 1,
    },
  };
  for (const id of ids) {
    const {
      sources: _sources,
      root: _root,
      description: _description,
      look: _look,
      ...rest
    } = createScene(id);
    const actual = { ...rest, ...curated(createScene(id)) };
    const overlays = {
      ...defaults,
      markers: true,
      orbitPaths: false,
    };
    if (id === 'contour-lab') {
      overlays.grid = overlays.points = overlays.values = true;
    }
    assert.deepEqual(plain(actual), { ...common, ...profiles[id], overlays }, id);
  }
});

test('automatic level defaults preserve curated rules and leave Contour Lab manual', () => {
  for (const id of ids) {
    const scene = createScene(id);
    const relative = ['nucleus', 'ring', 'waves', ...waveScenes].includes(id);
    assert.equal(
      scene.autoThreshold,
      !['contour-lab', 'droplets', 'falling-wells', 'kaleido-droplets', 'signed-terrain'].includes(id),
      id,
    );
    assert.equal(
      scene.autoRule,
      relative
        ? 'relative'
        : id === 'dipole' ||
            movingCharges.includes(id) ||
            [
              'signed-noise',
              'signed-terrain',
              'noisy-waves',
              'whirlpool',
              'walls',
              'nebula',
              'field-lines',
              'charge-merging',
              'cyclotron',
              'exb-drift',
            ].includes(id)
          ? 'zero'
          : 'otsu',
      id,
    );
    assert.equal(scene.autoFraction, id === 'nucleus' ? 0.25 : 0.5, id);
  }
  for (const [id, threshold] of [
    ['nucleus', 0.25],
    ['ring', 0.5],
    ['waves', 1],
    ['dipole', 0],
    ['contour-lab', 0.5],
  ]) {
    assert.equal(createScene(id).threshold, threshold, id);
  }
});

test('motion knobs reset completely and never alias another scene or the field defaults', () => {
  const baseline = plain(defaultMotionSettings),
    settings = ids.map((id) => createScene(id).motionSettings);
  assert.deepEqual(
    Object.keys(baseline).toSorted(),
    [
      'cohesion',
      'spacing',
      'activity',
      'swirl',
      'vortexRadius',
      'flowScale',
      'flowChange',
      'wanderSpeed',
      'wanderTurning',
      'wanderRadius',
      'flowStrength',
      'flowInertia',
      'damping',
      'forceStrength',
      'restitution',
      'collision',
      'release',
    ].toSorted(),
  );
  assert.equal(new Set(settings).size, ids.length);
  for (const [i, id] of ids.entries()) {
    assert.notEqual(settings[i], defaultMotionSettings);
    const expected = {
      ...baseline,
      ...{
        cluster: { spacing: 1.5, activity: 0.45 },
        'charge-merging': { collision: 'merge', forceStrength: 0.3, damping: 0 },
        'falling-wells': { collision: 'bounce', restitution: 0.99, damping: 0 },
        cyclotron: { forceStrength: 0.7071067811865476, bz: 2.1213203435596424 },
        'exb-drift': { bz: 3 },
      }[id],
    };
    assert.deepEqual(plain(settings[i]), expected, id);
    for (const key of Object.keys(settings[i])) {
      settings[i][key] += 1;
    }
    assert.deepEqual(plain(createScene(id).motionSettings), expected, id);
    assert.deepEqual(plain(defaultMotionSettings), baseline);
  }
});

test('static examples are paused while noise, terrain and waves evolve without moving sources', () => {
  for (const id of ['ring', 'dipole', 'contour-lab']) {
    const scene = createScene(id);
    assert.equal(scene.running, false);
    assert.equal(scene.motion, 'still');
    const first = sampleLivingField(scene.sources, scene.n, scene.method, 0);
    assert.deepEqual(plain(sampleLivingField(scene.sources, scene.n, scene.method, 1)), plain(first));
  }
  for (const id of ['noise', 'terrain', 'waves', 'noisy-waves', ...waveScenes]) {
    const scene = createScene(id);
    assert.equal(scene.running, true);
    assert.equal(scene.motion, 'still');
    const positions = plain(scene.sources.map(({ x, y }) => ({ x, y })));
    advanceSourceActors(scene.sources, 1, scene.motion, undefined, 0, scene.motionSettings);
    assert.deepEqual(plain(scene.sources.map(({ x, y }) => ({ x, y }))), positions);
  }
});

test('Droplets uses the signed handoff field and the nearby scene semantics are explicit', () => {
  const droplets = createScene('droplets');
  assert.deepEqual(plain(droplets.sources.map(({ shape, strength, x, y }) => [shape, strength, x, y])), [
    ['sink', 1, 0.24, 0.48],
    ['sink', -0.85, 0.7, 0.59],
    ['sink', 0.55, 0.49, 0.27],
    ['sink', 0.4, 0.87, 0.34],
    ['sink', -0.35, 0.4, 0.74],
  ]);
  assert.equal(createScene('nucleus').motion, 'wander');
  assert.equal(flat(createScene('nucleus')).shading, 'heatmap');
  assert.match(createScene('nucleus').description, /illustrat|not.*physics/i);
  for (const [id, shape] of [
    ['noise', 'noise'],
    ['terrain', 'fractal'],
  ]) {
    const scene = createScene(id);
    assert.equal(scene.sources.length, 1);
    assert.equal(scene.sources[0].shape, shape);
    assert.equal(scene.motion, 'still');
    assert.equal(scene.sources[0].x, 0.5);
    assert.equal(scene.sources[0].y, 0.5);
    assert.equal(scene.sources[0].vx, 0);
    assert.equal(scene.sources[0].vy, 0);
    assert.deepEqual(plain(scene.bounds), { min: 0, max: 1 });
    assert.equal(scene.threshold, 0.5);
    assert.ok(scene.sources[0].radius >= 0.15 && scene.sources[0].radius <= 0.2);
  }
  assert.equal(flat(createScene('terrain')).shading, 'heatmap');
  assert.equal(flat(createScene('terrain')).levels, true);
  const holes = createScene('holes');
  assert.equal(holes.method, 'subtract');
  assert.equal(findCompositionNode(holes.root, 'cutouts').method, 'max');
  assert.ok(holes.sources.slice(1).every((s) => s.strength > 0));
});

test('Nucleus is an 18-source Carbon-12 illustration with two core rings and six broad-annulus electrons', () => {
  const scene = createScene('nucleus'),
    core = scene.sources.slice(0, 12),
    electrons = scene.sources.slice(12);
  assert.equal(scene.n, 64);
  assert.equal(scene.sources.length, 18);
  assert.equal(scene.method, 'max');
  assert.equal(scale(scene).palette, 'inferno');
  assert.equal(scale(scene).colorRange, 'field');
  assert.equal(flat(scene).shading, 'heatmap');
  assert.match(scene.description, /carbon.?12/i);
  assert.match(scene.description, /not.*physical|illustrat/i);
  assert.equal(core.filter((s) => s.name.startsWith('Proton')).length, 6);
  assert.equal(core.filter((s) => s.name.startsWith('Neutron')).length, 6);
  assert.deepEqual(
    plain(electrons.map((s) => s.name)),
    Array.from({ length: 6 }, (_, i) => `Electron ${i + 1}`),
  );
  assert.equal(flat(scene).overlays.orbitPaths, false);
  assert.equal(scene.look.frame?.objects, 'skins');
  assert.equal(flat(scene).overlays.contour, true);
  assert.equal(flat(scene).levels, false);
  assert.equal(flat(scene).gradient, false);
  for (const s of scene.sources) {
    assert.equal(s.radius, 0.035);
    assert.equal(s.shape, 'blob');
    assert.equal(s.orbit, undefined);
    assert.ok(s.wander);
  }
  const rings = core.map((s) => Math.hypot(s.x - 0.5, s.y - 0.5));
  assert.ok(rings.every((r) => r <= 0.11));
  assert.equal(rings.filter((r) => r < 0.075).length, 4);
  assert.equal(rings.filter((r) => r > 0.075).length, 8);
  for (const s of core) {
    assert.equal(s.strength, s.name.startsWith('Proton') ? 1 : 0.7);
    assert.deepEqual(plain(s.wander), { cx: s.x, cy: s.y, inner: 0, outer: 0.035, rate: 2 });
  }
  for (const s of electrons) {
    assert.equal(s.strength, 0.45);
    assert.deepEqual(
      plain({ cx: s.wander.cx, cy: s.wander.cy, inner: s.wander.inner, outer: s.wander.outer }),
      { cx: 0.5, cy: 0.5, inner: 0.23, outer: 0.44 },
    );
    assert.ok(s.wander.rate >= 0.8 && s.wander.rate <= 1.2);
  }
  assert.ok(new Set(electrons.map((s) => s.wander.rate)).size > 1);
});

test('Carbon-12 cores visibly move at 0, 1, 5 and 10 seconds without changing the curated profile', () => {
  const scene = createScene('nucleus'),
    initial = plain(scene.sources.map(({ x, y }) => ({ x, y }))),
    metadata = plain(scene.sources.map((s) => s.wander));
  const snapshots = new Map([[0, initial]]),
    paths = Array(12).fill(0),
    intervals = [];
  for (let tick = 0; tick < 600; tick++) {
    const before = scene.sources.map((s) => ({ x: s.x, y: s.y }));
    advanceSourceActors(scene.sources, 1 / 60, scene.motion, undefined, tick / 60, scene.motionSettings);
    for (let i = 0; i < scene.sources.length; i++) {
      const s = scene.sources[i],
        w = s.wander,
        r = Math.hypot(s.x - w.cx, s.y - w.cy);
      assert.ok(r >= w.inner - 1e-10 && r <= w.outer + 1e-10);
      assert.equal(s.orbit, undefined);
      if (i < 12) {
        paths[i] += Math.hypot(s.x - before[i].x, s.y - before[i].y);
      }
    }
    if ([60, 300, 600].includes(tick + 1)) {
      snapshots.set((tick + 1) / 60, plain(scene.sources.map(({ x, y }) => ({ x, y }))));
      intervals.push(paths.slice());
      paths.fill(0);
    }
  }
  for (const time of [1, 5, 10]) {
    const positions = snapshots.get(time),
      distances = positions.slice(0, 12).map((s, i) => Math.hypot(s.x - initial[i].x, s.y - initial[i].y));
    assert.ok(distances.reduce((a, b) => a + b, 0) / 12 > 0.003, `${time}s mean core displacement`);
  }
  assert.ok(
    intervals[0].every((path) => path > 0.001),
    'every core moves during the first second',
  );
  assert.ok(
    intervals[1].every((path) => path > 0.005) && intervals[2].every((path) => path > 0.005),
    'motion continues in each later interval',
  );
  assert.deepEqual(plain(scene.sources.map((s) => s.wander)), metadata);
  const fresh = createScene('nucleus');
  for (let tick = 0; tick < 600; tick++) {
    advanceSourceActors(fresh.sources, 1 / 60, fresh.motion, undefined, tick / 60, fresh.motionSettings);
  }
  for (let i = 0; i < scene.sources.length; i++) {
    assert.ok(
      Math.hypot(scene.sources[i].x - fresh.sources[i].x, scene.sources[i].y - fresh.sources[i].y) < 1e-10,
    );
  }
  assert.equal(scene.n, 64);
  assert.equal(scene.method, 'max');
  assert.equal(scale(scene).palette, 'inferno');
  assert.equal(scene.motion, 'wander');
});

test('Vortex and Flow garden preserve their arrangements, native shapes and actual motion', () => {
  const vortex = createScene('vortex');
  assert.equal(vortex.sources.length, 8);
  assert.ok(vortex.sources.every((s) => s.shape === 'blob'));
  assert.equal(new Set(vortex.sources.map((s) => s.color)).size, 8);
  for (const source of vortex.sources) {
    assert.ok(Math.abs(Math.hypot(source.x - 0.5, source.y - 0.5) - 0.26) < 1e-12);
  }
  const flow = createScene('flow-garden');
  assert.ok(flow.sources.length >= 6 && flow.sources.length <= 8);
  assert.equal(new Set(flow.sources.map((s) => s.shape)).size, flow.sources.length);
  assert.deepEqual(plain(flow.sources.map((s) => s.shape)), [
    'flower',
    'heart',
    'star',
    'square',
    'ellipse',
    'diamond',
    'cone',
  ]);
  for (const scene of [vortex, flow]) {
    const before = scene.sources.map((s) => ({ x: s.x, y: s.y }));
    advanceSourceActors(scene.sources, 1, scene.motion, undefined, 0, scene.motionSettings);
    assert.ok(scene.sources.some((s, i) => Math.hypot(s.x - before[i].x, s.y - before[i].y) > 0.001));
    assert.ok(
      scene.sources.every(
        (s) => Number.isFinite(s.x) && Number.isFinite(s.y) && s.x >= 0 && s.x <= 1 && s.y >= 0 && s.y <= 1,
      ),
    );
  }
});

test('the heart, bat, star and flower natives remain available independently of scene presets', () => {
  for (const id of ['heart', 'bat', 'star', 'flower']) {
    const native = sourceFormulas.find((s) => s.id === id);
    assert.ok(native && native.supportsSoftness, id);
    for (const [x, y] of [
      [0, 0],
      [0.3, -0.5],
      [1, 1],
    ]) {
      const value = native.evaluate(x, y, 0, 0.12);
      assert.ok(Number.isFinite(value) && value >= 0 && value <= 1, id);
    }
  }
});

test('Dipole exposes signed symmetry and a centered zero contour', () => {
  const scene = createScene('dipole');
  assert.deepEqual(plain(scene.sources.map((s) => s.strength)), [1, -1]);
  assert.deepEqual(
    plain(scene.sources.map(({ x, y, radius, strength, color }) => ({ x, y, radius, strength, color }))),
    [
      { x: 0.35, y: 0.5, radius: 0.22, strength: 1, color: '#ef6655' },
      { x: 0.65, y: 0.5, radius: 0.22, strength: -1, color: '#63b8ef' },
    ],
  );
  const field = sampleLivingField(scene.sources, scene.n, scene.method);
  for (let y = 0; y < scene.n; y++) {
    for (let x = 0; x < scene.n; x++) {
      assert.ok(Math.abs(field[y][x] + field[y][scene.n - 1 - x]) < 1e-12);
    }
  }
});

test('moving signed profiles preserve charge counts, curved dipole geometry and independent safe paths', () => {
  const counts = { 'moving-dipole': 2, quadrupole: 4, 'charge-dance': 6 },
    allSources = [],
    allPaths = [];
  for (const id of movingCharges) {
    const scene = createScene(id);
    assert.equal(scene.sources.length, counts[id]);
    assert.equal(scene.sources.filter((s) => s.strength > 0).length, counts[id] / 2);
    assert.equal(scene.sources.filter((s) => s.strength < 0).length, counts[id] / 2);
    assert.ok(scene.sources.every((s) => s.shape === 'blob'));
    assert.equal(new Set(scene.sources.map((s) => s.name)).size, counts[id]);
    assert.equal(flat(scene).shading, 'heatmap');
    assert.equal(scale(scene).palette, 'berlin');
    assert.equal(scale(scene).colorRange, 'field');
    assert.equal(scene.autoRule, 'zero');
    assert.equal(scene.threshold, 0);
    assert.equal(flat(scene).overlays.contour, true);
    assert.equal(scene.look.frame?.objects, 'skins');
    assert.equal(flat(scene).overlays.orbitPaths, false);
    assert.equal(scene.running, true);
    assert.equal(flat(scene).levels, true);
    assert.equal(flat(scene).gradient, id !== 'charge-dance');
    assert.equal(new Set(scene.sources.map((s) => s.color)).size, 2);
    allSources.push(...scene.sources);
    for (const s of scene.sources) {
      if (s.orbit) {
        allPaths.push(s.orbit);
        assert.deepEqual(plain(orbitalPosition(s.orbit)), { x: s.x, y: s.y });
        const p = s.orbit,
          c = Math.cos(p.angle),
          v = Math.sin(p.angle),
          ex = Math.hypot(p.rx * c, p.ry * v),
          ey = Math.hypot(p.rx * v, p.ry * c);
        assert.ok(
          p.cx - ex >= s.radius &&
            p.cx + ex <= 1 - s.radius &&
            p.cy - ey >= s.radius &&
            p.cy + ey <= 1 - s.radius,
          'the entire orbit and charge radius fit the board',
        );
      }
    }
  }
  assert.equal(new Set(allSources).size, allSources.length);
  assert.equal(new Set(allPaths).size, allPaths.length);
  const moving = createScene('moving-dipole');
  assert.deepEqual(plain(moving.sources.map((s) => [s.strength, s.radius])), [
    [1.2, 0.18],
    [-1, 0.23],
  ]);
  const quad = createScene('quadrupole');
  assert.deepEqual(plain(quad.sources.map((s) => [s.x, s.y, s.strength])), [
    [0.32, 0.32, 1],
    [0.68, 0.32, -1],
    [0.68, 0.68, 1],
    [0.32, 0.68, -1],
  ]);
});

test('Cluster retains its active source parameters with a fitted scalar heatmap and eight contour levels', () => {
  const scene = createScene('cluster');
  assert.equal(flat(scene).shading, 'heatmap');
  assert.equal(scale(scene).palette, 'viridis');
  assert.equal(scale(scene).colorRange, 'field');
  assert.equal(flat(scene).levels, true);
  assert.equal(flat(scene).levelCount, 8);
  assert.equal(scene.motionSettings.spacing, 1.5);
  assert.equal(scene.motionSettings.activity, 0.45);
  assert.equal(scene.sources.length, 7);
  assert.ok(scene.sources.every((s) => s.radius === 0.13 && s.strength === 0.85));
  advanceSourceActors(scene.sources, 5, scene.motion, undefined, 0, scene.motionSettings);
  const field = sampleLivingField(scene.sources, 64, scene.method, 5);
  assert.ok(field.flat().every(Number.isFinite));
});

for (const id of movingCharges) {
  test(`${id}: signed ranges, zero contours and visible motion survive time and coarse-grid parity`, () => {
    const scene = createScene(id),
      topologies = new Set();
    let prior = 0,
      previous = null;
    for (const time of [0, 0.75, 2, 4, 6, 8]) {
      if (time > prior) {
        advanceSourceActors(
          scene.sources,
          time - prior,
          scene.motion,
          undefined,
          prior,
          scene.motionSettings,
        );
      }
      prior = time;
      const field = sampleLivingField(scene.sources, 64, scene.method, time),
        values = field.flat();
      assert.ok(values.every(Number.isFinite));
      assert.ok(
        Math.min(...values) < -0.05 && Math.max(...values) > 0.05,
        `${id} at t=${time} keeps both signs`,
      );
      assert.ok(
        Math.min(...values) >= scene.bounds.min - 1e-12 && Math.max(...values) <= scene.bounds.max + 1e-12,
      );
      if (previous) {
        assert.ok(
          field.some((row, y) => row.some((v, x) => Math.abs(v - previous[y][x]) > 0.05)),
          'motion materially changes the field',
        );
      }
      previous = field;
      topologies.add(`${signedRegions(field, true)},${signedRegions(field, false)}`);
    }
    if (id !== 'moving-dipole') {
      assert.ok(
        topologies.size > 1,
        'changing signed-region connectivity demonstrates contour reconnections',
      );
    }
    for (const n of [16, 17]) {
      const fresh = createScene(id),
        field = sampleLivingField(fresh.sources, n, fresh.method),
        values = field.flat();
      assert.ok(Math.min(...values) < 0 && Math.max(...values) > 0);
    }
  });
}

test('Contour Lab starts in Inspect with sixteen cells per axis and nontrivial saddle choices', () => {
  const scene = createScene('contour-lab');
  assert.equal(scene.n - 1, 16);
  assert.equal(scene.inspect, true);
  assert.equal(scene.ambiguity, 'center');
  assert.equal(flat(scene).overlays.grid, true);
  assert.equal(flat(scene).overlays.points, true);
  assert.equal(flat(scene).overlays.values, true);
  assert.equal(scene.look.frame?.objects, 'skins');
  for (const id of ids) {
    if (id !== 'contour-lab') {
      assert.equal(createScene(id).inspect, false);
    }
  }
});

test('waves combine native plane and radial fields with still motion and phase shading', () => {
  const scene = createScene('waves');
  assert.deepEqual(plain(scene.sources.map((s) => s.shape)), ['wave', 'radialWave']);
  assert.equal(scene.motion, 'still');
  assert.equal(flat(scene).shading, 'phase');
  assert.equal(flat(scene).gradient, false);
  assert.equal(scene.method, 'sum');
  assert.equal(scene.threshold, 1);
  assert.deepEqual(plain(scene.bounds), { min: 0, max: 2 });
  assert.ok(scene.sources.every((s) => s.vx === 0 && s.vy === 0));
  for (const id of ['noise', 'terrain']) {
    assert.notEqual(createScene(id).shading, 'phase');
  }
});

test('waves produce phase angles, constructive/destructive interference and evolving contours', () => {
  const scene = createScene('waves');
  const field = sampleLivingField(scene.sources, scene.n, scene.method, 0);
  const later = sampleLivingField(scene.sources, scene.n, scene.method, 1);
  assert.ok(later.some((row, y) => row.some((v, x) => Math.abs(v - field[y][x]) > 0.1)));
});

for (const id of waveScenes) {
  test(`${id}: native phases, contrast and contours remain useful at zero and ten seconds`, () => {
    const scene = createScene(id),
      n = 64,
      positions = plain(scene.sources.map((s) => ({ x: s.x, y: s.y })));
    assert.equal(scene.sources.length, id === 'ripple-interference' ? 3 : 2);
    assert.equal(scene.motion, 'still');
    assert.equal(scene.running, true);
    assert.equal(scene.autoRule, 'relative');
    assert.equal(scene.autoFraction, 0.5);
    assert.ok(scene.sources.every((s) => sourceFormulas.find((f) => f.id === s.shape).supportsPhase));
    let initial;
    for (const time of [0, 10]) {
      const field = sampleLivingField(scene.sources, n, scene.method, time),
        values = field.flat();
      assert.ok(values.every(Number.isFinite));
      assert.ok(Math.max(...values) - Math.min(...values) > 0.2, `${id}: t=${time} has visible contrast`);
      assert.ok(
        Math.min(...values) >= scene.bounds.min - 1e-12 && Math.max(...values) <= scene.bounds.max + 1e-12,
      );
      assert.ok(values.some((v) => v < scene.threshold) && values.some((v) => v > scene.threshold));
      if (time === 0) {
        initial = field;
      } else {
        assert.ok(field.some((row, y) => row.some((v, x) => Math.abs(v - initial[y][x]) > 0.1)));
      }
    }
    advanceSourceActors(scene.sources, 10, scene.motion, undefined, 0, scene.motionSettings);
    assert.deepEqual(plain(scene.sources.map((s) => ({ x: s.x, y: s.y }))), positions);
    for (const resolution of [16, 17]) {
      const values = sampleLivingField(scene.sources, resolution, scene.method, 0).flat();
      assert.ok(Math.max(...values) - Math.min(...values) > 0.2);
    }
  });
}

test('the new wave examples have distinct standing, crossed and radial spatial patterns', () => {
  const standing = createScene('standing-waves');
  assert.deepEqual(plain(standing.sources.map((s) => s.shape)), ['wave', 'reverseWave']);
  assert.equal(flat(standing).shading, 'heatmap');
  assert.equal(scale(standing).colorRange, 'field');
  assert.equal(flat(standing).levels, true);
  assert.ok(
    Math.abs(standing.sources[1].x - standing.sources[0].x - (Math.PI * standing.sources[0].radius) / 4) <
      1e-12,
  );
  const stripes = sampleLivingField(standing.sources, 64, standing.method, 0);
  for (const row of stripes) {
    assert.deepEqual(plain(row), plain(stripes[0]));
  }
  const atDissolve = sampleLivingField(standing.sources, 64, standing.method, 0.75),
    later = sampleLivingField(standing.sources, 64, standing.method, 1.82),
    range = (field) => {
      const values = field.flat();
      return Math.max(...values) - Math.min(...values);
    },
    nodeCrossings = (field) =>
      field[0].flatMap((value, x, row) =>
        x < row.length - 1 && (value - 1) * (row[x + 1] - 1) <= 0 ? [x] : [],
      );
  assert.ok(range(atDissolve) > 1.8);
  assert.ok(range(later) > 0.8);
  assert.deepEqual(nodeCrossings(later), nodeCrossings(atDissolve));
  const crossing = createScene('crossing-waves');
  assert.deepEqual(plain(crossing.sources.map((s) => s.shape)), ['wave', 'verticalWave']);
  const crossed = sampleLivingField(crossing.sources, 64, crossing.method, 0);
  assert.ok(crossed.some((row) => Math.abs(row[17] - crossed[0][17]) > 0.2));
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      assert.ok(Math.abs(crossed[y][x] - crossed[x][y]) < 1e-12);
    }
  }
  const ripple = createScene('ripple-interference');
  assert.ok(ripple.sources.every((s) => s.shape === 'radialWave'));
  assert.equal(flat(ripple).shading, 'phase');
  assert.equal(new Set(ripple.sources.map((s) => `${s.x},${s.y}`)).size, 3);
  const rings = sampleLivingField(ripple.sources, 64, ripple.method, 0);
  let mixedDifference = 0;
  for (let y = 0; y < 48; y += 8) {
    for (let x = 0; x < 48; x += 8) {
      mixedDifference = Math.max(
        mixedDifference,
        Math.abs(rings[y][x] + rings[y + 8][x + 8] - rings[y][x + 8] - rings[y + 8][x]),
      );
    }
  }
  assert.ok(
    mixedDifference > 0.1,
    'radial interference is not a separable sum of crossed plane-wave stripes',
  );
});

for (const id of ids) {
  test(`${id}: baseline is finite with useful above- and below-threshold geometry`, () => {
    const scene = createScene(id),
      field = sampleLivingField(scene.sources, scene.n, scene.method, 0);
    let high = 0,
      low = 0;
    for (const row of field) {
      for (const value of row) {
        assert.ok(Number.isFinite(value), id);
        if (value >= scene.threshold) {
          high++;
        } else {
          low++;
        }
      }
    }
    assert.ok(high > 0 && low > 0, `${id}: ${high} high, ${low} low`);
    assert.equal(field.length, scene.n);
    assert.equal(field[0].length, scene.n);
  });
}

for (const id of ['noise', 'terrain']) {
  test(`${id}: sampled spectrum and displayed contour levels show multiple spatial lobes`, () => {
    const scene = createScene(id),
      n = scene.n;
    const field = sampleLivingField(scene.sources, n, scene.method, 0),
      values = field.flat();
    const min = Math.min(...values),
      max = Math.max(...values);
    assert.ok(min >= 0 && max <= 1);
    assert.ok(max - min > 0.2, `${id}: sampled range ${min} … ${max}`);
    // Sum row/column Fourier power; exclude DC so a nearly uniform field cannot pass.
    const power = [];
    for (let k = 1; k <= 8; k++) {
      const cos = Array.from({ length: n }, (_, i) => Math.cos((2 * Math.PI * k * i) / n));
      const sin = Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * k * i) / n));
      let total = 0;
      for (let j = 0; j < n; j++) {
        let rowReal = 0,
          rowImaginary = 0,
          columnReal = 0,
          columnImaginary = 0;
        for (let i = 0; i < n; i++) {
          rowReal += field[j][i] * cos[i];
          rowImaginary += field[j][i] * sin[i];
          columnReal += field[i][j] * cos[i];
          columnImaginary += field[i][j] * sin[i];
        }
        total += rowReal ** 2 + rowImaginary ** 2 + columnReal ** 2 + columnImaginary ** 2;
      }
      power.push(total);
    }
    const peak = power.indexOf(Math.max(...power)) + 1;
    const beyondFirst = power.slice(1).reduce((a, b) => a + b, 0) / power.reduce((a, b) => a + b, 0);
    assert.ok(peak <= 4, `${id}: dominant spatial frequency ${peak}`);
    assert.ok(beyondFirst > 0.6, `${id}: higher-frequency power fraction ${beyondFirst}`);
    const later = sampleLivingField(scene.sources, n, scene.method, 2);
    assert.ok(later.every((row) => row.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)));
    assert.ok(later.some((row, y) => row.some((v, x) => Math.abs(v - field[y][x]) > 0.01)));
  });
}

test('holes subtract below the threshold inside the positive blob', () => {
  const scene = createScene('holes'),
    [positive, ...cutouts] = scene.sources,
    value = (at, sources) =>
      sources.reduce(
        (sum, s) =>
          sum + s.strength * s.evaluate((at.x - s.x) / s.radius, (at.y - s.y) / s.radius, 0, s.softness),
        0,
      );
  for (const hole of cutouts) {
    assert.ok(value(hole, [positive]) > scene.threshold);
    // The root subtracts: the field minus the cutouts, one Max of which is never deeper than its largest.
    assert.ok(value(hole, [positive]) - value(hole, [hole]) < scene.threshold);
  }
  const values = sampleLivingField(scene.sources, scene.n, scene.method, 0).flat();
  const min = Math.min(...values),
    max = Math.max(...values);
  assert.ok(min < 0 && max > 0, 'Berlin has both negative cutouts and a positive field');
  assert.ok(paletteIndex(min, scene.bounds.min, scene.bounds.max, scale(scene).palette) < 128);
  assert.ok(paletteIndex(max, scene.bounds.min, scene.bounds.max, scale(scene).palette) > 128);
});

test('same seeds reproduce scenes; random seeds change bounded four-to-eight-source snapshots', () => {
  for (const id of ids) {
    assert.deepEqual(plain(createScene(id, 42)), plain(createScene(id, 42)));
  }
  for (const seed of [0, 1, 2, 42, 0xffffffff]) {
    const scene = createScene('random', seed);
    assert.ok(scene.sources.length >= 4 && scene.sources.length <= 8);
    assert.deepEqual(plain(createScene('random', seed)), plain(scene));
  }
  assert.notDeepEqual(plain(createScene('random', 1)), plain(createScene('random', 2)));
  assert.notDeepEqual(plain(createScene('random', 0)), plain(createScene('random', 1)));
  assert.deepEqual(plain(createScene('random')), plain(createScene('random', 1)));
});

test('mutating a scene or simulating it cannot alter a fresh baseline or catalog', () => {
  for (const id of ids) {
    const scene = createScene(id),
      fresh = createScene(id),
      before = plain(fresh);
    assert.notEqual(scene, fresh);
    assert.notEqual(scene.sources, fresh.sources);
    assert.notEqual(scene.bounds, fresh.bounds);
    assert.notEqual(scene.look, fresh.look);
    assert.notEqual(scene.motionSettings, fresh.motionSettings);
    scene.sources.forEach((source, i) => {
      assert.notEqual(source, fresh.sources[i]);
      if (source.orbit) {
        assert.notEqual(source.orbit, fresh.sources[i].orbit);
      }
      if (source.wander) {
        assert.notEqual(source.wander, fresh.sources[i].wander);
      }
    });
    // Gravity and Coulomb step in the runtime's pair loop, not per actor.
    if (!pairLawScenes.includes(id)) {
      advanceSourceActors(scene.sources, 1 / 60, scene.motion, undefined, 0, scene.motionSettings);
    }
    scene.bounds.min = -999;
    scene.sources[0].x = 0.1;
    scene.sources[0].color = '#000000';
    scene.sources.pop();
    scene.description = 'changed';
    for (const source of scene.sources) {
      if (source.orbit) {
        source.orbit.phase += 1;
      }
    }
    for (const source of scene.sources) {
      if (source.wander) {
        source.wander.cx += 0.01;
      }
    }
    for (const layer of scene.look.layers) {
      layer.hidden = true;
    }
    for (const scale of scene.look.scales ?? []) {
      scale.palette = 'changed';
      scale.colorRange = scale.colorRange === 'field' ? 'threshold' : 'field';
    }
    if (scene.look.frame) {
      scene.look.frame.objects = scene.look.frame.objects === 'skins' ? 'markers' : 'skins';
    }
    scene.look.layers.length = 0;
    for (const key of Object.keys(scene.motionSettings)) {
      scene.motionSettings[key] += 1;
    }
    scene.inspect = !scene.inspect;
    scene.ambiguity = 'low';
    scene.running = !scene.running;
    scene.autoThreshold = !scene.autoThreshold;
    scene.autoRule = scene.autoRule === 'otsu' ? 'relative' : 'otsu';
    scene.autoFraction = 0.1;
    assert.deepEqual(plain(fresh), before);
    assert.deepEqual(plain(createScene(id)), before);
    assert.equal(createScene(id).description, scenePresets.find((p) => p.id === id).description);
  }
});

test('invalid identifiers and non-uint32 seeds fail cleanly without coercion', () => {
  for (const id of ['', null, undefined, 'missing', 'toString', '__proto__']) {
    assert.throws(() => createScene(id));
  }
  for (const seed of [-1, 1.5, NaN, Infinity, 2 ** 32, '1', null]) {
    assert.throws(() => createScene('droplets', seed));
  }
  assert.doesNotThrow(() => createScene('droplets', 0));
  assert.doesNotThrow(() => createScene('droplets', 0xffffffff));
});

test('scene catalog owns complete optgroup metadata and factory color ranges have no fixed override', () => {
  const groups = {
    'Sources & motion': [
      'droplets',
      'kaleido-droplets',
      'cluster',
      'random',
      'vortex',
      'whirlpool',
      'walls',
      'nebula',
      'flow-garden',
    ],
    'Signed fields': [
      'holes',
      'field-lines',
      'dipole',
      'moving-dipole',
      'quadrupole',
      'charge-dance',
      'charge-merging',
      'cyclotron',
      'exb-drift',
    ],
    Gravity: ['falling-wells'],
    Waves: ['waves', 'noisy-waves', 'standing-waves', 'crossing-waves', 'ripple-interference'],
    Landscapes: ['noise', 'signed-noise', 'terrain', 'signed-terrain'],
    Illustrations: ['nucleus'],
    'Cell study': ['ring', 'contour-lab'],
  };
  for (const [group, members] of Object.entries(groups)) {
    assert.deepEqual(
      plain(scenePresets.filter((p) => p.group === group).map((p) => p.id)),
      ids.filter((id) => members.includes(id)),
    );
  }
  for (const preset of scenePresets) {
    assert.ok(Object.hasOwn(groups, preset.group));
    const scene = createScene(preset.id);
    if (preset.id === 'signed-terrain') {
      assert.equal(scale(scene).colorRange, 'fixed');
      assert.deepEqual(plain(scale(scene).fixedBounds), { min: -0.82, max: 0.45 });
    } else {
      assert.ok(['field', 'threshold'].includes(scale(scene).colorRange));
      assert.equal(scale(scene).fixedBounds, undefined);
    }
  }
  assert.equal(scale(createScene('droplets')).colorRange, 'field');
});

test('new wander and turbulent controls retain Charge Dance canonical orbit behavior', () => {
  const a = createScene('charge-dance'),
    b = createScene('charge-dance');
  assert.equal(a.motion, 'orbit');
  assert.ok(a.sources.every((s) => s.orbit && s.wander === undefined));
  const alternate = {
    ...b.motionSettings,
    wanderSpeed: 3,
    wanderTurning: 4,
    wanderRadius: 1.5,
    flowStrength: 3,
    flowInertia: 0,
  };
  for (let i = 0; i < 60; i++) {
    advanceSourceActors(a.sources, 1 / 60, a.motion, undefined, i / 60, a.motionSettings);
    advanceSourceActors(b.sources, 1 / 60, b.motion, undefined, i / 60, alternate);
  }
  assert.deepEqual(plain(a.sources), plain(b.sources));
  assert.equal(a.motion, 'orbit');
  assert.equal(createScene('charge-dance').motion, 'orbit');
});

test('signed noise uses an offset and a zero-contour Berlin profile', () => {
  const scene = createScene('signed-noise'),
    unsigned = createScene('noise');
  assert.equal(scene.sources.length, 1);
  assert.equal(scene.sources[0].offset, -0.5);
  assert.equal(unsigned.sources[0].offset, undefined);
  assert.equal(scene.sources[0].shape, unsigned.sources[0].shape);
  assert.equal(scene.n, unsigned.n);
  assert.equal(scene.motion, unsigned.motion);
  assert.equal(flat(scene).levels, flat(unsigned).levels);
  assert.equal(flat(scene).shading, 'heatmap');
  assert.equal(scale(scene).palette, 'berlin');
  assert.equal(scale(scene).colorRange, 'field');
  assert.equal(scene.threshold, 0);
  assert.equal(scene.autoRule, 'zero');
  assert.equal(scene.autoThreshold, true);
  assert.deepEqual(plain(scene.bounds), { min: -0.5, max: 0.5 });
  const a = sampleLivingField(scene.sources, 64, scene.method, 1.7),
    b = sampleLivingField(unsigned.sources, 64, unsigned.method, 1.7);
  let negative = 0,
    positive = 0;
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      assert.ok(Math.abs(a[y][x] - (b[y][x] - 0.5)) < 1e-14);
      negative += a[y][x] < 0;
      positive += a[y][x] > 0;
    }
  }
  assert.ok(negative > 0 && positive > 0);
  assert.equal(scenePresets.find((p) => p.id === 'signed-noise').group, 'Landscapes');
});

test('Flood the pass starts as two basins and the native waterline crosses the central saddle', () => {
  const scene = createScene('signed-terrain');
  assert.equal(scenePresets.find((preset) => preset.id === 'signed-terrain').name, 'Flood the pass');
  assert.equal(scene.running, false);
  assert.equal(scene.autoThreshold, false);
  assert.equal(scene.threshold, -0.39);
  assert.equal(scene.sources.length, 4);
  assert.deepEqual(plain(scale(scene).fixedBounds), { min: -0.82, max: 0.45 });
  const field = sampleLivingField(scene.sources, 101, scene.method);
  const westToEast = field[53].slice(30, 71),
    northToSouth = field.map((row) => row[50]);
  assert.ok(westToEast[0] < scene.threshold && westToEast.at(-1) < scene.threshold);
  assert.ok(
    northToSouth.every((height) => height > scene.threshold),
    'the opening central ridge separates them',
  );
  assert.ok(
    westToEast.every((height) => height < -0.22),
    'the raised waterline crosses the pass with margin',
  );
});

test('noisy waves combine a centered radial wave with stronger fine coherent noise around a zero contour', () => {
  const scene = createScene('noisy-waves');
  assert.deepEqual(plain(scene.sources.map((s) => [s.shape, s.x, s.y, s.radius, s.offset, s.strength])), [
    ['radialWave', 0.5, 0.5, 0.22, -0.5, 1],
    ['noise', 0.5, 0.5, 0.07, -0.5, 2],
  ]);
  assert.equal(scene.motion, 'still');
  assert.equal(scene.running, true);
  assert.equal(scene.method, 'sum');
  assert.equal(scene.threshold, 0);
  assert.equal(scene.autoRule, 'zero');
  assert.equal(flat(scene).shading, 'heatmap');
  assert.equal(scale(scene).palette, 'berlin');
  assert.equal(scale(scene).colorRange, 'field');
  assert.equal(flat(scene).gradient, false);
  assert.equal(flat(scene).overlays.contour, true);
  assert.equal(scenePresets.find((p) => p.id === 'noisy-waves').group, 'Waves');
  const first = sampleLivingField(scene.sources, 64, 'sum', 0),
    later = sampleLivingField(scene.sources, 64, 'sum', 1.7);
  assert.notDeepEqual(plain(first), plain(later));
  let negative = 0,
    positive = 0;
  const parts = scene.sources.map((s) => sampleLivingField([s], 64, 'sum', 0));
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      assert.ok(Math.abs(first[y][x] - (parts[0][y][x] + parts[1][y][x])) < 1e-14);
      assert.ok(first[y][x] >= -1.5 && first[y][x] <= 1.5);
      negative += first[y][x] < 0;
      positive += first[y][x] > 0;
    }
  }
  assert.ok(negative > 0 && positive > 0);
  for (let i = 0; i < 2; i++) {
    assert.notDeepEqual(plain(parts[i]), plain(sampleLivingField([scene.sources[i]], 64, 'sum', 1.7)));
  }
});

test('scene root is canonical and legacy accessors derive local sources and field defaults', () => {
  for (const id of ids) {
    const scene = createScene(id);
    validateComposition(scene.root);
    assert.equal(typeof Object.getOwnPropertyDescriptor(scene, 'sources').get, 'function');
    assert.deepEqual(scene.sources, compositionSources(scene.root));
    assert.equal(scene.method, scene.root.method);
    assert.equal(scene.motion, scene.root.memberMotion.mode);
    assert.equal(scene.motionSettings, scene.root.memberMotion.settings);
    assert.throws(() => {
      scene.sources = [];
    }, TypeError);
  }
  const scene = createScene('droplets'),
    old = scene.root;
  scene.method = 'subtract';
  assert.equal(scene.root.method, 'subtract');
  assert.notEqual(scene.root, old);
  scene.motion = 'flow';
  assert.equal(scene.root.memberMotion.mode, 'flow');
});

test('Atom owns independent Core and Electrons member motion while preserving the flat initial scalar', () => {
  const scene = createScene('nucleus'),
    atom = findCompositionNode(scene.root, 'atom'),
    core = findCompositionNode(scene.root, 'core'),
    electrons = findCompositionNode(scene.root, 'electrons');
  assert.deepEqual(plain(scene.root.children.map((n) => n.id)), ['atom']);
  assert.deepEqual(plain(atom.children.map((n) => n.id)), ['core', 'electrons']);
  assert.equal(core.children.length, 12);
  assert.equal(electrons.children.length, 6);
  for (const group of [atom, core, electrons]) {
    assert.equal(group.motion.mode, 'still');
    assert.equal(group.method, 'max');
  }
  assert.equal(core.memberMotion.mode, 'wander');
  assert.equal(electrons.memberMotion.mode, 'wander');
  assert.notEqual(core.memberMotion.settings, electrons.memberMotion.settings);
  const initial = compositionLeaves(scene.root).map((e) => e.source),
    snapshots = [];
  let root = scene.root;
  for (let i = 0; i < 600; i++) {
    root = advanceComposition(root, 1 / 60, undefined, i / 60);
    if ([59, 299, 599].includes(i)) {
      snapshots.push(compositionLeaves(root).map((e) => e.source));
    }
  }
  for (const positions of snapshots) {
    const mean = positions
      .slice(0, 12)
      .reduce((sum, s, i) => sum + Math.hypot(s.x - initial[i].x, s.y - initial[i].y) / 12, 0);
    assert.ok(mean > 0.003);
    for (const s of positions) {
      const r = Math.hypot(s.x - s.wander.cx, s.y - s.wander.cy);
      assert.ok(r >= s.wander.inner - 1e-12 && r <= s.wander.outer + 1e-12);
      assert.equal(s.orbit, undefined);
    }
  }
  assert.equal(scene.root, findCompositionNode(scene.root, 'root'));
  assert.equal(scene.sources[0].x, initial[0].x);
});

test('Holes holds its explicit Still base while grouped cutouts swarm under damped Gravity; Charge Dance keeps Orbit', () => {
  const scene = createScene('holes'),
    base = scene.root.children[0],
    cutouts = findCompositionNode(scene.root, 'cutouts');
  assert.equal(base.motion.mode, 'still');
  assert.equal(cutouts.memberMotion.mode, 'gravity');
  assert.equal(cutouts.memberMotion.settings.collision, 'off');
  assert.ok(cutouts.memberMotion.settings.damping > 0);
  assert.equal(cutouts.children.length, 3);
  const charge = createScene('charge-dance');
  assert.equal(charge.root.memberMotion.mode, 'orbit');
  assert.ok(charge.root.children.every((n) => n.kind === 'source' && n.orbit));
  const a = advanceComposition(charge.root, 0.1),
    b = charge.sources.map((s) => ({ ...s }));
  advanceSourceActors(b, 0.1, 'orbit');
  for (const e of compositionLeaves(a)) {
    const s = b.find((s) => s.id === e.source.id);
    assert.ok(Math.hypot(s.x - e.source.x, s.y - e.source.y) < 1e-12);
  }
});
