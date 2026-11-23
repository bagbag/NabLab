import type { SourceColorMixMode } from './colors.ts';
import type { FieldRef } from './model/field-output.ts';
import {
  accepts,
  kindOf,
  reason,
  scaleKind,
  typeAfter,
  typeOf,
  type FieldDraw,
  type QuantityStep,
  type QuantityType,
} from './model/quantity';

export type { FieldDraw } from './model/quantity';
import { defaultProbeLine, defaultProbePoint } from './model/scalar-probes.ts';

/**
 * A layer's quantity, relative to the view's subject: the subject with `derive` appended (docs/layered-view.md).
 * Stage 2 has no absolute refs, so every layer draws from the subject's one evaluation.
 */
export type ViewQuantity = Readonly<{ from: 'view'; derive?: readonly QuantityStep[] }>;
/** A switch draws when present and not hidden; hidden keeps its tuning (Switches, docs/layered-view.md). */
type Switch = Readonly<{ hidden?: true }>;
export type FieldLayer = Switch &
  Readonly<{
    kind: 'field';
    quantity?: ViewQuantity;
    draw: FieldDraw;
    /** Cyclic and wave phase colours: `weight` (absent) dims them by the magnitude, `none` shows colour only. */
    cyclicWeight?: 'none' | 'weight';
    relief?: Switch & Readonly<{ strength?: number }>;
    /** Absent means on. */
    fadeUnresolved?: boolean;
    mixMode?: SourceColorMixMode;
  }>;
export type ContoursLayer = Switch &
  Readonly<{
    kind: 'contours';
    quantity?: ViewQuantity;
    threshold?: Switch & Readonly<{ color?: string }>;
    levels?: Switch &
      Readonly<{
        count?: number;
        spacing?: 'threshold' | 'log';
        style?: 'contrast' | 'strength' | 'thicker';
        /** Absent means palette-coloured. */
        colored?: boolean;
        glow?: number;
      }>;
    rings?: Switch & Readonly<{ spacing?: number; count?: number; width?: number; glow?: number }>;
  }>;
/** Gradient arrows on a scalar subject (`[gradient]`), velocity arrows on a Flow. `color` paints velocity arrows. */
export type ArrowsLayer = Switch &
  Readonly<{ kind: 'arrows'; quantity?: ViewQuantity; density?: number; color?: string }>;
export type RibbonsLayer = Switch &
  Readonly<{
    kind: 'ribbons';
    quantity?: ViewQuantity;
    follow?: 'even' | 'true' | 'fall';
    speed?: number;
    count?: number;
    tail?: number;
    width?: number;
    opacity?: number;
    lifetime?: number;
    coloring?: 'sign' | 'speed' | 'single';
    /** A #rrggbb color for One color. */
    color?: string;
    glow?: number;
    /** Degrees. */
    swirl?: number;
    strength?: number;
    start?: 'random' | 'sources' | 'point' | 'line';
    point?: readonly [number, number];
    line?: readonly [readonly [number, number], readonly [number, number]];
    birth?: RibbonBirth;
  }>;
export type CausticsLayer = Switch &
  Readonly<{ kind: 'caustics'; quantity?: ViewQuantity; depth?: number; index?: number; strength?: number }>;
export type AnalysisLayer = Switch &
  Readonly<{
    kind: 'analysis';
    quantity?: ViewQuantity;
    grid?: true;
    points?: true;
    values?: true;
    criticalPoints?: true;
    phaseSingularities?: true;
  }>;
