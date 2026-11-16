import { bind, createBindGroupLayout, type Buffer as VgpuBuffer, type BufferUsageName } from 'vgpu/core';

import { sourceColorHex, sourceColorMixModes, sourceSrgbToLinear } from '../colors';
import { supersamplings, type Supersampling } from '../display';
import artWgsl from '../fields/field-art.wgsl?raw';
import flowWgsl from '../fields/field-webgpu-flow.wgsl?raw';
import querySamplingWgsl from '../fields/field-webgpu-queries.wgsl?raw';
import viewWgsl from '../fields/field-webgpu-view.wgsl?raw';
import marchingSquaresWgsl from '../fields/marching-squares.wgsl?raw';
import { nativeWaveInfluenceIds } from '../fields/native-influence';
import sourceColorsWgsl from '../fields/source-colors.wgsl?raw';
import {
  bloomSettings,
  contourColorDefault,
  coloredLevelsApply,
  copyFlowAppearance,
  copyLook,
  levelDefaults,
  levelStyles,
  offsetRingLook,
  particlesApply,
  causticsApply,
  reliefApplies,
  ribbonLook,
  type FlowAppearance,
  type LookSettings,
} from '../looks';
import { ambiguityRules, validateFieldRef, type FieldRef } from '../model/field-output';
import { validateWorkspaceLook, type ArtContourMode, type ScalarPolicy } from '../model/field-workspace';
import {
  createViewTransform,
  packViewTransform,
  type ViewCamera,
  type ViewRaster,
} from '../model/view-transform';
import { fieldPalette, paletteIndexer, paletteValidateRange } from '../palettes';
import { createFieldCaustics, type FieldCaustics } from './field-caustics';
import { composeGlow, composeSceneFormat, createFieldCompose, type FieldCompose } from './field-compose';
import {
  FIELD_GPU_SAMPLE_ABI,
  FIELD_GPU_SCALAR_FRAME_ABI,
  fieldProgramSampleWgsl,
  fieldScalarFrameWgsl,
  type FieldGpuRootSpan,
} from './field-gpu-layout';
import { fieldGpuSamplingWgsl, prepareFieldGpuSampling } from './field-gpu-sampling';
import {
  createFieldParticles,
  type FieldParticleInspection,
  type FieldParticles,
  type ParticleField,
} from './field-particles';
import type { FieldSelectionShape } from './field-plan';
import type { FieldSurfaceId } from './field-session';
import type { FieldGpuScalarFrame } from './field-webgpu-queries';
import {
  nativeWaveSwing,
  pruneWgsl,
  type FieldDisplayWavePhaseDiagnostics,
  type FieldDisplayWgslPreparation,
} from './field-wgsl';
import { createOffsetRings, offsetRingsArtWgsl, type OffsetRings } from './offset-rings';
import { createPipelineCache, programCacheLimit } from './pipeline-cache';
import type { OutputConfig, WebGpuContext } from './webgpu-context';

/** Reuse span identity while field data is unchanged, independently of scene-time epochs. */
export type FieldViewRoot = FieldGpuRootSpan;
export type FieldAnalyticDisplay = Readonly<{
  root: FieldViewRoot;
  preparation: FieldDisplayWgslPreparation;
  parameters: GPUBuffer;
  inputs?: GPUBuffer;
  /** The session's published grid values, which `grid-sample` reads. */
  gridOutputs?: GPUBuffer;
  sources: readonly Readonly<{ id: string; color?: string }>[];
  wavePhaseDiagnostics?: FieldDisplayWavePhaseDiagnostics;
}>;
export type FieldViewRequest = Readonly<{
  /** Included in timing labels so paired views remain distinguishable. */
  surface?: FieldSurfaceId;
  output: FieldRef;
  analyticDisplay: FieldAnalyticDisplay;
  /** How art draws the threshold line; absent means Field contours. */
  contourMode?: ArtContourMode;
  /** X-ray: draw the real marching squares threshold line too, whatever the contour mode or Look. */
  xray?: true;
  look: LookSettings;
  scalarPolicy?: Pick<ScalarPolicy, 'threshold' | 'bounds' | 'ambiguity'> & { output: FieldRef };
  /** Resolved by the existing policy/summary owner, independently of threshold bounds. */
  colorBounds: Readonly<{ min: number; max: number }>;
  phaseDensityBounds?: readonly [number, number];
  /** Phase × density brightness follows the scalar frame's density range as Fit field colors do; the bounds stay the fallback. */
  phaseDensityFit?: boolean;
  /** Borrowed query-owned scalar policy/statistics for same-frame GPU view normalization. */
  scalarFrame?: FieldGpuScalarFrame;
  /** Dither the 8-bit output against banding. Fixed per pixel; leaves scalar data and overlays alone. */
  dither?: boolean;
  /** HDR canvas only: how far over SDR white color may go, as a multiple of white. */
  headroom?: number;
  /** Art samples per pixel along each axis, this browser's display setting. Absent means 1. */
  supersampling?: Supersampling;
  /** Scene time of this frame, which paces particles. Absent means they do not advance. */
  simulationTime?: number;
  /** Changes when the scene restarts, which starts the particles over even if time did not run back. */
  simulationEpoch?: number;
  /** World positions of the scene's enabled sources, which the Sources ribbon start uses. Absent means none. */
  sources?: readonly (readonly [number, number])[];
  /** Optional flow presentation. */
  flow?: Readonly<{ appearance: FlowAppearance }>;
  camera: ViewCamera;
  raster: ViewRaster;
}>;

export function fieldContourBudget(nx: number, ny = nx) {
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || nx < 2 || ny < 2) {
    throw Error('Field view lattice needs at least 2 nodes per axis');
  }
  const cells = (nx - 1) * (ny - 1),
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
    return { selection: { kind: 'scalar', output: 'velocity', projection: ref.projection.kind } };
  }
  if (ref.output === 'named') {
    return { selection: { kind: ref.kind, output: 'named', name: ref.name } };
  }
  if (ref.kind === 'scalar') {
    return { selection: { kind: 'scalar', output: ref.output } };
  }
  if (ref.kind === 'vector') {
    return { selection: { kind: 'vector', output: 'velocity', meaning: 'velocity' } };
  }
  return { selection: { kind: 'complex', output: 'amplitude' } };
}

type ArrowGrid = Readonly<{ columns: number; rows: number; stride: readonly [number, number] }>;
/** Arrows sit on absolute multiples of a world stride. A fixed quantum keeps a zoom step from moving them, and is
 * fine enough that the stride stays within about a pixel of the old on-screen pitch. */
const ARROW_STRIDE_QUANTUM = 1 / 256;
function arrowGrid(
  pitchCss: readonly [number, number],
  raster: ViewRaster,
  pixelsPerWorld: number,
): ArrowGrid {
  const stride = pitchCss.map(
    (pitch) =>
      Math.max(1, Math.round(pitch / (ARROW_STRIDE_QUANTUM * pixelsPerWorld))) * ARROW_STRIDE_QUANTUM,
  ) as [number, number];
  return {
    columns: Math.ceil(raster.cssWidth / (stride[0] * pixelsPerWorld)) + 1,
    rows: Math.ceil(raster.cssHeight / (stride[1] * pixelsPerWorld)) + 1,
    stride,
  };
}

