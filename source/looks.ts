import type { SourceColorMixMode } from './colors.ts';
import { remapFieldRef } from './model/field-ids.ts';
import { fieldRefKey, outputName, type FieldRef, type FieldSelection } from './model/field-output.ts';
import {
  accepts,
  defaultReading,
  kindOf,
  reason,
  scaleKind,
  scalarReadings,
  typeAfter,
  typeOf,
  type DrawStep,
  type Drawing,
  type FieldDraw,
  type QuantityStep,
  type QuantityType,
  type Step,
} from './model/quantity';

export type { FieldDraw } from './model/quantity';
import { defaultProbeLine, defaultProbePoint } from './model/scalar-probes.ts';

/** A quantity relative to the view's subject: the subject with `derive` appended (docs/layered-view.md). */
export type ViewQuantity = Readonly<{ from: 'view'; derive?: readonly QuantityStep[] }>;
/** Another native output of the view subject's object. Its derivation starts at that output. */
export type SubjectObjectQuantity = FieldSelection & Readonly<{ from: 'subject-object' }>;
export type QuantityRef = ViewQuantity | SubjectObjectQuantity | FieldRef;
export type OutputAvailable = (ref: FieldRef) => boolean;
/** A switch draws when present and not hidden; hidden keeps its tuning (Switches, docs/layered-view.md). */
type Switch = Readonly<{ hidden?: true }>;
export type FieldLayer = Switch &
  Readonly<{
    kind: 'field';
    quantity?: QuantityRef;
    draw: FieldDraw;
    /** Cyclic and wave phase colours: `weight` (absent) dims them by the magnitude, `none` shows colour only. */
    cyclicWeight?: 'none' | 'weight';
    relief?: Switch & Readonly<{ strength?: number }>;
    /** What the Schlieren drawing holds into the light; `schlierenSettings` says what an absent one means. */
    schlieren?: Readonly<{
      filter?: number;
      angle?: number;
      cut?: number;
      strength?: number;
    }>;
    /** Absent means on. */
    fadeUnresolved?: boolean;
    mixMode?: SourceColorMixMode;
  }>;
export type ContoursLayer = Switch &
  Readonly<{
    kind: 'contours';
    quantity?: QuantityRef;
    /** The ordinary threshold line's own value or the Depth output's wet boundary. */
    at?: number | '@grid.wet.threshold';
    threshold?: Switch & Readonly<{ color?: string }>;
    levels?: Switch &
      Readonly<{
        count?: number;
        spacing?: 'threshold' | 'log';
        style?: LevelStyle;
        /** Absent means palette-coloured. */
        colored?: boolean;
        glow?: number;
      }>;
    rings?: Switch & Readonly<{ spacing?: number; count?: number; width?: number; glow?: number }>;
  }>;
/** Gradient arrows on a scalar subject (`[gradient]`), velocity arrows on a Flow. `color` paints velocity arrows. */
export type ArrowsLayer = Switch &
  Readonly<{ kind: 'arrows'; quantity?: QuantityRef; density?: number; color?: string }>;
export type RibbonsLayer = Switch &
  Readonly<{
    kind: 'ribbons';
    quantity?: QuantityRef;
    follow?: RibbonFollow;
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
    /** Source-frame ring births also inherit the selected source's live velocity. Absent keeps legacy starts. */
    sourceRing?: Readonly<{ inner: number; outer: number }>;
    point?: readonly [number, number];
    line?: RibbonLine | '@gas.inlet';
    birth?: RibbonBirth;
  }>;
export type TrailsLayer = Switch &
  Readonly<{
    kind: 'trails';
    quantity?: never;
    seconds?: number;
    width?: number;
    opacity?: number;
    color?: string;
  }>;
export type CausticsLayer = Switch &
  Readonly<{ kind: 'caustics'; quantity?: QuantityRef; depth?: number; index?: number; strength?: number }>;
export type AnalysisLayer = Switch &
  Readonly<{
    kind: 'analysis';
    quantity?: QuantityRef;
    grid?: true;
    points?: true;
    values?: true;
    criticalPoints?: true;
    phaseSingularities?: true;
  }>;
export type Layer =
  | FieldLayer
  | ContoursLayer
  | ArrowsLayer
  | RibbonsLayer
  | TrailsLayer
  | CausticsLayer
  | AnalysisLayer;
export type LayerKind = Layer['kind'];
export type LayerOf<K extends LayerKind> = Extract<Layer, { kind: K }>;
/** Storage and panel order; one layer per kind (validation rules, not shape: fx-cir1x). */
export const layerKinds: readonly LayerKind[] = [
  'field',
  'contours',
  'arrows',
  'ribbons',
  'trails',
  'caustics',
  'analysis',
];
/** The colour mapping of the quantity written in `quantity`; layers with that written quantity share it. */
export type Scale = Readonly<{
  quantity: QuantityRef;
  palette?: string;
  colorRange?: 'field' | 'threshold' | 'fixed';
  fixedBounds?: Readonly<{ min: number; max: number }>;
  boost?: number;
  /** How a value maps onto the palette between the range's ends (absent: linear); see `scaleMappings`. */
  mapping?: 'log' | 'gamma';
  /** The exponent `gamma` raises the position to; absent means `gammaSettings.value`. */
  gamma?: number;
  /** The palette runs from its bright end to its dark end. */
  reversed?: true;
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
    objects?: Exclude<ObjectDisplayMode, 'off'>;
    /** What a built thing shows in place of its own colours; of the skins each kind knows its own few. */
    skinView?: SkinView;
    orbitPaths?: true;
    readout?: true;
    legend?: true;
  }>;
}>;
export const objectDisplayModes = [
  { id: 'off', name: 'Off' },
  { id: 'markers', name: 'Markers' },
  { id: 'skins', name: 'Skins' },
] as const;
/**
 * The load in each part, how it moves from where it was built, its warmth, the air round it, and the dust it leaves; of a
 * pane of glass what pushes and pulls in it, and when it cracked; round a tree how fast the air goes; of clear plastic its stripes alone; round the Earth its
 * field and the currents.
 */
