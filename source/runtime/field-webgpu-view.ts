import {
  bind,
  createBindGroupLayout,
  type Buffer as VgpuBuffer,
  type BufferUsageName,
  type Texture as VgpuTexture,
} from 'vgpu/core';

import { sourceColorHex, sourceColorMixModes, sourceSrgbToLinear } from '../colors';
import { compositionTransformPoint, compositionTransformVector } from '../composition';
import artWgsl from '../fields/field-art.wgsl?raw';
import flowWgsl from '../fields/field-webgpu-flow.wgsl?raw';
import querySamplingWgsl from '../fields/field-webgpu-queries.wgsl?raw';
import viewWgsl from '../fields/field-webgpu-view.wgsl?raw';
import marchingSquaresWgsl from '../fields/marching-squares.wgsl?raw';
import { nativeWaveInfluenceIds } from '../fields/native-influence';
import sourceColorsWgsl from '../fields/source-colors.wgsl?raw';
import {
  copyFlowAppearance,
  copyLook,
  particlesApply,
  reliefApplies,
  type FlowAppearance,
  type LookSettings,
} from '../looks';
import { validateFieldRef, type FieldRef } from '../model/field-output';
import {
  validateWorkspaceLook,
  type ArtContourMode,
  type ScalarOutputPolicy,
} from '../model/field-workspace';
import {
  createViewTransform,
  packViewTransform,
  type ViewCamera,
  type ViewRaster,
} from '../model/view-transform';
import { fieldPalette, paletteIndexer, paletteValidateRange } from '../palettes';
import { composeSceneFormat, createFieldCompose, type FieldCompose } from './field-compose';
import {
  FIELD_GPU_SAMPLE_ABI,
  FIELD_GPU_SCALAR_FRAME_ABI,
  fieldProgramSampleWgsl,
  fieldScalarFrameWgsl,
  type FieldGpuRootSpan,
} from './field-gpu-layout';
import { fieldGpuSamplingWgsl, prepareFieldGpuSampling } from './field-gpu-sampling';
import { createFieldParticles, type FieldParticleInspection, type FieldParticles } from './field-particles';
import type { FieldSelectionShape } from './field-plan';
import type { FieldSurfaceId } from './field-session-protocol';
import type { FieldGpuScalarFrame } from './field-webgpu-queries';
import type { FieldDisplayWavePhaseDiagnostics, FieldDisplayWgslPreparation } from './field-wgsl';
import type { FlowWebGpuParticleSpan } from './flow-webgpu';
import type { WebGpuContext } from './webgpu-context';

/** Reuse span identity while field data is unchanged, independently of scene-time epochs. */
export type FieldViewRoot = FieldGpuRootSpan;
export type FieldAnalyticDisplay = Readonly<{
  root: FieldViewRoot;
  preparation: FieldDisplayWgslPreparation;
  parameters: GPUBuffer;
  inputs?: GPUBuffer;
  sources: readonly Readonly<{ id: string; color?: string }>[];
  wavePhaseDiagnostics?: FieldDisplayWavePhaseDiagnostics;
}>;
export type FieldViewRequest = Readonly<{
  /** Included in timing labels so paired views remain distinguishable. */
  surface?: FieldSurfaceId;
  output: FieldRef;
  analyticDisplay?: FieldAnalyticDisplay;
  /** How art draws the threshold line; absent means Field contours. */
  contourMode?: ArtContourMode;
  look: LookSettings;
  scalarPolicy?: Pick<ScalarOutputPolicy, 'output' | 'threshold' | 'bounds' | 'ambiguity'>;
  /** Resolved by the existing policy/summary owner, independently of threshold bounds. */
  colorBounds: Readonly<{ min: number; max: number }>;
  phaseDensityBounds?: readonly [number, number];
  /** Actual available projected-lattice extrema from the query owner, not estimated policy bounds. */
  numericBounds?: Readonly<{ min: number; max: number }>;
  /** Borrowed query-owned scalar policy/statistics for same-frame GPU view normalization. */
  scalarFrame?: FieldGpuScalarFrame;
  /** Dither the 8-bit output against banding. Fixed per pixel; leaves scalar data and overlays alone. */
  dither?: boolean;
  /** Scene time of this frame, which paces gradient particles. Absent means they do not advance. */
  simulationTime?: number;
  /** Optional resident flow presentation; particle storage remains borrowed/read-only. */
  flow?: Readonly<{ appearance: FlowAppearance; particles?: FlowWebGpuParticleSpan }>;
  camera: ViewCamera;
  raster: ViewRaster;
}>;

export class FieldViewCapabilityError extends Error {
  override name = 'FieldViewCapabilityError';
}
export const fieldViewCapabilities = Object.freeze({
  supported: [
    'heatmap',
    'solid',
    'shadingNone',
    'phase-density',
    'direction',
    'levels',
    'coloredLevels',
    'relief',
    'bloom',
    'gradient-particles',
    'classic-contours',
    'grid',
    'point-classes',
    'gradient-arrow-glyphs',
    'source-colors/analytic-display',
    'native-wave-phase/coherence',
  ],
  unsupported: [
    'phase-gradient-direction/wrap-aware-activation',
    'phase-gradient-arrow-glyphs/wrap-aware-activation',
  ],
  externalOverlays: ['sample-labels', 'handles', 'markers', 'orbit-paths'],
});

export function fieldContourBudget(n: number) {
  if (!Number.isInteger(n) || n < 2 || n > 1024) {
    throw Error('Field view lattice must be 2–1024');
  }
  const cells = (n - 1) ** 2,
    segments = 2 * cells;
  return { cells, segments, bytes: segments * 16, indirectBytes: 16, workgroups: Math.ceil(cells / 64) };
}

function float(value: number): number {
  const packed = Math.fround(value);
  if (!Number.isFinite(value) || !Number.isFinite(packed) || (value !== 0 && packed === 0)) {
    throw Error('View parameter must be a finite representable Float32');
  }
  return packed;
}

function numericBoundsWithin(
  bounds: Readonly<{ min: number; max: number }> | undefined,
  absoluteLimit: number,
): boolean {
  return (
    !!bounds &&
    [bounds.min, bounds.max].every(Number.isFinite) &&
    bounds.min <= bounds.max &&
    Math.max(Math.abs(bounds.min), Math.abs(bounds.max)) <= absoluteLimit
  );
}

function numericBoundsAdmitted(
  bounds: Readonly<{ min: number; max: number }> | undefined,
  hasScalarFrame: boolean,
  absoluteLimit: number,
): boolean {
  return bounds === undefined ? hasScalarFrame : numericBoundsWithin(bounds, absoluteLimit);
}

function selection(ref: FieldRef): { selection: FieldSelectionShape; referencePhase?: number } {
  if (ref.kind === 'scalar' && ref.output === 'amplitude') {
    return {
      selection: { kind: 'scalar', output: 'amplitude', projection: ref.projection.kind },
      ...(ref.projection.kind === 'signed-amplitude'
        ? { referencePhase: ref.projection.referencePhase }
        : {}),
    };
  }
  if (ref.kind === 'scalar' && ref.output === 'velocity') {
    return { selection: { kind: 'scalar', output: 'velocity', projection: 'magnitude' } };
  }
  if (ref.kind === 'scalar') {
    return { selection: { kind: 'scalar', output: ref.output } };
  }
  if (ref.kind === 'vector') {
    return { selection: { kind: 'vector', output: 'velocity', meaning: 'velocity' } };
  }
  return { selection: { kind: 'complex', output: 'amplitude' } };
}

