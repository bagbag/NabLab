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
] as const;
export type NativeInfluenceId = (typeof nativeInfluenceIds)[number];

export const nativeWaveInfluenceIds = [
  'wave',
  'radialWave',
  'reverseWave',
  'verticalWave',
] as const satisfies readonly NativeInfluenceId[];

/** Control math for the four -t wave phases; never wrap scene/noise/custom time. */
export function nativeInfluenceWaveTime(sceneTime: number): number {
  return sceneTime % (2 * Math.PI);
}
