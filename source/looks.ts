import type { FieldRef } from './model/field-output.ts';
import { defaultProbeLine, defaultProbePoint } from './model/scalar-probes.ts';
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
  'caustics',
  'causticDepth',
  'causticIndex',
  'causticStrength',
  'fadeUnresolved',
  'gridUpscale',
  'bloom',
  'colorScale',
  'bloomLine',
  'bloomField',
  'bloomThreshold',
  'bloomSpread',
  'bloomTint',
  'contourColor',
  'bloomRings',
  'brightness',
  'brightnessAt',
  'particles',
  'ribbonFollow',
  'ribbonSpeed',
  'ribbonCount',
  'ribbonTail',
  'ribbonWidth',
  'ribbonOpacity',
  'ribbonLifetime',
  'ribbonColoring',
  'ribbonColor',
  'ribbonGlow',
  'ribbonSwirl',
  'ribbonStrength',
  'ribbonStart',
  'ribbonPoint',
  'ribbonLine',
  'ribbonBirth',
  'offsetRings',
  'offsetRingSpacing',
  'offsetRingCount',
  'offsetRingWidth',
  'offsetRingGlow',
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
/** Grid upscale choices (wave and quantum pictures); an absent setting means the first. */
export const gridUpscales = [
  { id: 'b-spline', name: 'Smooth (B-spline)' },
  { id: 'catmull-rom', name: 'Faceted (Catmull-Rom)' },
] as const;
export const levelDefaults = { spacing: 'threshold', style: 'contrast' } as const;
/** Level lines are white on Color heatmap, where the palette color would match the field beneath. */
export function coloredLevelsApply(shading: FieldView): boolean {
  return shading !== 'heatmap';
}
/** What an absent bloom, brightness or relief strength setting means, and the range each may take. */
export const bloomSettings = {
  line: { value: 2, min: 0, max: 30 },
  field: { value: 0.05, min: 0, max: 2 },
  threshold: { value: 0.3, min: 0, max: 1 },
  /** Blur radius in CSS pixels. */
  spread: { value: 20, min: 4, max: 120 },
  /** Multiplies the glow of level rings. */
  rings: { value: 1, min: 0, max: 4 },
  brightness: { value: 1, min: 0, max: 3 },
  /** How steep relief makes the field look: 0 is flat. */
  relief: { value: 0.25, min: 0, max: 2 },
} as const;
/** What an absent caustics setting means, and the range each may take. */
export const causticSettings = {
  /** How far under the zero height the floor lies, in world units. */
  depth: { value: 0.1, min: 0.01, max: 1 },
  /** Refractive index of the medium under the surface; 1.33 is water. */
  index: { value: 1.33, min: 1.05, max: 2.5 },
  /** Brightness of an undisturbed floor; a focus is brighter by the area it gathers. */
  strength: { value: 0.15, min: 0, max: 2 },
} as const;
export const bloomTintDefault = '#ffffff';
/** The threshold contour line's color when a Look sets none. */
export const contourColorDefault = '#75f1d1';
export type FlowAppearance = Readonly<{
  arrows: boolean;
  arrowDensity: number;
  arrowColor: string;
}>;
export type PhaseDensityAppearance = Readonly<{
  densityBounds: readonly [number, number];
  /** Brightness follows the density's remembered range (Fit field's) instead of the typed bounds; absent in older saves. */
  densityFit?: boolean;
}>;
/** Copies only current keys, so the dot tracer settings of old recipes drop out. */
export function copyFlowAppearance(appearance: FlowAppearance): FlowAppearance {
  return {
    arrows: appearance.arrows,
    arrowDensity: appearance.arrowDensity,
    arrowColor: appearance.arrowColor,
  };
}
export function copyPhaseDensityAppearance(appearance: PhaseDensityAppearance): PhaseDensityAppearance {
  return {
    densityBounds: [appearance.densityBounds[0], appearance.densityBounds[1]],
    ...(appearance.densityFit === undefined ? {} : { densityFit: appearance.densityFit }),
  };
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
  { id: 'art-glow', name: 'Glow lines', group: 'Art' },
  { id: 'art-warm', name: 'Warm relief', group: 'Art' },
  { id: 'art-cool', name: 'Cool glass', group: 'Art' },
  { id: 'art-flow', name: 'Source flow', group: 'Art' },
] as const;
/**
 * The drawings each output type accepts; a type not listed accepts all. A Flow is drawn by direction whatever its
 * Look says (`drawnLook`, runtime/field-session.ts: keep the two in step), so the others would do nothing.
 */