export type Layer = FieldLayer | ContoursLayer | ArrowsLayer | RibbonsLayer | CausticsLayer | AnalysisLayer;
export type LayerKind = Layer['kind'];
export type LayerOf<K extends LayerKind> = Extract<Layer, { kind: K }>;
/** Storage and panel order; one layer per kind (validation rules, not shape: fx-cir1x). */
export const layerKinds: readonly LayerKind[] = [
  'field',
  'contours',
  'arrows',
  'ribbons',
  'caustics',
  'analysis',
];
/** The colour mapping of the quantity written in `quantity`; layers with that written quantity share it. */
export type Scale = Readonly<{
  quantity: ViewQuantity;
  palette?: string;
  colorRange?: 'field' | 'threshold' | 'fixed';
  fixedBounds?: Readonly<{ min: number; max: number }>;
  boost?: number;
  /** A phase drawing's brightness bounds over its density, and whether it fits them to the density instead (absent: fits). */
  weightBounds?: readonly [number, number];
  weightFit?: boolean;
}>;
export type Look = Readonly<{
  layers: readonly Layer[];
  scales?: readonly Scale[];
  effects?: Readonly<{
    bloom?: Switch &
      Readonly<{ line?: number; field?: number; threshold?: number; spread?: number; tint?: string }>;
    brightness?: Readonly<{ value?: number; at?: 'before' | 'after' }>;
  }>;
  frame?: Readonly<{
    gridUpscale?: 'b-spline' | 'catmull-rom';
    markers?: true;
    orbitPaths?: true;
    readout?: true;
    legend?: true;
  }>;
}>;
/** A preset's scene input: the scene's own Look (Scene recommended) and its value bounds. */
export type LookReference = Readonly<{ look: Look; bounds: Readonly<{ min: number; max: number }> }>;

export type FieldView = 'shadingNone' | 'solid' | 'heatmap' | 'mix' | 'phase' | 'direction';
/**
 * Today's renderer input, which the session packs from a view's Look (`passLook`) until stage 3 draws layers
 * directly. Absent keys mean the renderer's defaults, as their settings tables say.
 */
export type PassLook = {
  shading: FieldView;
  palette: string;
  colorRange: 'field' | 'threshold' | 'fixed';
  fixedColorBounds?: { min: number; max: number };
  cyclicIntensity?: 'validity' | 'magnitude';
  levelCount: number;
  arrowDensity: number;
  colorBoost: number;
  coloredLevels: boolean;
  levelSpacing?: 'threshold' | 'log';
  levelStyle?: 'contrast' | 'strength' | 'thicker';
  relief?: boolean;
  reliefStrength?: number;
  caustics?: boolean;
  causticDepth?: number;
  causticIndex?: number;
  causticStrength?: number;
  fadeUnresolved?: boolean;
  gridUpscale?: 'b-spline' | 'catmull-rom';
  bloom?: boolean;
  colorScale?: boolean;
  bloomLine?: number;
  bloomField?: number;
  bloomThreshold?: number;
  bloomSpread?: number;
  bloomTint?: string;
  contourColor?: string;
  bloomRings?: number;
  brightness?: number;
  brightnessAt?: 'before' | 'after';
  particles?: boolean;
  ribbonFollow?: 'even' | 'true' | 'fall';
  ribbonSpeed?: number;
  ribbonCount?: number;
  ribbonTail?: number;
  ribbonWidth?: number;
  ribbonOpacity?: number;
  ribbonLifetime?: number;
  ribbonColoring?: 'sign' | 'speed' | 'single';
  ribbonColor?: string;
  ribbonGlow?: number;
  ribbonSwirl?: number;
  ribbonStrength?: number;
  ribbonStart?: 'random' | 'sources' | 'point' | 'line';
  ribbonPoint?: readonly [number, number];
  ribbonLine?: readonly [readonly [number, number], readonly [number, number]];
  ribbonBirth?: RibbonBirth;
  offsetRings?: boolean;
  offsetRingSpacing?: number;
  offsetRingCount?: number;
  offsetRingWidth?: number;
  offsetRingGlow?: number;
  mixMode: SourceColorMixMode;
  overlays: {
    contour: boolean;
    grid: boolean;
    points: boolean;
    criticalPoints?: boolean;
    phaseSingularities?: boolean;
    readout?: boolean;
    values: boolean;
    markers: boolean;
    orbitPaths: boolean;
  };
  levels: boolean;
  gradient: boolean;
};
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