/** Pure planning only; reads metadata and authored controls, never GPU sample data. */
export function prepareFieldView(root: FieldViewRoot, request: FieldViewRequest) {
  const latticeFrame = root.frame;
  const budget = fieldContourBudget(root.n);
  if (
    !Number.isSafeInteger(root.sampleOffset) ||
    root.sampleOffset < 0 ||
    root.sampleOffset + root.n ** 2 > 0xffffffff
  ) {
    throw Error('Invalid packed root sample span');
  }
  if (
    ![
      FIELD_GPU_SAMPLE_ABI.scalarKind,
      FIELD_GPU_SAMPLE_ABI.vectorKind,
      FIELD_GPU_SAMPLE_ABI.complexKind,
    ].includes(root.kind)
  ) {
    throw Error('Unknown native root kind');
  }
  validateFieldRef(request.output);
  validateWorkspaceLook(request.look);
  const look = copyLook(request.look),
    output = structuredClone(request.output);
  let flow:
    | Readonly<{
        appearance: FlowAppearance;
        particles?: FlowWebGpuParticleSpan;
        columns: number;
        rows: number;
        tracerRadius: number;
        arrowColor: readonly [number, number, number, number];
        tracerColor: readonly [number, number, number, number];
      }>
    | undefined;
  let gradient: Readonly<{ columns: number; rows: number }> | undefined;
  if (request.flow) {
    if (output.kind !== 'vector' || root.kind !== FIELD_GPU_SAMPLE_ABI.vectorKind) {
      throw new FieldViewCapabilityError('Flow arrows/tracers require a native velocity output');
    }
    const appearance = copyFlowAppearance(request.flow.appearance);
    if (
      typeof appearance.arrows !== 'boolean' ||
      typeof appearance.tracers !== 'boolean' ||
      !Number.isFinite(appearance.arrowDensity) ||
      appearance.arrowDensity <= 0 ||
      !Number.isFinite(appearance.tracerRadiusCss) ||
      appearance.tracerRadiusCss <= 0 ||
      typeof appearance.arrowColor !== 'string' ||
      typeof appearance.tracerColor !== 'string'
    ) {
      throw Error('Invalid flow presentation settings');
    }
    const columns = Math.max(1, Math.round((18 * appearance.arrowDensity) / 3));
    const rows = Math.max(1, Math.round((12 * appearance.arrowDensity) / 3));
    if (columns > 64 || rows > 64) {
      throw new FieldViewCapabilityError('Flow arrow density exceeds the 64×64 glyph budget');
    }
    const rgba = (color: string): readonly [number, number, number, number] => {
      const hex = sourceColorHex({ id: 'flow-view', color });
      return [
        parseInt(hex.slice(1, 3), 16) / 255,
        parseInt(hex.slice(3, 5), 16) / 255,
        parseInt(hex.slice(5, 7), 16) / 255,
        1,
      ];
    };
    const particles = request.flow.particles;
    if (particles) {
      if (
        particles.byteOffset !== 0 ||
        particles.strideBytes !== 16 ||
        particles.coordinates !== 'world-x-right-y-down' ||
        particles.bounds !== 'unit-square' ||
        particles.layout !== 'xy-age-flags' ||
        !Number.isSafeInteger(particles.count) ||
        particles.count < 1 ||
        !Number.isSafeInteger(particles.byteLength) ||
        particles.byteLength !== particles.count * particles.strideBytes ||
        particles.byteLength > particles.buffer.size ||
        (particles.buffer.usage & 0x80) === 0
      ) {
        throw Error('Invalid borrowed Flow particle span');
      }
    }
    flow = {
      appearance,
      ...(particles ? { particles } : {}),
      columns,
      rows,
      tracerRadius: float(appearance.tracerRadiusCss),
      arrowColor: rgba(appearance.arrowColor),
      tracerColor: rgba(appearance.tracerColor),
    };
  }
  if (
    look.shading === 'phase' &&
    (output.kind !== 'scalar' || root.kind !== FIELD_GPU_SAMPLE_ABI.scalarKind)
  ) {
    throw new FieldViewCapabilityError('Wave phase shading requires a native scalar influence field');
  }
  const analytic =
    look.shading === 'mix'
      ? prepareAnalyticDisplay(root, request)
      : look.shading === 'phase'
        ? prepareWavePhaseDisplay(root, request)
        : request.analyticDisplay
          ? prepareDirectArt(root, request, request.analyticDisplay)
          : undefined;
  if (look.gradient) {
    if (output.kind !== 'scalar') {
      throw new FieldViewCapabilityError('Gradient arrows require a native scalar output');
    }
    if (output.output === 'amplitude' && output.projection.kind === 'phase') {
      throw new FieldViewCapabilityError(
        'Phase-gradient arrows require wrap-aware differentiation activation',
      );
    }
    const spacing = [80, 54, 36, 26, 18][look.arrowDensity - 1];
    // Counts only set instances, so a large window widens the spacing to stay near 4096 glyphs.
    const { cssWidth, cssHeight } = request.raster;
    const fit = Math.max(1, Math.sqrt((cssWidth * cssHeight) / (spacing * spacing * 4096)));
    gradient = {
      columns: Math.max(1, Math.ceil(cssWidth / (spacing * fit))),
      rows: Math.max(1, Math.ceil(cssHeight / (spacing * fit))),
    };
  }
  const policy = request.scalarPolicy;
  const numericOutput = policy?.output ?? (output.kind === 'scalar' ? output : undefined);
  if (policy) {
    validateFieldRef(policy.output);
    if (policy.output.object !== output.object) {
      throw Error('View scalar policy must reference the same root object');
    }
    paletteValidateRange(policy.bounds.min, policy.bounds.max);
    if (
      !['center', 'high', 'low'].includes(policy.ambiguity) ||
      !Number.isFinite(policy.threshold) ||
      policy.threshold < policy.bounds.min ||
      policy.threshold > policy.bounds.max
    ) {
      throw Error('Invalid scalar view threshold policy');
    }
    if (
      output.kind === 'scalar' &&
      JSON.stringify(selection(policy.output)) !== JSON.stringify(selection(output))
    ) {
      throw Error('Scalar view policy must match the requested projection');
    }
  }
  const numericNeeded =
    look.shading === 'solid' || look.gradient || look.levels || look.overlays.contour || look.overlays.points;
  if (numericNeeded && (!policy || !numericOutput)) {
    throw new FieldViewCapabilityError('Numeric overlays/fill require a matching committed scalar policy');
  }
  if (look.levels || look.overlays.contour) {
    const bounds = request.numericBounds;
    // Accepted ms_cell uses left-to-right sums and edge differences; retain its exact
    // arithmetic rather than silently rescaling cells or accepting overflowing geometry.
    if (
      !numericBoundsAdmitted(
        bounds,
        request.scalarFrame !== undefined,
        Math.fround(3.4028234663852886e38) / 4,
      )
    ) {
      throw new FieldViewCapabilityError(
        'Classic MS requires actual finite projected-lattice bounds within the safe Float32 cell range',
      );
    }
  }
  let mode = { shadingNone: 0, solid: 1, heatmap: 2, direction: 4, mix: 5, phase: 6 }[look.shading];
  if (output.kind === 'complex') {
    if (look.shading !== 'shadingNone' && !request.phaseDensityBounds) {
      throw new FieldViewCapabilityError('Native amplitude display requires explicit phase-density bounds');
    }
    if (look.shading !== 'heatmap' && look.shading !== 'shadingNone') {
      throw new FieldViewCapabilityError('Amplitude direction/fill requires an explicit scalar projection');
    }
    if (look.shading !== 'shadingNone') {
      mode = 3;
    }
  } else if (request.phaseDensityBounds) {
    throw Error('Phase-density bounds require a native amplitude output');
  }
  if (
    look.shading === 'direction' &&
    output.kind === 'scalar' &&
    output.output === 'amplitude' &&
    output.projection.kind === 'phase'
  ) {
    throw new FieldViewCapabilityError(
      'Phase-gradient direction requires wrap-aware differentiation activation',
    );
  }
  if (look.shading === 'direction' && output.kind === 'scalar') {
    const bounds = request.numericBounds;
    if (
      !numericBoundsAdmitted(
        bounds,
        request.scalarFrame !== undefined,
        (3.4028234663852886e38 * Math.min(1, latticeFrame.size)) / (8 * (root.n - 1)),
      )
    ) {
      throw new FieldViewCapabilityError(
        'Scalar direction requires actual projected-lattice bounds safe for Float32 differences',
      );
    }
  }
  if (look.gradient) {
    const bounds = request.numericBounds;
    if (
      !numericBoundsAdmitted(
        bounds,
        request.scalarFrame !== undefined,
        (3.4028234663852886e38 * Math.min(1, latticeFrame.size)) / (8 * (root.n - 1)),
      )
    ) {
      throw new FieldViewCapabilityError(
        'Scalar gradient arrows require actual projected-lattice bounds safe for Float32 differences',
      );
    }
  }
  if (output.kind === 'vector' && mode !== 4 && mode !== 0) {
    throw new FieldViewCapabilityError(
      'Native velocity display supports direction; select magnitude for scalar shading',
    );
  }
  const transform = createViewTransform(request.camera, request.raster),
    packedTransform = packViewTransform(transform);
  const colorBounds = look.colorRange === 'fixed' ? look.fixedColorBounds! : request.colorBounds;
  const min = float(colorBounds.min),
    max = float(colorBounds.max);
  paletteValidateRange(min, max);
  const halfSpan = Math.fround(Math.fround(max * 0.5) - Math.fround(min * 0.5));
  if (!Number.isFinite(halfSpan) || halfSpan < 2 ** -126) {
    throw new FieldViewCapabilityError(
      'Color normalization interval must retain a normal finite Float32 denominator',
    );
  }
  // Existing helper owns palette kind/boost policy and validates every selected LUT.
  const palette = fieldPalette(look.palette);
  paletteIndexer(min, max, look.palette, look.colorBoost);
  const phaseBounds = request.phaseDensityBounds ?? [0, 1];
  const densityMin = float(phaseBounds[0]),
    densityMax = float(phaseBounds[1]);
  paletteValidateRange(densityMin, densityMax);
  if (
    !Number.isFinite(Math.fround(densityMax - densityMin)) ||
    Math.fround(densityMax - densityMin) < 2 ** -126
  ) {
    throw new FieldViewCapabilityError(
      'Density normalization interval must retain a normal finite Float32 denominator',
    );
  }
  if (request.phaseDensityBounds && densityMin < 0) {
    throw Error('Phase-density bounds must be nonnegative');
  }
  const parameters = new ArrayBuffer(176),
    u = new Uint32Array(parameters),
    f = new Float32Array(parameters);
  f.set(packedTransform);
  f[9] = root.n;
  f[10] = root.kind;
  const marchingSquares = request.contourMode === 'marching-squares',
    fieldLine = look.overlays.contour && !marchingSquares;
  const bits =
    (look.overlays.grid ? 1 : 0) |
    (look.overlays.points ? 2 : 0) |
    (fieldLine ? 4 : 0) |
    (look.coloredLevels ? 8 : 0) |
    (look.relief === true && reliefApplies(look.shading, output) ? 16 : 0) |
    (look.shading === 'mix' ? sourceColorMixModes.indexOf(look.mixMode) << 8 : 0);
  u.set([mode, look.levels ? look.levelCount : 0, bits, palette.kind === 'diverging' ? 1 : 0], 12);
  const k = 10 ** (2 * look.colorBoost) - 1;
  f.set([min, max, float(k), k === 0 ? 1 : float(Math.asinh(k))], 16);
  f.set([float(policy?.threshold ?? 0), 2.5, 1.25, 0], 20);
  f.set(
    [
      densityMin,
      densityMax,
      policy ? ['center', 'high', 'low'].indexOf(policy.ambiguity) : 0,
      look.cyclicIntensity === 'magnitude' ? 1 : 0,
    ],
    24,
  );
  f.set([16 / 255, 23 / 255, 37 / 255, 1], 28);
  f.set([117 / 255, 241 / 255, 209 / 255, 1], 32);
  const p = compositionTransformPoint(latticeFrame, 0, 0),
    dx = compositionTransformVector(latticeFrame, 1, 0),
    dy = compositionTransformVector(latticeFrame, 0, 1);
  f.set([dx.x, dy.x, p.x, 0, dx.y, dy.y, p.y, 0].map(float), 36);
  // Encoded palette, encoded cyclic palette, then the palette in linear for art to interpolate.
  const lut = new Float32Array(768 * 4);
  for (const [offset, source] of [
    [0, palette.rgba],
    [1024, fieldPalette('twilight').rgba],
  ] as const) {
    for (let i = 0; i < source.length; i++) {
      lut[offset + i] = source[i] / 255;
    }
  }
  for (let i = 0; i < palette.rgba.length; i++) {
    lut[2048 + i] = i % 4 === 3 ? palette.rgba[i] / 255 : sourceSrgbToLinear(palette.rgba[i]);
  }
  const phaseRef: FieldRef = {
    object: output.object,
    kind: 'scalar',
    output: 'amplitude',
    projection: { kind: 'phase' },
  };
  const densityRef: FieldRef = {
    object: output.object,
    kind: 'scalar',
    output: 'amplitude',
    projection: { kind: 'density' },
  };
  if (
    mode === 3 &&
    policy &&
    JSON.stringify(selection(policy.output)) !== JSON.stringify(selection(densityRef))
  ) {
    throw Error('Phase-density overlays require the density scalar policy');
  }
  const displayRef = mode === 3 ? phaseRef : output;
  const numericRef = mode === 3 ? densityRef : (numericOutput ?? output);
  if (request.scalarFrame) {
    const frameRoot = request.scalarFrame.input.root;
    if (
      frameRoot.buffer !== root.buffer ||
      frameRoot.sampleOffset !== root.sampleOffset ||
      frameRoot.n !== root.n ||
      frameRoot.kind !== root.kind ||
      JSON.stringify(frameRoot.frame) !== JSON.stringify(root.frame) ||
      JSON.stringify(request.scalarFrame.input.selection) !==
        JSON.stringify(selection(numericRef).selection) ||
      request.scalarFrame.input.referencePhase !== selection(numericRef).referencePhase ||
      request.scalarFrame.identity.output.object !== numericRef.object ||
      JSON.stringify(selection(request.scalarFrame.identity.output)) !==
        JSON.stringify(selection(numericRef)) ||
      request.scalarFrame.statistics.size < FIELD_GPU_SCALAR_FRAME_ABI.statisticsBytes ||
      request.scalarFrame.effective.size < FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes
    ) {
      throw new FieldViewCapabilityError('Scalar frame loan does not match the prepared field selection');
    }
  }
  const geometryKey = JSON.stringify([
    root.sampleOffset,
    root.n,
    root.kind,
    Array.from(f.subarray(36)),
    numericRef.object,
    selection(numericRef),
    f[20],
    f[26],
    request.scalarFrame?.revision ?? 0,
  ]);
  const sampleConfig = (ref: FieldRef) => prepareFieldGpuSampling({ root, ...selection(ref) });
  return {
    parameters,
    lut,
    budget,
    geometryKey,
    transform,
    output,
    numericOutput,
    sampling: sampleConfig(displayRef),
    numericSampling: sampleConfig(numericRef),
    // Field contours are drawn by art itself, across the whole window.
    contour: look.overlays.contour && (!analytic || marchingSquares),
    mode,
    look,
    flow,
    gradient,
    analytic,
    fieldBytesRequired: (root.sampleOffset + root.n ** 2) * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
  };
}

