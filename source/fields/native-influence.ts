export const nativeInfluenceIds = [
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
  'charge',
] as const;
export type NativeInfluenceId = (typeof nativeInfluenceIds)[number];

export const nativeWaveInfluenceIds = [
  'wave',
  'radialWave',
  'reverseWave',
  'verticalWave',
] as const satisfies readonly NativeInfluenceId[];

/** Ids whose phase is `-t` and so read the wrapped clock; only the waves feed the wave-phase views. */
export const nativeWrappedClockInfluenceIds = [
  ...nativeWaveInfluenceIds,
  'vortex',
] as const satisfies readonly NativeInfluenceId[];

/** Control math for the four -t wave phases; never wrap scene/noise time. */
export function nativeInfluenceWaveTime(sceneTime: number): number {
  return sceneTime % (2 * Math.PI);
}
