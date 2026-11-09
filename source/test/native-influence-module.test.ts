import { expect, test } from 'vite-plus/test';

import { sourceFormulas } from '../field';
import {
  nativeInfluenceIds as neutralIds,
  nativeWaveInfluenceIds as neutralWaveIds,
  nativeInfluenceWaveTime as neutralWaveTime,
} from '../fields/native-influence';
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
  'wire',
  'dipole',
  'well',
] as const;

test('native registry exactly covers the authoritative scalar registry', () => {
  expect(new Set(neutralIds)).toEqual(new Set(sourceFormulas.map((formula) => formula.id)));
  expect(neutralIds).toEqual(ids);
  expect(neutralIds.length).toBe(24);
  expect(new Set(neutralWaveIds)).toEqual(
    new Set(sourceFormulas.filter((formula) => formula.supportsPhase).map((formula) => formula.id)),
  );
  expect(neutralWaveIds).toEqual(['wave', 'radialWave', 'reverseWave', 'verticalWave']);
});

test('one wrapped wave clock leaves scene time authoritative', () => {
  for (const time of [0, 0.37, 1000, 3600.37, 10800.37, 28800.37, 86400.37, -0.25]) {
    const prepared = neutralWaveTime(time);
    expect(prepared).toBe(time % (2 * Math.PI));
    if (time >= 0) {
      expect(prepared).toBeGreaterThanOrEqual(0);
      expect(prepared).toBeLessThan(2 * Math.PI);
    }
  }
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