/** Pure planning only; reads metadata and authored controls, never GPU sample data. */
export function prepareFieldView(root: FieldViewRoot, request: FieldViewRequest) {
  const budget = fieldContourBudget(root.lattice.nx, root.lattice.ny);
  if (
    !Number.isSafeInteger(root.sampleOffset) ||
    root.sampleOffset < 0 ||
    root.sampleOffset + root.lattice.nx * root.lattice.ny > 0xffffffff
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
        grid: ArrowGrid;
        arrowColor: readonly [number, number, number, number];
      }>
    | undefined;
  let gradient: Readonly<{ grid: ArrowGrid }> | undefined;
  const pixelsPerWorld = createViewTransform(request.camera, request.raster).pixelsPerWorld;
  if (request.flow) {
    if (output.kind !== 'vector' || root.kind !== FIELD_GPU_SAMPLE_ABI.vectorKind) {
      throw Error('Flow arrows require a native velocity output');
    }
    const appearance = copyFlowAppearance(request.flow.appearance);
    if (
      typeof appearance.arrows !== 'boolean' ||
      !Number.isFinite(appearance.arrowDensity) ||
      appearance.arrowDensity <= 0 ||
      typeof appearance.arrowColor !== 'string'
    ) {
      throw Error('Invalid flow presentation settings');
    }
    const columns = Math.max(1, Math.round((18 * appearance.arrowDensity) / 3));
    const rows = Math.max(1, Math.round((12 * appearance.arrowDensity) / 3));
    if (columns > 64 || rows > 64) {
      throw Error('Flow arrow density exceeds the 64×64 glyph budget');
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
    flow = {
      appearance,
      grid: arrowGrid(
        [request.raster.cssWidth / columns, request.raster.cssHeight / rows],
        request.raster,
        pixelsPerWorld,
      ),
      arrowColor: rgba(appearance.arrowColor),
    };
  }
  if (
    look.shading === 'phase' &&
    (output.kind !== 'scalar' || root.kind !== FIELD_GPU_SAMPLE_ABI.scalarKind)
  ) {
    throw Error('Wave phase shading requires a native scalar influence field');
  }
  const analytic =
    look.shading === 'mix'
      ? prepareAnalyticDisplay(root, request)
      : look.shading === 'phase'
        ? prepareWavePhaseDisplay(root, request)
        : prepareDirectArt(root, request, request.analyticDisplay);
  if (look.gradient) {
    if (output.kind !== 'scalar') {
      throw Error('Gradient arrows require a native scalar output');
    }
    if (output.output === 'amplitude' && output.projection.kind === 'phase') {
      throw Error('Phase-gradient arrows require wrap-aware differentiation activation');
    }
    const spacing = [80, 54, 36, 26, 18][look.arrowDensity - 1];
    // Counts only set instances, so a large window widens the spacing to stay near 4096 glyphs.
    const { cssWidth, cssHeight } = request.raster;
    const fit = Math.max(1, Math.sqrt((cssWidth * cssHeight) / (spacing * spacing * 4096)));
    const pitch = (size: number) => size / Math.max(1, Math.ceil(size / (spacing * fit)));
    gradient = { grid: arrowGrid([pitch(cssWidth), pitch(cssHeight)], request.raster, pixelsPerWorld) };
  }
  const policy = request.scalarPolicy;
  const numericOutput = policy?.output ?? (output.kind === 'scalar' ? output : undefined);
  if (policy) {
    validateFieldRef(policy.output);
    if (policy.output.object !== output.object) {
      throw Error('View scalar policy must reference the same root object');
    }
    paletteValidateRange(policy.bounds.min, policy.bounds.max);
    if (!ambiguityRules.includes(policy.ambiguity) || !Number.isFinite(policy.threshold)) {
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
    look.shading === 'solid' ||
    look.gradient ||
    look.levels ||
    look.overlays.contour ||
    look.overlays.points ||
    look.overlays.criticalPoints === true ||
    look.overlays.phaseSingularities === true;
  if (numericNeeded && (!policy || !numericOutput)) {
    throw Error('Numeric overlays/fill require a matching committed scalar policy');
  }
  let mode = { shadingNone: 0, solid: 1, heatmap: 2, direction: 4, mix: 5, phase: 6 }[look.shading];
  if (output.kind === 'complex') {
    if (look.shading !== 'shadingNone' && !request.phaseDensityBounds) {
      throw Error('Native amplitude display requires explicit phase-density bounds');
    }
    if (look.shading !== 'heatmap' && look.shading !== 'shadingNone') {
      throw Error('Amplitude direction/fill requires an explicit scalar projection');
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
    throw Error('Phase-gradient direction requires wrap-aware differentiation activation');
  }
  if (output.kind === 'vector' && mode !== 4 && mode !== 0) {
    throw Error('Native velocity display supports direction; select magnitude for scalar shading');
  }
  const transform = createViewTransform(request.camera, request.raster),
    packedTransform = packViewTransform(transform);
  const colorBounds = look.colorRange === 'fixed' ? look.fixedColorBounds! : request.colorBounds;
  const min = float(colorBounds.min),
    max = float(colorBounds.max);
  paletteValidateRange(min, max);
  const halfSpan = Math.fround(Math.fround(max * 0.5) - Math.fround(min * 0.5));
  if (!Number.isFinite(halfSpan) || halfSpan < 2 ** -126) {
    throw Error('Color normalization interval must retain a normal finite Float32 denominator');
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
    throw Error('Density normalization interval must retain a normal finite Float32 denominator');
  }
  if (request.phaseDensityBounds && densityMin < 0) {
    throw Error('Phase-density bounds must be nonnegative');
  }
  const parameters = new ArrayBuffer(176),
    u = new Uint32Array(parameters),
    f = new Float32Array(parameters);
  f.set(packedTransform);
  f[9] = root.lattice.nx;
  f[10] = root.kind;
  const marchingSquares = request.contourMode === 'marching-squares',
    fieldLine = look.overlays.contour && !marchingSquares;
  const supersampling = request.supersampling ?? 1;
  if (!supersamplings.includes(supersampling)) {
    throw Error('Supersampling must be 1, 2 or 4 samples per axis');
  }
  const bits =
    (look.overlays.grid ? 1 : 0) |
    (look.overlays.points ? 2 : 0) |
    (fieldLine ? 4 : 0) |
    (look.coloredLevels && coloredLevelsApply(look.shading) ? 8 : 0) |
    (look.relief === true && reliefApplies(look.shading, output) ? 16 : 0) |
    ((look.levelSpacing ?? levelDefaults.spacing) === 'log' ? 32 : 0) |
    (levelStyles.findIndex((style) => style.id === (look.levelStyle ?? levelDefaults.style)) << 6) |
    (look.shading === 'mix' ? sourceColorMixModes.indexOf(look.mixMode) << 8 : 0) |
    (marchingSquares ? 2048 : 0) |
    (look.fadeUnresolved !== false ? 4096 : 0) |
    (Math.log2(supersampling) << 13) |
    (look.overlays.criticalPoints === true ? 32768 : 0) |
    (look.overlays.phaseSingularities === true ? 65536 : 0) |
    (look.gridUpscale === 'catmull-rom' ? 131072 : 0);
  u.set([mode, look.levels ? look.levelCount : 0, bits, palette.kind === 'diverging' ? 1 : 0], 12);
  const k = 10 ** (2 * look.colorBoost) - 1;
  f.set([min, max, float(k), k === 0 ? 1 : float(Math.asinh(k))], 16);
  f.set(
    [
      float(policy?.threshold ?? 0),
      2.5,
      look.reliefStrength ?? bloomSettings.relief.value,
      look.bloomRings ?? bloomSettings.rings.value,
    ],
    20,
  );
  f.set(
    [
      densityMin,
      densityMax,
      policy ? ambiguityRules.indexOf(policy.ambiguity) : 0,
      look.cyclicIntensity === 'magnitude' ? 1 : 0,
    ],
    24,
  );
  f.set([16 / 255, 23 / 255, 37 / 255, 1], 28);
  const contourColor = look.contourColor ?? contourColorDefault;
  f.set([1, 3, 5].map((at) => parseInt(contourColor.slice(at, at + 2), 16) / 255).concat(1), 32);
  // Node index to world.
  const { i0, j0, h } = root.lattice;
  f.set([h, 0, i0 * h, 0, 0, h, j0 * h, 0].map(float), 36);
  // Encoded cyclic palette, then the palette in linear for art to interpolate.
  const lut = new Float32Array(512 * 4),
    cyclic = fieldPalette('twilight').rgba;
  for (let i = 0; i < cyclic.length; i++) {
    lut[i] = cyclic[i] / 255;
  }
  for (let i = 0; i < palette.rgba.length; i++) {
    lut[1024 + i] = i % 4 === 3 ? palette.rgba[i] / 255 : sourceSrgbToLinear(palette.rgba[i]);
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
    if (
      JSON.stringify(request.scalarFrame.input.selection) !==
        JSON.stringify(selection(numericRef).selection) ||
      request.scalarFrame.input.referencePhase !== selection(numericRef).referencePhase ||
      request.scalarFrame.identity.output.object !== numericRef.object ||
      JSON.stringify(selection(request.scalarFrame.identity.output)) !==
        JSON.stringify(selection(numericRef)) ||
      request.scalarFrame.statistics.size < FIELD_GPU_SCALAR_FRAME_ABI.statisticsBytes ||
      request.scalarFrame.effective.size < FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes
    ) {
      throw Error('Scalar frame loan does not match the prepared field selection');
    }
  }
  const geometryKey = JSON.stringify([
    root.sampleOffset,
    root.lattice,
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
    contour: (look.overlays.contour && marchingSquares) || (request.xray === true && policy !== undefined),
    // Rings measure from the contour pass's segments in either contour mode, so they need its threshold.
    rings: policy ? offsetRingLook(look) : undefined,
    mode,
    look,
    flow,
    gradient,
    analytic,
    fieldBytesRequired:
      (root.sampleOffset + root.lattice.nx * root.lattice.ny) * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
  };
}

const fieldViewPassesWgsl = `
const VIEW_NATIVE_VALID = ${FIELD_GPU_SAMPLE_ABI.nativeValid}u;
const VIEW_VECTOR_KIND = ${FIELD_GPU_SAMPLE_ABI.vectorKind}u;
${marchingSquaresWgsl}\n${viewWgsl}\n${flowWgsl}`;
export const fieldWebGpuViewWgsl = `${fieldGpuSamplingWgsl}\n${fieldViewPassesWgsl}`;

// Source colors and Wave phase read the leaves anyway, so the center value comes from the same evaluation.
const artValueWgsl = /* wgsl */ `
fn art_value(pixel:vec2<f32>)->ArtValue {
 let v=fp_art(v_world(pixel)); return ArtValue(v.components,v.valid!=0u,v.margin);
}`;
const artScalarWgsl = /* wgsl */ `
${artValueWgsl}
fn art_center(pixel:vec2<f32>)->ArtCenter {
 let v=art_value(pixel); var mean=v.components.x;
 if(fp_artFilters && art_filters()) { mean=fp_art_filtered(v_world(pixel)).components.x; }
 return ArtCenter(v,view.background,mean);
}`;
// Vector and complex roots: lines and values read the numeric projection, and color comes from the components.
const artProjectedWgsl = /* wgsl */ `
fn art_sample(v:FpValue)->FieldProgramSample {
 return FieldProgramSample(v.components,select(0u,VIEW_NATIVE_VALID,v.valid!=0u),viewSampling.nativeKind);
}
fn art_value(pixel:vec2<f32>)->ArtValue {
 let v=fp_art(v_world(pixel)); let p=fg_project(art_sample(v),viewNumeric); return ArtValue(p.components,v_valid(p),v.margin);
}
fn art_center(pixel:vec2<f32>)->ArtCenter {
 let v=fp_art(v_world(pixel));
 let raw=art_sample(v); let value=fg_project(raw,viewSampling); let numeric=fg_project(raw,viewNumeric);
 var color=view.background;
 if(v_valid(raw)) {
  if(view.controls.x==3u && any(raw.components!=vec2<f32>(0.0)) && v_valid(value) && v_valid(numeric)) {
   let strength=clamp((numeric.components.x-view.density.x)/(view.density.y-view.density.x),0.0,1.0);
   color=mix(color,v_cyclic(value.components.x),strength);
  }
  if(view.controls.x==4u && viewSampling.projection==0u) { color=art_direction(color,raw.components); }
 }
 return ArtCenter(ArtValue(numeric.components,v_valid(numeric),v.margin),color,numeric.components.x);
}`;
const artCenterFromDisplay = /* wgsl */ `
${artValueWgsl}
fn art_center(pixel:vec2<f32>)->ArtCenter {
 let world=v_world(pixel); let evaluated=fp_display(world); let v=evaluated.value; var mean=v.components.x;
 if(fp_artFilters && art_filters()) { mean=fp_art_filtered(world).components.x; }
 return ArtCenter(ArtValue(v.components,v.valid!=0u,v.margin),v_source_colors_of(evaluated,world),mean);
}`;
// The display library's buffers, at the bindings every art pipeline's layout declares.
const displayBindingsWgsl = /* wgsl */ `
@group(0) @binding(5) var<storage,read> fieldParams:FpWords;
@group(0) @binding(6) var<storage,read> fieldInputs:FpWords;
@group(0) @binding(8) var<storage,read> gridOutputs:FpWords;`;
const borrowed = (payload: FieldAnalyticDisplay) => ({
  parameters: payload.parameters,
  inputs: payload.inputs,
  gridOutputs: payload.gridOutputs,
});
/** The analytic art pipeline's entry points. The code stays whole (the particle step shares it); only its shader module is pruned. */
const artEntries = ['field_art_fragment', 'field_view_fullscreen'];
/**
 * The art library with the marching-squares branch baked in or out. Only the Marching squares contour mode takes it, so
 * every other program skips compiling it (fx-ysegc: 40-100 ms per edit); the variant is part of the code the pipeline
 * cache keys on.
 */
function artModuleWgsl(marchingSquares: boolean): string {
  return `const ART_MARCHING_SQUARES = ${marchingSquares};\n${artWgsl}`;
}
function directArtCode(
  display: FieldDisplayWgslPreparation,
  rootKind: number,
  marchingSquares: boolean,
): string {
  return `${display.code}\n${fieldProgramSampleWgsl}\n${querySamplingWgsl}\n${fieldViewPassesWgsl}\n${artModuleWgsl(marchingSquares)}\n${offsetRingsArtWgsl}
${display.artCode}
${displayBindingsWgsl}
${rootKind === FIELD_GPU_SAMPLE_ABI.scalarKind ? artScalarWgsl : artProjectedWgsl}`;
}
function prepareDirectArt(root: FieldViewRoot, request: FieldViewRequest, payload: FieldAnalyticDisplay) {
  assertBorrowedDisplay(root, request, payload, 'Direct art');
  return {
    code: directArtCode(payload.preparation, root.kind, request.contourMode === 'marching-squares'),
    colors: new Float32Array(4),
    ...borrowed(payload),
  };
}

/**
 * The display shader a view draws with, from the same builders `render` uses and without its buffer checks, so a
 * program that is not drawing yet can compile ahead. Throws where `render` would refuse the display.
 */
export function analyticDisplayCode(
  shading: LookSettings['shading'],
  rootKind: number,
  display: FieldDisplayWgslPreparation,
  marchingSquares: boolean,
): string {
  if (shading === 'mix') {
    const diagnostic = display.scalarDiagnostics;
    if (!diagnostic?.eligible) {
      throw Error('Source colors require an eligible native scalar influence root');
    }
    return sourceColorsCode(display, diagnostic.members, marchingSquares);
  }
  if (shading === 'phase') {
    const diagnostics = display.wavePhaseDiagnostics;
    if (!diagnostics?.eligible || diagnostics.members.length === 0) {
      throw Error('Wave phase shading needs an enabled wave source in this scalar field');
    }
    return wavePhaseCode(display, diagnostics, marchingSquares);
  }
  return directArtCode(display, rootKind, marchingSquares);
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
    JSON.stringify(display.root.lattice) !== JSON.stringify(root.lattice)
  ) {
    throw Error(`${label} must match its exact borrowed numeric root/lattice`);
  }
  if (
    (payload.parameters.usage & 0x80) === 0 ||
    payload.parameters.size < display.params.byteLength ||
    (payload.inputs &&
      ((payload.inputs.usage & 0x80) === 0 || payload.inputs.size < display.inputBufferByteLength)) ||
    (!payload.inputs && display.inputBufferByteLength > 4) ||
    (payload.gridOutputs
      ? (payload.gridOutputs.usage & 0x80) === 0 ||
        payload.gridOutputs.size < display.gridOutputBufferByteLength
      : display.gridOutputBufferByteLength > 4)
  ) {
    throw Error(`${label} requires matching read-only parameter/input storage loans`);
  }
}

type SourceColorMembers = Extract<
  NonNullable<FieldDisplayWgslPreparation['scalarDiagnostics']>,
  { eligible: true }
>['members'];
function sourceColorsCode(
  display: FieldDisplayWgslPreparation,
  members: SourceColorMembers,
  marchingSquares: boolean,
): string {
  const lines = members.flatMap((member, index) => {
    const leaf = display.leaves[member.leafIndex],
      wave =
        leaf &&
        nativeWaveSwing(
          leaf.nativeFormula,
          leaf.parameterWordOffset,
          `evaluated.leaves[${member.leafIndex}u].nativePosition`,
        );
    return [
      `var contribution${index}=evaluated.leaves[${member.leafIndex}u].value;`,
      // The leaf is gain*(raw+offset): fading its swing leaves its local mean. Each twin fades at its own position.
      ...(wave
        ? display.mirror === undefined
          ? [
              `if(contribution${index}.valid!=0u && evaluated.leaves[${member.leafIndex}u].nativePositionValid!=0u) { contribution${index}.components.x-=(1.0-art_resolved(${wave.turn}))*fp_f(${leaf.parameterWordOffset}u)*${wave.swing}; }`,
            ]
          : (() => {
              const table = display.mirror,
                k = `k${index}`,
                twin = nativeWaveSwing(leaf.nativeFormula, leaf.parameterWordOffset, `q${index}.components`)!;
              return [
                `for(var ${k}=0u;${k}<fp_u(${table}u);${k}++) { let q${index}=fp_affine(fp_image_at(world,${table}u,${k}),${leaf.parameterWordOffset + 5}u);`,
                `  if(contribution${index}.valid!=0u && q${index}.valid!=0u) { contribution${index}.components.x-=fp_image_sign(${table}u,${k})*(1.0-art_resolved(${twin.turn}))*fp_f(${leaf.parameterWordOffset}u)*${twin.swing}; } }`,
              ];
            })()
        : []),
      ...member.groupGainWords.map(
        (word) => `contribution${index}=fp_modify(contribution${index},fp_f(${word}u),0.0);`,
      ),
      `if(contribution${index}.valid==0u) { return view.background; }`,
      `state=sc_add(state,contribution${index}.components.x,viewSourceColors[${index}u].xyz,${index}u,mode);`,
    ];
  });
  // Display already owns the shared complex math: compose only the sampling records/functions here.
  const code = `${display.code}\n${fieldProgramSampleWgsl}\n${querySamplingWgsl}\n${fieldViewPassesWgsl}\n${artModuleWgsl(marchingSquares)}\n${offsetRingsArtWgsl}\n${display.artCode}\n${sourceColorsWgsl}
${displayBindingsWgsl}
@group(0) @binding(7) var<storage,read> viewSourceColors:array<vec4<f32>>;
${artCenterFromDisplay}
fn v_source_colors_of(evaluated:FpDisplayResult,world:vec2<f32>)->vec4<f32> {
 if(evaluated.value.valid==0u) { return view.background; }
 let mode=(view.controls.z>>8u)&7u;
 var state=sc_begin(mode);
 ${lines.join('\n')}
 return vec4<f32>(sc_finish(state,mode).rgba)/255.0;
}`;
  return code;
}

function prepareAnalyticDisplay(root: FieldViewRoot, request: FieldViewRequest) {
  const payload = request.analyticDisplay;
  const display = payload.preparation,
    diagnostic = display.scalarDiagnostics;
  if (request.output.kind !== 'scalar' || root.kind !== FIELD_GPU_SAMPLE_ABI.scalarKind) {
    throw Error('Source colors require an eligible native scalar influence root');
  }
  if (!diagnostic) {
    throw Error('Source colors require authored diagnostic membership');
  }
  if (!diagnostic.eligible) {
    throw Error(diagnostic.reason);
  }
  assertBorrowedDisplay(root, request, payload, 'Analytic display');
  if (payload.sources.length !== diagnostic.members.length) {
    throw Error('Source-color metadata must match authored diagnostic membership');
  }
  const colors = new Float32Array(Math.max(1, diagnostic.members.length) * 4);
  diagnostic.members.forEach((member, i) => {
    const source = payload.sources[i];
    if (source.id !== member.object) {
      throw Error('Source-color IDs must retain authored member order');
    }
    const hex = sourceColorHex(source);
    colors.set(
      [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16)),
      i * 4,
    );
  });
  const code = sourceColorsCode(display, diagnostic.members, request.contourMode === 'marching-squares');
  return { code, colors, ...borrowed(payload) };
}

function wavePhaseCode(
  display: FieldDisplayWgslPreparation,
  diagnostics: FieldDisplayWavePhaseDiagnostics,
  marchingSquares: boolean,
): string {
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
        throw Error('Wave phase metadata must match unique native wave leaves');
      }
      seen.add(member.leafIndex);
      const base = leaf.parameterWordOffset;
      if (!Number.isSafeInteger(base) || base < 0 || base + 4 >= display.params.length) {
        throw Error('Wave phase metadata must reference shared native parameter words');
      }
      for (const word of member.groupGainWords) {
        if (!Number.isSafeInteger(word) || word < 0 || word >= display.params.length) {
          throw Error('Wave phase metadata contains an invalid ancestor gain word');
        }
      }
      const table = display.mirror;
      // One phasor per twin, at the leaf's local position there and with the twin's sign; without symmetry, the leaf's own.
      const at =
        table === undefined
          ? `evaluated.leaves[${member.leafIndex}u].nativePosition`
          : `q${index}.components`;
      const phase = `ni_${leaf.nativeFormula}_phase(${at},fp_f(${base + 4}u))`;
      // An unresolved wave's phasor shrinks toward its local mean, zero, so coherence fades the colour.
      const resolved = `art_resolved(${nativeWaveSwing(leaf.nativeFormula, base, at)!.turn})`;
      const phasor = `let waveAngle=${phase}; let waveResolved=waveWeight*${resolved}; let waveSwing=waveSign${index}*${table === undefined ? '' : `fp_image_sign(${table}u,k${index})*`}waveResolved; phaseReal+=waveSwing*cos(waveAngle); phaseImaginary+=waveSwing*sin(waveAngle); phaseTotal+=waveWeight; phaseResolved+=waveResolved;`;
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
        `if(waveActive${index}) { if(waveLog${index}>phaseScale) { let ratio=exp(phaseScale-waveLog${index}); phaseReal*=ratio; phaseImaginary*=ratio; phaseTotal*=ratio; phaseResolved*=ratio; phaseScale=waveLog${index}; } let waveWeight=exp(waveLog${index}-phaseScale); ${table === undefined ? phasor : `for(var k${index}=0u;k${index}<fp_u(${table}u);k${index}++) { let q${index}=fp_affine(fp_image_at(world,${table}u,k${index}),${base + 5}u); if(q${index}.valid!=0u) { ${phasor} } }`} }`,
      ];
    });
  const code = `${display.code}\n${fieldProgramSampleWgsl}\n${querySamplingWgsl}\n${fieldViewPassesWgsl}\n${artModuleWgsl(marchingSquares)}\n${offsetRingsArtWgsl}\n${display.artCode}
${displayBindingsWgsl}
${artCenterFromDisplay}
fn v_source_colors_of(evaluated:FpDisplayResult,world:vec2<f32>)->vec4<f32> {
 var phaseScale=-0x1.fffffep+127; var phaseReal=0.0; var phaseImaginary=0.0; var phaseTotal=0.0; var phaseResolved=0.0;
 ${terms.flat().join('\n')}
 if(phaseTotal==0.0) { return view.background; }
 let coherence=min(1.0,length(vec2<f32>(phaseReal,phaseImaginary))/phaseTotal);
 let fade=clamp(coherence/0.08,0.0,1.0); let smoothFade=fade*fade*(3.0-2.0*fade);
 // Validity shows any coherent phase at full strength, so it fades by the resolved share itself; damped phasors
 // already lower the magnitude's coherence.
 let intensity=select(smoothFade*(phaseResolved/phaseTotal),coherence,view.density.w!=0.0);
 return mix(view.background,v_cyclic(atan2(phaseImaginary,phaseReal)),intensity);
}`;
  return code;
}

