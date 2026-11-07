import type { FieldRef } from './model/field-output.ts';
import type { SceneDefinition } from './scenes.ts';
export type FieldView = 'shadingNone' | 'solid' | 'heatmap' | 'mix' | 'phase' | 'direction';
export const lookKeys = [
  'shading',
  'cyclicIntensity',
  'palette',
  'colorRange',
  'fixedColorBounds',
  'levelCount',
  'arrowDensity',
  'colorBoost',
  'coloredLevels',
  'levelSpacing',
  'levelStyle',
  'relief',
  'reliefStrength',
  'bloom',
  'colorScale',
  'bloomLine',
  'bloomField',
  'bloomThreshold',
  'bloomSpread',
  'bloomTint',
  'bloomRings',
  'brightness',
  'brightnessAt',
  'particles',
  'mixMode',
  'levels',
  'gradient',
  'overlays',
] as const;
export type LookSettings = Pick<SceneDefinition, (typeof lookKeys)[number]>;
export type LookReference = LookSettings & Readonly<{ bounds: SceneDefinition['bounds'] }>;
/** Level line choices in the order the shader indexes them, and what an absent setting means. */
export const levelSpacings = [
  { id: 'threshold', name: 'From threshold' },
  { id: 'log', name: 'Logarithmic' },
] as const;
export const levelStyles = [
  { id: 'contrast', name: 'Even contrast' },
  { id: 'strength', name: 'Strength by size' },
  { id: 'thicker', name: 'Thicker toward the centre' },
] as const;
export const levelDefaults = { spacing: 'threshold', style: 'contrast' } as const;
/** Level lines are white on Color heatmap, where the palette color would match the field beneath. */
export function coloredLevelsApply(shading: FieldView): boolean {
  return shading !== 'heatmap';
}
/** What an absent bloom, brightness or relief strength setting means, and the range each may take. */
export const bloomSettings = {
  line: { value: 10, min: 0, max: 30 },
  field: { value: 0.3, min: 0, max: 2 },
  threshold: { value: 0.1, min: 0, max: 1 },
  /** Blur radius in CSS pixels. */
  spread: { value: 30, min: 4, max: 120 },
  /** Multiplies the glow of level rings. */
  rings: { value: 1, min: 0, max: 4 },
  brightness: { value: 1, min: 0, max: 3 },
  /** How steep relief makes the field look: 0 is flat. */
  relief: { value: 0.25, min: 0, max: 2 },
} as const;
export const bloomTintDefault = '#ffffff';
export type FlowAppearance = Readonly<{
  arrows: boolean;
  tracers: boolean;
  arrowDensity: number;
  arrowColor: string;
  tracerColor: string;
  tracerRadiusCss: number;
}>;
export type PhaseDensityAppearance = Readonly<{ densityBounds: readonly [number, number] }>;
export function copyFlowAppearance(appearance: FlowAppearance): FlowAppearance {
  return {
    arrows: appearance.arrows,
    tracers: appearance.tracers,
    arrowDensity: appearance.arrowDensity,
    arrowColor: appearance.arrowColor,
    tracerColor: appearance.tracerColor,
    tracerRadiusCss: appearance.tracerRadiusCss,
  };
}
export function copyPhaseDensityAppearance(appearance: PhaseDensityAppearance): PhaseDensityAppearance {
  return { densityBounds: [appearance.densityBounds[0], appearance.densityBounds[1]] };
}
export const lookPresets = [
  { id: 'recommended', name: 'Scene recommended', group: 'Scene' },
  { id: 'outline', name: 'Contour outlines', group: 'Overview' },
  { id: 'filled', name: 'Threshold fill', group: 'Overview' },
  { id: 'color-field', name: 'Color heatmap', group: 'Overview' },
  { id: 'topographic', name: 'Topographic', group: 'Overview' },
  { id: 'source-colors', name: 'Source colors', group: 'Overview' },
  { id: 'slope', name: 'Field slope direction', group: 'Cyclic' },
  { id: 'slope-magnitude', name: 'Direction × slope', group: 'Cyclic' },
  { id: 'wave-phase', name: 'Wave phase', group: 'Cyclic' },
  { id: 'phase-amplitude', name: 'Phase × amplitude', group: 'Cyclic' },
  { id: 'samples', name: 'Sample study', group: 'Study' },
  { id: 'art-neon', name: 'Neon lines', group: 'Art' },
  { id: 'art-ember', name: 'Ember field', group: 'Art' },
  { id: 'art-glass', name: 'Soft glass', group: 'Art' },
  { id: 'art-flow', name: 'Source flow', group: 'Art' },
] as const;
/** Relief lights a height. Colors that encode an angle would lose it, and a wrapped phase has no slope to light. */
export function reliefApplies(shading: FieldView, output: FieldRef): boolean {
  return (
    output.kind === 'scalar' &&
    (shading === 'heatmap' || shading === 'mix') &&
    !(output.output === 'amplitude' && output.projection.kind === 'phase')
  );
}
/** The scale shows a palette's range, or the cycle of an angle. Solid and Source colors have none. */
export function colorScaleKind(shading: FieldView, output: FieldRef): 'range' | 'cyclic' | undefined {
  // Vectors are drawn by direction and complex outputs by phase, whatever the shading.
  if (output.kind === 'vector' || output.kind === 'complex') {
    return 'cyclic';
  }
  return shading === 'heatmap'
    ? 'range'
    : shading === 'direction' || shading === 'phase'
      ? 'cyclic'
      : undefined;
}
/** Particles climb a slope, and a wrapped phase has none at its seam. */
export function particlesApply(output: FieldRef): boolean {
  return output.kind === 'scalar' && !(output.output === 'amplitude' && output.projection.kind === 'phase');
}
export function copyLook(profile: LookSettings): LookSettings {
  return {
    ...Object.fromEntries(lookKeys.map((key) => [key, profile[key]])),
    cyclicIntensity: profile.cyclicIntensity ?? 'magnitude',
    overlays: { ...profile.overlays },
    ...(profile.fixedColorBounds ? { fixedColorBounds: { ...profile.fixedColorBounds } } : {}),
  } as LookSettings;
}
export function createLook(id: string, reference?: LookReference): LookSettings {
  if (!lookPresets.some((look) => look.id === id)) {
    throw new Error(`Unknown look '${id}'`);
  }
  if (id === 'recommended') {
    if (!reference) {
      throw new Error('Recommended look requires a scene reference');
    }
    return copyLook(reference);
  }
  const signed = reference !== undefined && reference.bounds.min < 0;
  const look: LookSettings = {
    shading: 'shadingNone',
    cyclicIntensity: 'validity',
    palette: signed ? 'berlin' : 'viridis',
    colorRange: 'field',
    levelCount: 8,
    arrowDensity: 3,
    colorBoost: 0,
    coloredLevels: true,
    mixMode: 'weighted',
    levels: false,
    gradient: false,
    overlays: {
      contour: false,
      grid: false,
      points: false,
      values: false,
      markers: false,
      orbitPaths: false,
    },
  };
  switch (id) {
    case 'outline':
      look.overlays.contour = true;
      break;
    case 'filled':
      look.shading = 'solid';
      look.overlays.contour = true;
      break;
    case 'color-field':
      look.shading = 'heatmap';
      break;
    case 'topographic':
      look.shading = 'heatmap';
      look.palette = signed ? 'berlin' : 'batlow';
      look.levels = true;
      look.overlays.contour = true;
      break;
    case 'source-colors':
      look.shading = 'mix';
      break;
    case 'slope':
      look.shading = 'direction';
      look.gradient = true;
      break;
    case 'slope-magnitude':
      look.shading = 'direction';
      look.cyclicIntensity = 'magnitude';
      look.gradient = true;
      break;
    case 'wave-phase':
      look.shading = 'phase';
      break;
    case 'phase-amplitude':
      look.shading = 'phase';
      look.cyclicIntensity = 'magnitude';
      break;
    case 'samples':
      look.overlays = { ...look.overlays, contour: true, grid: true, points: true, values: true };
      break;
    // Art looks add effects that depart from the field's values; the others above stay plain. The settings are
    // first guesses for the user to judge (fx-re4.38).
    case 'art-neon':
      look.shading = 'heatmap';
      look.palette = signed ? 'berlin' : 'magma';
      look.levels = true;
      look.levelStyle = 'strength';
      look.overlays.contour = true;
      look.bloom = true;
      look.bloomLine = 22;
      look.bloomField = 0.15;
      look.bloomSpread = 24;
      look.bloomRings = 2;
      look.brightness = 0.85;
      look.brightnessAt = 'before';
      break;
    case 'art-ember':
      look.shading = 'heatmap';
      look.palette = signed ? 'berlin' : 'inferno';
      look.relief = true;
      look.bloom = true;
      look.bloomLine = 6;
      look.bloomField = 1.2;
      look.bloomThreshold = 0.05;
      look.bloomSpread = 60;
      look.bloomTint = '#ffb070';
      look.brightness = 1.15;
      look.brightnessAt = 'before';
      look.overlays.contour = true;
      break;
    case 'art-glass':
      look.shading = 'heatmap';
      look.palette = signed ? 'berlin' : 'cividis';
      look.levels = true;
      look.levelStyle = 'thicker';
      look.relief = true;
      look.bloom = true;
      look.bloomLine = 4;
      look.bloomField = 0.5;
      look.bloomThreshold = 0.3;
      look.bloomSpread = 120;
      look.bloomRings = 3;
      look.bloomTint = '#a8d4ff';
      break;
    case 'art-flow':
      look.shading = 'mix';
      look.relief = true;
      look.particles = true;
      look.bloom = true;
      look.bloomLine = 10;
      look.bloomField = 0.15;
      look.bloomThreshold = 0.5;
      look.bloomSpread = 40;
      look.brightness = 0.8;
      look.overlays.contour = true;
      break;
  }
  return look;
}
export function paletteDefaultBounds(id: string): { min: number; max: number } {
  return id === 'berlin' ? { min: -1, max: 1 } : { min: 0, max: 1 };
}