/** The subject itself: what an absent `quantity` means. */
export const viewQuantity: ViewQuantity = Object.freeze({ from: 'view' });
/** A scalar subject's slope, the vector gradient arrows draw. */
export const gradientQuantity: ViewQuantity = { from: 'view', derive: [{ op: 'gradient' }] };
/** The direction of a scalar subject's slope, an angle the cyclic Field draws. */
export const slopeQuantity: ViewQuantity = {
  from: 'view',
  derive: [{ op: 'gradient' }, { op: 'direction' }],
};
/** Written quantities compare by their chain; an absent `derive` equals an empty one. */
export function sameQuantity(a: ViewQuantity | undefined, b: ViewQuantity | undefined): boolean {
  return JSON.stringify(a?.derive ?? []) === JSON.stringify(b?.derive ?? []);
}
/** The type `quantity` has on `subject`; undefined where a step refuses it. */
export function quantityType(
  subject: FieldRef,
  quantity: ViewQuantity | undefined,
): QuantityType | undefined {
  return typeAfter(typeOf(subject), quantity?.derive ?? []);
}
export function layerOf<K extends LayerKind>(look: Look, kind: K): LayerOf<K> | undefined {
  return look.layers.find((layer): layer is LayerOf<K> => layer.kind === kind);
}
/** A switch that draws: present and not hidden. */
export function on(value: Switch | undefined): boolean {
  return value !== undefined && value.hidden !== true;
}
/** The scale written for `quantity`, if any. */
export function scaleOf(look: Look, quantity: ViewQuantity | undefined): Scale | undefined {
  return look.scales?.find((scale) => sameQuantity(scale.quantity, quantity));
}
/**
 * The quantity whose scale colours the picture: the Field's when it paints a palette, else the levels'. A cycle
 * draws with its own colours. Stage 2 has one palette per view (docs/layered-view.md, Scales).
 */
export function colorQuantity(look: Look): ViewQuantity {
  const field = layerOf(look, 'field');
  return field && field.draw === 'palette'
    ? (field.quantity ?? viewQuantity)
    : (layerOf(look, 'contours')?.quantity ?? viewQuantity);
}
/** The scale `colorQuantity` uses, with absent settings filled in. */
export function colorScaleOf(look: Look) {
  const scale = scaleOf(look, colorQuantity(look));
  return {
    palette: scale?.palette ?? 'viridis',
    colorRange: scale?.colorRange ?? 'field',
    fixedBounds: scale?.fixedBounds,
    boost: scale?.boost ?? 0,
  } as const;
}

/** Why a layer of `look` does not draw on `subject`, or undefined when it does (or is off). */
export function layerReason(layer: Layer, subject: FieldRef): string | undefined {
  const type = quantityType(subject, layer.quantity);
  const drawing =
    layer.kind === 'field'
      ? layer.draw
      : layer.kind === 'analysis'
        ? layer.phaseSingularities && !(layer.grid || layer.points || layer.values || layer.criticalPoints)
          ? 'phase-singularities'
          : 'analysis'
        : layer.kind;
  if (layer.kind === 'analysis' && accepts('phase-singularities', type)) {
    return undefined;
  }
  return reason(drawing, type, typeOf(subject));
}
export const layerNames: Readonly<Record<LayerKind, string>> = {
  field: 'Field',
  contours: 'Contours',
  arrows: 'Arrows',
  ribbons: 'Ribbons',
  caustics: 'Caustics',
  analysis: 'Analysis',
};

/** What the session hands today's renderer for one view (docs/layered-view.md, Renderer, stage 2). */
export type PassInputs = Readonly<{
  look: PassLook;
  flow?: Readonly<{ appearance: FlowAppearance }>;
  phaseDensityBounds?: readonly [number, number];
  phaseDensityFit?: boolean;
}>;
/**
 * Packs `look` on `subject` into today's pass inputs. Each layer draws only where its quantity type-checks
 * (`accepts`); one that does not stays undrawn, and the panel shows its reason. X-ray adds the analysis grid, point
 * classes and sample values to a scalar view; the renderer adds the real marching squares line itself.
 */