function prepareWavePhaseDisplay(root: FieldViewRoot, request: FieldViewRequest) {
  const payload = request.analyticDisplay;
  const display = payload.preparation,
    diagnostics = payload.wavePhaseDiagnostics ?? display.wavePhaseDiagnostics;
  if (!diagnostics?.eligible || diagnostics.members.length === 0) {
    throw Error('Wave phase shading needs an enabled wave source in this scalar field');
  }
  assertBorrowedDisplay(root, request, payload, 'Wave phase display');
  const code = wavePhaseCode(display, diagnostics, request.contourMode === 'marching-squares');
  return { code, colors: new Float32Array(4), ...borrowed(payload) };
}

export type FieldViewStats = Readonly<{
  renderCount: number;
  contourComputeCount: number;
  classifyComputeCount: number;
  ringFloodCount: number;
  compileCount: number;
  composeSceneAllocations: number;
  composeBloomAllocations: number;
  particleSteps: number;
  fieldMaterializeCount: 0;
  nativeCpuSamples: 0;
}>;

const scalarFramePatchWgsl = /* wgsl */ `
${fieldScalarFrameWgsl}
struct PatchConfig { colorSource: u32, densityFit: u32, _padding1: u32, _padding2: u32, }
@group(0) @binding(0) var<storage, read> effective: FieldScalarEffective;
@group(0) @binding(1) var<storage, read> statistics: FieldScalarStatistics;
@group(0) @binding(2) var<storage, read_write> view: array<u32>;
@group(0) @binding(3) var<uniform> config: PatchConfig;
// Fit field: the remembered field range when it has width, else this frame's, else the effective one.
fn fitted_range() -> vec2<f32> {
  if (effective.fieldMaximum > effective.fieldMinimum) {
    return vec2<f32>(effective.fieldMinimum, effective.fieldMaximum);
  }
  if (statistics.validCount > 0u && statistics.minimum < statistics.maximum) {
    return vec2<f32>(statistics.minimum, statistics.maximum);
  }
  return vec2<f32>(effective.minimum, effective.maximum);
}
@compute @workgroup_size(1)
fn field_scalar_frame_patch() {
  let fitted = fitted_range();
  if (config.colorSource == 1u) {
    view[16] = bitcast<u32>(effective.minimum);
    view[17] = bitcast<u32>(effective.maximum);
  } else if (config.colorSource == 0u) {
    view[16] = bitcast<u32>(fitted.x);
    view[17] = bitcast<u32>(fitted.y);
  }
  // Phase x density brightness; the typed bounds stay only when the fitted range has no width or goes below 0.
  if (config.densityFit == 1u && fitted.y > fitted.x && fitted.x >= 0.0) {
    view[24] = bitcast<u32>(fitted.x);
    view[25] = bitcast<u32>(fitted.y);
  }
  view[20] = bitcast<u32>(effective.level);
}
`;

