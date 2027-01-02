import {
  bind,
  createBindGroupLayout,
  createSampler,
  type Buffer as VgpuBuffer,
  type BufferUsageName,
} from 'vgpu/core';

import { sourceColorHex, sourceColorMixModes, sourceSrgbToLinear } from '../colors';
import { supersamplings, type Supersampling } from '../display';
import countrysideWgsl from '../fields/countryside.wgsl?raw';
import isingArtWgsl from '../fields/field-art-ising.wgsl?raw';
import liquidsArtWgsl from '../fields/field-art-liquids.wgsl?raw';
import quakeArtWgsl from '../fields/field-art-quake.wgsl?raw';
import seaArtWgsl from '../fields/field-art-sea.wgsl?raw';
import waterArtWgsl from '../fields/field-art-water.wgsl?raw';
import artWgsl from '../fields/field-art.wgsl?raw';
import flowWgsl from '../fields/field-webgpu-flow.wgsl?raw';
import querySamplingWgsl from '../fields/field-webgpu-queries.wgsl?raw';
import viewWgsl from '../fields/field-webgpu-view.wgsl?raw';
import fringesWgsl from '../fields/fringes.wgsl?raw';
import marchingSquaresWgsl from '../fields/marching-squares.wgsl?raw';
import { nativeWaveInfluenceIds } from '../fields/native-influence';
import quakeGroundWgsl from '../fields/quake-ground.wgsl?raw';
import segmentDistanceWgsl from '../fields/segment-distance.wgsl?raw';
import sourceColorsWgsl from '../fields/source-colors.wgsl?raw';
import {
  bloomSettings,
  schlierenSettings,
  contourColorDefault,
  levelDefaults,
  levelStyles,
  offsetRingLook,
  ribbonLook,
  scaleMappings,
  type FlowAppearance,
  type PassLook,
  type PassScale,
} from '../looks';
import { turboStart } from '../model/engine-machine';
import { ambiguityRules, validateFieldRef, type FieldRef } from '../model/field-output';
import type { ArtContourMode, ScalarPolicy } from '../model/field-workspace';
import { exhaustSeen, turboSeen } from '../model/petrol-parts';
import { kindOf, typeOf } from '../model/quantity';
import { reliefColumns, type ReliefMap, type SceneRelief } from '../model/view-tilt';
import {
  createViewTransform,
  packViewTransform,
  type ViewCamera,
  type ViewRaster,
} from '../model/view-transform';
import { fieldPalette, paletteIndexer, paletteLogDecades, paletteValidateRange } from '../palettes';
import type { AirKind, AirPicture } from './air-pictures';
import { createFieldAir, type FieldAir } from './field-air';
import { createFieldAtoms, type DrawFieldAtoms, type FieldAtoms } from './field-atoms';
import { createFieldAvalanche, type FieldAvalanche } from './field-avalanche';
import { createFieldBridge, type FieldBridge } from './field-bridge';
import { createFieldBuilding, type FieldBuilding } from './field-building';
import { createFieldCaustics, type FieldCaustics, type PoolFloor } from './field-caustics';
import { createFieldChain, type FieldChain } from './field-chain';
import { createFieldCity, type FieldCity } from './field-city';
import { createFieldCloud, type FieldCloud } from './field-cloud';
import { createFieldCloudChamber, type FieldCloudChamber } from './field-cloud-chamber';
import { composeGlow, composeSceneFormat, createFieldCompose, type FieldCompose } from './field-compose';
import { createFieldDrop, type FieldDrop } from './field-drop';
import { createFieldFault, type FieldFault } from './field-fault';
import { createFieldFilings, type FieldFilings } from './field-filings';
import { createFieldGlass, type FieldGlass } from './field-glass';
import {
  FIELD_GPU_SAMPLE_ABI,
  FIELD_GPU_SCALAR_FRAME_ABI,
  fieldProgramSampleWgsl,
  fieldScalarFrameWgsl,
  type FieldGpuRootSpan,
} from './field-gpu-layout';
import { fieldGpuSamplingWgsl, prepareFieldGpuSampling } from './field-gpu-sampling';
import { createFieldHarbour, type FieldHarbour } from './field-harbour';
import { createFieldHeatPump, type FieldHeatPump } from './field-heat-pump';
import { createFieldLight, type FieldLight, type LightPicture } from './field-light';
import { createFieldMachineRoom, type FieldMachineRoom } from './field-machine-room';
import { createFieldMotor, type FieldMotor } from './field-motor';
import {
  createFieldParticles,
  type FieldParticleInspection,
  type FieldParticles,
  type ParticleField,
} from './field-particles';
import { createFieldPetrol, type FieldPetrol, type FieldPetrolArt } from './field-petrol';
import { createFieldPiston, type FieldPiston } from './field-piston';
import { toSelectionShape } from './field-plan';
import { createFieldPlastic, type FieldPlastic } from './field-plastic';
import { createFieldRain, type FieldRain } from './field-rain';
import { createFieldRays, type LightRays } from './field-rays';
import { createFieldReactor, type FieldReactor } from './field-reactor';
import { createFieldSand, type FieldSand } from './field-sand';
import type { FieldSurfaceId } from './field-session';
import { createFieldShip, type FieldShip } from './field-ship';
import { createFieldSolarWind, type FieldSolarWind } from './field-solar-wind';
import { createFieldSteam, type FieldSteam } from './field-steam';
import { createFieldStirling, type FieldStirling } from './field-stirling';
import { createFieldStorm } from './field-storm';
import { createFieldStrings, type FieldStrings } from './field-strings';
import { createFieldTilt, reliefFormat } from './field-tilt';
import { createFieldTokamak, type FieldTokamak } from './field-tokamak';
import { createFieldTornado } from './field-tornado';
import { createFieldTowers, type FieldTowers } from './field-towers';
import { createFieldTree, type FieldTree } from './field-tree';
import { createFieldVessel, type FieldVessel } from './field-vessel';
import type { FieldGpuScalarFrame } from './field-webgpu-queries';
import {
  fieldSelectionWgslValue,
  nativeWaveSwing,
  pruneWgsl,
  type FieldDisplayWavePhaseDiagnostics,
  type FieldDisplayWgslPreparation,
} from './field-wgsl';
import { createFieldWind, type FieldWind } from './field-wind';
import { createFieldWine, type FieldWine } from './field-wine';
import { createOffsetRings, offsetRingsArtWgsl, type OffsetRings } from './offset-rings';
import { createPipelineCache, programCacheLimit } from './pipeline-cache';
import { createSeaNoise } from './sea-noise';
import { createSeaPicture } from './sea-picture';
import type { TornadoPicture } from './tornado-grid';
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
/** Where a quantity is evaluated: its native root's samples and display (whose `ownArt` art evaluates). */
export type FieldViewSource = Readonly<{ root: FieldViewRoot; display: FieldDisplayWgslPreparation }>;
/** A scalar quantity a layer reads besides the lines' (docs/layered-view.md, Renderer): where, and its policy. */
export type FieldViewQuantity = FieldViewSource &
  Readonly<{
    ref: FieldRef;
    /** Its policy's threshold: threshold fill, point classes. */
    threshold: number;
    colorBounds: Readonly<{ min: number; max: number }>;
    scalarFrame?: FieldGpuScalarFrame;
  }>;
/** An angular Field color uses its projected ref and validity, with no scalar policy or range. */
export type FieldViewAngularQuantity = FieldViewSource &
  Readonly<{
    ref: FieldRef;
    threshold?: undefined;
    colorBounds?: undefined;
    scalarFrame?: undefined;
  }>;
/** The layers that read a lattice of their own quantity: point classes and labels, caustics, gradient arrows. */
export const fieldViewLatticeLayers = ['analysis', 'caustics', 'arrows', 'xray'] as const;
export type FieldViewLatticeLayer = (typeof fieldViewLatticeLayers)[number];
const viewUniformBytes = 320;
const beachMaterialBit = 1 << 18;
const isingMaterialBit = 1 << 19;
const wetShorelineBit = 1 << 20;
const turntableBit = 1 << 21;
const openAirBit = 1 << 22;

export type FieldViewRequest = Readonly<{
  /** Shade the accepted water grid's Ground input as land. */
  beachMaterial?: Readonly<{ seaLevel: number }>;
  /** The round tank to draw: its middle and radius in world units, its spin on the screen and the angle turned so far. */
  turntable?: Readonly<{ x: number; y: number; radius: number; spin: number; angle: number }>;
  /** Air under the open sky, which the Schlieren drawing lets fade out before its sides and top: the middle of its
   * bottom, half its width and its height in world units. */
  openAir?: Readonly<{ x: number; y: number; halfWidth: number; height: number }>;
  poolFloor?: PoolFloor;
  /** The words of an earthquake scene's skin (view.quake in fields/field-art-quake.wgsl). */
  quake?: readonly number[];
  /** The colours of the shown Light grid, over the field; read from `analyticDisplay`'s grid outputs. */
  lightPicture?: LightPicture;
  /** The shown gas as its appearance pictures it; read from `analyticDisplay`'s grid outputs. */
  air?: AirPicture;
  /** The same light as rays, added over it. */
  lightRays?: LightRays;
  /** The direct Ising Field uses its native cell signs and zoomed needles in Skins. */
  isingSites?: true;
  /** The shown grid as a bowl of liquid with its dye, borrowed until this view's submission. */
  vessel?: FieldVessel;
  /** A cylinder with a piston, under its atoms. */
  piston?: FieldPiston;
  /** A block of buildings, drawn over the whole view. */
  city?: FieldCity;
  /** A bridge in its valley, drawn over the whole view. */
  bridge?: FieldBridge;
  /** A house that falls, drawn over the whole view in the round. */
  building?: FieldBuilding;
  /** A pane of glass and what lies under it, drawn over the whole view. */
  glass?: FieldGlass;
  /** A wine glass, a loudspeaker and their table, drawn over the whole view. */
  wine?: FieldWine;
  /** A drop of glass with its tank and its bench, drawn over the whole view. */
  drop?: FieldDrop;
  /** A shape of clear plastic, drawn over the whole view. */
  plastic?: FieldPlastic;
  /** The Earth in the solar wind, drawn over the whole view. */
  solarWind?: FieldSolarWind;
  /** Two plates along a fault from above, drawn over the whole view. */
  fault?: FieldFault;
  /** A locomotive and what its instruments say, drawn over the whole view. */
  steam?: FieldSteam;
  /** A room cut open and the two machines that warm it, drawn over the whole view. */
  machineRoom?: FieldMachineRoom;
  /** An electric machine cut across, drawn over the whole view. */
  motor?: FieldMotor;
  /** A Stirling engine in section, drawn over the whole view. */
  stirling?: FieldStirling;
  /** A tokamak cut in half, drawn over the whole view. */
  tokamak?: FieldTokamak;
  heatPump?: FieldHeatPump;
  /** Three shaken towers, drawn over the whole view. */
  towers?: FieldTowers;
  /** A whirlwind over a plain, drawn over the whole view. */
  tornado?: TornadoPicture;
  /** A tree in the wind, drawn over the whole view. */
  tree?: FieldTree;
  /** Two strings on a cello, drawn over the whole view. */
  strings?: FieldStrings;
  /** A reactor's core, drawn over the whole view. */
  reactor?: FieldReactor;
  /** A petrol engine, drawn over the whole view. */
  petrol?: FieldPetrol;
  sand?: FieldSand;
  /** A mountainside under snow, drawn over the whole view. */
  avalanche?: FieldAvalanche;
  cloudChamber?: FieldCloudChamber;
  /** A ship on the sea, drawn over the whole view. */
  ship?: FieldShip;
  /** A land under rain and the map of its radar, drawn over the whole view. */
  rain?: FieldRain;
  /** A bay in fog with the glow of a radar's echoes, drawn over the whole view. */
  harbour?: FieldHarbour;
  /** The test section of a wind tunnel: its room behind the smoke, what stands in it before. */
  wind?: FieldWind;
  /** The shown grid as a magnet table with its filings. */
  filings?: FieldFilings;
  /** The arrows read a magnetic potential: they show the field, not the slope. */
  magneticArrows?: true;
  /** The shown grid as a sheet of nuclei with its neutrons, borrowed until the grid's next advance. */
  chain?: FieldChain;
  /** The shown grid's particles as atoms, borrowed until this view's submission. */
  atoms?: FieldAtoms;
  /** Included in timing labels so paired views remain distinguishable. */
  surface?: FieldSurfaceId;
  /** Keep field policy and ribbon state current without acquiring or writing a canvas target. */
  computeOnly?: true;
  output: FieldRef;
  analyticDisplay: FieldAnalyticDisplay;
  /** Where the lines' quantity (`scalarPolicy.output`) is evaluated; absent: the subject's root. */
  lines?: FieldViewSource;
  /** The Field's colour quantity (or phase × density's weight); absent: the lines'. */
  field?: FieldViewQuantity | FieldViewAngularQuantity;
  /** Each lattice layer's quantity where it is not the lines'. */
  lattice?: Partial<Record<Exclude<FieldViewLatticeLayer, 'xray'>, FieldViewQuantity>>;
  /** The flow the ribbons follow where it is not the subject's own. */
  ribbons?: FieldViewSource & Readonly<{ ref: FieldRef }>;
  /** How art draws the threshold line; absent means Field contours. */
  contourMode?: ArtContourMode;
  /** Keeps the artistic line independent of the scalar policy. A shoreline follows the Depth mask edge. */
  contourAt?: number;
  wetShoreline?: true;
  /** Draw a technical line. True reuses the ordinary contour's quantity and geometry. */
  xray?: true | (FieldViewQuantity & Pick<ScalarPolicy, 'ambiguity'>);
  look: PassLook;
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
  /** World positions and optional velocities of the scene's enabled sources, which the Sources ribbon start uses. */
  sources?: readonly (readonly [number, number, number?, number?])[];
  /** Optional flow presentation. */
  flow?: Readonly<{ appearance: FlowAppearance }>;
  /** Where the camera is tilted: the heights to lay the picture on, and whether to wait until they can be read. */
  relief?: SceneRelief & Readonly<{ exact: boolean }>;
  /** Where the camera is tilted into an electron cloud: what it is made of. */
  cloud?: FieldCloud;
  camera: ViewCamera;
  raster: ViewRaster;
}>;