export function passLook(look: Look, subject: FieldRef, xray = false): PassInputs {
  const subjectType = typeOf(subject);
  const drawn = <K extends LayerKind>(kind: K): LayerOf<K> | undefined => {
    const layer = layerOf(look, kind);
    return layer && on(layer) ? layer : undefined;
  };
  const typeOfLayer = (layer: Layer | undefined) => layer && quantityType(subject, layer.quantity);
  const field = drawn('field'),
    fieldType = typeOfLayer(field);
  let shading: FieldView = 'shadingNone';
  let palette: string | undefined;
  if (field) {
    const steps = field.quantity?.derive ?? [];
    switch (field.draw) {
      case 'palette':
      case 'threshold-fill':
      case 'source-colors':
      case 'wave-phase':
        if (accepts(field.draw, fieldType)) {
          shading = (
            {
              palette: 'heatmap',
              'threshold-fill': 'solid',
              'source-colors': 'mix',
              'wave-phase': 'phase',
            } as const
          )[field.draw];
        }
        break;
      case 'cyclic':
        if (accepts('cyclic', fieldType)) {
          if (steps.at(-1)?.op === 'direction') {
            shading = 'direction';
          } else if (subjectType === 'complex' && steps.length === 1 && steps[0]!.op === 'phase') {
            // The phase × density drawing of a complex output.
            shading = 'heatmap';
          } else if (steps.length === 0) {
            // An angle output is its own phase: the heatmap with the cyclic palette.
            shading = 'heatmap';
            palette = 'twilight';
          }
        }
        break;
    }
  }
  const scale = colorScaleOf(look);
  const contours = drawn('contours'),
    contoursOn = contours !== undefined && accepts('contours', typeOfLayer(contours)),
    levels = contours?.levels,
    rings = contours?.rings,
    threshold = contours?.threshold;
  const arrows = drawn('arrows'),
    arrowsOn = arrows !== undefined && accepts('arrows', typeOfLayer(arrows));
  const ribbons = drawn('ribbons'),
    ribbonsOn = ribbons !== undefined && accepts('ribbons', typeOfLayer(ribbons));
  const caustics = drawn('caustics'),
    causticsOn = caustics !== undefined && accepts('caustics', typeOfLayer(caustics));
  const analysis = drawn('analysis'),
    analysisType = typeOfLayer(analysis),
    analysisOn = analysis !== undefined && accepts('analysis', analysisType),
    xrayed = xray && kindOf(subject) === 'scalar';
  const reliefOn = field !== undefined && on(field.relief) && reliefApplies(field, subject);
  const bloom = look.effects?.bloom,
    brightness = look.effects?.brightness,
    frame = look.frame;
  const vectorSubject = subjectType === 'vector';
  const pass: PassLook = {
    shading,
    palette: palette ?? scale.palette,
    colorRange: scale.colorRange,
    ...(scale.fixedBounds ? { fixedColorBounds: { ...scale.fixedBounds } } : {}),
    cyclicIntensity: field?.cyclicWeight === 'none' ? 'validity' : 'magnitude',
    levelCount: levels?.count ?? 8,
    arrowDensity: arrows?.density ?? 3,
    colorBoost: scale.boost,
    coloredLevels: levels?.colored ?? true,
    ...(levels?.spacing ? { levelSpacing: levels.spacing } : {}),
    ...(levels?.style ? { levelStyle: levels.style } : {}),
    relief: reliefOn,
    ...(field?.relief?.strength === undefined ? {} : { reliefStrength: field.relief.strength }),
    caustics: causticsOn,
    ...(caustics?.depth === undefined ? {} : { causticDepth: caustics.depth }),
    ...(caustics?.index === undefined ? {} : { causticIndex: caustics.index }),
    ...(caustics?.strength === undefined ? {} : { causticStrength: caustics.strength }),
    ...(field?.fadeUnresolved === undefined ? {} : { fadeUnresolved: field.fadeUnresolved }),
    ...(frame?.gridUpscale ? { gridUpscale: frame.gridUpscale } : {}),
    bloom: on(bloom),
    colorScale: frame?.legend === true,
    ...(bloom?.line === undefined ? {} : { bloomLine: bloom.line }),
    ...(bloom?.field === undefined ? {} : { bloomField: bloom.field }),
    ...(bloom?.threshold === undefined ? {} : { bloomThreshold: bloom.threshold }),
    ...(bloom?.spread === undefined ? {} : { bloomSpread: bloom.spread }),
    ...(bloom?.tint === undefined ? {} : { bloomTint: bloom.tint }),
    ...(threshold?.color === undefined ? {} : { contourColor: threshold.color }),
    ...(levels?.glow === undefined ? {} : { bloomRings: levels.glow }),
    ...(brightness?.value === undefined ? {} : { brightness: brightness.value }),
    ...(brightness?.at === undefined ? {} : { brightnessAt: brightness.at }),
    particles: ribbonsOn,
    ...(ribbons ? ribbonKeys(ribbons) : {}),
    offsetRings: contoursOn && on(rings),
    ...(rings?.spacing === undefined ? {} : { offsetRingSpacing: rings.spacing }),
    ...(rings?.count === undefined ? {} : { offsetRingCount: rings.count }),
    ...(rings?.width === undefined ? {} : { offsetRingWidth: rings.width }),
    ...(rings?.glow === undefined ? {} : { offsetRingGlow: rings.glow }),
    mixMode: field?.mixMode ?? 'weighted',
    overlays: {
      contour: contoursOn && on(threshold),
      grid: xrayed || (analysisOn && analysis.grid === true),
      points: xrayed || (analysisOn && analysis.points === true),
      criticalPoints: analysisOn && analysis.criticalPoints === true,
      phaseSingularities:
        analysis !== undefined &&
        accepts('phase-singularities', analysisType) &&
        analysis.phaseSingularities === true,
      readout: frame?.readout === true,
      values: xrayed || (analysisOn && analysis.values === true),
      markers: frame?.markers === true,
      orbitPaths: frame?.orbitPaths === true,
    },
    levels: contoursOn && on(levels),
    gradient: arrowsOn && !vectorSubject,
  };
  const weight = subjectType === 'complex' ? scaleOf(look, field?.quantity) : undefined;
  return {
    look: pass,
    ...(vectorSubject
      ? {
          flow: {
            appearance: {
              arrows: arrowsOn,
              arrowDensity: arrows?.density ?? 3,
              arrowColor: arrows?.color ?? contourColorDefault,
            },
          },
        }
      : {}),
    ...(subjectType === 'complex'
      ? {
          phaseDensityBounds: weight?.weightBounds ?? [0, 1],
          ...(weight?.weightFit !== false ? { phaseDensityFit: true } : {}),
        }
      : {}),
  };
}
function ribbonKeys(ribbons: RibbonsLayer): Partial<PassLook> {
  const keys: Partial<PassLook> = {};
  const pairs = [
    ['ribbonFollow', ribbons.follow],
    ['ribbonSpeed', ribbons.speed],
    ['ribbonCount', ribbons.count],
    ['ribbonTail', ribbons.tail],
    ['ribbonWidth', ribbons.width],
    ['ribbonOpacity', ribbons.opacity],
    ['ribbonLifetime', ribbons.lifetime],
    ['ribbonColoring', ribbons.coloring],
    ['ribbonColor', ribbons.color],
    ['ribbonGlow', ribbons.glow],
    ['ribbonSwirl', ribbons.swirl],
    ['ribbonStrength', ribbons.strength],
    ['ribbonStart', ribbons.start],
    ['ribbonPoint', ribbons.point],
    ['ribbonLine', ribbons.line],
    ['ribbonBirth', ribbons.birth],
  ] as const;
  for (const [key, value] of pairs) {
    if (value !== undefined) {
      (keys as Record<string, unknown>)[key] = value;
    }
  }
  return keys;
}
/** Whether the Field's Relief lights it: a quantity relief accepts, painted by the palette or source colors. */
export function reliefApplies(field: FieldLayer, subject: FieldRef): boolean {
  return (
    (field.draw === 'palette' || field.draw === 'source-colors') &&
    accepts('relief', quantityType(subject, field.quantity))
  );
}
/**
 * The legend's kind for `look` on `subject`: the scale kind of the quantity the Field colours (`scaleKind`), or a
 * cycle for wave phase, a drawing of the wave formulas' phase rather than a quantity. None where the Field draws
 * no colour scale (threshold fill, source colors, nothing).
 */