export const skinViews = [
  'forces',
  'movement',
  'heat',
  'schlieren',
  'pressure',
  'dust',
  'tension',
  'cracks',
  'wind',
  'stripes',
  'field',
  'currents',
] as const;
export type SkinView = (typeof skinViews)[number];
type ObjectDisplayMode = (typeof objectDisplayModes)[number]['id'];
/** A preset's scene input: the scene's own Look (Original) and its value bounds. */
export type LookReference = Readonly<{ look: Look; bounds: Readonly<{ min: number; max: number }> }>;

/** Remap scene-owned absolute layer and scale quantities while leaving view and sibling-output refs relative. */
export function remapLookFieldRefs(look: Look, ids: ReadonlyMap<string, string>): Look {
  let changed = false;
  const quantity = (ref: QuantityRef | undefined) => {
    if (!ref || 'from' in ref) {
      return ref;
    }
    const mapped = remapFieldRef(ref, ids);
    changed ||= mapped !== ref;
    return mapped;
  };
  const layers = look.layers.map((layer) => {
    if (layer.kind === 'trails') {
      return layer;
    }
    const mapped = quantity(layer.quantity);
    return mapped === layer.quantity ? layer : { ...layer, quantity: mapped };
  });
  const scales = look.scales?.map((scale) => {
    const mapped = quantity(scale.quantity)!;
    return mapped === scale.quantity ? scale : { ...scale, quantity: mapped };
  });
  return changed ? { ...look, layers, ...(scales ? { scales } : {}) } : look;
}

/**
 * `look` without the absolute quantities the document cannot supply: Field falls back to the view's palette, other
 * layers and the scales go. View and sibling-output refs stay, since they follow the subject.
 */
export function withoutUnavailableRefs(look: Look, available: OutputAvailable): Look {
  const missing = (ref: QuantityRef | undefined) => ref && !('from' in ref) && !available(ref);
  if (
    ![...look.layers, ...(look.scales ?? [])].some((entry) => 'quantity' in entry && missing(entry.quantity))
  ) {
    return look;
  }
  return {
    ...look,
    layers: look.layers.flatMap((layer): readonly Layer[] =>
      layer.kind === 'trails' || !missing(layer.quantity)
        ? [layer]
        : layer.kind === 'field'
          ? [{ kind: 'field', draw: 'palette' }]
          : [],
    ),
    ...(look.scales && { scales: look.scales.filter((scale) => !missing(scale.quantity)) }),
  };
}

export type FieldView =
  | 'shadingNone'
  | 'solid'
  | 'heatmap'
  | 'mix'
  | 'phase'
  | 'direction'
  | 'cyclic'
  | 'smoke'
  | 'fire'
  | 'schlieren'
  | 'water'
  | 'sea';
/** A scale with its absent settings filled in, as the renderer and the legend read it. */
export type PassScale = Readonly<{
  palette: string;
  colorRange: 'field' | 'threshold' | 'fixed';
  fixedBounds?: Readonly<{ min: number; max: number }>;
  boost: number;
  mapping: 'linear' | 'log' | 'gamma';
  gamma: number;
  reversed: boolean;
}>;
/**
 * The renderer input the session packs from a view's Look (`passLook`). Absent keys mean the renderer's defaults, as
 * their settings tables say. `fieldScale` colours the Field; `lineScale` spaces and colours the level lines.
 */
export type PassLook = {
  shading: FieldView;
  fieldScale: PassScale;
  lineScale: PassScale;
  cyclicIntensity?: 'validity' | 'magnitude';
  levelCount: number;
  arrowDensity: number;
  /** Palette-coloured level lines; already false where they would match the Field beneath (`coloredLevelsApply`). */
  coloredLevels: boolean;
  levelSpacing?: 'threshold' | 'log';
  levelStyle?: LevelStyle;
  relief?: boolean;
  reliefStrength?: number;
  caustics?: boolean;
  causticDepth?: number;
  causticIndex?: number;
  causticStrength?: number;
  schlieren?: FieldLayer['schlieren'];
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
  ribbonFollow?: RibbonFollow;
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
  ribbonSourceRing?: Readonly<{ inner: number; outer: number }>;
  ribbonPoint?: readonly [number, number];
  ribbonLine?: RibbonsLayer['line'];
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
  { id: 'ink', name: 'Fine dark ink' },
] as const;
type LevelStyle = (typeof levelStyles)[number]['id'];
/** Grid upscale choices (wave and quantum pictures); an absent setting means the first. */
export const gridUpscales = [
  { id: 'b-spline', name: 'Smooth (B-spline)' },
  { id: 'catmull-rom', name: 'Faceted (Catmull-Rom)' },
] as const;
export const levelDefaults = { count: 8, spacing: 'threshold', style: 'contrast' } as const;
/** Gradient arrows index five spacings. */
export const arrowDensitySettings = { value: 3, min: 1, max: 5 } as const;
/** Scale mappings in the order the shader indexes them; an absent setting means the first. */
export const scaleMappings = [
  { id: 'linear', name: 'Linear' },
  { id: 'log', name: 'Logarithmic' },
  { id: 'gamma', name: 'Gamma' },
] as const;
/** Gamma raises the position in the range to this power: below 1 lifts the low end. */
export const gammaSettings = { value: 0.5, min: 0.1, max: 5 } as const;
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
export const trailSettings = {
  seconds: { value: 6, min: 0.25, max: 30 },
  width: { value: 2, min: 0.5, max: 8 },
  opacity: { value: 0.8, min: 0, max: 1 },
} as const;