const acceptedShadings: Partial<Record<FieldRef['kind'], readonly FieldView[]>> = { vector: ['direction'] };
/** Why `shading` does nothing for `output`, or null when it applies. */
export function shadingTypeReason(shading: FieldView, output: FieldRef): string | null {
  return acceptedShadings[output.kind]?.includes(shading) === false
    ? 'A Flow is drawn by direction. Pick its speed, divergence or curl to shade it.'
    : null;
}
/** Relief lights a height. Colors that encode an angle would lose it, and a wrapped phase has no slope to light. */
export function reliefApplies(shading: FieldView, output: FieldRef): boolean {
  return (
    output.kind === 'scalar' &&
    (shading === 'heatmap' || shading === 'mix') &&
    !(output.output === 'amplitude' && output.projection.kind === 'phase')
  );
}
/** Caustics bend light through a height. A wrapped phase is no height, and other outputs have none. */
export function causticsApply(output: FieldRef): boolean {
  return output.kind === 'scalar' && !(output.output === 'amplitude' && output.projection.kind === 'phase');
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
/** What an absent ribbon setting means, and the range each may take. Follow and swirl depend on the output. */
export const ribbonSettings = {
  /** Multiplies the step. */
  speed: { value: 1, min: 0.1, max: 5 },
  /** Particles over the spawn area, the view grown to 1.54 times its area; 1400 keeps about 900 in view. */
  count: { value: 1400, min: 100, max: 10000 },
  /** Points per trail. */
  tail: { value: 40, min: 2, max: 120 },
  /** CSS pixels. */
  width: { value: 1, min: 0.5, max: 8 },
  opacity: { value: 0.6, min: 0, max: 1 },
  /** Seconds of the longest life; lives spread from 50/160 of it up to it. */
  lifetime: { value: 160 / 60, min: 0.2, max: 10 },
  /** Emission the ribbons give bloom; 0 covers what they cross instead. */
  glow: { value: 0, min: 0, max: 1 },
  /** Degrees the motion turns from the slope or velocity; 90 follows contours. Fall ignores it. */
  swirl: { min: 0, max: 90 },
  /** Fall's acceleration per unit of world slope: the field read as a potential times this. */
  strength: { value: 1, min: 0.01, max: 100 },
  /** Where Point and Line start when none was placed: the probes' defaults. */
  point: defaultProbePoint,
  line: defaultProbeLine,
  /** A beam's speed in world units per scene second. */
  birthSpeed: { value: 0.5, min: 0.01, max: 5 },
  /** World radius around a source or the point that births start in, at zoom 1; divides by zoom like a step. */
  spread: 0.02,
} as const;
/**
 * Even caps the pace at one step on screen (slopes slow toward flat ground below it); true moves by the field's
 * own size: a Flow's velocity, or a pace growing with the slope past that cap. Fall keeps a velocity and
 * accelerates down the slope by the strength, so ribbons orbit wells; a Flow has no slope, so it follows truly.
 */
export const ribbonFollows = [
  { id: 'even', name: 'Even speed' },
  { id: 'true', name: 'True speed' },
  { id: 'fall', name: 'Fall' },
] as const;
/** Where births start; Sources falls back to Random in a scene without sources (fx-cik). */
export const ribbonStarts = [
  { id: 'random', name: 'Random' },
  { id: 'sources', name: 'Sources' },
  { id: 'point', name: 'Point' },
  { id: 'line', name: 'Line' },
] as const;
/**
 * Beam direction in radians and orbit sense 1 both turn counter-clockwise on screen (90 degrees points up);
 * speed in world units per scene second.
 */
export type RibbonBirth =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'beam'; direction: number; speed: number }>
  | Readonly<{ kind: 'orbit'; sense: 1 | -1 }>;