export function colorScaleKind(look: Look, subject: FieldRef): 'range' | 'cyclic' | undefined {
  const { shading } = passLook(look, subject).look;
  return shading === 'phase'
    ? 'cyclic'
    : shading === 'heatmap' || shading === 'direction'
      ? scaleKind(quantityType(subject, layerOf(look, 'field')?.quantity))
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
export function ribbonLook(look: PassLook, output: FieldRef, sourceCount = 0): RibbonLook {
  const flow = kindOf(output) === 'vector',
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
export function offsetRingLook(look: PassLook): OffsetRingLook | undefined {
  return look.offsetRings === true
    ? {
        spacing: look.offsetRingSpacing ?? offsetRingSettings.spacing.value,
        count: look.offsetRingCount ?? offsetRingSettings.count.value,
        width: look.offsetRingWidth ?? offsetRingSettings.width.value,
        glow: look.offsetRingGlow ?? offsetRingSettings.glow.value,
      }
    : undefined;
}
/**
 * A change to a Look, applied to each targeted view so views keep what they differ in (multi-view edits send only
 * what changed). A layer, nested switch or group merges key by key; `undefined` removes a key and `null` a layer
 * or group; anything else replaces. `scale` edits the scale written for its `quantity` (absent: the subject).
 */
export type LookPatch = Readonly<{
  layers?: Readonly<{ [K in LayerKind]?: Patch<Omit<LayerOf<K>, 'kind'>> | null }>;
  scale?: Readonly<{ quantity?: ViewQuantity }> & Patch<Omit<Scale, 'quantity'>>;
  effects?: Readonly<{
    bloom?: Patch<NonNullable<NonNullable<Look['effects']>['bloom']>> | null;
    brightness?: Patch<NonNullable<NonNullable<Look['effects']>['brightness']>> | null;
  }>;
  frame?: Patch<NonNullable<Look['frame']>>;
}>;
type Nested = 'relief' | 'threshold' | 'levels' | 'rings';
type Patch<T> = {
  readonly [K in keyof T]?: K extends Nested ? Patch<NonNullable<T[K]>> | undefined : T[K] | undefined;
};
const nested: readonly string[] = ['relief', 'threshold', 'levels', 'rings'];
function merge<T extends object>(base: T | undefined, patch: object, deep: readonly string[] = []): T {
  const next: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === null) {
      delete next[key];
    } else if (deep.includes(key)) {
      next[key] = merge(next[key] as object | undefined, value as object);
    } else {
      next[key] = value;
    }
  }
  return next as T;
}
const emptyToAbsent = <T extends object>(value: T): T | undefined =>
  Object.keys(value).length ? value : undefined;