const fieldViewPassesWgsl = `
const VIEW_NATIVE_VALID = ${FIELD_GPU_SAMPLE_ABI.nativeValid}u;
const VIEW_NUMERIC_REJECT = ${FIELD_GPU_SAMPLE_ABI.numericReject}u;
const VIEW_VECTOR_KIND = ${FIELD_GPU_SAMPLE_ABI.vectorKind}u;
${marchingSquaresWgsl}\n${viewWgsl}\n${flowWgsl}`;
export const fieldWebGpuViewWgsl = `${fieldGpuSamplingWgsl}\n${fieldViewPassesWgsl}`;

// Source colors and Wave phase read the leaves anyway, so the center value comes from the same evaluation.
const artValueWgsl = /* wgsl */ `
fn art_value(pixel:vec2<f32>)->ArtValue {
 let v=fp_art(v_world(pixel)); return ArtValue(v.components,v.valid!=0u&&v.rejected==0u);
}`;
const artScalarWgsl = /* wgsl */ `
${artValueWgsl}
fn art_center(pixel:vec2<f32>)->ArtCenter { return ArtCenter(art_value(pixel),view.background); }`;
// Vector and complex roots: lines and values read the numeric projection, and color comes from the components.
const artProjectedWgsl = /* wgsl */ `
fn art_sample(pixel:vec2<f32>)->FieldProgramSample {
 let v=fp_art(v_world(pixel));
 let flags=select(select(0u,VIEW_NATIVE_VALID,v.valid!=0u),VIEW_NUMERIC_REJECT,v.rejected!=0u);
 return FieldProgramSample(v.components,flags,viewSampling.nativeKind);
}
fn art_projected(raw:FieldProgramSample)->ArtValue {
 let p=fg_project(raw,viewNumeric); return ArtValue(p.components,v_valid(p));
}
fn art_value(pixel:vec2<f32>)->ArtValue { return art_projected(art_sample(pixel)); }
fn art_center(pixel:vec2<f32>)->ArtCenter {
 let raw=art_sample(pixel); let value=fg_project(raw,viewSampling); let numeric=fg_project(raw,viewNumeric);
 var color=view.background;
 if(((raw.flags|value.flags|numeric.flags)&VIEW_NUMERIC_REJECT)!=0u) { color=v_unavailable_sample(); }
 else if(v_valid(raw)) {
  if(view.controls.x==3u && any(raw.components!=vec2<f32>(0.0)) && v_valid(value) && v_valid(numeric)) {
   let strength=clamp((numeric.components.x-view.density.x)/(view.density.y-view.density.x),0.0,1.0);
   color=mix(color,v_cyclic(value.components.x),strength);
  }
  if(view.controls.x==4u && viewSampling.projection==0u) { color=art_direction(color,raw.components); }
 }
 return ArtCenter(ArtValue(numeric.components,v_valid(numeric)),color);
}`;
const artCenterFromDisplay = /* wgsl */ `
${artValueWgsl}
fn art_center(pixel:vec2<f32>)->ArtCenter {
 let evaluated=fp_display(v_world(pixel)); let v=evaluated.value;
 return ArtCenter(ArtValue(v.components,v.valid!=0u&&v.rejected==0u),v_source_colors_of(evaluated));
}`;