/** Fall births, in the order the shader indexes them. */
export const ribbonBirths = [
  { id: 'none', name: 'None' },
  { id: 'beam', name: 'Beam' },
  { id: 'orbit', name: 'Orbit' },
] as const;
export const ribbonColorings = [
  { id: 'sign', name: 'Field sign' },
  { id: 'speed', name: 'Speed' },
  { id: 'single', name: 'One color' },
] as const;
/** The cool tint, which flows have no sign to leave. */
export const ribbonColorDefault = '#d6e8ff';
export type RibbonLook = Readonly<{
  follow: 'even' | 'true' | 'fall';
  speed: number;
  count: number;
  tail: number;
  width: number;
  opacity: number;
  lifetime: number;
  coloring: 'sign' | 'speed' | 'single';
  color: string;
  glow: number;
  swirl: number;
  strength: number;
  /** Never sources without any: `ribbonLook` falls back to random. */
  start: 'random' | 'sources' | 'point' | 'line';
  point: readonly [number, number];
  line: readonly [readonly [number, number], readonly [number, number]];
  birth: RibbonBirth;
}>;
/** Absent settings filled in. Flows default to true speed and no swirl; slopes to even speed and the prototype's
 * 0.8 swirl, a turn of atan(0.8). Fall on a Flow follows truly. Fall runs at speed 1, so falling ribbons advance
 * the scene's time (fx-yino); this also keeps their fade and colour unit. */
export function ribbonLook(look: LookSettings, output: FieldRef, sourceCount = 0): RibbonLook {
  const flow = output.kind === 'vector',
    stored = look.ribbonFollow ?? (flow ? 'true' : 'even'),
    follow = flow && stored === 'fall' ? 'true' : stored;
  return {
    follow,
    speed: follow === 'fall' ? 1 : (look.ribbonSpeed ?? ribbonSettings.speed.value),
    count: look.ribbonCount ?? ribbonSettings.count.value,
    tail: look.ribbonTail ?? ribbonSettings.tail.value,
    width: look.ribbonWidth ?? ribbonSettings.width.value,
    opacity: look.ribbonOpacity ?? ribbonSettings.opacity.value,
    lifetime: look.ribbonLifetime ?? ribbonSettings.lifetime.value,
    coloring: look.ribbonColoring ?? 'sign',
    color: look.ribbonColor ?? ribbonColorDefault,
    glow: look.ribbonGlow ?? ribbonSettings.glow.value,
    swirl: look.ribbonSwirl ?? (flow ? 0 : (Math.atan(0.8) * 180) / Math.PI),
    strength: look.ribbonStrength ?? ribbonSettings.strength.value,
    start: look.ribbonStart === 'sources' && sourceCount === 0 ? 'random' : (look.ribbonStart ?? 'random'),
    point: look.ribbonPoint ?? ribbonSettings.point,
    line: look.ribbonLine ?? ribbonSettings.line,
    birth: follow === 'fall' ? (look.ribbonBirth ?? { kind: 'none' }) : { kind: 'none' },
  };
}
/** What an absent offset ring setting means, and the range each may take. */
export const offsetRingSettings = {
  /** World units between rings; a scene spans about 1. */
  spacing: { value: 0.03, min: 0.002, max: 1 },
  count: { value: 4, min: 1, max: 24 },
  /** CSS pixels. */
  width: { value: 1, min: 0.5, max: 6 },
  /** Emission the rings give bloom. */
  glow: { value: 0.5, min: 0, max: 1 },
} as const;
export type OffsetRingLook = Readonly<{ spacing: number; count: number; width: number; glow: number }>;
/** Absent settings filled in; undefined when the Look draws no rings. */
export function offsetRingLook(look: LookSettings): OffsetRingLook | undefined {
  return look.offsetRings === true
    ? {
        spacing: look.offsetRingSpacing ?? offsetRingSettings.spacing.value,
        count: look.offsetRingCount ?? offsetRingSettings.count.value,
        width: look.offsetRingWidth ?? offsetRingSettings.width.value,
        glow: look.offsetRingGlow ?? offsetRingSettings.glow.value,
      }
    : undefined;
}
/** Particles climb a scalar's slope or ride a Flow's velocity; a wrapped phase has no slope at its seam. */
export function particlesApply(output: FieldRef): boolean {
  return (
    output.kind === 'vector' ||
    (output.kind === 'scalar' && !(output.output === 'amplitude' && output.projection.kind === 'phase'))
  );
}
/** Phase singularities are marked on complex outputs. */
export function singularitiesApply(output: FieldRef): boolean {
  return output.kind === 'complex';
}
/**
 * What X-ray adds to a scalar view's Look: the analysis grid, point classes and sample values. The renderer adds
 * the real marching squares threshold line for an X-ray request, whatever the Look's contour mode.
 */