export function patchLook(look: Look, patch: LookPatch): Look {
  let layers = look.layers;
  for (const kind of layerKinds) {
    if (!patch.layers || !(kind in patch.layers)) {
      continue;
    }
    const change = patch.layers[kind],
      current = layerOf(look, kind);
    if (change === null || change === undefined) {
      layers = layers.filter((layer) => layer.kind !== kind);
      continue;
    }
    const base = current ?? ({ kind, ...(kind === 'field' ? { draw: 'palette' } : {}) } as Layer);
    const layer = merge<Layer>(base, change, nested);
    layers = layerKinds.flatMap((each) =>
      each === kind ? [layer] : layers.filter((other) => other.kind === each),
    );
  }
  let scales = look.scales;
  if (patch.scale) {
    const { quantity = viewQuantity, ...change } = patch.scale;
    const current = scaleOf(look, quantity);
    const scale = merge<Scale>(current ?? { quantity: copyQuantity(quantity) }, change);
    scales = current ? scales!.map((each) => (each === current ? scale : each)) : [...(scales ?? []), scale];
  }
  const effects = patch.effects
    ? emptyToAbsent(merge<NonNullable<Look['effects']>>(look.effects, patch.effects, ['bloom', 'brightness']))
    : look.effects;
  const frame = patch.frame
    ? emptyToAbsent(merge<NonNullable<Look['frame']>>(look.frame, patch.frame))
    : look.frame;
  return {
    layers,
    ...(scales?.length ? { scales } : {}),
    ...(effects ? { effects } : {}),
    ...(frame ? { frame } : {}),
  };
}
function copyQuantity(quantity: ViewQuantity): ViewQuantity {
  return quantity.derive?.length
    ? { from: 'view', derive: quantity.derive.map((step) => ({ ...step })) }
    : { from: 'view' };
}
/** Looks are plain data once validated; a copy shares nothing with its source. */
export function copyLook(look: Look): Look {
  return structuredClone(look);
}
/** The plain base of every preset but Scene recommended: nothing drawn yet, the readout on, the subject's palette. */
function plainLook(palette: string, art: boolean): Look {
  return patchLook(
    { layers: [] },
    {
      scale: { palette },
      frame: { readout: true },
      // Plain looks keep particles on the field itself: no swirl (fx-ktv). Art looks keep the default turn.
      ...(art ? {} : { layers: { ribbons: { hidden: true, swirl: 0 } } }),
    },
  );
}
/**
 * A preset's Look. Presets hold view-relative quantities only, so each moves to any scene; a drawing that does not
 * apply to a subject stays undrawn there with its reason. Scene recommended is the scene's own Look.
 */