export const drawsLines = (look: PassLook) => look.overlays.contour || look.levels || look.offsetRings;
/** Pictures that cover the whole view: the field's palette is not drawn, and its lines go over the picture instead. */
const paintsView = ({ vessel, piston, filings, chain, lightPicture, air }: FieldViewRequest) =>
  Boolean(vessel ?? piston ?? filings ?? chain ?? lightPicture) ||
  (air !== undefined && air.shows !== 'field');

/** A lattice layer's own parameters, sampling and cache key (`prepareFieldView`). */
type FieldViewLatticeContext = Readonly<{
  parameters: ArrayBuffer;
  sampling: ReturnType<typeof prepareFieldGpuSampling>;
  root: FieldViewRoot;
  key: string;
  scalarFrame?: FieldGpuScalarFrame;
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

type ViewPalettes = readonly [field: string, lines: string];

export function packViewPalettes(palettes: ViewPalettes): Float32Array<ArrayBuffer> {
  // The cycle is encoded. Field and line colors are linear for interpolation in art.
  const lut = new Float32Array(768 * 4);
  const cyclic = fieldPalette('twilight').rgba;
  for (let i = 0; i < cyclic.length; i++) {
    lut[i] = cyclic[i] / 255;
  }
  palettes.forEach((id, slot) => {
    const { rgba } = fieldPalette(id);
    for (let i = 0; i < rgba.length; i++) {
      lut[1024 * (slot + 1) + i] = i % 4 === 3 ? rgba[i] / 255 : sourceSrgbToLinear(rgba[i]);
    }
  });
  return lut;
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
  const look = structuredClone(request.look),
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
    if (kindOf(output) !== 'vector' || root.kind !== FIELD_GPU_SAMPLE_ABI.vectorKind) {
      throw Error('Flow arrows require a native velocity output');
    }
    const appearance = request.flow.appearance;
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
    (kindOf(output) !== 'scalar' || root.kind !== FIELD_GPU_SAMPLE_ABI.scalarKind)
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
    if (kindOf(output) !== 'scalar') {
      throw Error('Gradient arrows require a native scalar output');
    }
    if (typeOf(output) === 'angle') {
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
  const numericOutput = policy?.output ?? (kindOf(output) === 'scalar' ? output : undefined);
  if (policy) {
    validateFieldRef(policy.output);
    paletteValidateRange(policy.bounds.min, policy.bounds.max);
    if (!ambiguityRules.includes(policy.ambiguity) || !Number.isFinite(policy.threshold)) {
      throw Error('Invalid scalar view threshold policy');
    }
  }
  const field = request.field;
  const shareXray = request.xray === true && request.contourAt === undefined;
  const xray =
    typeof request.xray === 'object'
      ? request.xray
      : request.xray && !shareXray && policy
        ? {
            ...(request.lines ?? { root, display: request.analyticDisplay.preparation }),
            ref: policy.output,
            threshold: policy.threshold,
            colorBounds: policy.bounds,
            scalarFrame: request.scalarFrame,
            ambiguity: policy.ambiguity,
          }
        : undefined;
  const latticeQuantities = { ...request.lattice, ...(xray ? { xray } : {}) };
  for (const quantity of [field, ...Object.values(latticeQuantities)]) {
    if (quantity) {
      validateFieldRef(quantity.ref);
      const angularField =
        quantity === field && typeOf(quantity.ref) === 'angle' && look.shading === 'cyclic';
      if (angularField) {
        continue;
      }
      if (
        typeOf(quantity.ref) !== 'scalar' ||
        quantity.threshold === undefined ||
        quantity.colorBounds === undefined ||
        !Number.isFinite(quantity.threshold)
      ) {
        throw Error('A layer quantity is a scalar with a finite threshold');
      }
      paletteValidateRange(quantity.colorBounds.min, quantity.colorBounds.max);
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
  let mode = {
    shadingNone: 0,
    solid: 1,
    heatmap: 2,
    direction: 4,
    mix: 5,
    phase: 6,
    cyclic: 7,
    smoke: 8,
    fire: 9,
    water: 10,
    sea: 11,
    schlieren: 12,
  }[look.shading];
  // A Flow or complex subject's value colours (heatmap, fill) read a scalar reading of it: the Field's or the lines'.
  const colorScalar = kindOf(field?.ref ?? numericOutput ?? output) === 'scalar';
  if (request.phaseDensityBounds) {
    // Phase × density: the subject's phase coloured, weighed by its density.
    if (kindOf(output) !== 'complex') {
      throw Error('Phase-density bounds require a native amplitude output');
    }
    if (look.shading !== 'heatmap' && look.shading !== 'shadingNone') {
      throw Error('Phase × density is a heatmap of the phase');
    }
    if (look.shading === 'heatmap') {
      mode = 3;
    }
  } else if (kindOf(output) === 'complex' && look.shading !== 'shadingNone' && !colorScalar) {
    throw Error('Native amplitude display requires explicit phase-density bounds');
  }
  if (look.shading === 'direction' && typeOf(output) === 'angle') {
    throw Error('Phase-gradient direction requires wrap-aware differentiation activation');
  }
  if (kindOf(output) === 'vector' && mode !== 4 && mode !== 0 && !colorScalar) {
    throw Error('Native velocity display supports direction; select magnitude for scalar shading');
  }
  if (kindOf(output) === 'complex' && (mode === 4 || mode === 5 || mode === 6)) {
    throw Error('Amplitude direction requires an explicit scalar projection');
  }
  const transform = createViewTransform(request.camera, request.raster),
    packedTransform = packViewTransform(transform);
  // Each scale's range, boost and mapping, as `v_scale_position` reads them (field-webgpu-view.wgsl).
  const scaleWords = (scale: PassScale, bounds: Readonly<{ min: number; max: number }>) => {
    const range = scale.colorRange === 'fixed' ? scale.fixedBounds! : bounds;
    const min = float(range.min),
      max = float(range.max);
    paletteValidateRange(min, max);
    const halfSpan = Math.fround(Math.fround(max * 0.5) - Math.fround(min * 0.5));
    if (!Number.isFinite(halfSpan) || halfSpan < 2 ** -126) {
      throw Error('Color normalization interval must retain a normal finite Float32 denominator');
    }
    // Existing helper owns palette kind/boost policy and validates every selected LUT.
    const palette = fieldPalette(scale.palette);
    paletteIndexer(min, max, scale.palette, scale.boost);
    const k = 10 ** (2 * scale.boost) - 1;
    return {
      palette,
      colors: [min, max, float(k), k === 0 ? 1 : float(Math.asinh(k))],
      map: [
        scaleMappings.findIndex((mapping) => mapping.id === scale.mapping),
        float(scale.gamma),
        (palette.kind === 'diverging' ? 1 : 0) | (scale.reversed ? 2 : 0),
      ],
    };
  };
  const lineScale = scaleWords(look.lineScale, request.colorBounds),
    fieldScale = scaleWords(look.fieldScale, field?.colorBounds ?? request.colorBounds);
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
  const parameters = new ArrayBuffer(viewUniformBytes),
    u = new Uint32Array(parameters),
    f = new Float32Array(parameters);
  f.set(packedTransform);
  f[9] = root.lattice.nx;
  f[10] = root.kind;
  const marchingSquares = request.contourMode === 'marching-squares',
    fieldLine = look.overlays.contour && !marchingSquares && !request.wetShoreline;
  const supersampling = request.supersampling ?? 1;
  if (!supersamplings.includes(supersampling)) {
    throw Error('Supersampling must be 1, 2 or 4 samples per axis');
  }
  const bits =
    (look.overlays.grid ? 1 : 0) |
    (look.overlays.points ? 2 : 0) |
    (fieldLine ? 4 : 0) |
    (look.coloredLevels ? 8 : 0) |
    (look.relief === true ? 16 : 0) |
    ((look.levelSpacing ?? levelDefaults.spacing) === 'log' ? 32 : 0) |
    (levelStyles.findIndex((style) => style.id === (look.levelStyle ?? levelDefaults.style)) << 6) |
    (look.shading === 'mix' ? sourceColorMixModes.indexOf(look.mixMode) << 8 : 0) |
    (marchingSquares ? 2048 : 0) |
    (look.fadeUnresolved !== false ? 4096 : 0) |
    (Math.log2(supersampling) << 13) |
    (look.overlays.criticalPoints === true ? 32768 : 0) |
    (look.overlays.phaseSingularities === true ? 65536 : 0) |
    (look.gridUpscale === 'catmull-rom' ? 131072 : 0) |
    (request.beachMaterial ? beachMaterialBit : 0) |
    (request.turntable ? turntableBit : 0) |
    (request.openAir ? openAirBit : 0) |
    (request.isingSites ? isingMaterialBit : 0) |
    (request.wetShoreline && look.overlays.contour ? wetShorelineBit : 0);
  u.set([mode, look.levels ? look.levelCount : 0, bits, 0], 12);
  // The solver stores the sea datum in Float32, where very small authored levels round to zero.
  f[15] = float(Math.fround(request.beachMaterial?.seaLevel ?? 0));
  f.set(lineScale.colors, 16);
  f.set(fieldScale.colors, 44);
  f.set([float(field?.threshold ?? policy?.threshold ?? 0), ...fieldScale.map], 48);
  f.set([float(request.contourAt ?? policy?.threshold ?? 0), ...lineScale.map], 52);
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
  f.set([h, 0, i0 * h, Math.fround(request.simulationTime ?? 0), 0, h, j0 * h, 0].map(float), 36);
  const { turntable, openAir } = request;
  f.set(
    (turntable
      ? [turntable.x, turntable.y, turntable.radius, 0, turntable.spin, turntable.angle]
      : openAir
        ? [openAir.x, openAir.y, openAir.halfWidth, openAir.height]
        : (request.quake ?? [])
    ).map(float),
    56,
  );
  if (look.shading === 'schlieren') {
    const { filter, angle, cut, strength } = schlierenSettings,
      size = look.schlieren?.strength ?? strength.value,
      turn = ((look.schlieren?.angle ?? angle.value) * Math.PI) / 180;
    f.set(
      [
        size * Math.cos(turn),
        -size * Math.sin(turn),
        look.schlieren?.cut ?? cut.value,
        look.schlieren?.filter ?? filter.value,
      ],
      76,
    );
  }
  const phaseRef: FieldRef = {
    object: output.object,
    output: 'amplitude',
    derive: [{ op: 'phase' }],
  };
  const densityRef: FieldRef = {
    object: output.object,
    output: 'amplitude',
    derive: [{ op: 'density' }],
  };
  // Phase × density weighs by the Field's quantity, the lines' where the request names none.
  const weightRef = field?.ref ?? policy?.output;
  if (
    mode === 3 &&
    weightRef &&
    JSON.stringify(toSelectionShape(weightRef)) !== JSON.stringify(toSelectionShape(densityRef))
  ) {
    throw Error('Phase-density overlays require the density scalar policy');
  }
  const displayRef = mode === 3 ? phaseRef : output;
  const numericRef = numericOutput ?? (mode === 3 ? densityRef : output);
  if (request.scalarFrame) {
    if (
      JSON.stringify(request.scalarFrame.input.selection) !==
        JSON.stringify(toSelectionShape(numericRef).shape) ||
      request.scalarFrame.input.referencePhase !== toSelectionShape(numericRef).referencePhase ||
      request.scalarFrame.identity.output.object !== numericRef.object ||
      JSON.stringify(toSelectionShape(request.scalarFrame.identity.output)) !==
        JSON.stringify(toSelectionShape(numericRef)) ||
      request.scalarFrame.statistics.size < FIELD_GPU_SCALAR_FRAME_ABI.statisticsBytes ||
      request.scalarFrame.effective.size < FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes
    ) {
      throw Error('Scalar frame loan does not match the prepared field selection');
    }
  }
  const numericRoot = request.lines?.root ?? root;
  for (const quantity of [field, ...Object.values(latticeQuantities)]) {
    if (quantity?.scalarFrame) {
      const shape = toSelectionShape(quantity.ref);
      if (
        JSON.stringify(quantity.scalarFrame.input.selection) !== JSON.stringify(shape.shape) ||
        quantity.scalarFrame.input.referencePhase !== shape.referencePhase ||
        quantity.scalarFrame.identity.output.object !== quantity.ref.object
      ) {
        throw Error('Scalar frame loan does not match its layer quantity');
      }
    }
  }
  const geometryKey = JSON.stringify([
    numericRoot.sampleOffset,
    numericRoot.lattice,
    numericRoot.kind,
    // The lattice transform (words 36-43); the scale words after it are colours, not geometry.
    Array.from(f.subarray(36, 44)),
    numericRef.object,
    toSelectionShape(numericRef),
    request.contourAt === undefined ? 'policy' : 'fixed',
    f[52],
    f[26],
    request.scalarFrame?.revision ?? 0,
  ]);
  const sampleConfig = (ref: FieldRef, at: FieldViewRoot) => {
    const { shape, referencePhase } = toSelectionShape(ref);
    return prepareFieldGpuSampling({
      root: at,
      selection: shape,
      ...(referencePhase === undefined ? {} : { referencePhase }),
    });
  };
  // A lattice layer on its own quantity reads the view's parameters with that quantity's range and threshold, and
  // its own lattice sampling; its classes are keyed like the contour geometry.
  const lattice = Object.fromEntries(
    Object.entries(latticeQuantities).map(([kind, quantity]) => {
      const own = parameters.slice(0),
        words = new Float32Array(own);
      words.set([float(quantity.colorBounds.min), float(quantity.colorBounds.max), 0, 1], 16);
      words[20] = float(quantity.threshold);
      words[52] = words[20];
      if (kind === 'xray' && xray) {
        words[26] = ambiguityRules.indexOf(xray.ambiguity);
      }
      const { i0, j0, h, nx } = quantity.root.lattice;
      words[9] = nx;
      words.set([h, 0, i0 * h, 0, 0, h, j0 * h, 0].map(float), 36);
      const key = JSON.stringify([
        quantity.root.sampleOffset,
        quantity.root.lattice,
        quantity.root.kind,
        Array.from(words.subarray(36, 44)),
        quantity.ref.object,
        toSelectionShape(quantity.ref),
        words[20],
        words[26],
        quantity.scalarFrame?.revision ?? 0,
      ]);
      return [
        kind,
        {
          parameters: own,
          sampling: sampleConfig(quantity.ref, quantity.root),
          root: quantity.root,
          key,
          ...(quantity.scalarFrame ? { scalarFrame: quantity.scalarFrame } : {}),
        },
      ];
    }),
  ) as Partial<Record<FieldViewLatticeLayer, FieldViewLatticeContext>>;
  return {
    parameters,
    palettes: [fieldScale.palette.id, lineScale.palette.id] satisfies ViewPalettes,
    budget,
    geometryKey,
    transform,
    output,
    numericOutput,
    sampling: sampleConfig(displayRef, root),
    numericSampling: sampleConfig(numericRef, numericRoot),
    fieldSampling: field ? sampleConfig(field.ref, field.root) : sampleConfig(numericRef, numericRoot),
    // Field contours are drawn by art itself, across the whole window.
    contour:
      (look.overlays.contour && marchingSquares && !request.wetShoreline) ||
      (shareXray && policy !== undefined),
    rings: policy ? offsetRingLook(look) : undefined,
    exactShapeRings:
      exactRingShape(request.analyticDisplay.preparation, marchingSquares, request.lines?.display) !==
      undefined,
    mode,
    look,
    flow,
    gradient,
    analytic,
    lattice,
    fieldBytesRequired:
      Math.max(
        ...[root, numericRoot, field?.root ?? root, ...Object.values(lattice).map((each) => each.root)].map(
          (span) => span.sampleOffset + span.lattice.nx * span.lattice.ny,
        ),
      ) * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
  };
}

const fieldViewPassesWgsl = `
const VIEW_NATIVE_VALID = ${FIELD_GPU_SAMPLE_ABI.nativeValid}u;
const VIEW_VECTOR_KIND = ${FIELD_GPU_SAMPLE_ABI.vectorKind}u;
const V_LOG_DECADES = ${paletteLogDecades.toFixed(1)};
${marchingSquaresWgsl}\n${viewWgsl}\n${flowWgsl}`;
export const fieldWebGpuViewWgsl = `${fieldGpuSamplingWgsl}\n${fieldViewPassesWgsl}`;

/**
 * The quantities art reads besides the subject's own evaluation (docs/layered-view.md, Renderer): the lines', absent
 * where it is the subject's root, and the Field's colour, absent where it is the lines' quantity. `kind` is the root's
 * native kind; a Field on the lines' root under another projection reuses that evaluation.
 */
export type ArtSlots = Readonly<{
  lines?: Readonly<{ display: FieldDisplayWgslPreparation; kind: number }>;
  field?: Readonly<{ display: FieldDisplayWgslPreparation; kind: number; ref: FieldRef }>;
}>;

const exactRingShape = (
  subject: FieldDisplayWgslPreparation,
  marchingSquares: boolean,
  lines?: FieldDisplayWgslPreparation,
) => (marchingSquares ? undefined : (lines ?? subject).exactRingShape);

function artOffsetRingsWgsl(source: FieldDisplayWgslPreparation['exactRingShape']): string {
  const signature =
    'fn art_offset_rings(world:vec2f, devicePerWorld:f32, devicePerCss:f32, color:vec3f, under:vec4f)->vec4f';
  if (!source) {
    return `${signature} { return offset_rings(world,devicePerWorld,devicePerCss,color,under); }`;
  }
  const { shape, base } = source;
  const distance =
    shape === 'circle'
      ? `if(level>=1.0) { return under; }
  let distance=abs(sf_circle(p.components)-level);`
      : shape === 'capsule'
        ? `let half=vec2f(fp_f(${base + 2}u),1.0);
  if(level>=min(half.x,half.y)) { return under; }
  let distance=abs(sf_capsule(p.components,half)-level);`
        : `let half=vec2f(fp_f(${base + 2}u),1.0);
  if(level>=min(half.x,half.y)) { return under; }
  var distance=abs(sf_box(p.components,half)-level);
  // An inward level has sharp corners at the inset half-extents.
  if(level>0.0) { distance=abs(sf_box(p.components,half-vec2f(level))); }`;
  return `${signature} {
  if(ringArt.look.count==0u) { return under; }
  let p=fp_affine(world,${base + 4}u);
  if(p.valid==0u) { return under; }
  let size=fp_f(${base + 3}u);
  let level=(view.lineScale.x-fp_f(${base + 1}u))/size;
  ${distance}
  return offset_ring_shade(distance*size,devicePerWorld,devicePerCss,color,under);
}`;
}

/**
 * `art_value` (the lines' quantity) and `art_center` (that value, the subject's colour and the Field's value) for a
 * subject drawn by `center`: its scalar value, its projected samples (a Flow's direction, a complex phase × density)
 * or its display result (source colors, wave phase). Slots on the subject's root alias its one evaluation, so a
 * one-quantity Look compiles to what it did before the slots.
 */
function artSlotsWgsl(
  subject: FieldDisplayWgslPreparation,
  center: 'scalar' | 'projected' | 'display',
  slots: ArtSlots,
  marchingSquares: boolean,
): string {
  const scalarKind = FIELD_GPU_SAMPLE_ABI.scalarKind;
  const lines = slots.lines && slots.lines.display.rootIndex !== subject.rootIndex ? slots.lines : undefined;
  const linesRoot = lines?.display.rootIndex ?? subject.rootIndex,
    linesScalar = lines ? lines.kind === scalarKind : center !== 'projected';
  const field = slots.field;
  const fieldRoot = field?.display.rootIndex ?? linesRoot;
  const fieldOwn = field && fieldRoot !== linesRoot && fieldRoot !== subject.rootIndex ? field : undefined;
  const fn = (root: number) => (root === subject.rootIndex ? 'fp_art' : `fp_art_r${root}`);
  const own = [lines, fieldOwn].flatMap((slot) => (slot ? [slot.display.ownArt] : []));
  const value = (name: string, scalar: boolean, config: string, at = 'world') =>
    scalar
      ? `{ let v=${name}(${at}); return ArtValue(v.components,v.valid!=0u,v.margin); }`
      : `{ let v=${name}(${at}); let p=fg_project(art_slot_sample(v,${config}),${config}); return ArtValue(p.components,v_valid(p),v.margin); }`;
  // The lines' value at the centre, reusing the subject's evaluation where they read its root.
  const linesAt =
    lines === undefined
      ? center === 'projected'
        ? 'let numeric=fg_project(raw,viewNumeric); let lineValue=ArtValue(numeric.components,v_valid(numeric),v.margin);'
        : center === 'display'
          ? 'let lineValue=ArtValue(v.components,v.valid!=0u,v.margin);'
          : 'let lineValue=art_value_at(world);'
      : 'let lineValue=art_value_at(world);';
  // The Field's value: the lines' where it is their quantity, a projection of an evaluation it shares, or its own.
  // A native scalar root can expose a typed scalar projection (such as a sibling
  // amplitude's phase). Project the slot's authored ref, not its root's kind.
  const fieldScalar = field ? field.kind === scalarKind && typeOf(field.ref) === 'scalar' : linesScalar;
  const fieldName = fn(fieldRoot);
  const fieldAt = !field
    ? 'var mean=lineValue.components.x; let fill=mean; var meanValid=lineValue.valid;'
    : fieldRoot === linesRoot && lines
      ? `let fv=fg_project(art_slot_sample(lv,viewNumeric),viewField); var mean=fv.components.x; let fill=mean; var meanValid=v_valid(fv);`
      : fieldRoot === subject.rootIndex && center === 'projected'
        ? 'let fv=fg_project(raw,viewField); var mean=fv.components.x; let fill=mean; var meanValid=v_valid(fv);'
        : fieldRoot === subject.rootIndex && center === 'display'
          ? 'var mean=v.components.x; let fill=mean; var meanValid=v.valid!=0u;'
          : fieldScalar
            ? `let fv=${fieldName}(world); var mean=fv.components.x; let fill=mean; var meanValid=fv.valid!=0u;`
            : `let fv=fg_project(art_slot_sample(${fieldName}(world),viewField),viewField); var mean=fv.components.x; let fill=mean; var meanValid=v_valid(fv);`;
  // Fade unresolved filters a scalar root's mean, as before slots; a projected one keeps its value.
  const filters = fieldScalar
    ? fieldName === 'fp_art'
      ? 'if(fp_artFilters && art_filters()) { mean=fp_art_filtered(world).components.x; }'
      : `if(${fieldName}_filters && art_filters()) { mean=${fieldName}_filtered(world).components.x; }`
    : '';
  const subjectAt =
    center === 'display'
      ? 'let evaluated=fp_display(world); let v=evaluated.value; let color=v_source_colors_of(evaluated,world);'
      : center === 'projected'
        ? `let v=fp_art(world); let raw=art_slot_sample(v,viewSampling); let value=fg_project(raw,viewSampling);
 var color=view.background;
 if(v_valid(raw)) {
  if(view.controls.x==3u && any(raw.components!=vec2<f32>(0.0)) && v_valid(value)) {
   let weight=fg_project(raw,viewField);
   if(v_valid(weight)) {
    let strength=clamp((weight.components.x-view.density.x)/(view.density.y-view.density.x),0.0,1.0);
    color=mix(color,v_cyclic(value.components.x),strength);
   }
  }
  if(view.controls.x==4u && viewSampling.projection==0u) { color=art_direction(color,raw.components); }
 }`
        : 'let color=view.background;';
  // Lines and Field that both read elsewhere leave the Flow or complex value to its own colours: skip it for the rest.
  const coloursOnly = center === 'projected' && lines !== undefined && fieldRoot !== subject.rootIndex;
  const linesFn = lines ? fn(linesRoot) : 'fp_art';
  return `${own.join('\n')}
${artOffsetRingsWgsl(exactRingShape(subject, marchingSquares, slots.lines?.display))}
const ART_SHARED=${!field};
fn art_slot_sample(v:FpValue,config:FieldGpuSamplingConfig)->FieldProgramSample {
 return FieldProgramSample(v.components,select(0u,VIEW_NATIVE_VALID,v.valid!=0u),config.nativeKind);
}
fn art_value_at(world:vec2<f32>)->ArtValue ${value(linesFn, linesScalar, 'viewNumeric')}
fn art_value(pixel:vec2<f32>)->ArtValue { return art_value_at(v_world(pixel)); }
${coloursOnly ? `fn art_subject_color(world:vec2<f32>)->vec4<f32> {\n ${subjectAt}\n return color;\n}` : ''}
fn art_center(pixel:vec2<f32>)->ArtCenter {
 let world=v_world(pixel);
 ${
   coloursOnly
     ? `var color=view.background;
 if(view.controls.x==3u || view.controls.x==4u) { color=art_subject_color(world); }`
     : subjectAt
 }
 ${field && fieldRoot === linesRoot && lines ? `let lv=${linesFn}(world);` : ''}
 ${linesAt}
 ${fieldAt}
 ${filters}
 return ArtCenter(lineValue,color,art_spin_mean(world,mean),fill,meanValid);
}`;
}
// The display library's buffers, at the bindings every art pipeline's layout declares.
const displayBindingsWgsl = /* wgsl */ `
@group(0) @binding(5) var<storage,read> fieldParams:FpWords;
@group(0) @binding(6) var<storage,read> fieldInputs:FpWords;
@group(0) @binding(8) var<storage,read> gridOutputs:FpWords;
@group(0) @binding(9) var<uniform> viewField:FieldGpuSamplingConfig;`;
const borrowed = (payload: FieldAnalyticDisplay) => ({
  parameters: payload.parameters,
  inputs: payload.inputs,
  gridOutputs: payload.gridOutputs,
});
/** The analytic art pipeline's entry points. The code stays whole (the particle step shares it); only its shader module is pruned. */
const artEntries = ['field_art_fragment', 'field_view_fullscreen'];
const reliefEntries = ['field_relief_fragment', 'field_view_fullscreen'];
const noSeaWgsl =
  'fn art_sea(world:vec2<f32>)->vec3<f32> { return v_decode(view.background.rgb); }\n' +
  // A wall has no value and lies level.
  'fn art_height(pixel:vec2<f32>)->f32 { let c=art_center(pixel); return select(0.0,c.mean,c.meanValid && c.value.margin<=0.0); }';
/**
 * The art library with the marching-squares branch baked in or out. Only the Marching squares contour mode takes it, so
 * every other program skips compiling it (fx-ysegc: 40-100 ms per edit); the variant is part of the code the pipeline
 * cache keys on.
 */
const plainWaterWgsl =
  'fn art_water(under:vec3f,world:vec2f,cover:f32,slope:vec2f)->vec3f { return mix(under,vec3f(0.02,0.2,0.33),art_amount(cover)); }';
function artModuleWgsl(
  marchingSquares: boolean,
  solidWalls: boolean,
  waterGridBase?: number,
  isingGridBase?: number,
  quakeGridBase?: number,
  splashGridBase?: number,
  liquids?: FieldDisplayWgslPreparation['liquids'],
): string {
  const material =
    quakeGridBase !== undefined
      ? `const ART_QUAKE_GRID=${quakeGridBase}u;\n${fringesWgsl}\n${quakeGroundWgsl}\n${countrysideWgsl}\n${segmentDistanceWgsl}\n${quakeArtWgsl}\n${noSeaWgsl}`
      : waterGridBase === undefined
        ? `fn art_ground_material(world:vec2<f32>,under:vec4<f32>)->vec4<f32> { return under; }\n${noSeaWgsl}`
        : `const ART_BEACH_BIT=${beachMaterialBit}u;\nconst ART_TANK_BIT=${turntableBit}u;\nconst ART_WATER_GRID=${waterGridBase}u;\n${seaArtWgsl}\n@group(0) @binding(10) var seaNoise:texture_2d<f32>;\n@group(0) @binding(11) var seaRepeat:sampler;\n@group(0) @binding(12) var seaSwell:texture_2d<f32>;\n@group(0) @binding(13) var seaFloor:texture_2d<f32>;\n@group(0) @binding(14) var seaRest:texture_2d<f32>;`;
  const spin =
    isingGridBase === undefined
      ? 'fn art_spin_mean(world:vec2f,mean:f32)->f32 { return mean; } fn art_spin_material(world:vec2f,under:vec4f)->vec4f { return under; }'
      : `const ART_ISING_BIT=${isingMaterialBit}u;\nconst ART_ISING_GRID=${isingGridBase}u;\n${isingArtWgsl}`;
  // Whether the material paints every pixel itself, so what lies under it need not be shaded.
  const covers = `fn art_ground_covers()->bool { return ${quakeGridBase === undefined ? 'false' : 'view.quake[0].x>0.0 && view.quake[0].w>0.5'}; }`;
  const water = liquids
    ? `const ART_LIQUIDS_GRID=${liquids.base}u;\nconst ART_LAMP=${liquids.kind === 'lamp'};\n${liquidsArtWgsl}`
    : `const ART_SPLASH_GRID=${splashGridBase ?? 0xffffffff}u;\n${splashGridBase === undefined ? plainWaterWgsl : waterArtWgsl}`;
  return `const ART_MARCHING_SQUARES = ${marchingSquares};\nconst ART_SOLID_WALLS = ${solidWalls};\n${covers}\n${artWgsl}\n${material}\n${spin}\n${water}`;
}
function directArtCode(
  display: FieldDisplayWgslPreparation,
  rootKind: number,
  marchingSquares: boolean,
  slots: ArtSlots,
): string {
  const solidWalls = !(slots.lines?.display ?? display).masksDryLand;
  return `${display.code}\n${fieldProgramSampleWgsl}\n${querySamplingWgsl}\n${fieldViewPassesWgsl}\n${artModuleWgsl(marchingSquares, solidWalls, display.waterGridBase, display.isingGridBase, display.quakeGridBase, display.splashGridBase, display.liquids)}\n${offsetRingsArtWgsl}
${display.artCode}
${displayBindingsWgsl}
${artSlotsWgsl(display, rootKind === FIELD_GPU_SAMPLE_ABI.scalarKind ? 'scalar' : 'projected', slots, marchingSquares)}`;
}
/** The slots a request's lines and Field read (`ArtSlots`). */
function requestSlots(request: FieldViewRequest): ArtSlots {
  return {
    ...(request.lines ? { lines: { display: request.lines.display, kind: request.lines.root.kind } } : {}),
    ...(request.field
      ? { field: { display: request.field.display, kind: request.field.root.kind, ref: request.field.ref } }
      : {}),
  };
}
function prepareDirectArt(root: FieldViewRoot, request: FieldViewRequest, payload: FieldAnalyticDisplay) {
  assertBorrowedDisplay(root, request, payload, 'Direct art');
  return {
    code: directArtCode(
      payload.preparation,
      root.kind,
      request.contourMode === 'marching-squares',
      requestSlots(request),
    ),
    colors: new Float32Array(4),
    ...borrowed(payload),
  };
}

/** What ribbons move along: a flow's own velocity, or else up the slope. */
export const particleField = (ref: FieldRef): ParticleField =>
  kindOf(ref) === 'vector' ? 'velocity' : 'gradient';
export type FollowedField = Readonly<{ code: string; field: ParticleField }>;

/**
 * The display shader a view draws with, from the same builders `render` uses and without its buffer checks, so a
 * program that is not drawing yet can compile ahead. Throws where `render` would refuse the display.
 */
export function analyticDisplayCode(
  shading: PassLook['shading'],
  rootKind: number,
  display: FieldDisplayWgslPreparation,
  marchingSquares: boolean,
  slots: ArtSlots = {},
): string {
  if (shading === 'mix') {
    const diagnostic = display.scalarDiagnostics;
    if (!diagnostic?.eligible) {
      throw Error('Source colors require an eligible native scalar influence root');
    }
    return sourceColorsCode(display, diagnostic.members, marchingSquares, slots);
  }
  if (shading === 'phase') {
    const diagnostics = display.wavePhaseDiagnostics;
    if (!diagnostics?.eligible || diagnostics.members.length === 0) {
      throw Error('Wave phase shading needs an enabled wave source in this scalar field');
    }
    return wavePhaseCode(display, diagnostics, marchingSquares, slots);
  }
  return directArtCode(display, rootKind, marchingSquares, slots);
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
  slots: ArtSlots,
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
      `var contribution${index}=${fieldSelectionWgslValue(member.selection, '0.0', `evaluated.leaves[${member.leafIndex}u].value`)};`,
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
  const code = `${display.code}\n${fieldProgramSampleWgsl}\n${querySamplingWgsl}\n${fieldViewPassesWgsl}\n${artModuleWgsl(marchingSquares, false)}\n${offsetRingsArtWgsl}\n${display.artCode}\n${sourceColorsWgsl}
${displayBindingsWgsl}
@group(0) @binding(7) var<storage,read> viewSourceColors:array<vec4<f32>>;
${artSlotsWgsl(display, 'display', slots, marchingSquares)}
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
  if (kindOf(request.output) !== 'scalar' || root.kind !== FIELD_GPU_SAMPLE_ABI.scalarKind) {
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
  const code = sourceColorsCode(
    display,
    diagnostic.members,
    request.contourMode === 'marching-squares',
    requestSlots(request),
  );
  return { code, colors, ...borrowed(payload) };
}

function wavePhaseCode(
  display: FieldDisplayWgslPreparation,
  diagnostics: FieldDisplayWavePhaseDiagnostics,
  marchingSquares: boolean,
  slots: ArtSlots,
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
  const code = `${display.code}\n${fieldProgramSampleWgsl}\n${querySamplingWgsl}\n${fieldViewPassesWgsl}\n${artModuleWgsl(marchingSquares, false)}\n${offsetRingsArtWgsl}\n${display.artCode}
${displayBindingsWgsl}
${artSlotsWgsl(display, 'display', slots, marchingSquares)}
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
  const code = wavePhaseCode(
    display,
    diagnostics,
    request.contourMode === 'marching-squares',
    requestSlots(request),
  );
  return { code, colors: new Float32Array(4), ...borrowed(payload) };
}

export type FieldViewStats = Readonly<{
  renderCount: number;
  paletteUploads: number;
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
// A source is where a scale's range comes from: 0 the fitted range, 1 the effective (threshold) bounds, 2 its fixed
// bounds (left as packed), 3 another quantity's frame (this one leaves that scale alone).
struct PatchConfig { lineSource: u32, densityFit: u32, fieldSource: u32, fixedContour: u32, }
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
fn patch_range(word: u32, source: u32, fitted: vec2<f32>) {
  if (source == 1u) {
    view[word] = bitcast<u32>(effective.minimum);
    view[word + 1u] = bitcast<u32>(effective.maximum);
  } else if (source == 0u) {
    view[word] = bitcast<u32>(fitted.x);
    view[word + 1u] = bitcast<u32>(fitted.y);
  }
}
@compute @workgroup_size(1)
fn field_scalar_frame_patch() {
  let fitted = fitted_range();
  // The lines' range and threshold (colors, threshold.x), then the Field's (fieldColors, fieldScale.x).
  patch_range(16u, config.lineSource, fitted);
  patch_range(44u, config.fieldSource, fitted);
  // Phase x density brightness; the typed bounds stay only when the fitted range has no width or goes below 0.
  if (config.densityFit == 1u && fitted.y > fitted.x && fitted.x >= 0.0) {
    view[24] = bitcast<u32>(fitted.x);
    view[25] = bitcast<u32>(fitted.y);
  }
  if (config.lineSource != 3u) {
    view[20] = bitcast<u32>(effective.level);
    if(config.fixedContour == 0u) { view[52] = view[20]; }
  }
  if (config.fieldSource != 3u) { view[48] = bitcast<u32>(effective.level); }
}
`;

export type FieldWebGpuView = Readonly<{
  /**
   * Draws straight to the target, acquired just before submission: canvas textures expire across async work.
   * The target can be withheld if this picture is no longer wanted. `afterSubmit` runs synchronously after
   * the submit: a WebGPU canvas reads back blank once presented in Chromium.
   */
  render(
    root: FieldViewRoot,
    request: FieldViewRequest,
    acquireTarget: () => GPUTexture | undefined,
    afterSubmit?: () => void,
  ): Promise<void>;
  readonly stats: FieldViewStats;
  /**
   * Whether a render of a display with this code starts without waiting on a compile; `particles` names the field
   * the Look's ribbons follow and the code that reads it, whose pipelines the render needs too, and `lines` says
   * that it draws lines, which a scene that paints the view itself draws with another pipeline.
   */
  ready(code: string, particles?: FollowedField, lines?: boolean): boolean;
  /** Compiles a display's pipelines while the drawn one keeps rendering; rejects if the driver refuses one. */
  compile(code: string, particles?: FollowedField, lines?: boolean): Promise<void>;
  /** The heights under the last tilted frame. */
  reliefMap(): ReliefMap | undefined;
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
    paletteUploads: number;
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
    paletteUploads: 0,
    fieldMaterializeCount: 0,
    nativeCpuSamples: 0,
  };
  type Geometry = { root: FieldViewRoot; key: string; segments: GPUBuffer; indirect: GPUBuffer };
  const geometries = new Map<'ordinary' | 'xray', Geometry>();
  const retireGeometry = (kind: 'ordinary' | 'xray') => {
    const geometry = geometries.get(kind);
    if (geometry) {
      dropBuffer(geometry.segments);
      dropBuffer(geometry.indirect);
      geometries.delete(kind);
    }
  };
  // Class word of every node (critical point and phase singularity), rebuilt with the contour rules and kept only
  // while either key is on.
  let classes: { root: FieldViewRoot; key: string; buffer: GPUBuffer } | undefined;
  // The geometry the rings last flooded from: a new contour pass replaces the object.
  let flooded: Geometry | undefined;
  // Each lattice layer's own view parameters and sampling, made when it first reads another quantity.
  const latticeBuffers = new Map<FieldViewLatticeLayer, Readonly<{ view: GPUBuffer; numeric: GPUBuffer }>>();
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
    lightArt?.dispose();
    rayArt?.dispose();
    atoms?.dispose();
    vesselArt?.dispose();
    pistonArt?.dispose();
    cityArt?.dispose();
    bridgeArt?.dispose();
    glassArt?.dispose();
    wineArt?.dispose();
    dropArt?.dispose();
    plasticArt?.dispose();
    faultArt?.dispose();
    steamArt?.dispose();
    machineRoomArt?.dispose();
    motorArt?.dispose();
    stirlingArt?.dispose();
    tokamakArt?.dispose();
    solarWindArt?.dispose();
    buildingArt?.dispose();
    heatPumpArt?.dispose();
    towersArt?.dispose();
    tornadoArt?.dispose();
    treeArt?.dispose();
    stringsArt?.dispose();
    harbourArt?.dispose();
    reactorArt?.dispose();
    petrolArt?.dispose();
    windArt?.dispose();
    sandArt?.dispose();
    avalancheArt?.dispose();
    cloudChamberArt?.dispose();
    shipArt?.dispose();
    rainArt?.dispose();
    stormArt?.dispose();
    filingsArt?.dispose();
    airArt.forEach((art) => art.dispose());
    chainArt?.dispose();
    tiltArt?.dispose();
    cloudArt?.dispose();
    particles?.dispose();
    particles = undefined;
    rings?.dispose();
    flooded = classes = undefined;
    geometries.clear();
    latticeBuffers.clear();
    analyticVariants.clear();
    lineVariants.clear();
    reliefVariants.clear();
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
  let viewUniform: GPUBuffer,
    palette: GPUBuffer,
    sampling: GPUBuffer,
    numeric: GPUBuffer,
    fieldSampling: GPUBuffer;
  let scalarPatchUniform: GPUBuffer;
  let uploadedPalettes: ViewPalettes | undefined;
  let flowUniform: GPUBuffer, emptyStorage: GPUBuffer;
  let analyticColors: GPUBuffer | undefined;
  // Looks and scenes alternate between shader variants; one slot would recompile on every switch.
  let analyticLayout: GPUBindGroupLayout | undefined;
  /** By display code, newest last; an edit's pipeline compiles ahead of the first frame that draws it. */
  const analyticLayoutOf = () =>
    (analyticLayout ??= createBindGroupLayout(shared.device, {
      entries: [
        bind.readonlyStorage(0, 'vertex|fragment|compute', { minBindingSize: 16 }),
        bind.uniform(1, 'vertex|fragment|compute', { minBindingSize: viewUniformBytes }),
        bind.readonlyStorage(2, 'fragment', { minBindingSize: 12288 }),
        bind.uniform(3, 'vertex|fragment|compute', { minBindingSize: 64 }),
        bind.uniform(4, 'vertex|fragment|compute', { minBindingSize: 64 }),
        bind.readonlyStorage(5, 'vertex|fragment|compute', { minBindingSize: 4 }),
        bind.readonlyStorage(6, 'vertex|fragment|compute', { minBindingSize: 4 }),
        bind.readonlyStorage(7, 'fragment', { minBindingSize: 16 }),
        bind.readonlyStorage(8, 'vertex|fragment|compute', { minBindingSize: 4 }),
        bind.uniform(9, 'vertex|fragment|compute', { minBindingSize: 64 }),
        bind.texture(10, 'fragment', { sampleType: 'float' }),
        bind.sampler(11, 'fragment', { type: 'filtering' }),
        ...[12, 13, 14].map((binding) => bind.texture(binding, 'fragment', { sampleType: 'float' })),
      ],
    }));
  const artVariants = (linesOver?: GPUBlendState) =>
    createPipelineCache(async (code) => {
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
          targets: [{ format: composeSceneFormat, ...(linesOver && { blend: linesOver }) }],
          ...(linesOver && { constants: { ART_LINES_ONLY: 1 } }),
        },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
      });
      counters.compileCount++;
      return pipeline;
    }, programCacheLimit);
  const analyticVariants = artVariants();
  const reliefVariants = createPipelineCache(async (code) => {
    const shader = shared.device.createShader(pruneWgsl(code, reliefEntries)).gpu;
    const pipeline = await gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({
        bindGroupLayouts: [analyticLayoutOf(), rings!.layout, segmentsLayout, flowLayout],
      }),
      vertex: { module: shader, entryPoint: 'field_view_fullscreen' },
      fragment: {
        module: shader,
        entryPoint: 'field_relief_fragment',
        targets: [{ format: reliefFormat }],
        constants: { RELIEF_COLUMNS: reliefColumns },
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });
    counters.compileCount++;
    return pipeline;
  }, programCacheLimit);
  /** Whether the last request's scene painted the view itself. */
  let painted = false;
  /** Whether the last request was tilted. */
  let tilted = false;
  // Only the lines, over a picture that covers the view. Their alpha is coverage, so none of it stays as glow.
  const lineVariants = artVariants({
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
    alpha: { srcFactor: 'zero', dstFactor: 'one' },
  });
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
  // Built by the first frame that draws each kind.
  const airArt = new Map<AirKind, FieldAir>();
  // Built by the first frame that draws a bowl.
  let cityArt: Awaited<ReturnType<typeof createFieldCity>> | undefined;
  let bridgeArt: Awaited<ReturnType<typeof createFieldBridge>> | undefined;
  let buildingArt: Awaited<ReturnType<typeof createFieldBuilding>> | undefined;
  let dropArt: Awaited<ReturnType<typeof createFieldDrop>> | undefined;
  let glassArt: Awaited<ReturnType<typeof createFieldGlass>> | undefined;
  let wineArt: Awaited<ReturnType<typeof createFieldWine>> | undefined;
  let faultArt: Awaited<ReturnType<typeof createFieldFault>> | undefined;
  let steamArt: Awaited<ReturnType<typeof createFieldSteam>> | undefined;
  let machineRoomArt: Awaited<ReturnType<typeof createFieldMachineRoom>> | undefined;
  let solarWindArt: Awaited<ReturnType<typeof createFieldSolarWind>> | undefined;
  let plasticArt: Awaited<ReturnType<typeof createFieldPlastic>> | undefined;
  let tokamakArt: Awaited<ReturnType<typeof createFieldTokamak>> | undefined;
  let stirlingArt: Awaited<ReturnType<typeof createFieldStirling>> | undefined;
  let motorArt: Awaited<ReturnType<typeof createFieldMotor>> | undefined;
  let towersArt: Awaited<ReturnType<typeof createFieldTowers>> | undefined;
  let tornadoArt: Awaited<ReturnType<typeof createFieldTornado>> | undefined;
  let treeArt: Awaited<ReturnType<typeof createFieldTree>> | undefined;
  let stringsArt: Awaited<ReturnType<typeof createFieldStrings>> | undefined;
  let reactorArt: Awaited<ReturnType<typeof createFieldReactor>> | undefined;
  let petrolArt: FieldPetrolArt | undefined;
  let heatPumpArt: Awaited<ReturnType<typeof createFieldHeatPump>> | undefined;
  let rainArt: Awaited<ReturnType<typeof createFieldRain>> | undefined;
  let avalancheArt: Awaited<ReturnType<typeof createFieldAvalanche>> | undefined;
  let harbourArt: Awaited<ReturnType<typeof createFieldHarbour>> | undefined;
  let windArt: Awaited<ReturnType<typeof createFieldWind>> | undefined;
  let stormArt: Awaited<ReturnType<typeof createFieldStorm>> | undefined;
  let sandArt: Awaited<ReturnType<typeof createFieldSand>> | undefined;
  let cloudChamberArt: Awaited<ReturnType<typeof createFieldCloudChamber>> | undefined;
  let shipArt: Awaited<ReturnType<typeof createFieldShip>> | undefined;
  let vesselArt: Awaited<ReturnType<typeof createFieldVessel>> | undefined;
  let pistonArt: Awaited<ReturnType<typeof createFieldPiston>> | undefined;
  let filingsArt: Awaited<ReturnType<typeof createFieldFilings>> | undefined;
  let chainArt: Awaited<ReturnType<typeof createFieldChain>> | undefined;
  // Built by the first frame that draws atoms.
  let atoms: DrawFieldAtoms | undefined;
  // Built by the first frame that shows a Light grid's colours.
  let lightArt: FieldLight | undefined, rayArt: Awaited<ReturnType<typeof createFieldRays>> | undefined;
  let particles: FieldParticles | undefined;
  // Built by the first tilted frame.
  let tiltArt: Awaited<ReturnType<typeof createFieldTilt>> | undefined;
  // Built by the first frame of an electron cloud.
  let cloudArt: Awaited<ReturnType<typeof createFieldCloud>> | undefined;
  // Stands for the maps of real water where none is drawn.
  const blank = shared.device
    .createTexture({ kind: '2d', size: [1, 1], format: 'rgba8unorm', usage: ['texture_binding'] })
    .gpu.createView();
  // Built by the first frame that draws a water grid.
  let seaNoise: GPUTextureView | undefined,
    seaPicture: Awaited<ReturnType<typeof createSeaPicture>> | undefined;
  const seaRepeat = createSampler(shared.device, {
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
  });
  const newParticles = () =>
    createFieldParticles(shared, fieldWebGpuViewWgsl, [commonLayout, emptyLayout, segmentsLayout]);
  let rings: OffsetRings | undefined;
  let glyphRims: GPURenderPipeline, glyphs: GPURenderPipeline;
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
          bind.uniform(1, all, { minBindingSize: viewUniformBytes }),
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
          bind.storage(2, 'compute', { minBindingSize: viewUniformBytes }),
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
        entries: [bind.readonlyStorage(3, 'vertex|fragment', { minBindingSize: 4 })],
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
      const overlayLayout = gpu.createPipelineLayout({
          bindGroupLayouts: [commonLayout, classesReadLayout, segmentsLayout, flowLayout],
        }),
        overlayPipeline = (vertex: string, fragment: string) =>
          gpu.createRenderPipelineAsync({
            layout: overlayLayout,
            vertex: { module: shader, entryPoint: vertex },
            fragment: {
              module: shader,
              entryPoint: fragment,
              constants: { p3: output.colorSpace === 'display-p3' ? 1 : 0 },
              targets: [{ format, blend: flowBlend }],
            },
            primitive: { topology: 'triangle-list', cullMode: 'none' },
          });
      [latticeOverlay, glyphRims, glyphs] = await Promise.all([
        overlayPipeline('field_view_fullscreen', 'field_view_overlay_fragment'),
        overlayPipeline('field_view_glyph_vertex', 'field_view_glyph_rim_fragment'),
        overlayPipeline('field_view_glyph_vertex', 'field_view_glyph_fragment'),
      ]);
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
      viewUniform = buffer(viewUniformBytes, ['uniform', 'copy_dst', 'storage']);
      // A patch slot per frame a view may patch: the lines', the Field's and each lattice layer's.
      scalarPatchUniform = buffer(256 * (1 + fieldViewLatticeLayers.length) + 16, ['uniform', 'copy_dst']);
      sampling = buffer(64, ['uniform', 'copy_dst']);
      numeric = buffer(64, ['uniform', 'copy_dst']);
      fieldSampling = buffer(64, ['uniform', 'copy_dst']);
      palette = buffer(12288, ['storage', 'copy_dst']);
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
    ready: (code, followed, lines) =>
      analyticVariants.ready(code) &&
      (!lines || !painted || lineVariants.ready(code)) &&
      (!tilted || reliefVariants.ready(code)) &&
      (followed === undefined || !!particles?.ready(followed.code, followed.field)),
    async compile(code, followed, lines) {
      alive();
      await Promise.all([
        analyticVariants.get(code),
        lines && painted && lineVariants.get(code),
        tilted && reliefVariants.get(code),
        followed && (particles ??= newParticles()).compile(followed.code, analyticLayoutOf(), followed.field),
      ]);
    },
    reliefMap: () => tiltArt?.map,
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
      await shared.run(async () => {
        alive();
        if (
          (request.scalarFrame ||
            request.field?.scalarFrame ||
            Object.values(prepared.lattice).some(({ scalarFrame }) => scalarFrame)) &&
          !scalarPatch
        ) {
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
        painted = paintsView(request) || (!!request.quake?.[0] && request.quake[3] > 0.5);
        const linePipeline =
          painted && drawsLines(prepared.look) ? await lineVariants.get(analytic.code) : undefined;
        const analyticPipeline = await analyticVariants.get(analytic.code);
        const relief = request.camera.tilt && !request.computeOnly ? request.relief : undefined;
        tilted = relief !== undefined;
        const reliefPipeline = relief && (await reliefVariants.get(analytic.code));
        if (relief) {
          tiltArt ??= await createFieldTilt(shared);
          if (relief.exact) {
            await tiltArt.read();
          }
        }
        if (request.cloud) {
          cloudArt ??= await createFieldCloud(shared);
        }
        const { waterGridBase, params } = request.analyticDisplay.preparation,
          // Real water, and the coast under every other Look.
          sea = waterGridBase !== undefined && (prepared.mode === 11 || !!request.beachMaterial);
        if (sea) {
          seaNoise ??= await createSeaNoise(shared);
          seaPicture ??= await createSeaPicture(shared);
        }
        const seaMaps = sea ? seaPicture!.prepare(params.slice(waterGridBase)) : [blank, blank, blank];
        const causticsDrawn = prepared.look.caustics === true;
        if ((causticsDrawn || request.poolFloor) && !caustics) {
          caustics = await createFieldCaustics(shared, commonLayout, fieldWebGpuViewWgsl);
          counters.compileCount++;
        }
        if (request.lightRays && !rayArt) {
          rayArt = await createFieldRays(shared);
          counters.compileCount++;
        }
        if (request.lightPicture && !lightArt) {
          lightArt = await createFieldLight(shared, commonLayout, fieldWebGpuViewWgsl);
          counters.compileCount++;
        }
        if (request.poolFloor) {
          await caustics!.prepareFloor();
        }
        if (request.air && !airArt.has(request.air.kind)) {
          const { kind } = request.air;
          airArt.set(kind, await createFieldAir(shared, commonLayout, fieldWebGpuViewWgsl, kind));
          counters.compileCount++;
        }
        if (request.city && !cityArt) {
          cityArt = await createFieldCity(shared);
          counters.compileCount++;
        }
        if (request.bridge && !bridgeArt) {
          bridgeArt = await createFieldBridge(shared);
          counters.compileCount++;
        }
        if (request.drop && !dropArt) {
          dropArt = await createFieldDrop(shared);
          counters.compileCount++;
        }
        if (request.glass && !glassArt) {
          glassArt = await createFieldGlass(shared);
          counters.compileCount++;
        }
        if (request.wine && !wineArt) {
          wineArt = await createFieldWine(shared);
          counters.compileCount++;
        }
        if (request.plastic && !plasticArt) {
          plasticArt = await createFieldPlastic(shared);
          counters.compileCount++;
        }
        if (request.solarWind && !solarWindArt) {
          solarWindArt = await createFieldSolarWind(shared);
          counters.compileCount++;
        }
        if (request.steam && !steamArt) {
          steamArt = await createFieldSteam(shared);
          counters.compileCount++;
        }
        if (request.fault && !faultArt) {
          faultArt = await createFieldFault(shared);
          counters.compileCount++;
        }
        if (request.motor && !motorArt) {
          motorArt = await createFieldMotor(shared);
          counters.compileCount++;
        }
        if (request.tokamak && !tokamakArt) {
          tokamakArt = await createFieldTokamak(shared);
          counters.compileCount++;
        }
        if (request.stirling && !stirlingArt) {
          stirlingArt = await createFieldStirling(shared);
          counters.compileCount++;
        }
        if (request.machineRoom && !machineRoomArt) {
          machineRoomArt = await createFieldMachineRoom(shared);
          counters.compileCount++;
        }
        if (request.building && buildingArt?.place !== request.building.place) {
          const old = buildingArt;
          buildingArt = await createFieldBuilding(shared, request.building.place);
          shared.deferCleanup(() => old?.dispose());
          counters.compileCount++;
        }
        if (request.towers && !towersArt) {
          towersArt = await createFieldTowers(shared);
          counters.compileCount++;
        }
        if (request.tornado && !tornadoArt) {
          tornadoArt = await createFieldTornado(shared);
          counters.compileCount++;
        }
        if (request.tree && !treeArt) {
          treeArt = await createFieldTree(shared);
          counters.compileCount++;
        }
        if (request.strings && !stringsArt) {
          stringsArt = await createFieldStrings(shared);
          counters.compileCount++;
        }
        if (request.reactor && !reactorArt) {
          reactorArt = await createFieldReactor(shared);
          counters.compileCount++;
        }
        const engine =
          request.petrol &&
          (request.petrol.rotary
            ? 'wankel'
            : request.petrol.bulb
              ? 'bulb'
              : request.petrol.diesel
                ? 'diesel'
                : request.petrol.carburettor
                  ? 'carburettor'
                  : request.petrol.direct
                    ? 'direct'
                    : 'petrol');
        const bench = request.petrol?.machine,
          boost = request.petrol?.boost?.kind ?? 'none',
          built = request.petrol?.boost?.built ?? turboStart;
        if (
          engine &&
          (petrolArt?.kind !== engine ||
            petrolArt.machine !== bench ||
            petrolArt.boost !== boost ||
            petrolArt.camshaft !== request.petrol!.camshaft ||
            petrolArt.exhaust !== exhaustSeen(request.petrol!.exhaustPipes, boost) ||
            petrolArt.built !== turboSeen(built))
        ) {
          const { exhaustPipes, camshaft } = request.petrol!,
            next = await createFieldPetrol(shared, bench!, engine, boost, exhaustPipes, camshaft, built);
          petrolArt?.dispose();
          petrolArt = next;
          counters.compileCount++;
        }
        if (request.heatPump && !heatPumpArt) {
          heatPumpArt = await createFieldHeatPump(shared);
          counters.compileCount++;
        }
        if (request.rain && !request.rain.storm && !rainArt) {
          rainArt = await createFieldRain(shared);
          counters.compileCount++;
        }
        if (request.avalanche && !avalancheArt) {
          avalancheArt = await createFieldAvalanche(shared);
          counters.compileCount++;
        }
        if (request.harbour && !harbourArt) {
          harbourArt = await createFieldHarbour(shared);
          counters.compileCount++;
        }
        if (request.wind && !windArt) {
          windArt = await createFieldWind(shared);
          counters.compileCount++;
        }
        if (request.rain?.storm && !stormArt) {
          stormArt = await createFieldStorm(shared);
          counters.compileCount++;
        }
        if (request.sand && !sandArt) {
          sandArt = await createFieldSand(shared);
          counters.compileCount++;
        }
        if (request.cloudChamber && !cloudChamberArt) {
          cloudChamberArt = await createFieldCloudChamber(shared);
          counters.compileCount++;
        }
        if (request.ship && !shipArt) {
          shipArt = await createFieldShip(shared);
          counters.compileCount++;
        }
        if (request.vessel && !vesselArt) {
          vesselArt = await createFieldVessel(shared);
          counters.compileCount++;
        }
        if (request.piston && !pistonArt) {
          pistonArt = await createFieldPiston(shared);
          counters.compileCount++;
        }
        if (request.filings && !filingsArt) {
          filingsArt = await createFieldFilings(shared);
          counters.compileCount++;
        }
        if (request.chain && !chainArt) {
          chainArt = await createFieldChain(shared);
          counters.compileCount++;
        }
        if (request.atoms && !atoms) {
          atoms = await createFieldAtoms(shared, commonLayout, fieldWebGpuViewWgsl);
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
        const particlesDrawn = prepared.look.particles === true,
          followed = request.ribbons?.ref ?? request.output;
        if (particlesDrawn) {
          particles ??= newParticles();
          await particles.prepare(
            request.ribbons
              ? analyticDisplayCode('heatmap', request.ribbons.root.kind, request.ribbons.display, false)
              : analytic.code,
            analyticLayoutOf(),
            particleField(followed),
          );
        }
        const criticalNeeded =
          prepared.look.overlays.criticalPoints === true ||
          prepared.look.overlays.phaseSingularities === true;
        const classRoot = prepared.lattice.analysis?.root ?? root,
          classKey = prepared.lattice.analysis?.key ?? prepared.geometryKey;
        const classifyNodes =
          !request.computeOnly &&
          criticalNeeded &&
          (!classes || classes.root !== classRoot || classes.key !== classKey);
        if (classifyNodes && !classify) {
          classify = await gpu.createComputePipelineAsync({
            layout: gpu.createPipelineLayout({ bindGroupLayouts: [commonLayout, classesWriteLayout] }),
            compute: {
              module: shared.device.createShader(fieldWebGpuViewWgsl).gpu,
              entryPoint: 'field_view_classify',
            },
          });
          counters.compileCount++;
        }
        // A normal draw must prove it still has a target before mutating caches or ribbon state. Covered work
        // deliberately leaves the browser's presentation target untouched.
        const renderTarget = request.computeOnly ? undefined : acquireTarget();
        if (!request.computeOnly && !renderTarget) {
          return;
        }
        if (
          renderTarget &&
          (renderTarget.width !== width ||
            renderTarget.height !== height ||
            renderTarget.format !== format ||
            (renderTarget.usage & 0x10) === 0)
        ) {
          throw Error('Render target must match raster/format and permit render attachment usage');
        }
        gpu.queue.writeBuffer(viewUniform, 0, prepared.parameters);
        const [fieldPaletteId, linePaletteId] = prepared.palettes;
        if (fieldPaletteId !== uploadedPalettes?.[0] || linePaletteId !== uploadedPalettes[1]) {
          gpu.queue.writeBuffer(palette, 0, packViewPalettes(prepared.palettes));
          uploadedPalettes = prepared.palettes;
          counters.paletteUploads++;
        }
        gpu.queue.writeBuffer(sampling, 0, prepared.sampling.uniformWords);
        gpu.queue.writeBuffer(numeric, 0, prepared.numericSampling.uniformWords);
        gpu.queue.writeBuffer(fieldSampling, 0, prepared.fieldSampling.uniformWords);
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
        // A field that spans less than one unit has its slopes measured against that span, or its arrows never show.
        const { min, max } = request.lattice?.arrows?.colorBounds ?? request.colorBounds;
        flowF[14] = max > min ? Math.max(1, 1 / (max - min)) : 1;
        // Pale arrows would be lost on a magnet table's paper.
        const onPaper = request.filings && !request.filings.track;
        flowF.set(
          flow?.arrowColor ??
            (!gradient ? [0, 0, 0, 0] : onPaper ? [0.75, 0.1, 0.02, 0.95] : [245 / 255, 248 / 255, 1, 0.7]),
          8,
        );
        flowF.set((flow ?? gradient)?.grid.stride ?? [1, 1], 12);
        // Longer than a slope's, so that they show across the whole table: which way they point is what matters.
        flowF[15] = request.magneticArrows ? 6 : 0;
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
        // The bind group a lattice layer draws with: the view's, or its own quantity's.
        const latticeCommon = Object.fromEntries(
          Object.entries(prepared.lattice).map(([kind, context]) => {
            let own = latticeBuffers.get(kind as FieldViewLatticeLayer);
            if (!own) {
              own = {
                view: buffer(viewUniformBytes, ['uniform', 'copy_dst', 'storage']),
                numeric: buffer(64, ['uniform', 'copy_dst']),
              };
              latticeBuffers.set(kind as FieldViewLatticeLayer, own);
            }
            gpu.queue.writeBuffer(own.view, 0, context.parameters);
            gpu.queue.writeBuffer(own.numeric, 0, context.sampling.uniformWords);
            return [
              kind,
              {
                view: own.view,
                group: gpu.createBindGroup({
                  layout: commonLayout,
                  entries: [
                    { binding: 0, resource: { buffer: root.buffer } },
                    { binding: 1, resource: { buffer: own.view } },
                    { binding: 2, resource: { buffer: palette } },
                    { binding: 3, resource: { buffer: sampling } },
                    { binding: 4, resource: { buffer: own.numeric } },
                  ],
                }),
              },
            ];
          }),
        ) as Partial<Record<FieldViewLatticeLayer, Readonly<{ view: GPUBuffer; group: GPUBindGroup }>>>;
        const commonOf = (kind: FieldViewLatticeLayer) => latticeCommon[kind]?.group ?? common;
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
            { binding: 9, resource: { buffer: fieldSampling } },
            { binding: 10, resource: seaNoise ?? blank },
            { binding: 11, resource: seaRepeat },
            ...seaMaps.map((resource, k) => ({ binding: 12 + k, resource })),
          ],
        });
        // One patch per scalar frame: the lines' (with the Field's where it reads that quantity), the Field's own
        // (which carries phase × density's weight where it has one), then each lattice layer's into its parameters.
        const source = (scale: PassScale) =>
          scale.colorRange === 'fixed' ? 2 : scale.colorRange === 'threshold' ? 1 : 0;
        const densityFit = prepared.mode === 3 && request.phaseDensityFit === true ? 1 : 0;
        const patches = [
          request.scalarFrame && {
            frame: request.scalarFrame,
            target: viewUniform,
            words: [
              source(prepared.look.lineScale),
              request.field ? 0 : densityFit,
              request.field ? 3 : source(prepared.look.fieldScale),
              request.contourAt === undefined ? 0 : 1,
            ],
          },
          request.field?.scalarFrame && {
            frame: request.field.scalarFrame,
            target: viewUniform,
            words: [3, densityFit, source(prepared.look.fieldScale), 0],
          },
          ...fieldViewLatticeLayers.map((kind) => {
            const frame = prepared.lattice[kind]?.scalarFrame;
            return frame && { frame, target: latticeCommon[kind]!.view, words: [0, 0, 3, 0] };
          }),
        ].flatMap((patch, slot) => {
          if (!patch) {
            return [];
          }
          gpu.queue.writeBuffer(scalarPatchUniform, slot * 256, new Uint32Array(patch.words));
          return [
            gpu.createBindGroup({
              layout: scalarPatchLayout,
              entries: [
                { binding: 0, resource: { buffer: patch.frame.effective } },
                { binding: 1, resource: { buffer: patch.frame.statistics } },
                { binding: 2, resource: { buffer: patch.target } },
                { binding: 3, resource: { buffer: scalarPatchUniform, offset: slot * 256, size: 16 } },
              ],
            }),
          ];
        });
        const prepareSegments = (
          kind: 'ordinary' | 'xray',
          context: { root: FieldViewRoot; key: string; group: GPUBindGroup },
          draw: boolean,
        ) => {
          const budget = fieldContourBudget(context.root.lattice.nx, context.root.lattice.ny);
          if (budget.workgroups > limits.maxComputeWorkgroupsPerDimension) {
            throw Error('Contour dispatch exceeds Device workgroup budget');
          }
          let geometry = geometries.get(kind);
          let computeGroup: GPUBindGroup | undefined;
          if (!geometry || geometry.root !== context.root || geometry.key !== context.key) {
            retireGeometry(kind);
            const segments = buffer(budget.bytes, ['storage']),
              indirect = buffer(16, ['storage', 'indirect', 'copy_dst']);
            geometry = { root: context.root, key: context.key, segments, indirect };
            geometries.set(kind, geometry);
            gpu.queue.writeBuffer(indirect, 0, new Uint32Array([4, 0, 0, 0]));
            computeGroup = gpu.createBindGroup({
              layout: computeLayout,
              entries: [
                { binding: 0, resource: { buffer: segments } },
                { binding: 1, resource: { buffer: indirect } },
              ],
            });
          }
          const drawGroup = draw
            ? gpu.createBindGroup({
                layout: segmentsLayout,
                entries: [{ binding: 0, resource: { buffer: geometry.segments } }],
              })
            : undefined;
          return { kind, ...context, geometry, computeGroup, drawGroup, workgroups: budget.workgroups };
        };
        const floodRings = prepared.rings !== undefined && !prepared.exactShapeRings;
        const ordinary =
          !request.computeOnly && (prepared.contour || floodRings)
            ? prepareSegments(
                'ordinary',
                { root, key: prepared.geometryKey, group: common },
                prepared.contour,
              )
            : undefined;
        const technical =
          !request.computeOnly && prepared.lattice.xray
            ? prepareSegments('xray', { ...prepared.lattice.xray, group: commonOf('xray') }, true)
            : undefined;
        const contourPasses = [ordinary, technical];
        let classifyGroup: GPUBindGroup | undefined;
        if (classifyNodes) {
          const nodes = root.lattice.nx * root.lattice.ny;
          if (Math.ceil(nodes / 64) > limits.maxComputeWorkgroupsPerDimension) {
            throw Error('Critical points classify dispatch exceeds Device workgroup budget');
          }
          if (classes) {
            dropBuffer(classes.buffer);
          }
          classes = { root: classRoot, key: classKey, buffer: buffer(nodes * 4, ['storage']) };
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
        const encoder = gpu.createCommandEncoder();
        if (patches.length) {
          const patchPass = encoder.beginComputePass({
            timestampWrites: shared.profiling.timestampWrites(
              encoder,
              `view.policy.${request.surface ?? 'unspecified'}`,
            ),
          });
          patchPass.setPipeline(scalarPatch!);
          for (const group of patches) {
            patchPass.setBindGroup(0, group);
            patchPass.dispatchWorkgroups(1);
          }
          patchPass.end();
        }
        for (const contour of request.computeOnly ? [] : contourPasses) {
          if (!contour?.computeGroup) {
            continue;
          }
          const pass = encoder.beginComputePass({
            timestampWrites: shared.profiling.timestampWrites(
              encoder,
              'view.' +
                (contour.kind === 'xray' ? 'xray' : 'contours') +
                '.' +
                (request.surface ?? 'unspecified'),
            ),
          });
          pass.setPipeline(compute);
          pass.setBindGroup(0, contour.group);
          pass.setBindGroup(1, contour.computeGroup);
          pass.dispatchWorkgroups(contour.workgroups);
          pass.end();
        }
        const geometry = ordinary?.geometry;
        if (classifyNodes) {
          const pass = encoder.beginComputePass({
            timestampWrites: shared.profiling.timestampWrites(
              encoder,
              `view.classify.${request.surface ?? 'unspecified'}`,
            ),
          });
          pass.setPipeline(classify!);
          pass.setBindGroup(0, commonOf('analysis'));
          pass.setBindGroup(1, classifyGroup!);
          pass.dispatchWorkgroups(Math.ceil((root.lattice.nx * root.lattice.ny) / 64));
          pass.end();
        }
        const flood = !request.computeOnly && floodRings && flooded !== geometry;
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
            ribbonLook(prepared.look, followed, request.sources?.length),
            request.sources ?? [],
            () => shared.profiling.timestampWrites(encoder, `view.particles.${surface}`),
          );
        }
        if (request.computeOnly) {
          shared.submit(encoder);
          return;
        }
        if (!renderTarget) {
          return;
        }
        if (causticsDrawn || request.poolFloor) {
          caustics!.prepare(
            prepared.look,
            (prepared.lattice.caustics?.root ?? root).lattice,
            request.poolFloor,
          );
        }
        const wavePicture = request.lightPicture?.level ? request.lightPicture : undefined;
        if (wavePicture) {
          lightArt!.prepare(encoder, common, wavePicture, analytic.gridOutputs!);
        }
        if (request.lightRays) {
          rayArt!.prepare(
            encoder,
            request.lightRays,
            createViewTransform(request.camera, request.raster),
            () => shared.profiling.timestampWrites(encoder, `view.rays.${surface}`),
          );
        }
        if (request.air) {
          airArt
            .get(request.air.kind)!
            .prepare(
              encoder,
              common,
              request.air,
              analytic.gridOutputs!,
              createViewTransform(request.camera, request.raster),
            );
        }
        if (request.city) {
          cityArt!.prepare(encoder, request.city, createViewTransform(request.camera, request.raster));
        }
        if (request.bridge) {
          bridgeArt!.prepare(encoder, request.bridge, createViewTransform(request.camera, request.raster));
        }
        if (request.drop) {
          dropArt!.prepare(request.drop, createViewTransform(request.camera, request.raster));
        }
        if (request.glass) {
          glassArt!.prepare(request.glass, createViewTransform(request.camera, request.raster));
        }
        if (request.wine) {
          wineArt!.prepare(request.wine, createViewTransform(request.camera, request.raster));
        }
        if (request.plastic) {
          plasticArt!.prepare(encoder, request.plastic, createViewTransform(request.camera, request.raster));
        }
        if (request.solarWind) {
          solarWindArt!.prepare(request.solarWind, createViewTransform(request.camera, request.raster));
        }
        if (request.fault) {
          faultArt!.prepare(request.fault, createViewTransform(request.camera, request.raster));
        }
        if (request.machineRoom) {
          machineRoomArt!.prepare(
            encoder,
            request.machineRoom,
            createViewTransform(request.camera, request.raster),
          );
        }
        if (request.motor) {
          motorArt!.prepare(request.motor, createViewTransform(request.camera, request.raster));
        }
        if (request.tokamak) {
          tokamakArt!.prepare(encoder, request.tokamak, createViewTransform(request.camera, request.raster));
        }
        if (request.stirling) {
          stirlingArt!.prepare(
            encoder,
            request.stirling,
            createViewTransform(request.camera, request.raster),
          );
        }
        if (request.steam) {
          steamArt!.prepare(encoder, request.steam, createViewTransform(request.camera, request.raster));
        }
        if (request.building) {
          buildingArt!.prepare(
            encoder,
            request.building,
            createViewTransform(request.camera, request.raster),
          );
        }
        if (request.towers) {
          towersArt!.prepare(request.towers, createViewTransform(request.camera, request.raster));
        }
        if (request.tornado) {
          tornadoArt!.prepare(
            encoder,
            request.tornado,
            createViewTransform(request.camera, request.raster),
            (what) => shared.profiling.timestampWrites(encoder, `view.${what}.${surface}`),
          );
        }
        if (request.tree) {
          treeArt!.prepare(request.tree, createViewTransform(request.camera, request.raster));
        }
        if (request.strings) {
          stringsArt!.prepare(request.strings, createViewTransform(request.camera, request.raster));
        }
        if (request.petrol) {
          petrolArt!.prepare(encoder, request.petrol, createViewTransform(request.camera, request.raster));
        }
        if (request.reactor) {
          reactorArt!.prepare(encoder, request.reactor, createViewTransform(request.camera, request.raster));
        }
        if (request.heatPump) {
          heatPumpArt!.prepare(request.heatPump, createViewTransform(request.camera, request.raster));
        }
        if (request.rain?.storm) {
          stormArt!.prepare(
            encoder,
            request.rain,
            request.rain.storm,
            createViewTransform(request.camera, request.raster),
          );
        } else if (request.rain) {
          rainArt!.prepare(request.rain, createViewTransform(request.camera, request.raster));
        }
        if (request.avalanche) {
          avalancheArt!.prepare(
            encoder,
            request.avalanche,
            createViewTransform(request.camera, request.raster),
          );
        }
        if (request.sand) {
          sandArt!.prepare(request.sand, createViewTransform(request.camera, request.raster));
        }
        if (request.cloudChamber) {
          cloudChamberArt!.prepare(request.cloudChamber, createViewTransform(request.camera, request.raster));
        }
        if (request.ship) {
          shipArt!.prepare(
            encoder,
            request.ship,
            createViewTransform(request.camera, request.raster),
            (what) => shared.profiling.timestampWrites(encoder, `view.${what}.${surface}`),
          );
        }
        if (request.vessel) {
          vesselArt!.prepare(
            encoder,
            request.vessel,
            createViewTransform(request.camera, request.raster),
            () => shared.profiling.timestampWrites(encoder, `view.dye.${surface}`),
          );
        }
        if (request.piston) {
          pistonArt!.prepare(
            encoder,
            request.piston,
            createViewTransform(request.camera, request.raster),
            () => shared.profiling.timestampWrites(encoder, `view.liquid.${surface}`),
          );
        }
        if (request.filings) {
          filingsArt!.prepare(
            encoder,
            request.filings,
            analytic.gridOutputs!,
            createViewTransform(request.camera, request.raster),
            request.simulationTime ?? 0,
            request.simulationEpoch ?? 0,
            () => shared.profiling.timestampWrites(encoder, `view.filings.${surface}`),
          );
        }
        if (request.harbour) {
          harbourArt!.prepare(
            encoder,
            request.harbour,
            analytic.gridOutputs!,
            createViewTransform(request.camera, request.raster),
          );
        }
        if (request.wind) {
          windArt!.prepare(
            encoder,
            request.wind,
            analytic.gridOutputs!,
            createViewTransform(request.camera, request.raster),
          );
        }
        if (request.chain) {
          chainArt!.prepare(
            request.chain,
            analytic.gridOutputs!,
            createViewTransform(request.camera, request.raster),
          );
        }
        if (sea) {
          seaPicture!.draw(encoder, analytic.gridOutputs!);
        }
        const standing = relief && request.air && airArt.get(request.air.kind)?.stand;
        if (relief) {
          tiltArt!.heights(
            encoder,
            prepared.transform,
            relief,
            (pass) => {
              if (standing) {
                standing.heights(pass, common);
              }
              if (standing || relief.own) {
                return;
              }
              pass.setPipeline(reliefPipeline!);
              pass.setBindGroup(0, analyticCommon);
              overlayGroups(pass);
              pass.setBindGroup(1, rings!.group(undefined, false));
              pass.draw(3);
            },
            shared.profiling.timestampWrites(encoder, `view.heights.${surface}`),
          );
        }
        // A tilted picture is drawn flat first and then laid on its surface.
        const scene = relief
          ? tiltArt!.flat(width, height)
          : request.cloud
            ? cloudArt!.flat(prepared.transform)
            : compose!.scene(width, height);
        if (request.building) {
          // It needs a depth, so it has a pass of its own, and what else there is goes over it.
          buildingArt!.draw(
            encoder,
            scene,
            width,
            height,
            shared.profiling.timestampWrites(encoder, `view.building.${surface}`),
          );
        }
        const art = encoder.beginRenderPass({
          colorAttachments: [{ view: scene, loadOp: request.building ? 'load' : 'clear', storeOp: 'store' }],
          timestampWrites: shared.profiling.timestampWrites(encoder, `view.render.${surface}`),
        });
        const drawArt = (pipeline: GPURenderPipeline) => {
          art.setPipeline(pipeline);
          art.setBindGroup(0, analyticCommon);
          overlayGroups(art);
          art.setBindGroup(1, rings!.group(prepared.rings, prepared.exactShapeRings));
          art.draw(3);
        };
        if (request.vessel) {
          vesselArt!.draw(art);
        } else if (request.piston) {
          pistonArt!.draw(art);
        } else if (request.city) {
          cityArt!.draw(art);
        } else if (request.bridge) {
          bridgeArt!.draw(art);
        } else if (request.drop) {
          dropArt!.draw(art);
        } else if (request.glass) {
          glassArt!.draw(art);
        } else if (request.wine) {
          wineArt!.draw(art);
        } else if (request.plastic) {
          plasticArt!.draw(art);
        } else if (request.solarWind) {
          solarWindArt!.draw(art);
        } else if (request.fault) {
          faultArt!.draw(art);
        } else if (request.steam) {
          steamArt!.draw(art);
        } else if (request.machineRoom) {
          machineRoomArt!.draw(art);
        } else if (request.tokamak) {
          tokamakArt!.draw(art);
        } else if (request.stirling) {
          stirlingArt!.draw(art);
        } else if (request.motor) {
          motorArt!.draw(art);
        } else if (request.towers) {
          towersArt!.draw(art);
        } else if (request.tornado) {
          tornadoArt!.draw(art);
        } else if (request.tree) {
          treeArt!.draw(art);
        } else if (request.strings) {
          stringsArt!.draw(art);
        } else if (request.petrol) {
          petrolArt!.draw(art);
        } else if (request.reactor) {
          reactorArt!.draw(art);
        } else if (request.heatPump) {
          heatPumpArt!.draw(art);
        } else if (request.rain?.storm) {
          stormArt!.draw(art);
        } else if (request.rain) {
          rainArt!.draw(art);
        } else if (request.avalanche) {
          avalancheArt!.draw(art);
        } else if (request.harbour) {
          harbourArt!.draw(art);
        } else if (request.wind && !request.wind.open) {
          windArt!.drawBack(art);
        } else if (request.sand) {
          sandArt!.draw(art);
        } else if (request.cloudChamber) {
          cloudChamberArt!.draw(art);
        } else if (request.ship) {
          shipArt!.draw(art);
        } else if (request.filings) {
          filingsArt!.draw(art);
        } else if (request.chain) {
          chainArt!.draw(art);
        } else if (!request.building) {
          if (!paintsView(request)) {
            drawArt(analyticPipeline);
          }
          if (request.air) {
            art.setBindGroup(0, common);
            airArt.get(request.air.kind)!.draw(art);
          }
        }
        if (request.poolFloor) {
          art.setBindGroup(0, common);
          caustics!.drawFloor(art);
        }
        if (wavePicture) {
          art.setBindGroup(0, common);
          lightArt!.draw(art);
        }
        if (request.lightRays) {
          rayArt!.draw(art);
        }
        if (linePipeline) {
          drawArt(linePipeline);
        }
        overlayGroups(art);
        art.setBindGroup(1, emptyGroup);
        for (const contour of contourPasses) {
          if (contour?.drawGroup) {
            art.setPipeline(sceneContour);
            art.setBindGroup(0, contour.group);
            art.setBindGroup(2, contour.drawGroup);
            art.drawIndirect(contour.geometry.indirect, 0);
          }
        }
        if (particlesDrawn) {
          art.setBindGroup(0, common);
          particles!.draw(art);
        }
        if (request.wind) {
          windArt!.drawFront(art);
        }
        if (request.atoms) {
          art.setBindGroup(0, common);
          // `field` is absent where the Field draws the lines' quantity.
          atoms!.draw(
            art,
            request.atoms,
            request.field?.ref ?? request.scalarPolicy?.output ?? request.output,
          );
        }
        art.end();
        if (causticsDrawn) {
          // Light over the art, in the same linear frame, so bloom takes it too.
          const light = encoder.beginRenderPass({
            colorAttachments: [{ view: scene, loadOp: 'load', storeOp: 'store' }],
            timestampWrites: shared.profiling.timestampWrites(encoder, `view.caustics.${surface}`),
          });
          light.setBindGroup(0, commonOf('caustics'));
          caustics!.draw(light);
          light.end();
        }
        if (relief) {
          tiltArt!.draw(
            encoder,
            compose!.scene(width, height),
            prepared.transform,
            relief,
            shared.profiling.timestampWrites(encoder, `view.tilt.${surface}`),
            standing && ((pass, tilt) => standing.walls(pass, common, tilt)),
          );
        }
        if (request.cloud) {
          cloudArt!.draw(encoder, compose!.scene(width, height), prepared.transform, request.cloud, (pass) =>
            shared.profiling.timestampWrites(encoder, `view.${pass}.${surface}`),
          );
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
        // X-ray overlays and arrows draw over the encoded frame, so bloom leaves them. They lie flat on the window: a
        // tilted view goes without them.
        const lattice =
          prepared.look.overlays.grid ||
          prepared.look.overlays.points ||
          prepared.look.overlays.criticalPoints === true ||
          prepared.look.overlays.phaseSingularities === true;
        const overlays =
          !relief &&
          !request.cloud &&
          !request.building &&
          !request.tornado &&
          (lattice || prepared.gradient || drawFlowArrows);
        if (overlays) {
          const pass = encoder.beginRenderPass({
            colorAttachments: [{ view: renderTarget.createView(), loadOp: 'load', storeOp: 'store' }],
            timestampWrites: shared.profiling.timestampWrites(encoder, `view.overlays.${surface}`),
          });
          overlayGroups(pass);
          if (lattice) {
            pass.setBindGroup(0, commonOf('analysis'));
            pass.setBindGroup(1, classesGroup);
            if (prepared.look.overlays.grid || prepared.look.overlays.points) {
              pass.setPipeline(latticeOverlay);
              pass.draw(3);
            }
            // A quad at every node's critical point (vertices from 0) and winding (from 6); most are empty.
            const kinds = [
              prepared.look.overlays.criticalPoints === true && 0,
              prepared.look.overlays.phaseSingularities === true && 6,
            ].filter((first) => first !== false);
            for (const pipeline of [glyphRims, glyphs]) {
              pass.setPipeline(pipeline);
              for (const first of kinds) {
                pass.draw(6, classes!.buffer.size / 4, first);
              }
            }
            pass.setBindGroup(1, emptyGroup);
          }
          if (prepared.gradient) {
            pass.setBindGroup(0, commonOf('arrows'));
            pass.setPipeline(flowArrows);
            pass.draw(6, prepared.gradient.grid.columns * prepared.gradient.grid.rows);
          }
          if (drawFlowArrows) {
            pass.setBindGroup(0, common);
            pass.setPipeline(flowArrows);
            pass.draw(6, flow!.grid.columns * flow!.grid.rows);
          }
          pass.end();
        }
        // Queue order carries the frame dependency into presentation without a CPU fence.
        shared.submit(encoder);
        const read = relief && tiltArt!.read();
        afterSubmit?.();
        if (relief?.exact) {
          await read;
        }
        counters.contourComputeCount += contourPasses.filter((contour) => contour?.computeGroup).length;
        if (classifyNodes) {
          counters.classifyComputeCount++;
        }
        if (flood) {
          counters.ringFloodCount++;
        }
        if (!ordinary) {
          retireGeometry('ordinary');
        }
        if (!technical) {
          retireGeometry('xray');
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