export const causticSettings = {
  /** How far under the zero height the floor lies, in world units. */
  depth: { value: 0.1, min: 0.01, max: 1 },
  /** Refractive index of the medium under the surface; 1.33 is water. */
  index: { value: 1.33, min: 1.05, max: 2.5 },
  /** Brightness of an undisturbed floor; a focus is brighter by the area it gathers. */
  strength: { value: 0.15, min: 0, max: 2 },
} as const;
export const schlierenSettings = {
  /** 0 nothing, 1 a knife edge, 2 a wheel of colours. */
  filter: { value: 1, min: 0, max: 2 },
  /** Degrees; at 0 the knife's edge is upright and it stands on the right. */
  angle: { value: 0, min: 0, max: 360 },
  /** The share of the undisturbed light the knife cuts off. */
  cut: { value: 0.5, min: 0, max: 1 },
  /** What the value 1 is above its surroundings, as a share of their absolute temperature. */
  strength: { value: 1, min: 0, max: 10 },
} as const;
export const bloomTintDefault = '#ffffff';
/** The amber glow of the Warm relief preset, and what choosing Fire turns on where Bloom is off. */
export const warmBloom = { line: 1, field: 0.1, threshold: 0.4, spread: 15, tint: '#ffb070' } as const;
/** The threshold contour line's color when a Look sets none. */
export const contourColorDefault = '#75f1d1';
export type FlowAppearance = Readonly<{
  arrows: boolean;
  arrowDensity: number;
  arrowColor: string;
}>;
export const lookPresets = [
  { id: 'recommended', name: 'Original', group: 'Scene' },
  { id: 'outline', name: 'Contour outlines', group: 'Overview' },
  { id: 'filled', name: 'Threshold fill', group: 'Overview' },
  { id: 'color-field', name: 'Color heatmap', group: 'Overview' },
  { id: 'topographic', name: 'Topographic', group: 'Overview' },
  { id: 'shape-halos', name: 'Shape halos', group: 'Overview' },
  { id: 'blueprint', name: 'Blueprint', group: 'Overview' },
  { id: 'coverage-heat', name: 'Coverage heat', group: 'Overview' },
  { id: 'source-colors', name: 'Source colors', group: 'Overview' },
  { id: 'slope', name: 'Field slope direction', group: 'Cyclic' },
  { id: 'slope-magnitude', name: 'Direction × slope', group: 'Cyclic' },
  { id: 'wave-phase', name: 'Wave phase', group: 'Cyclic' },
  { id: 'phase-amplitude', name: 'Phase × amplitude', group: 'Cyclic' },
  { id: 'samples', name: 'Sample study', group: 'Study' },
  { id: 'art-glow', name: 'Glow lines', group: 'Art' },
  { id: 'art-warm', name: 'Warm relief', group: 'Art' },
  { id: 'art-cool-glass', name: 'Cool glass', group: 'Art' },
  { id: 'art-flow', name: 'Source flow', group: 'Art' },
  { id: 'art-field-lines', name: 'Field lines', group: 'Art' },
  { id: 'art-contour-flow', name: 'Contour flow', group: 'Art' },
  { id: 'art-falling-orbits', name: 'Falling orbits', group: 'Art' },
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
export function isViewRelative(quantity: QuantityRef | undefined): quantity is ViewQuantity | undefined {
  return quantity === undefined || ('from' in quantity && quantity.from === 'view');
}
/** The authored identity keeps portable sibling ports distinct from absolute and view-relative refs. */
export function quantityKey(quantity: QuantityRef | undefined): string {
  if (isViewRelative(quantity)) {
    return `view ${JSON.stringify(quantity?.derive ?? [])}`;
  }
  if ('from' in quantity) {
    const kind = quantity.output === 'named' ? quantity.kind : '';
    return `subject-object ${kind} ${fieldRefKey({ ...quantity, object: '' })}`;
  }
  return `ref ${fieldRefKey(quantity)}`;
}
export function sameQuantity(a: QuantityRef | undefined, b: QuantityRef | undefined): boolean {
  return quantityKey(a) === quantityKey(b);
}
/** A quantity on a subject: the output it reads (`ref`, whose steps an evaluation takes) and the drawing steps after. */
export type ResolvedQuantity = Readonly<{
  ref: FieldRef;
  draw: readonly DrawStep[];
  type: QuantityType | undefined;
}>;
const isDrawStep = (step: QuantityStep): step is DrawStep =>
  step.op === 'gradient' || step.op === 'direction';
/**
 * `resolve(view, q)` (docs/layered-view.md, Resolution): a view-relative chain appends its steps to the subject's,
 * the drawing steps (gradient, direction) last; an absolute ref is itself. Undefined where a step follows a drawing step.
 */
export function resolve(subject: FieldRef, quantity: QuantityRef | undefined): ResolvedQuantity | undefined {
  if (!isViewRelative(quantity)) {
    if ('from' in quantity) {
      const { from: _relative, ...selection } = quantity;
      const ref = { ...selection, object: subject.object };
      return { ref, draw: [], type: typeOf(ref) };
    }
    return { ref: quantity, draw: [], type: typeOf(quantity) };
  }
  const steps = quantity?.derive ?? [],
    first = steps.findIndex(isDrawStep),
    split = first < 0 ? steps.length : first,
    own = steps.slice(0, split) as Step[],
    draw = steps.slice(split);
  if (!draw.every(isDrawStep)) {
    return undefined;
  }
  const derive = [...(subject.derive ?? []), ...own];
  const { derive: _subjectSteps, ...output } = subject;
  const ref = (derive.length ? { ...output, derive } : output) as FieldRef,
    valueType = typeOf(ref);
  return { ref, draw, type: valueType && typeAfter(valueType, draw) };
}
/** The type `quantity` has on `subject`; undefined where a step refuses it. */
export function quantityType(subject: FieldRef, quantity: QuantityRef | undefined): QuantityType | undefined {
  return resolve(subject, quantity)?.type;
}
export function layerOf<K extends LayerKind>(look: Look, kind: K): LayerOf<K> | undefined {
  return look.layers.find((layer): layer is LayerOf<K> => layer.kind === kind);
}
/** A switch that draws: present and not hidden. */
export function on(value: Switch | undefined): boolean {
  return value !== undefined && value.hidden !== true;
}
/** What switching a layer on has to add for it to draw: some layers are only a set of marks, all of them off at first. */
export function firstMarks(kind: LayerKind, layer: Layer | undefined, subject: FieldRef): object {
  if (kind === 'contours') {
    const { threshold, levels, rings } = (layer ?? {}) as Partial<ContoursLayer>;
    return on(threshold) || on(levels) || on(rings) ? {} : { levels: { hidden: undefined } };
  }
  if (kind === 'analysis') {
    const { grid, points, values, criticalPoints, phaseSingularities } = (layer ??
      {}) as Partial<AnalysisLayer>;
    return grid || points || values || criticalPoints || phaseSingularities
      ? {}
      : typeOf(subject) === 'complex'
        ? { phaseSingularities: true }
        : { grid: true, criticalPoints: true };
  }
  return {};
}
/** The scale written for `quantity`, if any. */
export function scaleOf(look: Look, quantity: QuantityRef | undefined): Scale | undefined {
  return look.scales?.find((scale) => sameQuantity(scale.quantity, quantity));
}
/** The scale written for `quantity` with absent settings filled in. */
export function passScale(look: Look, quantity: QuantityRef | undefined): PassScale {
  const scale = scaleOf(look, quantity);
  return {
    palette: scale?.palette ?? 'viridis',
    colorRange: scale?.colorRange ?? 'field',
    ...(scale?.fixedBounds ? { fixedBounds: { ...scale.fixedBounds } } : {}),
    boost: scale?.boost ?? 0,
    mapping: scale?.mapping ?? 'linear',
    gamma: scale?.gamma ?? gammaSettings.value,
    reversed: scale?.reversed === true,
  };
}
/**
 * The quantity of the view's first colour scale: the Field's when it paints a palette, else the levels'. Presets
 * carry its palette (Art looks keep the scene's).
 */
export function colorQuantity(look: Look): QuantityRef {
  const field = layerOf(look, 'field');
  return field && field.draw === 'palette'
    ? (field.quantity ?? viewQuantity)
    : (layerOf(look, 'contours')?.quantity ?? viewQuantity);
}
export function colorScaleOf(look: Look): PassScale {
  return passScale(look, colorQuantity(look));
}
/** What a layer draws, for the drawings table: the Field its drawing, Analysis its singularities alone. */
export function layerDrawing(layer: Exclude<Layer, TrailsLayer>): Drawing {
  return layer.kind === 'field'
    ? layer.draw
    : layer.kind === 'analysis'
      ? layer.phaseSingularities && !(layer.grid || layer.points || layer.values || layer.criticalPoints)
        ? 'phase-singularities'
        : 'analysis'
      : layer.kind;
}
/**
 * `look` with each view-relative layer whose drawing refuses its quantity on `subject` given the drawing's default
 * reading there (Q4, fx-w7c6f: stored, so the chip shows it), its scale moving with it. Valid chains, absolute refs
 * and layers no step bridges stay as written. Applied wherever a Look or a subject is picked, so a Look round-trips
 * between a Flow and a value subject.
 */
export function fitLook(look: Look, subject: FieldRef): Look {
  const subjectType = typeOf(subject);
  const adaptations = new Map<string, ViewQuantity>();
  const layers = look.layers.map((layer) => {
    if (layer.kind === 'trails') {
      return layer;
    }
    const drawing = layerDrawing(layer);
    if (!isViewRelative(layer.quantity) || accepts(drawing, quantityType(subject, layer.quantity))) {
      return layer;
    }
    // Analysis on a complex subject draws its singularities whatever else it shows.
    if (layer.kind === 'analysis' && accepts('phase-singularities', quantityType(subject, layer.quantity))) {
      return layer;
    }
    const reading = defaultReading(drawing, subjectType);
    const quantity: ViewQuantity | undefined = reading?.length
      ? { from: 'view', derive: reading.map((step) => ({ ...step })) }
      : undefined;
    // Where the reading does not resolve on this output (a named vector's), the layer keeps its reason.
    if (reading === undefined || !accepts(drawing, quantityType(subject, quantity))) {
      return layer;
    }
    adaptations.set(quantityKey(quantity), quantity ?? viewQuantity);
    const { quantity: _old, ...rest } = layer;
    return (quantity ? { ...rest, quantity } : rest) as Layer;
  });
  if (!adaptations.size) {
    return look;
  }
  if (!look.scales?.length) {
    return { ...look, layers };
  }

  const keep = new Set(
    layers.filter((layer) => layer.kind !== 'trails').map((layer) => quantityKey(layer.quantity)),
  );
  const moved = new Set<Scale>();
  const added: Scale[] = [];
  for (const [destination, quantity] of adaptations) {
    const coloring = look.layers.filter((layer, index) => {
      if (quantityKey(layers[index]!.quantity) !== destination) {
        return false;
      }
      return layer.kind === 'field'
        ? layer.draw === 'palette' || layer.draw === 'cyclic'
        : layer.kind === 'contours' && layer.levels !== undefined && layer.levels.colored !== false;
    });
    // Each written color source participates, including a heatmap using the built-in palette.
    const sources = new Set(coloring.map((layer) => quantityKey(layer.quantity)));
    if (scaleOf(look, quantity)) {
      sources.forEach((source) => keep.add(source));
      continue;
    }
    if (!sources.size) {
      continue;
    }
    if (sources.size === 1) {
      const scale = scaleOf(look, coloring[0]!.quantity);
      if (scale) {
        moved.add(scale);
        added.push({ ...scale, quantity });
      }
      continue;
    }

    // Competing scales share the visible palette on convergence. Their tuning still belongs to the originals.
    sources.forEach((source) => keep.add(source));
    const field = coloring.find((layer) => layer.kind === 'field' && layer.draw === 'palette' && on(layer));
    const contours = coloring.find((layer) => layer.kind === 'contours' && on(layer) && on(layer.levels));
    const visible = field ?? contours;
    const palette = visible && scaleOf(look, visible.quantity)?.palette;
    if (palette) {
      added.push({ quantity, palette });
    }
  }
  const scales = look.scales.filter((scale) => !moved.has(scale) || keep.has(quantityKey(scale.quantity)));
  return { ...look, layers, scales: [...scales, ...added] };
}
/** A portable sibling that the document cannot supply stays authored but does not take a render slot. */
export function lookForAvailableOutputs(look: Look, subject: FieldRef, available?: OutputAvailable): Look {
  if (!available) {
    return look;
  }
  let changed = false;
  const layers = look.layers.map((layer): Layer => {
    const quantity = layer.kind === 'trails' ? undefined : layer.quantity;
    if (
      !on(layer) ||
      !quantity ||
      !('from' in quantity) ||
      quantity.from !== 'subject-object' ||
      available(resolve(subject, quantity)!.ref)
    ) {
      return layer;
    }
    changed = true;
    return layer.kind === 'field'
      ? fitLook({ layers: [{ kind: 'field', draw: 'palette' }] }, subject).layers[0]
      : { ...layer, hidden: true };
  });
  return changed ? { ...look, layers } : look;
}
/**
 * A view's drawn quantities, one per reading layer (docs/layered-view.md, Renderer). Layers reading one
 * quantity share its evaluation; each distinct one is evaluated once.
 */
export type DrawnQuantities = Readonly<{
  /** What the Field colours, or the density weighing phase × density; absent where it draws none. */
  field?: FieldRef;
  /** What the Contours draw (threshold, levels, rings); absent: the Field's. */
  lines?: FieldRef;
  /** The lattice layers' own quantities, where they draw. */
  analysis?: FieldRef;
  caustics?: FieldRef;
  arrows?: FieldRef;
  /** The flow the Ribbons follow where it is not the subject itself. */
  ribbons?: FieldRef;
}>;
/** The quantities a view's drawn layers read. */
export function drawnQuantities(look: Look, subject: FieldRef, available?: OutputAvailable): DrawnQuantities {
  look = lookForAvailableOutputs(look, subject, available);
  const subjectType = typeOf(subject);
  const scalarOf = (layer: Layer | undefined) => {
    if (!layer || !on(layer) || layer.kind === 'trails') {
      return undefined;
    }
    const resolved = resolve(subject, layer.quantity);
    if (!resolved || !accepts(layerDrawing(layer), resolved.type)) {
      return undefined;
    }
    // Gradient arrows read scalar values. Angular Field colours travel separately from linear quantities and policy.
    const type = typeOf(resolved.ref);
    return type === 'scalar' ? resolved.ref : undefined;
  };
  const fieldLayer = layerOf(look, 'field');
  // Phase × density weighs the phase by the subject's density, which the Field's sampling carries.
  const field =
    fieldLayer &&
    on(fieldLayer) &&
    fieldLayer.draw === 'cyclic' &&
    subjectType === 'complex' &&
    isViewRelative(fieldLayer.quantity) &&
    fieldLayer.quantity?.derive?.length === 1 &&
    fieldLayer.quantity.derive[0]!.op === 'phase'
      ? resolve(subject, { from: 'view', derive: [{ op: 'density' }] })!.ref
      : fieldLayer && on(fieldLayer) && fieldLayer.draw === 'cyclic'
        ? (() => {
            const resolved = resolve(subject, fieldLayer.quantity);
            return resolved?.type === 'angle' && typeOf(resolved.ref) === 'angle'
              ? resolved.ref
              : scalarOf(fieldLayer);
          })()
        : fieldLayer && fieldLayer.draw !== 'cyclic'
          ? scalarOf(fieldLayer)
          : undefined;
  const lines = scalarOf(layerOf(look, 'contours')) ?? field,
    analysis = scalarOf(layerOf(look, 'analysis')),
    caustics = scalarOf(layerOf(look, 'caustics')),
    arrows = scalarOf(layerOf(look, 'arrows')),
    ribbonsLayer = layerOf(look, 'ribbons'),
    followed = ribbonsLayer && on(ribbonsLayer) && resolve(subject, ribbonsLayer.quantity),
    ribbons =
      followed && followed.type === 'vector' && fieldRefKey(followed.ref) !== fieldRefKey(subject)
        ? followed.ref
        : undefined;
  return {
    ...(field ? { field } : {}),
    ...(lines ? { lines } : {}),
    ...(analysis ? { analysis } : {}),
    ...(caustics ? { caustics } : {}),
    ...(arrows ? { arrows } : {}),
    ...(ribbons ? { ribbons } : {}),
  };
}
/** Whether `subject` takes any scalar reading (a Flow's speed, a complex density); a named vector takes none yet. */
export function readable(subject: FieldRef): boolean {
  return scalarReadings(typeOf(subject)).some(
    (steps) => steps.length > 0 && quantityType(subject, { from: 'view', derive: steps }) !== undefined,
  );
}
/** Why a layer does not draw on `subject`, or undefined when it does (or is off). */
export function layerReason(
  layer: Layer,
  subject: FieldRef,
  available?: OutputAvailable,
): string | undefined {
  if (layer.kind === 'trails') {
    return undefined;
  }
  const quantity = layer.quantity;
  const resolved = resolve(subject, quantity);
  if (
    quantity &&
    'from' in quantity &&
    quantity.from === 'subject-object' &&
    resolved &&
    available &&
    !available(resolved.ref)
  ) {
    return `The subject has no ${outputName(resolved.ref)} output.`;
  }
  const type = resolved?.type;
  const drawing = layerDrawing(layer);
  if (layer.kind === 'analysis' && accepts('phase-singularities', type)) {
    return undefined;
  }
  const output = isViewRelative(layer.quantity) ? subject : resolve(subject, layer.quantity)!.ref;
  const typed = reason(drawing, type, typeOf(output), readable(output));
  if (typed) {
    return typed;
  }
  // Arrows follow the subject itself, its slope or its flow; ribbons its slope, or any flow.
  if (
    ((layer.kind === 'ribbons' && type !== 'vector') || (layer.kind === 'arrows' && type === 'vector')) &&
    fieldRefKey(resolved!.ref) !== fieldRefKey(subject)
  ) {
    return `${layerNames[layer.kind]} follow the view's own output; pick it under Show.`;
  }
  return undefined;
}
export const layerNames: Readonly<Record<LayerKind, string>> = {
  field: 'Field',
  contours: 'Contours',
  arrows: 'Arrows',
  ribbons: 'Ribbons',
  trails: 'Trails',
  caustics: 'Caustics',
  analysis: 'Analysis',
};

/** What the session hands the renderer for one view (docs/layered-view.md, Renderer). */
export type PassInputs = Readonly<{
  look: PassLook;
  /** The scalar quantities the drawn layers read (`drawnQuantities`); absent ones read the subject's. */
  quantities: DrawnQuantities;
  flow?: Readonly<{ appearance: FlowAppearance }>;
  phaseDensityBounds?: readonly [number, number];
  phaseDensityFit?: boolean;
}>;
/**
 * Packs `look` on `subject` into the renderer's pass inputs. A layer draws only where `layerReason` finds nothing
 * against it; one that does not stays undrawn, and the panel shows its reason.
 */
export function passLook(look: Look, subject: FieldRef, available?: OutputAvailable): PassInputs {
  look = lookForAvailableOutputs(look, subject, available);
  const subjectType = typeOf(subject);
  const drawn = <K extends LayerKind>(kind: K): LayerOf<K> | undefined => {
    const layer = layerOf(look, kind);
    return layer && on(layer) && layerReason(layer, subject) === undefined ? layer : undefined;
  };
  const field = drawn('field');
  let shading: FieldView = 'shadingNone';
  let palette: string | undefined;
  if (field) {
    const steps = isViewRelative(field.quantity) ? (field.quantity?.derive ?? []) : [];
    switch (field.draw) {
      case 'smoke':
      case 'fire':
      case 'schlieren':
      case 'water':
      case 'sea':
        shading = field.draw;
        break;
      case 'palette':
      case 'threshold-fill':
      case 'source-colors':
      case 'wave-phase':
        shading = (
          {
            palette: 'heatmap',
            'threshold-fill': 'solid',
            'source-colors': 'mix',
            'wave-phase': 'phase',
          } as const
        )[field.draw];
        break;
      case 'cyclic':
        if (steps.at(-1)?.op === 'direction') {
          shading = 'direction';
        } else if (subjectType === 'complex' && steps.length === 1 && steps[0]!.op === 'phase') {
          // The phase × density drawing of a complex output.
          shading = 'heatmap';
        } else if (resolve(subject, field.quantity)?.type === 'angle') {
          // Explicit phase/direction refs use the same periodic palette as native cyclic Field art.
          shading = 'cyclic';
          palette = 'twilight';
        }
        break;
    }
  }
  const contours = drawn('contours'),
    levels = contours?.levels,
    rings = contours?.rings,
    threshold = contours?.threshold;
  const arrows = drawn('arrows');
  const ribbons = drawn('ribbons');
  const caustics = drawn('caustics');
  const analysisLayer = layerOf(look, 'analysis'),
    analysis = drawn('analysis'),
    analysisType = analysisLayer && quantityType(subject, analysisLayer.quantity);
  const reliefOn = field !== undefined && on(field.relief) && reliefApplies(field, subject);
  const bloom = look.effects?.bloom,
    brightness = look.effects?.brightness,
    frame = look.frame;
  const vectorSubject = subjectType === 'vector';
  const fieldScale = passScale(look, field?.quantity);
  // Level lines read the Contours' scale; without Contours the lattice follows the Field's.
  const lineScale = contours ? passScale(look, contours.quantity) : fieldScale;
  const quantities = drawnQuantities(look, subject);
  const pass: PassLook = {
    shading,
    fieldScale: palette
      ? { ...fieldScale, palette, boost: 0, mapping: 'linear', reversed: false }
      : fieldScale,
    lineScale,
    cyclicIntensity: field?.cyclicWeight === 'none' ? 'validity' : 'magnitude',
    levelCount: levels?.count ?? levelDefaults.count,
    arrowDensity: arrows?.density ?? arrowDensitySettings.value,
    coloredLevels: levels?.colored !== false && coloredLevelsApply(look, subject),
    ...(levels?.spacing ? { levelSpacing: levels.spacing } : {}),
    ...(levels?.style ? { levelStyle: levels.style } : {}),
    relief: reliefOn,
    ...(field?.relief?.strength === undefined ? {} : { reliefStrength: field.relief.strength }),
    ...(field?.schlieren && { schlieren: field.schlieren }),
    caustics: caustics !== undefined,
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
    particles: ribbons !== undefined,
    ...(ribbons ? ribbonKeys(ribbons) : {}),
    offsetRings: contours !== undefined && on(rings),
    ...(rings?.spacing === undefined ? {} : { offsetRingSpacing: rings.spacing }),
    ...(rings?.count === undefined ? {} : { offsetRingCount: rings.count }),
    ...(rings?.width === undefined ? {} : { offsetRingWidth: rings.width }),
    ...(rings?.glow === undefined ? {} : { offsetRingGlow: rings.glow }),
    mixMode: field?.mixMode ?? 'weighted',
    overlays: {
      contour: contours !== undefined && on(threshold),
      grid: analysis?.grid === true,
      points: analysis?.points === true,
      criticalPoints: analysis?.criticalPoints === true,
      phaseSingularities:
        analysisLayer !== undefined &&
        on(analysisLayer) &&
        accepts('phase-singularities', analysisType) &&
        analysisLayer.phaseSingularities === true,
      readout: frame?.readout === true,
      values: analysis?.values === true,
      markers: frame?.objects !== undefined,
      orbitPaths: frame?.orbitPaths === true,
    },
    levels: contours !== undefined && on(levels),
    gradient: arrows !== undefined && !vectorSubject,
  };
  // Only the phase × density drawing weighs by the density; a complex subject's density heatmap is a plain value.
  const phaseDensity = subjectType === 'complex' && field?.draw === 'cyclic' && shading === 'heatmap';
  const weight = phaseDensity ? scaleOf(look, field?.quantity) : undefined;
  return {
    look: pass,
    quantities,
    ...(vectorSubject
      ? {
          flow: {
            appearance: {
              arrows: arrows !== undefined,
              arrowDensity: arrows?.density ?? arrowDensitySettings.value,
              arrowColor: arrows?.color ?? contourColorDefault,
            },
          },
        }
      : {}),
    ...(phaseDensity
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
    ['ribbonSourceRing', ribbons.sourceRing],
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
/** Whether the Field's Relief lights it: a quantity relief accepts, painted by the palette, as smoke or by source colors. */
export function reliefApplies(field: FieldLayer, subject: FieldRef): boolean {
  return (
    (field.draw === 'palette' || field.draw === 'smoke' || field.draw === 'source-colors') &&
    accepts('relief', quantityType(subject, field.quantity))
  );
}
/**
 * Whether palette-coloured levels take the palette: not where the Field paints the palette on the same resolved
 * quantity, whose colour they would match (docs/layered-view.md, Types and validity).
 */
export function coloredLevelsApply(look: Look, subject: FieldRef): boolean {
  const field = layerOf(look, 'field'),
    contours = layerOf(look, 'contours');
  if (!field || !on(field) || field.draw !== 'palette' || layerReason(field, subject)) {
    return true;
  }
  const painted = resolve(subject, field.quantity),
    lined = resolve(subject, contours?.quantity);
  return !painted || !lined || fieldRefKey(painted.ref) !== fieldRefKey(lined.ref);
}
/** One legend bar: the written quantity it describes, a range or a closed cycle, and its scale. */
export type LegendScale = Readonly<{
  layer: LayerKind;
  quantity: QuantityRef | undefined;
  kind: 'range' | 'cyclic';
  scale: PassScale;
}>;
/**
 * The legend's bars for `look` on `subject`, one per drawn scale in canonical layer order (docs/layered-view.md,
 * Legend): the Field's range or cycle (wave phase is a cycle of the wave formulas, not a quantity), then the
 * Contours' when their palette-coloured levels read another quantity. Threshold fill, smoke, fire, source colors and white
 * levels draw no colour scale.
 */
export function legendScales(
  look: Look,
  subject: FieldRef,
  available?: OutputAvailable,
): readonly LegendScale[] {
  look = lookForAvailableOutputs(look, subject, available);
  const { look: pass } = passLook(look, subject);
  const bars: LegendScale[] = [];
  const field = layerOf(look, 'field');
  if (field && (pass.shading === 'heatmap' || pass.shading === 'direction' || pass.shading === 'phase')) {
    const kind = pass.shading === 'phase' ? 'cyclic' : scaleKind(quantityType(subject, field.quantity));
    if (kind) {
      bars.push({ layer: 'field', quantity: field.quantity, kind, scale: pass.fieldScale });
    }
  }
  const contours = layerOf(look, 'contours');
  if (
    contours &&
    pass.levels &&
    pass.coloredLevels &&
    !bars.some((bar) => sameQuantity(bar.quantity, contours.quantity))
  ) {
    bars.push({ layer: 'contours', quantity: contours.quantity, kind: 'range', scale: pass.lineScale });
  }
  return bars;
}
/** What an absent ribbon setting means, and the range each may take. Follow and swirl depend on the output. */
export const ribbonSettings = {
  /** Multiplies the step. */
  speed: { value: 1, min: 0.1, max: 5 },
  /** Particles over the spawn area, the view grown to 1.54 times its area; 1400 keeps about 900 in view. */
  count: { value: 1400, min: 20, max: 10000 },
  /** Points per trail. */
  tail: { value: 40, min: 2, max: 120 },
  /** CSS pixels. */
  width: { value: 1, min: 0.5, max: 8 },
  opacity: { value: 0.6, min: 0, max: 1 },
  /** Seconds of the longest life; lives spread from 50/160 of it up to it. */
  lifetime: { value: 160 / 60, min: 0.2, max: 30 },
  /** Emission the ribbons give bloom; 0 covers what they cross instead. */
  glow: { value: 0, min: 0, max: 1 },
  /** Degrees the motion turns from the slope or velocity; 90 follows contours. Fall ignores it. */
  swirl: { min: 0, max: 90 },
  /** Fall's acceleration per unit of world slope: the field read as a potential times this. What capped multiplies the size by. */
  strength: { value: 1, min: 0.01, max: 100 },
  /** Where Point and Line start when none was placed: the probes' defaults. */
  point: defaultProbePoint,
  line: defaultProbeLine,
  /** A beam's speed in world units per scene second. */
  birthSpeed: { value: 0.5, min: 0.01, max: 5 },
  /** World radius around a source or the point that births start in, at zoom 1; divides by zoom like a step. */
  spread: 0.02,
  /** Source-frame ring bounds in world units, before zoom. These opt in with `sourceRing`. */
  sourceRing: { inner: 0.08, outer: 0.15, min: 0.01, max: 0.45 },
} as const;
/**
 * Even caps the pace at one step on screen (slopes slow toward flat ground below it); true moves by the field's
 * own size: a Flow's velocity, or a pace growing with the slope past that cap. Fall keeps a velocity and
 * accelerates down the slope by the strength, so ribbons orbit wells; a Flow has no slope, so it follows truly.
 * Capped is for a Flow whose size has no speed of its own, as a heat flow: slower and fainter where less flows, nearing
 * one step on screen where much does and at 0.7 of it where the size times the strength is 1.
 * Smoke lines are for a Flow: each ribbon joins the puffs one point of the Line has let go, so it rolls up in a vortex.
 */
export const ribbonFollows = [
  { id: 'even', name: 'Even speed' },
  { id: 'true', name: 'True speed' },
  { id: 'fall', name: 'Fall' },
  { id: 'smoke', name: 'Smoke lines' },
  { id: 'capped', name: 'True speed up to a limit' },
] as const;
type RibbonFollow = (typeof ribbonFollows)[number]['id'];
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
export type RibbonLine = readonly [readonly [number, number], readonly [number, number]];
export type RibbonLook = Readonly<{
  follow: RibbonFollow;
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
  sourceRing?: Readonly<{ inner: number; outer: number }>;
  point: readonly [number, number];
  line: RibbonLine;
  birth: RibbonBirth;
}>;
/** Flows default to true speed and no swirl; slopes use even speed and the prototype's turn of atan(0.8). */
export function ribbonMotionDefaults(output: FieldRef) {
  return kindOf(output) === 'vector'
    ? ({ follow: 'true', swirl: 0 } as const)
    : ({ follow: 'even', swirl: (Math.atan(0.8) * 180) / Math.PI } as const);
}
/** Absent settings filled in. Fall on a Flow follows truly. Fall runs at speed 1, so falling ribbons advance
 * the scene's time (fx-yino); this also keeps their fade and colour unit. */
export function ribbonLook(look: PassLook, output: FieldRef, sourceCount = 0): RibbonLook {
  const defaults = ribbonMotionDefaults(output),
    stored = look.ribbonFollow ?? defaults.follow,
    onlyOther: readonly RibbonFollow[] = defaults.follow === 'true' ? ['fall'] : ['smoke', 'capped'],
    follow = onlyOther.includes(stored) ? defaults.follow : stored;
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
    swirl: look.ribbonSwirl ?? defaults.swirl,
    strength: look.ribbonStrength ?? ribbonSettings.strength.value,
    start: look.ribbonStart === 'sources' && sourceCount === 0 ? 'random' : (look.ribbonStart ?? 'random'),
    ...(look.ribbonSourceRing ? { sourceRing: look.ribbonSourceRing } : {}),
    point: look.ribbonPoint ?? ribbonSettings.point,
    line:
      typeof look.ribbonLine === 'string' ? ribbonSettings.line : (look.ribbonLine ?? ribbonSettings.line),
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
  scale?: Readonly<{ quantity?: QuantityRef }> & Patch<Omit<Scale, 'quantity'>>;
  effects?: Readonly<{
    bloom?: Patch<NonNullable<NonNullable<Look['effects']>['bloom']>> | null;
    brightness?: Patch<NonNullable<NonNullable<Look['effects']>['brightness']>> | null;
  }>;
  frame?: Patch<NonNullable<Look['frame']>>;
}>;
type Nested = 'relief' | 'schlieren' | 'threshold' | 'levels' | 'rings';
type Patch<T> = {
  readonly [K in keyof T]?: K extends Nested ? Patch<NonNullable<T[K]>> | undefined : T[K] | undefined;
};
const nested: readonly string[] = ['relief', 'schlieren', 'threshold', 'levels', 'rings'];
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
function copyQuantity(quantity: QuantityRef): QuantityRef {
  return isViewRelative(quantity) && !quantity?.derive?.length ? { from: 'view' } : structuredClone(quantity);
}
/** Looks are plain data once validated; a copy shares nothing with its source. */
export function copyLook(look: Look): Look {
  return structuredClone(look);
}
/** The plain base of every preset but Original: nothing drawn yet, the readout on, the subject's palette. */
function plainLook(palette: string, art: boolean): Look {
  return patchLook(
    { layers: [] },
    {
      scale: { palette },
      frame: { objects: art ? 'skins' : 'markers', readout: true },
      // Plain looks keep particles on the field itself: no swirl (fx-ktv). Art looks keep the default turn.
      ...(art ? {} : { layers: { ribbons: { hidden: true, swirl: 0 } } }),
    },
  );
}
/**
 * A preset's Look. Presets hold view-relative quantities only, so each moves to any scene; a drawing that does not
 * apply to a subject stays undrawn there with its reason. Original is the scene's own Look.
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
    'shape-halos': {
      layers: {
        contours: { threshold: { color: '#ffffff' }, rings: { count: 6, spacing: 0.015, glow: 0 } },
      },
    },
    blueprint: {
      layers: {
        contours: { threshold: { color: '#ffffff' }, levels: { colored: false } },
        analysis: { grid: true },
      },
    },
    'coverage-heat': {
      layers: {
        field: { draw: 'palette' },
        contours: { threshold: undefined, levels: { spacing: 'threshold' } },
      },
      scale: { palette: 'inferno' },
      effects: { brightness: { value: 1.3 } },
      frame: { legend: true },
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
      effects: { bloom: warmBloom },
    },
    'art-cool-glass': {
      layers: {
        field: { draw: 'palette', relief: { strength: 0.45 } },
        contours: { threshold: {}, levels: { style: 'thicker' } },
      },
      effects: bloom(2, 0.15, 0.3, 20, '#a8d4ff'),
    },
    'art-flow': {
      layers: { field: { draw: 'source-colors', relief: {} }, contours: threshold, ribbons: {} },
      effects: { bloom: { line: 2, field: 0.05, threshold: 0.3, spread: 20 }, brightness: { value: 0.8 } },
    },
    'art-field-lines': {
      layers: {
        ribbons: {
          start: 'sources',
          follow: 'true',
          swirl: 0,
          coloring: 'single',
          color: '#ffffff',
          tail: 80,
          count: 2000,
          opacity: 0.6,
          glow: 0.3,
        },
      },
      effects: bloom(2, 0.05, 0.3, 20, '#ffffff'),
    },
    'art-contour-flow': {
      layers: {
        field: { draw: 'palette' },
        contours: { threshold: {}, levels: { style: 'contrast' } },
        ribbons: { swirl: 90, coloring: 'single', color: '#ffffff', opacity: 0.5, glow: 0.4 },
      },
      effects: bloom(2, 0.05, 0.3, 20, '#ffffff'),
    },
    'art-falling-orbits': {
      layers: { ribbons: { follow: 'fall', coloring: 'speed', count: 2500, tail: 60, glow: 0.5 } },
      effects: bloom(2, 0.05, 0.3, 20, '#ffffff'),
    },
  };
  return patchLook(base, patches[preset.id as keyof typeof patches]);
}
export function paletteDefaultBounds(id: string): { min: number; max: number } {
  return id === 'berlin' ? { min: -1, max: 1 } : { min: 0, max: 1 };
}