export function xrayLook(look: LookSettings): LookSettings {
  return { ...look, overlays: { ...look.overlays, grid: true, points: true, values: true } };
}
export function copyLook(profile: LookSettings): LookSettings {
  return {
    ...Object.fromEntries(lookKeys.map((key) => [key, profile[key]])),
    cyclicIntensity: profile.cyclicIntensity ?? 'magnitude',
    overlays: { ...profile.overlays },
    ...(profile.ribbonPoint ? { ribbonPoint: [...profile.ribbonPoint] } : {}),
    ...(profile.ribbonBirth ? { ribbonBirth: { ...profile.ribbonBirth } } : {}),
    ...(profile.ribbonLine ? { ribbonLine: [[...profile.ribbonLine[0]], [...profile.ribbonLine[1]]] } : {}),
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
    // Art looks add effects that depart from the field's values; the others above stay plain. They keep the
    // scene's palette. Settings come from the user's picks on the art sheets (fx-ykwm).
    case 'art-glow':
      look.shading = 'heatmap';
      look.palette = reference?.palette ?? look.palette;
      look.levels = true;
      look.levelStyle = 'contrast';
      look.overlays.contour = true;
      look.bloom = true;
      look.bloomLine = 2;
      look.bloomField = 0.05;
      look.bloomThreshold = 0.3;
      look.bloomSpread = 20;
      look.bloomTint = '#ffffff';
      break;
    case 'art-warm':
      look.shading = 'heatmap';
      look.palette = reference?.palette ?? look.palette;
      look.relief = true;
      look.reliefStrength = 0.25;
      look.levels = true;
      look.levelStyle = 'strength';
      look.overlays.contour = true;
      look.bloom = true;
      look.bloomLine = 1;
      look.bloomField = 0.1;
      look.bloomThreshold = 0.4;
      look.bloomSpread = 15;
      look.bloomTint = '#ffb070';
      break;
    case 'art-cool':
      look.shading = 'heatmap';
      look.palette = reference?.palette ?? look.palette;
      look.relief = true;
      look.reliefStrength = 0.3;
      look.levels = true;
      look.levelStyle = 'thicker';
      look.overlays.contour = true;
      look.bloom = true;
      look.bloomLine = 2;
      look.bloomField = 0.05;
      look.bloomThreshold = 0.3;
      look.bloomSpread = 20;
      look.bloomTint = '#a8d4ff';
      break;
    case 'art-flow':
      look.shading = 'mix';
      look.palette = reference?.palette ?? look.palette;
      look.relief = true;
      look.particles = true;
      look.bloom = true;
      look.bloomLine = 2;
      look.bloomField = 0.05;
      look.bloomThreshold = 0.3;
      look.bloomSpread = 20;
      look.brightness = 0.8;
      look.overlays.contour = true;
      break;
  }
  // Plain looks keep particles on the field itself: no swirl (fx-ktv). Art looks keep the default turn.
  if (lookPresets.find((preset) => preset.id === id)!.group !== 'Art') {
    look.ribbonSwirl = 0;
  }
  return look;
}
export function paletteDefaultBounds(id: string): { min: number; max: number } {
  return id === 'berlin' ? { min: -1, max: 1 } : { min: 0, max: 1 };
}