function prepareDirectArt(root: FieldViewRoot, request: FieldViewRequest, payload: FieldAnalyticDisplay) {
  assertBorrowedDisplay(root, request, payload, 'Direct art');
  const code = `${payload.preparation.code}\n${fieldProgramSampleWgsl}\n${querySamplingWgsl}\n${fieldViewPassesWgsl}\n${artWgsl}
@group(0) @binding(5) var<storage,read> fieldParams:FpWords;
@group(0) @binding(6) var<storage,read> fieldInputs:FpWords;
${root.kind === FIELD_GPU_SAMPLE_ABI.scalarKind ? artScalarWgsl : artProjectedWgsl}`;
  return { code, colors: new Float32Array(4), parameters: payload.parameters, inputs: payload.inputs };
}

function assertBorrowedDisplay(
  root: FieldViewRoot,
  request: FieldViewRequest,
  payload: FieldAnalyticDisplay,
  label: string,
) {
  const display = payload.preparation;
  if (
    payload.root !== root ||
    display.root.object !== request.output.object ||
    display.root.sampleOffset !== root.sampleOffset ||
    display.root.samples !== root.n ||
    (['x', 'y', 'size', 'rotation'] as const).some((key) => display.root.frame[key] !== root.frame[key])
  ) {
    throw new FieldViewCapabilityError(`${label} must match its exact borrowed numeric root/lattice`);
  }
  if (
    (payload.parameters.usage & 0x80) === 0 ||
    payload.parameters.size < display.params.byteLength ||
    (payload.inputs &&
      ((payload.inputs.usage & 0x80) === 0 || payload.inputs.size < display.inputBufferByteLength)) ||
    (!payload.inputs && display.inputBufferByteLength > 4)
  ) {
    throw new FieldViewCapabilityError(`${label} requires matching read-only parameter/input storage loans`);
  }
}

function prepareAnalyticDisplay(root: FieldViewRoot, request: FieldViewRequest) {
  const payload = request.analyticDisplay;
  if (!payload) {
    throw new FieldViewCapabilityError('Source-color contribution hook requires an analytic display payload');
  }
  const display = payload.preparation,
    diagnostic = display.scalarDiagnostics;
  if (request.output.kind !== 'scalar' || root.kind !== FIELD_GPU_SAMPLE_ABI.scalarKind) {
    throw new FieldViewCapabilityError('Source colors require an eligible native scalar influence root');
  }
  if (!diagnostic) {
    throw new FieldViewCapabilityError('Source colors require authored diagnostic membership');
  }
  if (!diagnostic.eligible) {
    throw new FieldViewCapabilityError(diagnostic.reason);
  }
  assertBorrowedDisplay(root, request, payload, 'Analytic display');
  if (payload.sources.length !== diagnostic.members.length) {
    throw new FieldViewCapabilityError('Source-color metadata must match authored diagnostic membership');
  }
  const colors = new Float32Array(Math.max(1, diagnostic.members.length) * 4);
  diagnostic.members.forEach((member, i) => {
    const source = payload.sources[i];
    if (source.id !== member.object) {
      throw new FieldViewCapabilityError('Source-color IDs must retain authored member order');
    }
    const hex = sourceColorHex(source);
    colors.set(
      [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16)),
      i * 4,
    );
  });
  const lines = diagnostic.members.flatMap((member, index) => [
    `var contribution${index}=evaluated.leaves[${member.leafIndex}u].value;`,
    ...member.groupGainWords.map(
      (word) => `contribution${index}=fp_modify(contribution${index},fp_f(${word}u),0.0,false);`,
    ),
    `if(contribution${index}.rejected!=0u) { return v_unavailable_sample(); }`,
    `if(contribution${index}.valid==0u) { return view.background; }`,
    `state=sc_add(state,contribution${index}.components.x,viewSourceColors[${index}u].xyz,${index}u,mode);`,
  ]);
  // Display already owns the shared complex math: compose only the sampling records/functions here.
  const code = `${display.code}\n${fieldProgramSampleWgsl}\n${querySamplingWgsl}\n${fieldViewPassesWgsl}\n${artWgsl}\n${sourceColorsWgsl}
@group(0) @binding(5) var<storage,read> fieldParams:FpWords;
@group(0) @binding(6) var<storage,read> fieldInputs:FpWords;
@group(0) @binding(7) var<storage,read> viewSourceColors:array<vec4<f32>>;
${artCenterFromDisplay}
fn v_source_colors_of(evaluated:FpDisplayResult)->vec4<f32> {
 if(evaluated.value.rejected!=0u) { return v_unavailable_sample(); }
 if(evaluated.value.valid==0u) { return view.background; }
 let mode=(view.controls.z>>8u)&7u;
 var state=sc_begin(mode);
 ${lines.join('\n')}
 return vec4<f32>(sc_finish(state,mode).rgba)/255.0;
}`;
  return { code, colors, parameters: payload.parameters, inputs: payload.inputs };
}

function prepareWavePhaseDisplay(root: FieldViewRoot, request: FieldViewRequest) {
  const payload = request.analyticDisplay;
  if (!payload) {
    throw new FieldViewCapabilityError(
      'Wave phase shading needs an enabled wave source in this scalar field',
    );
  }
  const display = payload.preparation,
    diagnostics = payload.wavePhaseDiagnostics ?? display.wavePhaseDiagnostics;
  if (!diagnostics?.eligible || diagnostics.members.length === 0) {
    throw new FieldViewCapabilityError(
      'Wave phase shading needs an enabled wave source in this scalar field',
    );
  }
  assertBorrowedDisplay(root, request, payload, 'Wave phase display');
  const seen = new Set<number>(),
    terms = diagnostics.members.map((member, index) => {
      const leaf = display.leaves[member.leafIndex];
      if (
        !Number.isSafeInteger(member.leafIndex) ||
        member.leafIndex < 0 ||
        !leaf ||
        leaf.kind !== 'native-scalar' ||
        leaf.object !== member.object ||
        !leaf.nativeFormula ||
        !nativeWaveInfluenceIds.some((formula) => formula === leaf.nativeFormula) ||
        seen.has(member.leafIndex)
      ) {
        throw new FieldViewCapabilityError('Wave phase metadata must match unique native wave leaves');
      }
      seen.add(member.leafIndex);
      const base = leaf.parameterWordOffset;
      if (!Number.isSafeInteger(base) || base < 0 || base + 4 >= display.params.length) {
        throw new FieldViewCapabilityError(
          'Wave phase metadata must reference shared native parameter words',
        );
      }
      for (const word of member.groupGainWords) {
        if (!Number.isSafeInteger(word) || word < 0 || word >= display.params.length) {
          throw new FieldViewCapabilityError('Wave phase metadata contains an invalid ancestor gain word');
        }
      }
      const phase = `ni_${leaf.nativeFormula}_phase(evaluated.leaves[${member.leafIndex}u].nativePosition,fp_f(${base + 4}u))`;
      return [
        `let waveLeaf${index}=evaluated.leaves[${member.leafIndex}u];`,
        `let waveStrength${index}=fp_f(${base}u);`,
        `var waveActive${index}=waveLeaf${index}.nativePositionValid!=0u && waveStrength${index}!=0.0;`,
        `var waveLog${index}=0.0; var waveSign${index}=1.0;`,
        `if(waveActive${index}) { waveLog${index}=log(abs(waveStrength${index})); waveSign${index}=select(-1.0,1.0,waveStrength${index}>0.0); }`,
        ...member.groupGainWords.map(
          (word, gainIndex) =>
            `let waveGain${index}_${gainIndex}=fp_f(${word}u); if(waveGain${index}_${gainIndex}==0.0) { waveActive${index}=false; } else { waveLog${index}+=log(abs(waveGain${index}_${gainIndex})); waveSign${index}*=select(-1.0,1.0,waveGain${index}_${gainIndex}>0.0); }`,
        ),
        `if(waveActive${index}) { if(waveLog${index}>phaseScale) { let ratio=exp(phaseScale-waveLog${index}); phaseReal*=ratio; phaseImaginary*=ratio; phaseTotal*=ratio; phaseScale=waveLog${index}; } let waveWeight=exp(waveLog${index}-phaseScale); let waveAngle=${phase}; phaseReal+=waveSign${index}*waveWeight*cos(waveAngle); phaseImaginary+=waveSign${index}*waveWeight*sin(waveAngle); phaseTotal+=waveWeight; }`,
      ];
    });
  const code = `${display.code}\n${fieldProgramSampleWgsl}\n${querySamplingWgsl}\n${fieldViewPassesWgsl}\n${artWgsl}
@group(0) @binding(5) var<storage,read> fieldParams:FpWords;
@group(0) @binding(6) var<storage,read> fieldInputs:FpWords;
${artCenterFromDisplay}
fn v_source_colors_of(evaluated:FpDisplayResult)->vec4<f32> {
 var phaseScale=-0x1.fffffep+127; var phaseReal=0.0; var phaseImaginary=0.0; var phaseTotal=0.0;
 ${terms.flat().join('\n')}
 if(phaseTotal==0.0) { return view.background; }
 let coherence=min(1.0,length(vec2<f32>(phaseReal,phaseImaginary))/phaseTotal);
 let fade=clamp(coherence/0.08,0.0,1.0); let smoothFade=fade*fade*(3.0-2.0*fade);
 let intensity=select(smoothFade,coherence,view.density.w!=0.0);
 return mix(view.background,v_cyclic(atan2(phaseImaginary,phaseReal)),intensity);
}`;
  return { code, colors: new Float32Array(4), parameters: payload.parameters, inputs: payload.inputs };
}