export type FieldWebGpuView = Readonly<{
  /**
   * Draws straight to the target, acquired just before submission: canvas textures expire across async work.
   * `afterSubmit` runs synchronously after the submit: a WebGPU canvas reads back blank once presented in Chromium.
   */
  render(
    root: FieldViewRoot,
    request: FieldViewRequest,
    acquireTarget: () => GPUTexture,
    afterSubmit?: () => void,
  ): Promise<void>;
  readonly stats: FieldViewStats;
  /**
   * Whether a render of a display with this code starts without waiting on a compile; `particles` names the field
   * the Look's ribbons follow, whose pipelines the render needs too.
   */
  ready(code: string, particles?: ParticleField): boolean;
  /** Compiles a display's pipelines while the drawn one keeps rendering; rejects if the driver refuses one. */
  compile(code: string, particles?: ParticleField): Promise<void>;
  /** Borrowed until the next render or disposal; undefined until particles have drawn. */
  inspectParticles(): FieldParticleInspection | undefined;
  dispose(): void;
}>;

/** Borrows Kant's context. Owns only view uniforms/LUTs and geometry. */
export async function createFieldWebGpuView(
  shared: WebGpuContext,
  output: OutputConfig = {
    format: shared.capabilities.canvasFormat,
    colorSpace: 'srgb',
    toneMapping: 'standard',
  },
): Promise<FieldWebGpuView> {
  shared.assertIdle();
  const gpu = shared.device.gpu,
    limits = shared.capabilities.limits,
    format = output.format;
  let disposed = false,
    cleaned = false;
  const buffers = new Map<GPUBuffer, VgpuBuffer>();
  const counters: {
    renderCount: number;
    contourComputeCount: number;
    classifyComputeCount: number;
    ringFloodCount: number;
    compileCount: number;
    fieldMaterializeCount: 0;
    nativeCpuSamples: 0;
  } = {
    renderCount: 0,
    contourComputeCount: 0,
    classifyComputeCount: 0,
    ringFloodCount: 0,
    compileCount: 0,
    fieldMaterializeCount: 0,
    nativeCpuSamples: 0,
  };
  let geometry: { root: FieldViewRoot; key: string; segments: GPUBuffer; indirect: GPUBuffer } | undefined;
  // Class word of every node (critical point and phase singularity), rebuilt with the contour rules and kept only
  // while either key is on.
  let classes: { root: FieldViewRoot; key: string; buffer: GPUBuffer } | undefined;
  // The geometry the rings last flooded from: a new contour pass replaces the object.
  let flooded: typeof geometry;
  let detach = () => {};
  const dropBuffer = (resource: GPUBuffer) => {
    const owned = buffers.get(resource);
    if (owned) {
      buffers.delete(resource);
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
    compose?.dispose();
    caustics?.dispose();
    particles?.dispose();
    particles = undefined;
    rings?.dispose();
    geometry = flooded = classes = undefined;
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
      throw Error('View resource exceeds borrowed Device buffer budget');
    }
    const result = shared.device.createBuffer({ size, usage });
    buffers.set(result.gpu, result);
    return result.gpu;
  }
  let viewUniform: GPUBuffer, palette: GPUBuffer, sampling: GPUBuffer, numeric: GPUBuffer;
  let scalarPatchUniform: GPUBuffer;
  let flowUniform: GPUBuffer, emptyStorage: GPUBuffer;
  let analyticColors: GPUBuffer | undefined;
  // Looks and scenes alternate between shader variants; one slot would recompile on every switch.
  let analyticLayout: GPUBindGroupLayout | undefined;
  /** By display code, newest last; an edit's pipeline compiles ahead of the first frame that draws it. */
  const analyticLayoutOf = () =>
    (analyticLayout ??= createBindGroupLayout(shared.device, {
      entries: [
        bind.readonlyStorage(0, 'vertex|fragment|compute', { minBindingSize: 16 }),
        bind.uniform(1, 'vertex|fragment|compute', { minBindingSize: 176 }),
        bind.readonlyStorage(2, 'fragment', { minBindingSize: 8192 }),
        bind.uniform(3, 'vertex|fragment|compute', { minBindingSize: 64 }),
        bind.uniform(4, 'vertex|fragment|compute', { minBindingSize: 64 }),
        bind.readonlyStorage(5, 'vertex|fragment|compute', { minBindingSize: 4 }),
        bind.readonlyStorage(6, 'vertex|fragment|compute', { minBindingSize: 4 }),
        bind.readonlyStorage(7, 'fragment', { minBindingSize: 16 }),
        bind.readonlyStorage(8, 'vertex|fragment|compute', { minBindingSize: 4 }),
      ],
    }));
  const analyticVariants = createPipelineCache(async (code) => {
    const analyticLayout = analyticLayoutOf();
    const shader = shared.device.createShader(pruneWgsl(code, artEntries)).gpu;
    const pipeline = await gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({
        bindGroupLayouts: [analyticLayout, rings!.layout, segmentsLayout, flowLayout],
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
    return pipeline;
  }, programCacheLimit);
  let commonLayout: GPUBindGroupLayout, computeLayout: GPUBindGroupLayout, segmentsLayout: GPUBindGroupLayout;
  let scalarPatchLayout: GPUBindGroupLayout, scalarPatch: GPUComputePipeline | undefined;
  let flowLayout: GPUBindGroupLayout, emptyLayout: GPUBindGroupLayout;
  let classesWriteLayout: GPUBindGroupLayout, classesReadLayout: GPUBindGroupLayout;
  let classify: GPUComputePipeline | undefined;
  let emptyGroup: GPUBindGroup, emptySegmentsGroup: GPUBindGroup, flowGroup: GPUBindGroup;
  let emptyClassesGroup: GPUBindGroup;
  let compose: FieldCompose | undefined;
  // Built by the first frame that draws caustics.
  let caustics: FieldCaustics | undefined;
  let particles: FieldParticles | undefined;
  const newParticles = () =>
    createFieldParticles(shared, fieldWebGpuViewWgsl, [commonLayout, emptyLayout, segmentsLayout]);
  let rings: OffsetRings | undefined;
  let latticeOverlay: GPURenderPipeline, sceneContour: GPURenderPipeline, compute: GPUComputePipeline;
  let flowArrows: GPURenderPipeline;
  try {
    await shared.run(async () => {
      if (limits.maxComputeInvocationsPerWorkgroup < 64 || limits.maxComputeWorkgroupSizeX < 64) {
        throw Error('Field view contours require workgroups of 64');
      }
      const all = 'vertex|fragment|compute';
      commonLayout = createBindGroupLayout(shared.device, {
        entries: [
          bind.readonlyStorage(0, all, { minBindingSize: 16 }),
          bind.uniform(1, all, { minBindingSize: 176 }),
          bind.readonlyStorage(2, 'fragment', { minBindingSize: 8192 }),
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
        entries: [bind.uniform(0, 'vertex|fragment', { minBindingSize: 64 })],
      });
      classesWriteLayout = createBindGroupLayout(shared.device, {
        entries: [bind.storage(2, 'compute', { minBindingSize: 4 })],
      });
      classesReadLayout = createBindGroupLayout(shared.device, {
        entries: [bind.readonlyStorage(3, 'fragment', { minBindingSize: 4 })],
      });
      emptyLayout = gpu.createBindGroupLayout({ entries: [] });
      emptyGroup = gpu.createBindGroup({ layout: emptyLayout, entries: [] });
      const emptySegments = buffer(16, ['storage']);
      emptySegmentsGroup = gpu.createBindGroup({
        layout: segmentsLayout,
        entries: [{ binding: 0, resource: { buffer: emptySegments } }],
      });
      emptyClassesGroup = gpu.createBindGroup({
        layout: classesReadLayout,
        entries: [{ binding: 3, resource: { buffer: emptySegments } }],
      });
      const shader = shared.device.createShader(fieldWebGpuViewWgsl).gpu;
      const renderLayout = gpu.createPipelineLayout({
        bindGroupLayouts: [commonLayout, emptyLayout, segmentsLayout, flowLayout],
      });
      compose = await createFieldCompose(shared, output);
      rings = await createOffsetRings(shared);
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
        layout: gpu.createPipelineLayout({
          bindGroupLayouts: [commonLayout, classesReadLayout, segmentsLayout, flowLayout],
        }),
        vertex: { module: shader, entryPoint: 'field_view_fullscreen' },
        fragment: {
          module: shader,
          entryPoint: 'field_view_overlay_fragment',
          constants: { p3: output.colorSpace === 'display-p3' ? 1 : 0 },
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
          constants: { p3: output.colorSpace === 'display-p3' ? 1 : 0 },
          targets: [{ format, blend: flowBlend }],
        },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
      });
      compute = await gpu.createComputePipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [commonLayout, computeLayout] }),
        compute: { module: shader, entryPoint: 'field_view_contours' },
      });
      counters.compileCount = 3;
      viewUniform = buffer(176, ['uniform', 'copy_dst', 'storage']);
      scalarPatchUniform = buffer(16, ['uniform', 'copy_dst']);
      sampling = buffer(64, ['uniform', 'copy_dst']);
      numeric = buffer(64, ['uniform', 'copy_dst']);
      palette = buffer(8192, ['storage', 'copy_dst']);
      flowUniform = buffer(64, ['uniform', 'copy_dst']);
      emptyStorage = buffer(16, ['storage', 'copy_dst']);
      flowGroup = gpu.createBindGroup({
        layout: flowLayout,
        entries: [{ binding: 0, resource: { buffer: flowUniform } }],
      });
    });
  } catch (error) {
    shared.deferCleanup(cleanup);
    throw error;
  }

  return {
    ready: (code, field) =>
      analyticVariants.ready(code) && (field === undefined || !!particles?.ready(code, field)),
    async compile(code, field) {
      alive();
      await Promise.all([
        analyticVariants.get(code),
        field && (particles ??= newParticles()).compile(code, analyticLayoutOf(), field),
      ]);
    },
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
    async render(root, request, acquireTarget, afterSubmit) {
      alive();
      const prepared = prepareFieldView(root, request);
      const width = request.raster.width,
        height = request.raster.height;
      if (width > limits.maxTextureDimension2D || height > limits.maxTextureDimension2D) {
        throw Error('View raster exceeds actual texture dimensions');
      }
      if (
        root.buffer.size < prepared.fieldBytesRequired ||
        root.buffer.size > limits.maxStorageBufferBindingSize
      ) {
        throw Error('Packed root must fit one whole read-only storage binding');
      }
      if (prepared.budget.workgroups > limits.maxComputeWorkgroupsPerDimension) {
        throw Error('Contour dispatch exceeds Device workgroup budget');
      }
      const retireGeometry = () => {
        if (geometry) {
          dropBuffer(geometry.segments);
          dropBuffer(geometry.indirect);
          geometry = undefined;
        }
      };
      await shared.run(async () => {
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
          // Art's six, plus the rings' segments and seeds.
          limits.maxStorageBuffersPerShaderStage < 8 ||
          analytic.parameters.size > limits.maxStorageBufferBindingSize ||
          (analytic.inputs && analytic.inputs.size > limits.maxStorageBufferBindingSize) ||
          (analytic.gridOutputs && analytic.gridOutputs.size > limits.maxStorageBufferBindingSize)
        ) {
          throw Error('Analytic display storage exceeds the borrowed Device limits');
        }
        const analyticPipeline = await analyticVariants.get(analytic.code);
        const causticsDrawn = prepared.look.caustics === true && causticsApply(request.output);
        if (causticsDrawn && !caustics) {
          caustics = await createFieldCaustics(shared, commonLayout, fieldWebGpuViewWgsl);
          counters.compileCount++;
        }
        if (!analyticColors || analyticColors.size !== analytic.colors.byteLength) {
          const next = buffer(analytic.colors.byteLength, ['storage', 'copy_dst']);
          if (analyticColors) {
            dropBuffer(analyticColors);
          }
          analyticColors = next;
        }
        gpu.queue.writeBuffer(analyticColors, 0, analytic.colors);
        const particlesDrawn = prepared.look.particles === true && particlesApply(request.output);
        if (particlesDrawn) {
          particles ??= newParticles();
          await particles.prepare(
            analytic.code,
            analyticLayoutOf(),
            request.output.kind === 'vector' ? 'velocity' : 'gradient',
          );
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
          (flow ?? gradient)?.grid.columns ?? 1,
          (flow ?? gradient)?.grid.rows ?? 1,
          0,
          gradient ? 1 : 0,
        ]);
        flowF[4] = gradient ? 16 : 24;
        flowF[7] = gradient ? 1.25 : 1.1;
        flowF.set(flow?.arrowColor ?? (gradient ? [245 / 255, 248 / 255, 1, 0.7] : [0, 0, 0, 0]), 8);
        flowF.set((flow ?? gradient)?.grid.stride ?? [1, 1], 12);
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
        const analyticCommon = gpu.createBindGroup({
          layout: analyticLayout!,
          entries: [
            { binding: 0, resource: { buffer: root.buffer } },
            { binding: 1, resource: { buffer: viewUniform } },
            { binding: 2, resource: { buffer: palette } },
            { binding: 3, resource: { buffer: sampling } },
            { binding: 4, resource: { buffer: numeric } },
            { binding: 5, resource: { buffer: analytic.parameters } },
            { binding: 6, resource: { buffer: analytic.inputs ?? emptyStorage } },
            { binding: 7, resource: { buffer: analyticColors! } },
            { binding: 8, resource: { buffer: analytic.gridOutputs ?? emptyStorage } },
          ],
        });
        const patchGroup = request.scalarFrame
          ? (() => {
              const colorSource =
                prepared.look.colorRange === 'fixed' ? 2 : prepared.look.colorRange === 'threshold' ? 1 : 0;
              const densityFit = prepared.mode === 3 && request.phaseDensityFit === true ? 1 : 0;
              gpu.queue.writeBuffer(scalarPatchUniform, 0, new Uint32Array([colorSource, densityFit, 0, 0]));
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
        const segmentsNeeded = prepared.contour || prepared.rings !== undefined;
        const computeContour =
          segmentsNeeded && (!geometry || geometry.root !== root || geometry.key !== prepared.geometryKey);
        let contourGroup: GPUBindGroup | undefined;
        if (computeContour) {
          retireGeometry();
          const segments = buffer(prepared.budget.bytes, ['storage']),
            indirect = buffer(16, ['storage', 'indirect', 'copy_dst']);
          geometry = { root, key: prepared.geometryKey, segments, indirect };
          gpu.queue.writeBuffer(indirect, 0, new Uint32Array([4, 0, 0, 0]));
        }
        if (prepared.contour) {
          contourGroup = gpu.createBindGroup({
            layout: segmentsLayout,
            entries: [{ binding: 0, resource: { buffer: geometry!.segments } }],
          });
        }
        const computeGroup = computeContour
          ? gpu.createBindGroup({
              layout: computeLayout,
              entries: [
                { binding: 0, resource: { buffer: geometry!.segments } },
                { binding: 1, resource: { buffer: geometry!.indirect } },
              ],
            })
          : undefined;
        const criticalNeeded =
          prepared.look.overlays.criticalPoints === true ||
          prepared.look.overlays.phaseSingularities === true;
        const classifyNodes =
          criticalNeeded && (!classes || classes.root !== root || classes.key !== prepared.geometryKey);
        let classifyGroup: GPUBindGroup | undefined;
        if (classifyNodes) {
          const nodes = root.lattice.nx * root.lattice.ny;
          if (Math.ceil(nodes / 64) > limits.maxComputeWorkgroupsPerDimension) {
            throw Error('Critical points classify dispatch exceeds Device workgroup budget');
          }
          if (classes) {
            dropBuffer(classes.buffer);
          }
          classes = { root, key: prepared.geometryKey, buffer: buffer(nodes * 4, ['storage']) };
          if (!classify) {
            classify = await gpu.createComputePipelineAsync({
              layout: gpu.createPipelineLayout({ bindGroupLayouts: [commonLayout, classesWriteLayout] }),
              compute: {
                module: shared.device.createShader(fieldWebGpuViewWgsl).gpu,
                entryPoint: 'field_view_classify',
              },
            });
            counters.compileCount++;
          }
          classifyGroup = gpu.createBindGroup({
            layout: classesWriteLayout,
            entries: [{ binding: 2, resource: { buffer: classes.buffer } }],
          });
        }
        if (!criticalNeeded && classes) {
          dropBuffer(classes.buffer);
          classes = undefined;
        }
        const classesGroup = classes
          ? gpu.createBindGroup({
              layout: classesReadLayout,
              entries: [{ binding: 3, resource: { buffer: classes.buffer } }],
            })
          : emptyClassesGroup;
        const drawFlowArrows = flow?.appearance.arrows === true;
        const renderTarget = acquireTarget();
        if (
          renderTarget.width !== width ||
          renderTarget.height !== height ||
          renderTarget.format !== format ||
          (renderTarget.usage & 0x10) === 0
        ) {
          throw Error('Render target must match raster/format and permit render attachment usage');
        }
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
        if (classifyNodes) {
          const pass = encoder.beginComputePass({
            timestampWrites: shared.profiling.timestampWrites(
              encoder,
              `view.classify.${request.surface ?? 'unspecified'}`,
            ),
          });
          pass.setPipeline(classify!);
          pass.setBindGroup(0, common);
          pass.setBindGroup(1, classifyGroup!);
          pass.dispatchWorkgroups(Math.ceil((root.lattice.nx * root.lattice.ny) / 64));
          pass.end();
        }
        const flood = prepared.rings !== undefined && flooded !== geometry;
        if (flood) {
          rings!.flood(
            encoder,
            geometry!.segments,
            geometry!.indirect,
            root.lattice,
            shared.profiling.timestampWrites(encoder, `view.rings.${request.surface ?? 'unspecified'}`),
          );
          flooded = geometry;
        }
        const overlayGroups = (pass: GPURenderPassEncoder) => {
          pass.setBindGroup(1, emptyGroup);
          pass.setBindGroup(2, emptySegmentsGroup);
          pass.setBindGroup(3, flowGroup);
        };
        const surface = request.surface ?? 'unspecified';
        if (particlesDrawn) {
          particles!.advance(
            encoder,
            analyticCommon,
            request.simulationTime ?? 0,
            request.simulationEpoch ?? 0,
            request.camera.zoom,
            ribbonLook(prepared.look, request.output, request.sources?.length),
            request.sources ?? [],
            () => shared.profiling.timestampWrites(encoder, `view.particles.${surface}`),
          );
        }
        const art = encoder.beginRenderPass({
          colorAttachments: [{ view: compose!.scene(width, height), loadOp: 'clear', storeOp: 'store' }],
          timestampWrites: shared.profiling.timestampWrites(encoder, `view.render.${surface}`),
        });
        art.setPipeline(analyticPipeline);
        art.setBindGroup(0, analyticCommon);
        overlayGroups(art);
        art.setBindGroup(1, rings!.group(prepared.rings));
        art.draw(3);
        art.setBindGroup(1, emptyGroup);
        if (prepared.contour) {
          art.setPipeline(sceneContour);
          art.setBindGroup(0, common);
          art.setBindGroup(2, contourGroup!);
          art.drawIndirect(geometry!.indirect, 0);
        }
        if (particlesDrawn) {
          art.setBindGroup(0, common);
          particles!.draw(art);
        }
        art.end();
        if (causticsDrawn) {
          // Light over the art, in the same linear frame, so bloom takes it too.
          const light = encoder.beginRenderPass({
            colorAttachments: [{ view: compose!.scene(width, height), loadOp: 'load', storeOp: 'store' }],
            timestampWrites: shared.profiling.timestampWrites(encoder, `view.caustics.${surface}`),
          });
          light.setBindGroup(0, common);
          caustics!.draw(light, root.lattice, prepared.look);
          light.end();
        }
        compose!.encode(
          encoder,
          renderTarget,
          {
            dither: request.dither === true,
            headroom: request.headroom ?? 1,
            bloom: prepared.look.bloom === true,
            devicePerCss: request.raster.width / request.raster.cssWidth,
            glow: composeGlow(prepared.look),
          },
          {
            bloom: prepared.look.bloom
              ? shared.profiling.timestampWrites(encoder, `view.bloom.${surface}`)
              : undefined,
            encode: shared.profiling.timestampWrites(encoder, `view.compose.${surface}`),
          },
        );
        // X-ray overlays and arrows draw over the encoded frame, so bloom leaves them.
        const lattice =
          prepared.look.overlays.grid ||
          prepared.look.overlays.points ||
          prepared.look.overlays.criticalPoints === true ||
          prepared.look.overlays.phaseSingularities === true;
        const overlays = lattice || prepared.gradient || drawFlowArrows;
        if (overlays) {
          const pass = encoder.beginRenderPass({
            colorAttachments: [{ view: renderTarget.createView(), loadOp: 'load', storeOp: 'store' }],
            timestampWrites: shared.profiling.timestampWrites(encoder, `view.overlays.${surface}`),
          });
          overlayGroups(pass);
          if (lattice) {
            pass.setPipeline(latticeOverlay);
            pass.setBindGroup(0, common);
            pass.setBindGroup(1, classesGroup);
            pass.draw(3);
            pass.setBindGroup(1, emptyGroup);
          }
          if (prepared.gradient || drawFlowArrows) {
            pass.setBindGroup(0, common);
            if (prepared.gradient) {
              pass.setPipeline(flowArrows);
              pass.draw(6, prepared.gradient.grid.columns * prepared.gradient.grid.rows);
            }
            if (drawFlowArrows) {
              pass.setPipeline(flowArrows);
              pass.draw(6, flow!.grid.columns * flow!.grid.rows);
            }
          }
          pass.end();
        }
        // Queue order carries the frame dependency into presentation without a CPU fence.
        shared.submit(encoder);
        afterSubmit?.();
        if (computeContour) {
          counters.contourComputeCount++;
        }
        if (classifyNodes) {
          counters.classifyComputeCount++;
        }
        if (flood) {
          counters.ringFloodCount++;
        }
        if (!segmentsNeeded) {
          retireGeometry();
        }
        counters.renderCount++;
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
}