export function createLook(id: string, reference?: LookReference): Look {
  const preset = lookPresets.find((look) => look.id === id);
  if (!preset) {
    throw new Error(`Unknown look '${id}'`);
  }
  if (id === 'recommended') {
    if (!reference) {
      throw new Error('Recommended look requires a scene reference');
    }
    return copyLook(reference.look);
  }
  const signed = reference !== undefined && reference.bounds.min < 0;
  const art = preset.group === 'Art';
  // Art looks add effects that depart from the field's values and keep the scene's palette; settings come from the
  // user's picks on the art sheets (fx-ykwm).
  const base = plainLook(
    art && reference ? colorScaleOf(reference.look).palette : signed ? 'berlin' : 'viridis',
    art,
  );
  const threshold = { threshold: {} };
  const bloom = (line: number, field: number, threshold: number, spread: number, tint: string) => ({
    bloom: { line, field, threshold, spread, tint },
  });
  const patches: Record<Exclude<(typeof lookPresets)[number]['id'], 'recommended'>, LookPatch> = {
    outline: { layers: { contours: threshold } },
    filled: { layers: { field: { draw: 'threshold-fill' }, contours: threshold } },
    'color-field': { layers: { field: { draw: 'palette' } } },
    topographic: {
      layers: { field: { draw: 'palette' }, contours: { threshold: {}, levels: {} } },
      scale: { palette: signed ? 'berlin' : 'batlow' },
    },
    'source-colors': { layers: { field: { draw: 'source-colors' } } },
    slope: {
      layers: {
        field: { draw: 'cyclic', quantity: slopeQuantity, cyclicWeight: 'none' },
        arrows: { quantity: gradientQuantity },
      },
    },
    'slope-magnitude': {
      layers: { field: { draw: 'cyclic', quantity: slopeQuantity }, arrows: { quantity: gradientQuantity } },
    },
    'wave-phase': { layers: { field: { draw: 'wave-phase', cyclicWeight: 'none' } } },
    'phase-amplitude': { layers: { field: { draw: 'wave-phase' } } },
    samples: { layers: { contours: threshold, analysis: { grid: true, points: true, values: true } } },
    'art-glow': {
      layers: { field: { draw: 'palette' }, contours: { threshold: {}, levels: { style: 'contrast' } } },
      effects: bloom(2, 0.05, 0.3, 20, '#ffffff'),
    },
    'art-warm': {
      layers: {
        field: { draw: 'palette', relief: { strength: 0.25 } },
        contours: { threshold: {}, levels: { style: 'strength' } },
      },
      effects: bloom(1, 0.1, 0.4, 15, '#ffb070'),
    },
    'art-cool': {
      layers: {
        field: { draw: 'palette', relief: { strength: 0.3 } },
        contours: { threshold: {}, levels: { style: 'thicker' } },
      },
      effects: bloom(2, 0.05, 0.3, 20, '#a8d4ff'),
    },
    'art-flow': {
      layers: { field: { draw: 'source-colors', relief: {} }, contours: threshold, ribbons: {} },
      effects: { bloom: { line: 2, field: 0.05, threshold: 0.3, spread: 20 }, brightness: { value: 0.8 } },
    },
  };
  return patchLook(base, patches[preset.id as keyof typeof patches]);
}
export function paletteDefaultBounds(id: string): { min: number; max: number } {
  return id === 'berlin' ? { min: -1, max: 1 } : { min: 0, max: 1 };
}