export type FieldViewStats = Readonly<{
  renderCount: number;
  contourComputeCount: number;
  compileCount: number;
  composeSceneAllocations: number;
  composeBloomAllocations: number;
  particleSteps: number;
  privateFrameAllocations: number;
  presentationCopies: number;
  fieldMaterializeCount: 0;
  readbackBytes: 0;
  nativeCpuSamples: 0;
}>;

const maxAnalyticVariants = 8;

const scalarFramePatchWgsl = /* wgsl */ `
${fieldScalarFrameWgsl}
struct PatchConfig { colorSource: u32, _padding0: u32, _padding1: u32, _padding2: u32, }
@group(0) @binding(0) var<storage, read> effective: FieldScalarEffective;
@group(0) @binding(1) var<storage, read> statistics: FieldScalarStatistics;
@group(0) @binding(2) var<storage, read_write> view: array<u32>;
@group(0) @binding(3) var<uniform> config: PatchConfig;
@compute @workgroup_size(1)
fn field_scalar_frame_patch() {
  if (config.colorSource == 1u) {
    view[16] = bitcast<u32>(effective.minimum);
    view[17] = bitcast<u32>(effective.maximum);
  } else if (config.colorSource == 0u) {
    if (statistics.validCount > 0u && statistics.minimum < statistics.maximum) {
      view[16] = bitcast<u32>(statistics.minimum);
      view[17] = bitcast<u32>(statistics.maximum);
    } else {
      view[16] = bitcast<u32>(effective.minimum);
      view[17] = bitcast<u32>(effective.maximum);
    }
  }
  view[20] = bitcast<u32>(effective.threshold);
}
`;

declare const viewCandidateBrand: unique symbol;
export type FieldViewCandidate = Readonly<{ [viewCandidateBrand]: true }>;
export type FieldWebGpuView = Readonly<{
  /** Materialize privately before the worker accepts a standalone workspace change. */
  stage(root: FieldViewRoot, request: FieldViewRequest): Promise<FieldViewCandidate>;
  present(candidate: FieldViewCandidate, acquireTarget: () => GPUTexture): Promise<void>;
  abort(candidate: FieldViewCandidate): void;
  /** Acquire immediately before synchronous submission: canvas textures expire across async work. */
  render(root: FieldViewRoot, request: FieldViewRequest, acquireTarget: () => GPUTexture): Promise<void>;
  /** Admitted native path: draw directly to the borrowed target after asynchronous preparation. */
  renderNative(
    root: FieldViewRoot,
    request: FieldViewRequest,
    acquireTarget: () => GPUTexture,
  ): Promise<void>;
  readonly stats: FieldViewStats;
  /** Borrowed until the next stage or disposal; undefined until particles have drawn. */
  inspectParticles(): FieldParticleInspection | undefined;
  dispose(): void;
}>;

