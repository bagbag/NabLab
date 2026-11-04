import { expect, test } from 'vite-plus/test';

import {
  nativeInfluenceIds as neutralIds,
  nativeWaveInfluenceIds as neutralWaveIds,
  nativeInfluenceWaveTime as neutralWaveTime,
} from '../fields/native-influence';
import {
  nativeInfluenceIds as glslIds,
  nativeWaveInfluenceIds as glslWaveIds,
  nativeInfluenceWaveTime as glslWaveTime,
  nativeInfluenceLibrary,
} from '../fields/native-influence-glsl';
import { nativeInfluenceWgsl } from '../fields/native-influence-wgsl';

const ids = [
  'blob',
  'ellipse',
  'ring',
  'square',
  'diamond',
  'ripple',
  'cone',
  'heart',
  'bat',
  'star',
  'flower',
  'noise',
  'fractal',
  'wave',
  'radialWave',
  'reverseWave',
  'verticalWave',
  'sink',
  'vortex',
  'wall',
  'noiseBlob',
] as const;

test('neutral metadata is the single source and GLSL keeps compatibility exports', () => {
  expect(neutralIds).toEqual(ids);
  expect(glslIds).toBe(neutralIds);
  expect(glslWaveIds).toBe(neutralWaveIds);
  expect(neutralWaveIds).toEqual(['wave', 'radialWave', 'reverseWave', 'verticalWave']);
  expect(glslWaveTime).toBe(neutralWaveTime);
  for (const time of [0, 0.25, 2 * Math.PI + 0.25, -0.25, 10_000]) {
    expect(glslWaveTime(time)).toBe(time % (2 * Math.PI));
  }
});

test('GLSL compatibility exports and expressions cover the shared metadata', () => {
  const all = nativeInfluenceLibrary(glslIds);
  const waves = nativeInfluenceLibrary(glslWaveIds);
  expect(all).toContain('float ni_blob(');
  expect(all).toContain('float ni_verticalWave(');
  expect(waves).toContain('float ni_wave(');
  expect(waves).not.toContain('float ni_blob(');
  expect(nativeInfluenceLibrary([])).toBe('');
});

test('Vite raw WGSL export exposes all ids and keeps wave/noise time inputs distinct', () => {
  for (const id of ids) {
    expect(nativeInfluenceWgsl).toContain(`fn ni_${id}(`);
  }
  expect(nativeInfluenceWgsl).toContain('sceneTime*0.2');
  expect(nativeInfluenceWgsl).toContain('preparedWavePhase');
  for (const [wave, helper] of [
    ['wave', 'ni_wave_phase'],
    ['radialWave', 'ni_radialWave_phase'],
    ['reverseWave', 'ni_reverseWave_phase'],
    ['verticalWave', 'ni_verticalWave_phase'],
  ]) {
    expect(nativeInfluenceWgsl).toContain(`fn ${helper}(`);
    expect(nativeInfluenceWgsl).toContain(`ni_sin(${helper}(p,preparedWavePhase))`);
    expect(nativeInfluenceWgsl).toContain(`fn ni_${wave}(`);
  }
  expect(nativeInfluenceWgsl).not.toMatch(/@(?:compute|vertex|fragment)\s*\(/);
});
