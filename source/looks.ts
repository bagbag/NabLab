import { sourceFormulas } from './field.ts';
import type { FieldSource } from './field.ts';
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
  'relief',
  'bloom',
  'particles',
  'mixMode',
  'levels',
  'gradient',
  'overlays',
] as const;
export type LookSettings = Pick<SceneDefinition, (typeof lookKeys)[number]>;
export type LookReference = LookSettings & Readonly<{ bounds: SceneDefinition['bounds'] }>;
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
] as const;
/** Relief lights a height. Colors that encode an angle would lose it, and a wrapped phase has no slope to light. */
export function reliefApplies(shading: FieldView, output: FieldRef): boolean {
  return (
    output.kind === 'scalar' &&
    (shading === 'heatmap' || shading === 'mix') &&
    !(output.output === 'amplitude' && output.projection.kind === 'phase')
  );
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
  }
  return look;
}
export function lookAvailable(id: string, sources: FieldSource[], living: boolean): boolean {
  if (id === 'recommended' || id === 'source-colors') {
    return living;
  }
  if (id === 'wave-phase' || id === 'phase-amplitude') {
    return (
      living &&
      sources.some(
        (source) =>
          source.enabled !== false &&
          sourceFormulas.some((preset) => preset.id === source.shape && preset.supportsPhase),
      )
    );
  }
  return true;
}
export function paletteDefaultBounds(id: string): { min: number; max: number } {
  return id === 'berlin' ? { min: -1, max: 1 } : { min: 0, max: 1 };
}