/** Borrows Kant's context. Owns only view uniforms/LUTs, geometry and frame textures. */
export async function createFieldWebGpuView(shared: WebGpuContext): Promise<FieldWebGpuView> {
  shared.assertIdle();
  const gpu = shared.device.gpu,
    limits = shared.capabilities.limits,
    format = shared.capabilities.canvasFormat;
  let disposed = false,
    cleaned = false;
  const buffers = new Map<GPUBuffer, VgpuBuffer>(),
    textures = new Map<GPUTexture, VgpuTexture>();
  const counters: {
    renderCount: number;
    contourComputeCount: number;
    compileCount: number;
    privateFrameAllocations: number;
    presentationCopies: number;
    fieldMaterializeCount: 0;
    readbackBytes: 0;
    nativeCpuSamples: 0;
  } = {
    renderCount: 0,
    contourComputeCount: 0,
    compileCount: 0,
    privateFrameAllocations: 0,
    presentationCopies: 0,
    fieldMaterializeCount: 0,
    readbackBytes: 0,
    nativeCpuSamples: 0,
  };
  let geometry: { root: FieldViewRoot; key: string; segments: GPUBuffer; indirect: GPUBuffer } | undefined;
  type Geometry = NonNullable<typeof geometry>;
  let pending:
    | {
        token: FieldViewCandidate;
        frame: GPUTexture;
        geometry: Geometry | undefined;
        contour: boolean;
        width: number;
        height: number;
      }
    | undefined;
  // Only one candidate exists at a time and copies are queue-ordered, so one frame serves every draw;
  // at full window a new frame costs 59 MB.
  let spareFrame: GPUTexture | undefined,
    detach = () => {};
  const dropBuffer = (resource: GPUBuffer) => {
    const owned = buffers.get(resource);
    if (owned) {
      buffers.delete(resource);
      owned.destroy();
    }
  };
  const dropTexture = (texture: GPUTexture) => {
    const owned = textures.get(texture);
    if (owned) {
      textures.delete(texture);
      owned.destroy();
    }
  };
  const alive = () => {
    if (disposed) {
      throw Error('Field view disposed');
    }
    shared.assertAlive();
  };
  function cleanup() {
    if (cleaned) {
      return;
    }
    cleaned = true;
    disposed = true;
    for (const resource of buffers.keys()) {
      dropBuffer(resource);
    }
    for (const resource of textures.keys()) {
      dropTexture(resource);
    }
    compose?.dispose();
    particles?.dispose();
    particles = undefined;
    geometry = undefined;
    pending = undefined;
    spareFrame = undefined;
    analyticVariants.clear();
    analyticColors = undefined;
    detach();
  }
  detach = shared.onDispose(cleanup);
  function buffer(size: number, usage: readonly BufferUsageName[]): GPUBuffer {
    if (
      size > limits.maxBufferSize ||
      (usage.includes('storage') && size > limits.maxStorageBufferBindingSize)
    ) {
      throw new FieldViewCapabilityError('View resource exceeds borrowed Device buffer budget');
    }
    const result = shared.device.createBuffer({ size, usage });
    buffers.set(result.gpu, result);
    return result.gpu;
  }
  let viewUniform: GPUBuffer, palette: GPUBuffer, sampling: GPUBuffer, numeric: GPUBuffer;
  let scalarPatchUniform: GPUBuffer;
  let flowUniform: GPUBuffer, emptyParticles: GPUBuffer;
  let analyticColors: GPUBuffer | undefined;
  // Looks and scenes alternate between shader variants; one slot would recompile on every switch.
  const analyticVariants = new Map<string, GPURenderPipeline>();
  let analyticLayout: GPUBindGroupLayout | undefined;
  let commonLayout: GPUBindGroupLayout, computeLayout: GPUBindGroupLayout, segmentsLayout: GPUBindGroupLayout;
  let scalarPatchLayout: GPUBindGroupLayout, scalarPatch: GPUComputePipeline | undefined;
  let flowLayout: GPUBindGroupLayout, emptyLayout: GPUBindGroupLayout;
  let emptyGroup: GPUBindGroup, emptySegmentsGroup: GPUBindGroup, emptyFlowGroup: GPUBindGroup;
  let compose: FieldCompose | undefined;
  let particles: FieldParticles | undefined;
  let fullscreen: GPURenderPipeline,
    latticeOverlay: GPURenderPipeline,
    contour: GPURenderPipeline,
    sceneContour: GPURenderPipeline,
    compute: GPUComputePipeline;
  let flowArrows: GPURenderPipeline, flowTracers: GPURenderPipeline;
  try {
    await shared.run((scope) =>
      scope(async () => {
        if (limits.maxComputeInvocationsPerWorkgroup < 64 || limits.maxComputeWorkgroupSizeX < 64) {
          throw new FieldViewCapabilityError('Field view contours require workgroups of 64');
        }
        const all = 'vertex|fragment|compute';
        commonLayout = createBindGroupLayout(shared.device, {
          entries: [
            bind.readonlyStorage(0, all, { minBindingSize: 16 }),
            bind.uniform(1, all, { minBindingSize: 176 }),
            bind.readonlyStorage(2, 'fragment', { minBindingSize: 12288 }),
            bind.uniform(3, all, { minBindingSize: 64 }),
            bind.uniform(4, all, { minBindingSize: 64 }),
          ],
        });
        computeLayout = createBindGroupLayout(shared.device, {
          entries: [
            bind.storage(0, 'compute', { minBindingSize: 16 }),
            bind.storage(1, 'compute', { minBindingSize: 16 }),
          ],
        });
        scalarPatchLayout = createBindGroupLayout(shared.device, {
          entries: [
            bind.readonlyStorage(0, 'compute', { minBindingSize: FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes }),
            bind.readonlyStorage(1, 'compute', {
              minBindingSize: FIELD_GPU_SCALAR_FRAME_ABI.statisticsBytes,
            }),
            bind.storage(2, 'compute', { minBindingSize: 176 }),
            bind.uniform(3, 'compute', { minBindingSize: 16 }),
          ],
        });
        segmentsLayout = createBindGroupLayout(shared.device, {
          entries: [bind.readonlyStorage(0, 'vertex', { minBindingSize: 16 })],
        });
        flowLayout = createBindGroupLayout(shared.device, {
          entries: [
            bind.uniform(0, 'vertex|fragment', { minBindingSize: 64 }),
            bind.readonlyStorage(1, 'vertex', { minBindingSize: 16 }),
          ],
        });
        emptyLayout = gpu.createBindGroupLayout({ entries: [] });
        emptyGroup = gpu.createBindGroup({ layout: emptyLayout, entries: [] });
        const emptySegments = buffer(16, ['storage']);
        emptySegmentsGroup = gpu.createBindGroup({
          layout: segmentsLayout,
          entries: [{ binding: 0, resource: { buffer: emptySegments } }],
        });
        const shader = shared.device.createShader(fieldWebGpuViewWgsl).gpu;
        const renderLayout = gpu.createPipelineLayout({
          bindGroupLayouts: [commonLayout, emptyLayout, segmentsLayout, flowLayout],
        });
        compose = await createFieldCompose(shared, format);
        fullscreen = await gpu.createRenderPipelineAsync({
          layout: renderLayout,
          vertex: { module: shader, entryPoint: 'field_view_fullscreen' },
          fragment: { module: shader, entryPoint: 'field_view_fragment', targets: [{ format }] },
          primitive: { topology: 'triangle-list', cullMode: 'none' },
        });
        const flowBlend = {
          color: {
            srcFactor: 'src-alpha' as const,
            dstFactor: 'one-minus-src-alpha' as const,
            operation: 'add' as const,
          },
          alpha: {
            srcFactor: 'one' as const,
            dstFactor: 'one-minus-src-alpha' as const,
            operation: 'add' as const,
          },
        };
        contour = await gpu.createRenderPipelineAsync({
          layout: renderLayout,
          vertex: { module: shader, entryPoint: 'field_view_contour_vertex' },
          fragment: {
            module: shader,
            entryPoint: 'field_view_contour_fragment',
            targets: [{ format, blend: flowBlend }],
          },
          primitive: { topology: 'triangle-strip', cullMode: 'none' },
        });
        sceneContour = await gpu.createRenderPipelineAsync({
          layout: renderLayout,
          vertex: { module: shader, entryPoint: 'field_view_contour_vertex' },
          fragment: {
            module: shader,
            entryPoint: 'field_view_contour_scene_fragment',
            targets: [{ format: composeSceneFormat, blend: flowBlend }],
          },
          primitive: { topology: 'triangle-strip', cullMode: 'none' },
        });
        latticeOverlay = await gpu.createRenderPipelineAsync({
          layout: renderLayout,
          vertex: { module: shader, entryPoint: 'field_view_fullscreen' },
          fragment: {
            module: shader,
            entryPoint: 'field_view_overlay_fragment',
            targets: [{ format, blend: flowBlend }],
          },
          primitive: { topology: 'triangle-list', cullMode: 'none' },
        });
        flowArrows = await gpu.createRenderPipelineAsync({
          layout: renderLayout,
          vertex: { module: shader, entryPoint: 'field_flow_arrow_vertex' },
          fragment: {
            module: shader,
            entryPoint: 'field_flow_arrow_fragment',
            targets: [{ format, blend: flowBlend }],
          },
          primitive: { topology: 'triangle-list', cullMode: 'none' },
        });
        flowTracers = await gpu.createRenderPipelineAsync({
          layout: renderLayout,
          vertex: { module: shader, entryPoint: 'field_flow_tracer_vertex' },
          fragment: {
            module: shader,
            entryPoint: 'field_flow_tracer_fragment',
            targets: [{ format, blend: flowBlend }],
          },
          primitive: { topology: 'triangle-list', cullMode: 'none' },
        });
        compute = await gpu.createComputePipelineAsync({
          layout: gpu.createPipelineLayout({ bindGroupLayouts: [commonLayout, computeLayout] }),
          compute: { module: shader, entryPoint: 'field_view_contours' },
        });
        counters.compileCount = 6;
        viewUniform = buffer(176, ['uniform', 'copy_dst', 'storage']);
        scalarPatchUniform = buffer(16, ['uniform', 'copy_dst']);
        sampling = buffer(64, ['uniform', 'copy_dst']);
        numeric = buffer(64, ['uniform', 'copy_dst']);
        palette = buffer(12288, ['storage', 'copy_dst']);
        flowUniform = buffer(64, ['uniform', 'copy_dst']);
        emptyParticles = buffer(16, ['storage', 'copy_dst']);
        emptyFlowGroup = gpu.createBindGroup({
          layout: flowLayout,
          entries: [
            { binding: 0, resource: { buffer: flowUniform } },
            { binding: 1, resource: { buffer: emptyParticles } },
          ],
        });
      }),
    );
  } catch (error) {
    shared.deferCleanup(cleanup);
    throw error;
  }

  const view: FieldWebGpuView & {
    stageInternal(
      root: FieldViewRoot,
      request: FieldViewRequest,
      options?: { native: true; acquireTarget: () => GPUTexture },
    ): Promise<FieldViewCandidate | void>;
  } = {
    inspectParticles() {
      return particles?.inspect();
    },
    get stats() {
      return {
        ...counters,
        composeSceneAllocations: compose?.stats.sceneAllocations ?? 0,
        composeBloomAllocations: compose?.stats.bloomAllocations ?? 0,
        particleSteps: particles?.stats.steps ?? 0,
      };
    },
    async render(root, request, acquireTarget) {
      const candidate = await view.stage(root, request);
      await view.present(candidate, acquireTarget);
    },
    async renderNative(root, request, acquireTarget) {
      await view.stageInternal(root, request, { native: true, acquireTarget });
    },
    async stage(root, request) {
      const candidate = await view.stageInternal(root, request);
      if (!candidate) {
        throw Error('Strict view staging did not produce a candidate');
      }
      return candidate;
    },
    async stageInternal(root, request, options?: { native: true; acquireTarget: () => GPUTexture }) {
      const native = options?.native === true;
      alive();
      if (pending) {
        throw Error('A field view candidate is already pending');
      }
      const prepared = prepareFieldView(root, request);
      const width = request.raster.width,
        height = request.raster.height;
      if (width > limits.maxTextureDimension2D || height > limits.maxTextureDimension2D) {
        throw new FieldViewCapabilityError('View raster exceeds actual texture dimensions');
      }
      if (
        root.buffer.size < prepared.fieldBytesRequired ||
        root.buffer.size > limits.maxStorageBufferBindingSize
      ) {
        throw new FieldViewCapabilityError('Packed root must fit one whole read-only storage binding');
      }
      if (
        prepared.flow?.particles &&
        prepared.flow.particles.byteLength > limits.maxStorageBufferBindingSize
      ) {
        throw new FieldViewCapabilityError(
          'Borrowed Flow particles exceed the Device storage binding budget',
        );
      }
      if (prepared.budget.workgroups > limits.maxComputeWorkgroupsPerDimension) {
        throw new FieldViewCapabilityError('Contour dispatch exceeds Device workgroup budget');
      }
      const previousGeometry = geometry;
      let candidateGeometry = geometry,
        candidateFrame: GPUTexture | undefined;
      try {
        await shared.run(async (scope) => {
          await scope(async () => {
            alive();
            if (request.scalarFrame && !scalarPatch) {
              const patchModule = shared.device.createShader(scalarFramePatchWgsl).gpu;
              const patchMessages = (await patchModule.getCompilationInfo()).messages.filter(
                (message) => message.type === 'error',
              );
              if (patchMessages.length) {
                throw Error(
                  `Scalar frame patch WGSL rejected: ${patchMessages.map((message) => `${message.lineNum}:${message.linePos} ${message.message}`).join('; ')}`,
                );
              }
              scalarPatch = await gpu.createComputePipelineAsync({
                layout: gpu.createPipelineLayout({ bindGroupLayouts: [scalarPatchLayout] }),
                compute: { module: patchModule, entryPoint: 'field_scalar_frame_patch' },
              });
              counters.compileCount++;
            }
            const analytic = prepared.analytic;
            if (
              analytic &&
              (limits.maxStorageBuffersPerShaderStage < 5 ||
                analytic.parameters.size > limits.maxStorageBufferBindingSize ||
                (analytic.inputs && analytic.inputs.size > limits.maxStorageBufferBindingSize))
            ) {
              throw new FieldViewCapabilityError(
                'Analytic display storage exceeds the borrowed Device limits',
              );
            }
            let analyticPipeline = analytic && analyticVariants.get(analytic.code);
            if (analytic && !analyticPipeline) {
              const all = 'vertex|fragment|compute';
              analyticLayout ??= createBindGroupLayout(shared.device, {
                entries: [
                  bind.readonlyStorage(0, all, { minBindingSize: 16 }),
                  bind.uniform(1, all, { minBindingSize: 176 }),
                  bind.readonlyStorage(2, 'fragment', { minBindingSize: 12288 }),
                  bind.uniform(3, all, { minBindingSize: 64 }),
                  bind.uniform(4, all, { minBindingSize: 64 }),
                  bind.readonlyStorage(5, all, { minBindingSize: 4 }),
                  bind.readonlyStorage(6, all, { minBindingSize: 4 }),
                  bind.readonlyStorage(7, 'fragment', { minBindingSize: 16 }),
                ],
              });
              const shader = shared.device.createShader(analytic.code).gpu;
              analyticPipeline = await gpu.createRenderPipelineAsync({
                layout: gpu.createPipelineLayout({
                  bindGroupLayouts: [analyticLayout, emptyLayout, segmentsLayout, flowLayout],
                }),
                vertex: { module: shader, entryPoint: 'field_view_fullscreen' },
                fragment: {
                  module: shader,
                  entryPoint: 'field_art_fragment',
                  targets: [{ format: composeSceneFormat }],
                },
                primitive: { topology: 'triangle-list', cullMode: 'none' },
              });
              counters.compileCount++;
            }
            if (analytic) {
              // Most recently used last; the bound only matters for scenes edited over a long session.
              analyticVariants.delete(analytic.code);
              analyticVariants.set(analytic.code, analyticPipeline!);
              if (analyticVariants.size > maxAnalyticVariants) {
                analyticVariants.delete(analyticVariants.keys().next().value!);
              }
            }
            if (analytic) {
              if (!analyticColors || analyticColors.size !== analytic.colors.byteLength) {
                const next = buffer(analytic.colors.byteLength, ['storage', 'copy_dst']);
                if (analyticColors) {
                  dropBuffer(analyticColors);
                }
                analyticColors = next;
              }
              gpu.queue.writeBuffer(analyticColors, 0, analytic.colors);
            }
            const particlesDrawn =
              analytic !== undefined && prepared.look.particles === true && particlesApply(request.output);
            if (particlesDrawn) {
              particles ??= await createFieldParticles(shared, fieldWebGpuViewWgsl, [
                commonLayout,
                emptyLayout,
                segmentsLayout,
              ]);
              await particles.prepare(analytic.code, analyticLayout!);
            }
            gpu.queue.writeBuffer(viewUniform, 0, prepared.parameters);
            gpu.queue.writeBuffer(palette, 0, prepared.lut);
            gpu.queue.writeBuffer(sampling, 0, prepared.sampling.uniformWords);
            gpu.queue.writeBuffer(numeric, 0, prepared.numericSampling.uniformWords);
            const flow = prepared.flow;
            const flowUniformWords = new ArrayBuffer(64),
              flowU = new Uint32Array(flowUniformWords),
              flowF = new Float32Array(flowUniformWords);
            const gradient = prepared.gradient;
            flowU.set([
              flow?.columns ?? gradient?.columns ?? 1,
              flow?.rows ?? gradient?.rows ?? 1,
              flow?.particles?.count ?? 0,
              gradient ? 1 : 0,
            ]);
            flowF[4] = gradient ? 16 : 24;
            flowF[5] = flow?.tracerRadius ?? 1;
            flowF[7] = gradient ? 1.25 : 1.1;
            flowF.set(flow?.arrowColor ?? (gradient ? [245 / 255, 248 / 255, 1, 0.7] : [0, 0, 0, 0]), 8);
            flowF.set(flow?.tracerColor ?? [0, 0, 0, 0], 12);
            gpu.queue.writeBuffer(flowUniform, 0, flowUniformWords);
            const common = gpu.createBindGroup({
              layout: commonLayout,
              entries: [
                // Offset remains zero even for odd-n root prefixes; config.base selects the span.
                { binding: 0, resource: { buffer: root.buffer } },
                { binding: 1, resource: { buffer: viewUniform } },
                { binding: 2, resource: { buffer: palette } },
                { binding: 3, resource: { buffer: sampling } },
                { binding: 4, resource: { buffer: numeric } },
              ],
            });
            const analyticCommon = analytic
              ? gpu.createBindGroup({
                  layout: analyticLayout!,
                  entries: [
                    { binding: 0, resource: { buffer: root.buffer } },
                    { binding: 1, resource: { buffer: viewUniform } },
                    { binding: 2, resource: { buffer: palette } },
                    { binding: 3, resource: { buffer: sampling } },
                    { binding: 4, resource: { buffer: numeric } },
                    { binding: 5, resource: { buffer: analytic.parameters } },
                    { binding: 6, resource: { buffer: analytic.inputs ?? emptyParticles } },
                    { binding: 7, resource: { buffer: analyticColors! } },
                  ],
                })
              : undefined;
            const patchGroup = request.scalarFrame
              ? (() => {
                  const colorSource =
                    prepared.look.colorRange === 'fixed'
                      ? 2
                      : prepared.look.colorRange === 'threshold'
                        ? 1
                        : 0;
                  gpu.queue.writeBuffer(scalarPatchUniform, 0, new Uint32Array([colorSource, 0, 0, 0]));
                  return gpu.createBindGroup({
                    layout: scalarPatchLayout,
                    entries: [
                      { binding: 0, resource: { buffer: request.scalarFrame!.effective } },
                      { binding: 1, resource: { buffer: request.scalarFrame!.statistics } },
                      { binding: 2, resource: { buffer: viewUniform } },
                      { binding: 3, resource: { buffer: scalarPatchUniform } },
                    ],
                  });
                })()
              : undefined;
            const computeContour =
              prepared.contour &&
              (!geometry || geometry.root !== root || geometry.key !== prepared.geometryKey);
            let contourGroup: GPUBindGroup | undefined;
            if (computeContour) {
              const segments = buffer(prepared.budget.bytes, ['storage']);
              let indirect: GPUBuffer;
              try {
                indirect = buffer(16, ['storage', 'indirect', 'copy_dst']);
              } catch (error) {
                dropBuffer(segments);
                throw error;
              }
              candidateGeometry = { root, key: prepared.geometryKey, segments, indirect };
              gpu.queue.writeBuffer(indirect, 0, new Uint32Array([4, 0, 0, 0]));
            }
            if (prepared.contour) {
              contourGroup = gpu.createBindGroup({
                layout: segmentsLayout,
                entries: [{ binding: 0, resource: { buffer: candidateGeometry!.segments } }],
              });
            }
            const computeGroup = computeContour
              ? gpu.createBindGroup({
                  layout: computeLayout,
                  entries: [
                    { binding: 0, resource: { buffer: candidateGeometry!.segments } },
                    { binding: 1, resource: { buffer: candidateGeometry!.indirect } },
                  ],
                })
              : undefined;
            let flowGroup = emptyFlowGroup;
            const drawFlowArrows = flow?.appearance.arrows === true;
            const drawFlowTracers = flow?.appearance.tracers === true && flow.particles !== undefined;
            if (prepared.gradient || drawFlowArrows || drawFlowTracers) {
              flowGroup = gpu.createBindGroup({
                layout: flowLayout,
                entries: [
                  { binding: 0, resource: { buffer: flowUniform } },
                  {
                    binding: 1,
                    resource: flow?.particles
                      ? { buffer: flow.particles.buffer, offset: 0, size: flow.particles.byteLength }
                      : { buffer: emptyParticles },
                  },
                ],
              });
            }
            let renderTarget: GPUTexture;
            if (native) {
              const target = options!.acquireTarget();
              if (
                target.width !== width ||
                target.height !== height ||
                target.format !== format ||
                (target.usage & 0x10) === 0
              ) {
                throw new FieldViewCapabilityError(
                  'Borrowed native target must match raster/format and permit render attachment usage',
                );
              }
              renderTarget = target;
            } else {
              if (spareFrame && (spareFrame.width !== width || spareFrame.height !== height)) {
                dropTexture(spareFrame);
                spareFrame = undefined;
              }
              if (spareFrame) {
                candidateFrame = spareFrame;
                spareFrame = undefined;
              } else {
                const frameTexture = shared.device.createTexture({
                  kind: '2d',
                  size: [width, height],
                  format,
                  usage: ['render_attachment', 'copy_src'],
                });
                candidateFrame = frameTexture.gpu;
                textures.set(candidateFrame, frameTexture);
                counters.privateFrameAllocations++;
              }
              renderTarget = candidateFrame;
            }
            // The native canvas texture is acquired only after all asynchronous preparation,
            // immediately before synchronous encoding and submission.
            const encoder = gpu.createCommandEncoder();
            if (request.scalarFrame) {
              const patchPass = encoder.beginComputePass({
                timestampWrites: shared.profiling.timestampWrites(
                  encoder,
                  `view.policy.${request.surface ?? 'unspecified'}`,
                ),
              });
              patchPass.setPipeline(scalarPatch!);
              patchPass.setBindGroup(0, patchGroup!);
              patchPass.dispatchWorkgroups(1);
              patchPass.end();
            }
            if (computeContour) {
              const pass = encoder.beginComputePass({
                timestampWrites: shared.profiling.timestampWrites(
                  encoder,
                  `view.contours.${request.surface ?? 'unspecified'}`,
                ),
              });
              pass.setPipeline(compute);
              pass.setBindGroup(0, common);
              pass.setBindGroup(1, computeGroup!);
              pass.dispatchWorkgroups(prepared.budget.workgroups);
              pass.end();
            }
            const overlayGroups = (pass: GPURenderPassEncoder) => {
              pass.setBindGroup(1, emptyGroup);
              pass.setBindGroup(2, emptySegmentsGroup);
              pass.setBindGroup(3, flowGroup);
            };
            const surface = request.surface ?? 'unspecified';
            if (particlesDrawn) {
              particles!.advance(encoder, analyticCommon!, request.simulationTime ?? 0, () =>
                shared.profiling.timestampWrites(encoder, `view.particles.${surface}`),
              );
            }
            if (analyticPipeline) {
              const art = encoder.beginRenderPass({
                colorAttachments: [
                  { view: compose!.scene(width, height), loadOp: 'clear', storeOp: 'store' },
                ],
                timestampWrites: shared.profiling.timestampWrites(encoder, `view.render.${surface}`),
              });
              art.setPipeline(analyticPipeline);
              art.setBindGroup(0, analyticCommon!);
              overlayGroups(art);
              art.draw(3);
              if (prepared.contour) {
                art.setPipeline(sceneContour);
                art.setBindGroup(0, common);
                art.setBindGroup(2, contourGroup!);
                art.drawIndirect(candidateGeometry!.indirect, 0);
              }
              if (particlesDrawn) {
                art.setBindGroup(0, common);
                particles!.draw(art);
              }
              art.end();
              compose!.encode(
                encoder,
                renderTarget,
                {
                  dither: request.dither === true,
                  bloom: prepared.look.bloom === true,
                  devicePerCss: request.raster.width / request.raster.cssWidth,
                },
                {
                  bloom: prepared.look.bloom
                    ? shared.profiling.timestampWrites(encoder, `view.bloom.${surface}`)
                    : undefined,
                  encode: shared.profiling.timestampWrites(encoder, `view.compose.${surface}`),
                },
              );
            }
            // X-ray overlays, arrows and tracers draw over the encoded frame, so bloom leaves them.
            const overlays =
              prepared.look.overlays.grid ||
              prepared.look.overlays.points ||
              prepared.gradient ||
              drawFlowArrows ||
              drawFlowTracers;
            if (!analyticPipeline || overlays) {
              const pass = encoder.beginRenderPass({
                colorAttachments: [
                  {
                    view: renderTarget.createView(),
                    loadOp: analyticPipeline ? 'load' : 'clear',
                    storeOp: 'store',
                  },
                ],
                timestampWrites: shared.profiling.timestampWrites(
                  encoder,
                  analyticPipeline ? `view.overlays.${surface}` : `view.render.${surface}`,
                ),
              });
              overlayGroups(pass);
              if (!analyticPipeline) {
                pass.setPipeline(fullscreen);
                pass.setBindGroup(0, common);
                pass.draw(3);
              }
              if (prepared.look.overlays.grid || prepared.look.overlays.points) {
                pass.setPipeline(latticeOverlay);
                pass.setBindGroup(0, common);
                pass.draw(3);
              }
              if (!analyticPipeline && prepared.contour) {
                pass.setPipeline(contour);
                pass.setBindGroup(0, common);
                pass.setBindGroup(2, contourGroup!);
                pass.drawIndirect(candidateGeometry!.indirect, 0);
              }
              if (prepared.gradient || drawFlowArrows || drawFlowTracers) {
                pass.setBindGroup(0, common);
                if (prepared.gradient) {
                  pass.setPipeline(flowArrows);
                  pass.draw(6, prepared.gradient.columns * prepared.gradient.rows);
                }
                if (drawFlowArrows) {
                  pass.setPipeline(flowArrows);
                  pass.draw(6, flow!.columns * flow!.rows);
                }
                if (drawFlowTracers) {
                  pass.setPipeline(flowTracers);
                  pass.draw(6, flow!.particles!.count);
                }
              }
              pass.end();
            }
            // Queue order carries the frame dependency into presentation without a CPU fence.
            shared.submit(encoder);
          });
          if (candidateGeometry !== previousGeometry) {
            counters.contourComputeCount++;
          }
          alive();
          if (!native) {
            pending = {
              token: Object.freeze({}) as FieldViewCandidate,
              frame: candidateFrame!,
              geometry: candidateGeometry,
              contour: prepared.contour,
              width,
              height,
            };
          }
        });
      } catch (error) {
        shared.deferCleanup(() => {
          if (candidateFrame) {
            dropTexture(candidateFrame);
          }
          if (candidateGeometry && candidateGeometry !== previousGeometry && candidateGeometry !== geometry) {
            dropBuffer(candidateGeometry.segments);
            dropBuffer(candidateGeometry.indirect);
          }
        });
        throw error;
      }
      if (native) {
        if (candidateGeometry !== geometry) {
          if (geometry) {
            dropBuffer(geometry.segments);
            dropBuffer(geometry.indirect);
          }
          geometry = candidateGeometry;
        }
        if (!prepared.contour && geometry) {
          dropBuffer(geometry.segments);
          dropBuffer(geometry.indirect);
          geometry = undefined;
        }
        counters.renderCount++;
        return;
      }
      return pending!.token;
    },
    async present(token, acquireTarget) {
      alive();
      const candidate = pending;
      if (!candidate || candidate.token !== token) {
        throw Error('Field view candidate is no longer pending');
      }
      try {
        await shared.run((scope) =>
          scope(async () => {
            // Canvas textures expire across awaits: acquire only at synchronous submission.
            const target = acquireTarget();
            if (
              target.width !== candidate.width ||
              target.height !== candidate.height ||
              target.format !== format ||
              (target.usage & 0x02) === 0
            ) {
              throw new FieldViewCapabilityError(
                'Borrowed presentation target must match raster/format and permit COPY_DST',
              );
            }
            const encoder = gpu.createCommandEncoder();
            encoder.copyTextureToTexture({ texture: candidate.frame }, { texture: target }, [
              candidate.width,
              candidate.height,
            ]);
            shared.submit(encoder);
            counters.presentationCopies++;
          }),
        );
        alive();
        if (candidate.geometry !== geometry) {
          if (geometry) {
            dropBuffer(geometry.segments);
            dropBuffer(geometry.indirect);
          }
          geometry = candidate.geometry;
        }
        if (!candidate.contour && geometry) {
          dropBuffer(geometry.segments);
          dropBuffer(geometry.indirect);
          geometry = undefined;
        }
        spareFrame = candidate.frame;
        pending = undefined;
        counters.renderCount++;
      } catch (error) {
        view.abort(token);
        throw error;
      }
    },
    abort(token) {
      const candidate = pending;
      if (!candidate || candidate.token !== token) {
        return;
      }
      pending = undefined;
      spareFrame = candidate.frame;
      shared.deferCleanup(() => {
        if (candidate.geometry && candidate.geometry !== geometry) {
          dropBuffer(candidate.geometry.segments);
          dropBuffer(candidate.geometry.indirect);
        }
      });
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      shared.deferCleanup(cleanup);
    },
  };
  return view;
}
