import type { Buffer as VgpuBuffer } from 'vgpu/core';

import {
  composeCompositionFrames,
  compositionTransformPoint,
  compositionTransformVector,
  identityCompositionFrame,
  inverseCompositionFrame,
  resolveCompositionMotion,
  sameCompositionValue,
  snapCompositionMotionRoundoff,
  transformCompositionOrbit,
  transformCompositionWander,
  type CompositionFrame,
} from '../composition';
import { clampDisplay, displayDefaults, type DisplaySettings } from '../display';
import { defaultMotionSettings, orbitalPosition, validateWanderRegion, type MotionActor } from '../field';
import {
  layerOf,
  on,
  passLook,
  trailSettings,
  drawnQuantities,
  type Look,
  type OutputAvailable,
  type QuantityRef,
} from '../looks';
import { createWindListener, fanSounds, roomAirSounds } from '../model/air-sound';
import { analysisCellCap, analysisLattice, drawnSamples } from '../model/analysis-lattice';
import { houseLosses, type HouseLosses } from '../model/blast-house';
import { createBuildingListener } from '../model/building-sound';
import { fullFan } from '../model/chip-scene';
import { cityQuake, cityShakesSoil, wholeCity } from '../model/city-block';
import { districtListener } from '../model/district-scene';
import { createDistrictListener } from '../model/district-sound';
import type { FaultReading } from '../model/fault-scene';
import {
  fieldOutputAvailable,
  hasWetShoreline,
  fieldOutputUnits,
  drivingEmitters,
  sceneGrids,
  sliceRateOf,
  type FieldDocument,
  type FieldObjectDefinition,
  type GridFieldObject,
} from '../model/field-document';
import { applyFieldEdits, isPresentationEdit, type FieldEditOperation } from '../model/field-edits';
import type { FieldGeneration } from '../model/field-generation';
import {
  fieldRefKey,
  readsPhase,
  type AmbiguityRule,
  type FieldOutputDescriptor,
  type FieldRef,
  type ScalarSelection,
} from '../model/field-output';
import {
  activeView,
  activeViews,
  breatheOffset,
  copyMainWorkspace,
  subjectContourMode,
  policyOf,
  drawnScalars,
  viewScalars,
  viewScalarPolicyQuantities,
  drawnLook,
  drawnNumericReadings,
  viewThresholdQuantity,
  scalarChannelKey,
  validateAdmittedWorkspaceBindings,
  validateMainWorkspaceBindings,
  viewGridKey,
  viewSamples,
  withSelectedOutput,
  withViewLook,
  withViewLookChanges,
  type MainWorkspace,
  type ScalarPolicy,
  type WorkspaceView,
} from '../model/field-workspace';
import {
  createFireListener,
  fireMicrophone,
  flameCelsius,
  fryingSounds,
  type FireHeat,
} from '../model/fire-sound';
import { boomMicrophone } from '../model/gas-boom-scene';
import { createShockListener } from '../model/gas-bubble-scene';
import { createTubeListener, tubeLayout, tubeListener } from '../model/gas-tube-scene';
import {
  gasInletLine,
  gridCellAxes,
  gridCellTransform,
  gridLattice,
  gridMediumRoles,
  gasGamma,
  gridOutputBlockWords,
  gridOutputPlane,
  gridSolverRows,
  lbmReynoldsLengthRange,
  type GridSolver,
} from '../model/grid-field';
import type { PumpState } from '../model/heat-pump-scene';
import { createKnockListener } from '../model/knock-sound';
import { turnStarts } from '../model/lagrange';
import { squareLattice, type Lattice } from '../model/lattice';
import { createLocoListener } from '../model/loco-sound';
import type { LoopProbe } from '../model/loop-probe';
import { prepareLoopProbe, type LoopProbePlan } from '../model/loop-probe-plan';
import { brakeTrack } from '../model/magnet-scenes';
import { beforePicture, cottage, houseRoom, placeInCity } from '../model/microphone';
import { microphoneOf, microphonePlaced } from '../model/microphone-object';
import { holdsWing } from '../model/naca-wing';
import { quakeGround, townForces, townNeighbour, townSurface, type TownFelt } from '../model/quake-ground';
import { createShaking, createTownListener, rumbleSounds } from '../model/quake-sound';
import { kindOf, typeOf } from '../model/quantity';
import { radarThings, type RadarThing } from '../model/radar-scene';
import { showerSeed } from '../model/rain';
import type { SceneHearing } from '../model/scene-hearing';
import { roomMetres, type BeachDepths, type ObjectAppearance } from '../model/scene-presentation';
import { tiltedRelief } from '../model/scene-relief';
import { seaMicrophone } from '../model/sea-scenes';
import type { SolarWindReading } from '../model/solar-wind-scene';
import type { SpatialObjectBase } from '../model/spatial-document';
import { sandSounds, surfSounds } from '../model/steady-sound';
import type { SteamState } from '../model/steam-scene';
import { mirrorImages, mirrorPoint } from '../model/symmetry';
import type { TokamakMoment } from '../model/tokamak-run';
import { pitches, tone } from '../model/tone-sound';
import type { MachineRoomReading } from '../model/two-machines-scene';
import type { ReliefMap } from '../model/view-tilt';
import type { ViewPoint } from '../model/view-transform';
import type { ViewCamera, ViewRaster } from '../model/view-transform';
import { glassIndexIncrement } from '../model/wave-glass';
import { labSetup } from '../model/wind-lab';
import { windSpeed } from '../model/wind-scenes';
import {
  airShown,
  airThings,
  flightNose,
  houseGaugeWords,
  boxOf,
  countedStrike,
  listenerWord,
  stormPlaces,
  thunderPicture,
  valleyPlaces,
} from './air-pictures';
import type { AvalancheReading } from './avalanche-grid';
import { beachDepthSites } from './beach-depth';
import { createBlastListener } from './blast-charges';
import { actsSeconds, createBlastHouse } from './blast-house-air';
import type { BoltPicture } from './bolt-grid';
import { createBoomGauge, type BoomReading } from './boom-gauge';
import type { BridgeCrossing } from './bridge-grid';
import type { BuildingPicture } from './building-grid';
import type { ChainReadout } from './chain-reaction';
import type { CityPicture, CityStanding } from './city-grid';
import { createCityRoom } from './city-room';
import { cityRumble, createCityListener } from './city-sounds';
import type { CloudChamberReading } from './cloud-chamber-grid';
import { createDirectionalCouplerReader, type DirectionalCouplerReading } from './directional-coupler-read';
import type { DropReading } from './drop-grid';
import {
  advanceEmitterHistory,
  seedEmitterHistory,
  shiftEmitterHistory,
  type EmitterHistory,
} from './emitter-history';
import { createEmitterTableFill, type EmitterTableFill } from './emitter-table';
import { fieldCloud } from './field-cloud';
import { pointContributions, type FieldPointContributions } from './field-contributions';
import { FIELD_GPU_SAMPLE_ABI, fieldGpuKindCode, type FieldGpuSample } from './field-gpu-layout';
import {
  createOrderedFieldProgram,
  prepareFieldScalarDiagnostics,
  prepareFieldWavePhaseDiagnostics,
  prepareFieldProgram,
  type EmitterTableSpace,
  type PreparedFieldProgram,
  type OrderedFieldProgram,
  type RequestedFieldRef,
} from './field-plan';
import { acceptThermalInputs, planThermalInputs, thermalPlan, type ThermalBasis } from './field-thermal';
import { createFieldWebGpu, type FieldWebGpu } from './field-webgpu';
import { createFieldWebGpuInputs, describeFieldInputs } from './field-webgpu-inputs';
import {
  createFieldWebGpuQueries,
  FIELD_GPU_SCALAR_RECORDING_CAPACITY,
  validateScalarFrameConfig,
  type FieldGpuCellObservation,
  type FieldGpuDirectRead,
  type FieldGpuLoopInput,
  type FieldGpuPoint,
  type FieldGpuQueryInput,
  type FieldGpuScalarFrame,
  type FieldGpuScalarFrameCapture,
  type FieldGpuScalarFrameConfig,
  type FieldGpuScalarFrameIdentity,
  type FieldGpuScalarFrameObservation,
  type FieldGpuScalarPolicyState,
  type FieldGpuScalarRecordingRing,
  type FieldWebGpuQueries,
} from './field-webgpu-queries';
import {
  analyticDisplayCode,
  particleField,
  createFieldWebGpuView,
  drawsLines,
  type FieldAnalyticDisplay,
  type ArtSlots,
  type FieldViewRequest,
  type FieldViewAngularQuantity,
  type FieldWebGpuView,
} from './field-webgpu-view';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from './field-wgsl';
import type { FieldWind } from './field-wind';
import { createFireEar } from './fire-ear';
import { fixedStepsPerSecond, takeFixedSteps } from './fixed-steps';
import { createFlumeGauge, type FlumeReading } from './flume-gauge';
import { createGasSides, type GasSides } from './gas-sides';
import { followGridBodies, movedByGrid } from './grid-body';
import { lensFocusRegion } from './grid-lens-focus';
import { gridRays, hiddenWave, type HiddenWave } from './grid-rays';
import { lbmCoefficients } from './grid-solvers/lbm';
import { pistonPicture, type PistonState } from './grid-solvers/piston';
import { createStripes, type Stripes } from './grid-solvers/quantum-detector';
import { vesselPicture } from './grid-solvers/vessel';
import {
  checkGridLimits,
  compileGridSolver,
  createGridAdapter,
  gridOutputWords,
  gridPhaseUnavailable,
  type GridAdapter,
  type GridEmitter,
  type GridMedium,
  type GridPoke,
  gridSolverReady,
} from './grid-webgpu';
import { createGroundEar } from './ground-ear';
import type { HarbourReading } from './harbour-grid';
import type { HeardAt } from './heard-share';
import { createHouseGauge, type HouseReading } from './house-gauge';
import { createMachStemFinder, type MachStem } from './mach-stem';
import { createMagnetGauge, type MagnetReading } from './magnet-gauge';
import { createMagnetMotion, magnetPieces, onMagnets, packMagnetTable, type LaneWatch } from './magnet-table';
import type { MotorReading } from './motor-grid';
import { ObjectTrailHistory, trailSliceSamples, type ObjectTrail } from './object-trails';
import { createOpticalHalfAdderReader, type OpticalHalfAdderReadout } from './optical-half-adder-read';
import { createOpticalTwoBitAdder, type OpticalTwoBitReadout } from './optical-two-bit-adder';
import { createPanGauge, type PanReading } from './pan-gauge';
import { createPeakGauges, createWallGauges, type PeakGauge } from './peak-gauges';
import type { PetrolPicture } from './petrol-grid';
import { createPlaneSum, type PlaneSum } from './plane-sum';
import type { PlasticReading } from './plastic-grid';
import { createPresentationReads } from './presentation-read';
import { createPushGauge, type PushTrace } from './push-gauge';
import { quakeSkinWords } from './quake-skin';
import type { RadarReading } from './radar-grid';
import type { StormReading } from './rain-storm';
import type { ReactorPicture } from './reactor-grid';
import { readWords } from './read-words';
import { createRoomGauge, type RoomReading } from './room-gauge';
import type { SandReading } from './sand-grid';
import type { ShipReading } from './ship-grid';
import {
  advanceSpatialState,
  createSpatialState,
  drawnPoses,
  drawnSpatialState,
  enabledSourceLeaves,
  enabledSourceStates,
  reconcileSpatialEdits,
  reconcileSpatialTopology,
  removedObjects,
  spatialWorldFrames,
  type SpatialDefinitionChange,
  type SpatialMotionInput,
  type SpatialRuntimeState,
  type MotionGroup,
  type WorldCursor,
} from './spatial-state';
import type { StirlingReading } from './stirling-grid';
import { createStrikeEar } from './strike-ear';
import type { StringsReading } from './strings-grid';
import { createSurfEar } from './surf-ear';
import { createTapEar } from './tap-ear';
import { createThermometers } from './thermometers';
import { createToneEar } from './tone-ear';
import type { TornadoReading } from './tornado-grid';
import type { TowersReading } from './towers-grid';
import type { TreeReading } from './tree-grid';
import { barrierColumn, createTunnelGauge, type TunnelReading } from './tunnel-gauge';
import { createWaterEar } from './water-ear';
import {
  configureOutput,
  createWebGpuContext,
  readDisplay,
  watchDisplay,
  resolveOutput,
  WebGpuUnavailableError,
  type OutputReport,
  type WebGpuContext,
} from './webgpu-context';
import type { WebGpuProfilerSample } from './webgpu-profiler';
import { windBodies, windForceRegions } from './wind-bodies';
import { createWindGauge, windHolds, type WindReading } from './wind-gauge';
import { createWingHoles, type WingSkin } from './wind-holes';
import type { WineReading } from './wine-grid';

/** The petrol engine's bench stands indoors; one object, as the sound compares it at every picture. It is heard from near:
 * in a hall of some 130 m³ that is as dry (0.3 s) the echoes are as loud as what comes straight 1.2 m away. */
const workshop = { open: 1, glass: 0, panel: 0, wall: 0, room: 1, straight: 0.8 } as const;

/** A surface is the canvas of the scene's view with this id. */
export type FieldSurfaceId = number;
export type FieldSessionGpuTimingSample = WebGpuProfilerSample;
export type FieldSessionFailure = Readonly<{
  code:
    | 'busy'
    | 'disposed'
    | 'stale-basis'
    | 'capability'
    | 'webgpu-unavailable'
    | 'execution'
    | 'observation'
    | 'view'
    | 'context-lost';
  message: string;
}>;
export type FieldSessionCapabilities = Readonly<{
  backend: 'webgpu';
  gpuTimingSupported: boolean;
  /** The context withholds timestamps the adapter has (Firefox); see WebGpuContextCapabilities. */
  gpuTimingWithheld: boolean;
  maxAnalysisSamples: number;
  /** The most analysis-grid cells the device holds; the Display setting clamps to it. */
  maxAnalysisCells: number;
  maxOutputBytes: number;
  maxInputBytes: number;
}>;
export type FieldSessionUpdateTimings = Readonly<{
  /** These are elapsed intervals of the update, not GPU execution durations. */
  basis: 'update-wall';
  planningMs?: number;
  inputMs?: number;
  fieldMs?: number;
  analysisMs?: number;
  observationCopyMs?: number;
}>;
export type FieldSessionDiagnostics = Readonly<{
  /** Elapsed update time includes readback; GPU execution is reported only when measured. */
  updateMs: number;
  gpuMs?: number;
  timings?: FieldSessionUpdateTimings;
  parameterUploadBytes: number;
  inputUploadBytes: number;
  readbackBytes: number;
  liveBuffers: number;
}>;
export type FieldSessionOutput = Readonly<{
  /** What the view cannot draw right now: a shock wave of an emitter faster than the waves, or a phase with no steady emitter; absent otherwise. */
  note?: string;
  /** A phase reading of a grid with no steady emitter to lock onto: its views draw no phase. */
  phaseless?: true;
  /** The analysis grid it is published on (`viewGridKey`); each output publishes once per grid. */
  grid: string;
  descriptor: FieldOutputDescriptor;
  appearanceAvailability: Readonly<{
    /** null means supported; otherwise this is the view's unavailable reason. */
    sourceColors: string | null;
    wavePhase: string | null;
  }>;
}>;
/** The latest published output for this exact reference; its `phaseless` flag is the phase availability contract. */
export function fieldSessionOutputFor(
  outputs: readonly FieldSessionOutput[] | undefined,
  ref: FieldRef,
): FieldSessionOutput | undefined {
  const key = fieldRefKey(ref);
  return outputs?.find(({ descriptor }) => fieldRefKey(descriptor.ref) === key);
}
/** A generic output note can describe a missing shock wave; only `phaseless` makes phase unavailable. */
export function phaselessFieldSessionOutputFor(
  outputs: readonly FieldSessionOutput[] | undefined,
  ref: FieldRef,
): FieldSessionOutput | undefined {
  const output = fieldSessionOutputFor(outputs, ref);
  return output?.phaseless === true ? output : undefined;
}
export type FieldSessionCommit = Readonly<{
  kind: 'commit';
  generation: FieldGeneration;
  time: number;
  poses: SpatialRuntimeState['poses'];
  trails?: readonly ObjectTrail[];
  opticalHalfAdderBasis?: number;
  directionalCouplerBasis?: number;
  opticalTwoBit?: OpticalTwoBitReadout;
  /** A grid that waits has not been set off yet. */
  waiting?: true;
  outputs: readonly FieldSessionOutput[];
  diagnostics: FieldSessionDiagnostics;
}>;
/**
 * An edit sent to compile ahead whose new shaders are not ready: nothing changed, and `ready` settles when they are
 * (rejecting if the driver refuses them). Send the edit again then; until it commits, the scene runs as it was.
 */
export type FieldSessionCompiling = Readonly<{ kind: 'compiling'; ready: Promise<void> }>;
/** A surface whose draw failed; the frame still presents the others. */
export type FieldDrawError = Readonly<{ surface: FieldSurfaceId; message: string }>;
/** What one display frame drew: the views it submitted, their errors, and the draw's own wall time. */
export type FieldFrame = Readonly<{
  views: readonly FieldSubmittedView[];
  drawErrors: readonly FieldDrawError[];
  drawMs: number;
}>;
export type FieldCaptureView = Readonly<{
  submitted: FieldSubmittedView;
  document: FieldDocument;
  workspace: MainWorkspace;
  poses: SpatialRuntimeState['poses'];
  time: number;
  trails?: readonly ObjectTrail[];
  outputs: readonly FieldSessionOutput[];
}>;
/** Participating composite panes and their horizontal clips in pane-local CSS pixels. */
export type FieldCapturePanes = ReadonlyMap<FieldSurfaceId, Readonly<{ minX?: number; maxX?: number }>>;
type FieldCaptureOptions = Readonly<{
  /** Copy one pane at its backing size, without requiring the destination canvas to be mounted. */
  surface?: FieldSurfaceId;
  panes?: FieldCapturePanes;
  accept?: (view: FieldCaptureView) => boolean;
  compose?: (context: CanvasRenderingContext2D, view: FieldCaptureView) => void;
}>;
/** Explicit numeric intent remains distinct from freezing the GPU's effective Auto channel. */
export type FieldScalarPolicyUpdate = Readonly<{
  /** `scalarChannelKey` of the scene's view. */
  channel: string;
  revision: number;
  threshold?: number;
  bounds?: ScalarPolicy['bounds'];
}>;
export type FieldSessionObservation = Readonly<{
  kind: 'gather';
  generation: FieldGeneration;
  output: FieldRef;
  latticeId: number;
  samples: readonly FieldGpuSample[];
}>;
export type FieldSessionCell = Readonly<{
  kind: 'cell';
  generation: FieldGeneration;
  output: FieldRef;
  latticeId: number;
  cell: readonly [number, number];
  threshold: number;
  ambiguity: AmbiguityRule;
  observation: FieldGpuCellObservation;
}>;
export type FieldSessionObserveSpec = Readonly<{
  /** The view observed; `output` is what it shows, read on its grid. */
  view: number;
  output: FieldRef;
  latticeId: number;
  policyRevision: number;
  geometryRevision: number;
}> &
  (
    | Readonly<{
        kind: 'samples';
        /** An Alt-click reads the current threshold quantity in place of the subject. */
        source?: 'threshold' | 'drawn';
        points: readonly FieldGpuPoint[];
        /** Index into points: the observation also carries what each source adds there. */
        contributionsAt?: number;
      }>
    | Readonly<{
        kind: 'cell';
        cell: readonly [number, number];
        ambiguity: AmbiguityRule;
        thresholdPolicy: Readonly<{ kind: 'effective' }> | Readonly<{ kind: 'explicit'; threshold: number }>;
      }>
  );
export type WaveRectangle = Readonly<{ column: number; row: number; width: number; height: number }>;
export type WaveRectangleRequest = Readonly<{
  grid: string;
  output: 'value' | 'density';
  basis: Pick<FieldGeneration, 'session' | 'document'>;
  axes: ReturnType<typeof gridCellAxes>;
  rectangle: WaveRectangle;
  receiver: string;
  signal: AbortSignal;
}>;
export type WaveRectangleCapture = Readonly<{
  generation: FieldGeneration;
  time: number;
  width: number;
  height: number;
  frame: CompositionFrame;
  values: readonly number[];
}>;
export type FieldSessionLoopCapture = Readonly<{
  generation: FieldGeneration;
  time: number;
  view: number;
  geometryRevision: number;
  output: FieldRef;
  lattice: Lattice;
  milliseconds?: number;
}> &
  (
    | Readonly<{ kind: 'unavailable'; reason: string }>
    | Readonly<{ kind: 'scalar'; gradient: number | null; boundaryReason?: string }>
    | Readonly<{
        kind: 'vector';
        circulation: number | null;
        flux: number | null;
        curl: number | null;
        divergence: number | null;
        boundaryReason?: string;
        areaReason?: string;
      }>
  );
export type FieldSessionObservationStamp = Readonly<{
  captureId: number;
  readbackMs?: number;
  generation: FieldGeneration;
  time: number;
  output: FieldRef;
  latticeId: number;
  policyRevision: number;
  geometryRevision: number;
  descriptor: FieldOutputDescriptor;
}>;
export type FieldSessionRecordingContext = Readonly<{
  streamId: number;
  output: FieldRef;
  descriptor: FieldOutputDescriptor;
  latticeId: number;
  point: readonly [number, number];
}>;
export type FieldSessionRecordingObservation = Readonly<{
  sequence: number;
  generation: FieldGeneration;
  time: number;
  /** A fixed step adds a point; any other sample replaces the latest one. */
  fixedStep: boolean;
  value: number | null;
}>;
export type FieldSessionRecordingBatchEvent = Readonly<{
  kind: 'recording-batch';
  readbackMs?: number;
  stream: FieldSessionRecordingContext;
  observations: readonly FieldSessionRecordingObservation[];
  closed: boolean;
}>;
export type FieldSessionRecordingErrorEvent = Readonly<{
  kind: 'recording-error';
  stream: FieldSessionRecordingContext;
  throughSequence: number;
  failure: FieldSessionFailure;
}>;
export type FieldSessionRecordingEvent = FieldSessionRecordingBatchEvent | FieldSessionRecordingErrorEvent;
export type FieldSessionCapturedObservation =
  | (FieldSessionObservationStamp &
      Readonly<{
        kind: 'samples';
        samples: readonly FieldGpuSample[];
        /** Present exactly when the spec set contributionsAt. */
        contributions?: FieldPointContributions;
      }>)
  | (FieldSessionObservationStamp &
      Readonly<{
        kind: 'cell';
        cell: readonly [number, number];
        ambiguity: AmbiguityRule;
        threshold: number;
        observation: FieldGpuCellObservation;
      }>);
export type FieldLensFocusBasis = Readonly<{ grid: string; medium: string; region: string }>;
export type FieldLensFocusObservation = FieldLensFocusBasis &
  Readonly<{
    view: number;
    generation: FieldGeneration;
    captureId: number;
    time: number;
    point: Readonly<{ x: number; y: number }>;
    value: number;
  }>;
export type FieldSessionWorkspaceResult = Readonly<{
  kind: 'workspace';
  generation: FieldGeneration;
  outputs: readonly FieldSessionOutput[];
  diagnostics: FieldSessionDiagnostics;
}>;
export type FieldSessionRecordingResetResult = Readonly<{
  kind: 'recording-reset';
  generation: FieldGeneration;
  retiredThroughStreamId: number;
}>;
/** Successfully submitted image, not a GPU-completion or monitor-scanout notification. */
export type FieldSubmittedView = Readonly<{
  surface: FieldSurfaceId;
  /** Revision of the measured per-surface raster request. */
  revision: number;
  raster: ViewRaster;
  camera: ViewCamera;
  /** The heights under a tilted picture, as last read back. */
  relief?: () => ReliefMap | undefined;
  generation: FieldGeneration;
  output: FieldRef;
  /** The Look actually submitted for a transient Show preset preview. */
  previewLook?: Look;
  lensFocus?: FieldLensFocusBasis;
  /** A shown shock tube: the pressures at its gauges, and the scene seconds since its Restart. */
  tube?: Readonly<{ pressures: readonly number[]; since: number }>;
  /** The hottest air of a campfire at `flameHeight`, in °C. */
  flame?: number;
  /** What the buildings of a shown earthquake town went through. */
  town?: TownFelt;
  /** The pressures on the two sides of a shown box of gas. */
  sides?: GasSides;
  /** Where the shown bowl's crank stands, in turns since the drops went in. */
  crankTurns?: number;
  /** What the gauges of a shown flume read. */
  flume?: FlumeReading;
  /** What the armchair's sensors and the unit in a shown room read. */
  room?: RoomReading;
  /** The piston of a shown cylinder, and the scene seconds since its Restart. */
  piston?: PistonState & Readonly<{ since: number }>;
  /** The pressure at the house in a shown blast, and the stems its fronts stand on. */
  push?: PushTrace;
  /** What blasts did to a shown house. */
  losses?: HouseLosses;
  /** The gauges of a shown town, and where its latest charge went off. */
  peaks?: Readonly<{ gauges: readonly PeakGauge[]; from: ViewPoint }>;
  /** What a microphone under a shown jet has heard. */
  boom?: BoomReading;
  stems?: readonly MachStem[];
  /** What reached the listener of a shown valley. */
  thunder?: ThunderTrace;
  /** What the shown radar has heard, if it has sent a pulse, and what stands in its air: only the picture writes that down. */
  radar?: Readonly<{ heard: RadarReading | undefined; things: readonly RadarThing[] }>;
  hearing?: SceneHearing;
  /** What the bolts over a shown plain have struck since all stands as it does. */
  struck?: BoltPicture['struck'];
  /** A shown body in flight: its speed in speeds of sound, and its nose in the world. */
  flight?: Readonly<{ mach: number; nose: ViewPoint }>;
  /** The stopwatches of the shown magnetic brake. */
  lanes?: readonly LaneWatch[];
  /** What the shown sheet of nuclei counts. */
  chain?: ChainReadout;
  /** Share of each building of the shown block still standing. */
  cityStanding?: CityStanding;
  /** The truck on the shown bridge, and how its crossing stands. */
  bridgeCrossing?: BridgeCrossing;
  /** The shown cooling circuit: its state, what went wrong, and the drop to follow. */
  heatPump?: PumpState;
  /** How the shown glass drop fares. */
  drop?: DropReading;
  /** How the shown towers fare. */
  towers?: TowersReading;
  /** How the shown strings swing. */
  strings?: StringsReading;
  /** How strong the shown whirlwind is, and where it stands. */
  tornado?: TornadoReading;
  /** What the wind does to the shown tree. */
  tree?: TreeReading;
  /** How the shown wine glass fares. */
  wine?: WineReading;
  /** What became of the shown mountainside. */
  avalanche?: AvalancheReading;
  /** The shown reactor's moments, as its worker sends them. */
  reactor?: ReactorPicture['live'];
  /** The shown petrol engine, for its desk. */
  petrol?: PetrolPicture['board'];
  /** Where the load of the shown sand goes. */
  sand?: SandReading;
  /** What stands in the shown cloud chamber. */
  cloudChamber?: CloudChamberReading;
  /** What the shown ship carries and how it fares. */
  ship?: ShipReading;
  /** How hard the shown plastic is pulled. */
  plastic?: PlasticReading;
  /** How the solar wind blows on the shown Earth, and its northern lights. */
  solarWind?: SolarWindReading;
  /** The years and the quakes of the shown fault. */
  fault?: FaultReading;
  /** What the shown electric machine takes and gives. */
  motor?: MotorReading;
  stirling?: StirlingReading;
  tokamak?: TokamakMoment;
  /** What the shown locomotive's instruments say. */
  steam?: SteamState;
  /** How the machines and the person in the shown room fare. */
  machineRoom?: MachineRoomReading;
  /** Whether the beam of the shown weather radar has turned at all, where rain is seen from near, and how its storm fares. */
  rain?: Readonly<{ heard: boolean; close: boolean; inside?: ViewPoint; storm?: StormReading }>;
  /** How one's own boat in the shown bay fares. */
  harbour?: HarbourReading;
  /** The share of the shown houses that still stands. */
  buildingStanding?: Pick<BuildingPicture, 'place' | 'standing' | 'each'>;
  /** The wrecking ball or the stone in the sling, in metres on the street (model/city-block.ts). */
  cityBall?: CityPicture['ball'];
  /** The forces on the bodies in the shown wind tunnel. */
  wind?: readonly WindReading[];
  /** What the air does along the skin of its wing. */
  wingSkin?: WingSkin;
  beachDepths?: BeachDepths;
  pans?: readonly PanReading[];
  /** What a heat scene's thermometers read, in whole °C (thermometers.ts). */
  temperatures?: readonly number[];
  /** What is measured in the shown house (house-gauge.ts). */
  house?: HouseReading;
  /** The temperature, push and pull of the shown magnet of spins, and what they were before. */
  magnet?: MagnetReading;
  /** How much of the shown wave got through its barrier and how much came back. */
  tunnel?: TunnelReading;
  /** The dots on the shown electron screen, or the stripes of the wave that reached it. */
  electrons?: Readonly<{ hits: readonly number[]; stripes?: Stripes }>;
  opticalHalfAdder?: OpticalHalfAdderReadout;
  directionalCoupler?: DirectionalCouplerReading;
}>;

/** Scalar channels whose Auto state is re-fitted to the field as it is now: all of them, or the named ones. */
export type AutoSnap = 'all' | readonly string[];
const autoSnapped = (snap: AutoSnap | undefined, key: string) =>
  snap === 'all' || (snap?.includes(key) ?? false);

/** One command, as the instance executes it. */
type FieldSessionCommand =
  | Readonly<{
      kind: 'replace';
      document: FieldDocument;
      workspace: MainWorkspace;
      /** Commit only once the new scene's pipelines are ready; otherwise answer `compiling` and change nothing. */
      compileAhead?: true;
    }>
  | Readonly<{
      kind: 'edit';
      operations: readonly FieldEditOperation[];
      workspace?: MainWorkspace;
      spatialReplay?: 'restart-affected';
      policyUpdates?: readonly FieldScalarPolicyUpdate[];
      /** Undo or Redo: the Auto policy snaps to the restored field so the picture matches the earlier one. */
      history?: true;
      /** Commit only once the new program's pipelines are ready; otherwise answer `compiling` and change nothing. */
      compileAhead?: true;
    }>
  | Readonly<{ kind: 'advance'; seconds: number; cursor?: WorldCursor; input?: SpatialMotionInput }>
  | Readonly<{
      kind: 'grid-input';
      id: string;
      restart: boolean;
      pokes: readonly GridPoke[];
      event?: string;
      start?: true;
    }>
  | Readonly<{ kind: 'restart'; mode: RestartMode }>
  | Readonly<{
      kind: 'workspace';
      workspace: MainWorkspace;
      policyUpdates?: readonly FieldScalarPolicyUpdate[];
      snap?: AutoSnap;
      /** Commit only once the pipelines the workspace's views need are ready; otherwise answer `compiling`. */
      compileAhead?: true;
    }>
  | Readonly<{ kind: 'reset-recording' }>;
type CommandResult =
  | FieldSessionCommit
  | FieldSessionWorkspaceResult
  | FieldSessionRecordingResetResult
  | FieldSessionCompiling;

export type FieldSessionEvent =
  /** The canvas configuration the views draw into. Configured HDR does not prove the display shows HDR. */
  | Readonly<{ kind: 'output'; output: OutputReport }>
  /** Each view's grid density by view id, below the requested one where the cell budget coarsened that grid. */
  | Readonly<{ kind: 'analysis-grid'; drawnSamples: ReadonlyMap<number, number> }>
  /** A grid's values ran away and it stopped stepping until `gridInput(id, {restart: true})`. */
  | Readonly<{ kind: 'grid-halted'; id: string }>
  | Readonly<{ kind: 'gpu-timing'; sample: FieldSessionGpuTimingSample }>
  | FieldSessionRecordingEvent
  | Readonly<{
      kind: 'scalar-controls';
      observation: FieldGpuScalarFrameObservation;
      readbackMs?: number;
    }>
  | Readonly<{
      kind: 'scalar-controls-error';
      identity: FieldGpuScalarFrameIdentity;
      revision: number;
      failure: FieldSessionFailure;
    }>
  | Readonly<{
      kind: 'context-lost';
      cause: 'device-lost' | 'context-error';
      failure: FieldSessionFailure;
      generation: FieldGeneration;
    }>
  | Readonly<{ kind: 'error'; failure: FieldSessionFailure; generation: FieldGeneration }>;
export type FieldPalettePreview = Readonly<{
  views: readonly number[];
  quantity: QuantityRef;
  palette: string;
}>;
export type FieldShowPreview =
  | Readonly<{ views: readonly number[]; output: FieldRef }>
  | Readonly<{ looks: ReadonlyMap<number, Look> }>;
export type FieldLookPreview = FieldPalettePreview | FieldShowPreview;
export type FieldSessionOptions = Readonly<{
  onEvent?: (event: FieldSessionEvent) => void;
  /** Render-only override. Read again at presentation to discard a superseded preview. */
  readLookPreview?: () => FieldLookPreview | undefined;
}>;

export class FieldSessionError extends Error {
  constructor(
    readonly code: FieldSessionFailure['code'],
    message: string,
  ) {
    super(message);
    this.name = 'FieldSessionError';
  }
}

type Surface = {
  canvas: HTMLCanvasElement;
  presentation: GPUCanvasContext;
  output: OutputReport;
  renderer: FieldWebGpuView;
  previewRenderer?: FieldWebGpuView;
  raster: ViewRaster;
  revision: number;
  visible: boolean;
  requestedCovered: boolean;
  displayedCovered: boolean;
};
/** `query` reads the published lattice; `statsQuery` reads the fixed statistics grid that Auto and the histogram use. */
type PublishedOutput = {
  /** `publishedKey(grid, ref)`. */
  key: string;
  value: FieldSessionOutput;
  query: FieldGpuQueryInput;
  statsQuery: FieldGpuQueryInput;
};
type NativeAnalyticDisplayPreparation = Pick<FieldAnalyticDisplay, 'preparation' | 'sources'>;
type ViewField = Pick<
  Scene,
  | 'workspace'
  | 'document'
  | 'index'
  | 'state'
  | 'restarts'
  | 'scalarFrames'
  | 'outputs'
  | 'nativeRoots'
  | 'analyticDisplays'
>;
type ViewBuffers = Readonly<{
  parameters: GPUBuffer;
  resident?: GPUBuffer;
  published?: GPUBuffer;
}>;
/** What reached the listener until `now`, and when it flashed, in scene seconds since the Restart. */
/** `counted` is the strike whose seconds are counted (`countedStrike`). */
export type ThunderTrace = Readonly<{
  now: number;
  flashes: readonly number[];
  counted: Readonly<{ at: number; metres: number }>;
  points: PushTrace;
}>;
type DormantPolicy = {
  state: FieldGpuScalarPolicyState;
  descriptor: FieldOutputDescriptor;
  /** Scene time its Auto state last advanced to. */
  sceneAt: number;
  update?: FieldScalarPolicyUpdate;
};
/** The objects that set off by themselves. */
const moversIn = (node: FieldObjectDefinition): readonly string[] => [
  ...(node.initialVelocity.x || node.initialVelocity.y ? [node.id] : []),
  ...(node.kind === 'group' ? node.children.flatMap(moversIn) : []),
];

/**
 * What a Restart does with a scene that waits for the user: put it back, leave it going if it was, or set it off.
 */
export type RestartMode = 'wait' | 'keep' | 'start';

const isWaiting = (document: FieldDocument, going: boolean) =>
  !going && sceneGrids(document).some(({ node }) => node.grid.waits);

type Gathered = Pick<FieldSubmittedView, 'magnet' | 'tunnel'>;
type Scene = {
  document: FieldDocument;
  index: ReadonlyMap<string, FieldObjectDefinition>;
  workspace: MainWorkspace;
  state: SpatialRuntimeState;
  /** Fixed steps of simulated time owed to Flow and recording; the whole ones were taken. */
  owedSteps: number;
  /** Whether the user has set the scene off: until then a grid that `waits` takes no time. */
  going: boolean;
  /** What the user last triggered, which a restart that keeps the scene going does again. */
  triggered?: Readonly<{ id: string; event: string }>;
  /** Restart times so far; a change restarts the particles even when time was already 0. */
  restarts: number;
  program: OrderedFieldProgram;
  /**
   * The state the drawn program's merges come from (removed objects, absorbed strengths). A merge under a combine
   * that changes the program inside `advance` takes effect here only once its pipelines are ready; until then the
   * field is packed with the merges of this earlier state, so the picture stays the pre-merge field.
   */
  programState: SpatialRuntimeState;
  nativeRoots: ReadonlyMap<string, number>;
  analyticDisplays: ReadonlyMap<number, NativeAnalyticDisplayPreparation>;
  requestedSignature: string;
  outputs: ReadonlyMap<string, PublishedOutput>;
  /** Scalar frames by channel (`scalarChannelKey`), and the published key each channel reads. */
  scalarFrames: ReadonlyMap<string, FieldGpuScalarFrame>;
  channelOutputs: ReadonlyMap<string, string>;
  dormantPolicies: ReadonlyMap<string, DormantPolicy>;
  policyRevisions: ReadonlyMap<string, number>;
  /** The range each grid's view roots span; the descriptor does not publish it. */
  viewLattices: ReadonlyMap<string, Lattice>;
  computeTopology: string;
  packedParameterBytes: number;
  packedInputBytes: number;
  /** Exact published thermal closures and their addresses in the accepted resident input buffer. */
  heat?: PreparedFieldProgram['heat'];
  frozenMedium?: ReadonlySet<string>;
  /** Where each emitter has been over the last minute; the exact view's Doppler solves on it. */
  emitterHistory: EmitterHistory;
};
const noSteadyEmitterNote = 'No steady emitter to lock onto: this grid has no phase to show.';
const fasterThanWavesNote =
  "An emitter is moving faster than the waves: this view can't show its shock wave. A wave grid can.";
/** Whether an emitter among these instructions has a stretch of its recorded path at or above the wave speed. */
function fasterThanWaves(prepared: PreparedFieldProgram, closure: readonly number[]): boolean {
  return prepared.descriptors.some(
    (entry) => entry.kind === 'complex-emitter' && entry.history?.fast && closure.includes(entry.instruction),
  );
}
/** Every emitter's world position, which its recorded path follows. */
function emitterPositions(
  index: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
): ReadonlyMap<string, Readonly<{ x: number; y: number }>> {
  const positions = new Map<string, Readonly<{ x: number; y: number }>>();
  for (const node of index.values()) {
    const frame = frames.get(node.id);
    if (frame && node.kind === 'complex-field' && node.producer.kind === 'emitter') {
      positions.set(node.id, { x: frame.x, y: frame.y });
    }
  }
  return positions;
}
/**
 * The emitters of a grid's bound `emitters` group that are enabled with every ancestor, at their world poses: the ones
 * an exact view of the group shows. Under symmetry each also drives the grid through its mirror images as real
 * emitters (fx-9awl1): the image at c + M(p - c), id `id#k`, with the amplitude times the image's sign.
 */
export function gridEmitters(
  document: FieldDocument,
  node: GridFieldObject,
  frames: ReadonlyMap<string, CompositionFrame>,
  enabledOverrides?: ReadonlyMap<string, boolean>,
): GridEmitter[] {
  const role = gridSolverRows[node.grid.solver].roles.find((item) => item.kind === 'emitters'),
    target = role && node.grid.inputs[role.key]?.object,
    found: GridEmitter[] = [],
    images = mirrorImages(document.symmetry);
  for (const { id, producer } of drivingEmitters(document.root, target, enabledOverrides)) {
    const world = frames.get(id)!;
    images.forEach((image, k) => {
      found.push(
        k === 0
          ? { id, producer, world }
          : {
              id: `${id}#${k}`,
              producer:
                image.sign === 1
                  ? producer
                  : { ...producer, amplitude: [-producer.amplitude[0], -producer.amplitude[1]] },
              world: { ...world, ...mirrorPoint(world, image) },
            },
      );
    });
  }
  return found;
}
/** Each grid's published outputs at a word offset of the shared `gridOutputs`, in tree order. */
function gridOutputLayout(
  document: FieldDocument,
): Readonly<{ offsets: ReadonlyMap<string, number>; words: number }> {
  const offsets = new Map<string, number>();
  let words = 0;
  for (const { node } of sceneGrids(document)) {
    offsets.set(node.id, words);
    words += gridOutputWords(node);
  }
  return { offsets, words };
}
function failure(error: unknown, code: FieldSessionFailure['code'] = 'execution'): FieldSessionFailure {
  return {
    code: error instanceof FieldSessionError ? error.code : code,
    message: error instanceof Error ? error.message : String(error),
  };
}
function indexTree(document: FieldDocument): ReadonlyMap<string, FieldObjectDefinition> {
  const index = new Map<string, FieldObjectDefinition>();
  const visit = (node: FieldObjectDefinition) => {
    index.set(node.id, node);
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(document.root);
  return index;
}
function assertRemovedOutputsUnused(workspace: MainWorkspace, removedIds: readonly string[]): void {
  const removed = new Set(removedIds);
  if (!removed.size) {
    return;
  }
  for (const id of removed) {
    if (workspace.scalarAggregate === id) {
      throw Error(`Cannot remove '${id}': the designated scalar aggregate is still referenced`);
    }
    if (workspace.viewState.views.some((view) => view.subject.object === id)) {
      throw Error(`Cannot remove '${id}': a view consumes its output`);
    }
  }
}

function cleanRemovedWorkspaceReferences(
  workspace: MainWorkspace,
  removedIds: readonly string[],
): MainWorkspace {
  const removed = new Set(removedIds);
  if (!removed.size) {
    return workspace;
  }
  const copy = copyMainWorkspace(workspace);
  return { ...copy, selection: copy.selection.filter((id) => !removed.has(id)) };
}

function assertMotionGeometry(
  node: SpatialObjectBase,
  frame: CompositionFrame,
  velocity: Readonly<{ x: number; y: number }>,
  orbit: FieldObjectDefinition['orbit'],
  wander: FieldObjectDefinition['wander'],
  mode: ReturnType<typeof resolveCompositionMotion>,
  label: string,
): void {
  const domain = node.domain ?? identityCompositionFrame,
    inverse = inverseCompositionFrame(domain),
    point = compositionTransformPoint(inverse, frame.x, frame.y),
    localVelocity = compositionTransformVector(inverse, velocity.x, velocity.y),
    actor: MotionActor = {
      id: node.id,
      name: node.name,
      x: point.x,
      y: point.y,
      vx: localVelocity.x,
      vy: localVelocity.y,
      radius: frame.size / domain.size,
      ...(orbit ? { orbit: transformCompositionOrbit(orbit, inverse) } : {}),
      ...(wander ? { wander: transformCompositionWander(wander, inverse) } : {}),
    };
  snapCompositionMotionRoundoff(actor);
  if (
    ![actor.x, actor.y, actor.vx, actor.vy].every(Number.isFinite) ||
    actor.x < 0 ||
    actor.x > 1 ||
    actor.y < 0 ||
    actor.y > 1
  ) {
    throw Error(`Spatial target '${node.id}' ${label} center is outside its motion domain`);
  }
  if (mode.mode === 'attract' && (!Number.isFinite(actor.radius) || actor.radius <= 0)) {
    throw Error(`Spatial target '${node.id}' ${label} has an invalid motion radius`);
  }
  if (mode.mode === 'orbit' && actor.orbit) {
    orbitalPosition(actor.orbit);
  }
  if (mode.mode === 'wander' && actor.wander) {
    validateWanderRegion(actor.wander);
  }
}

function assertSpatialTargetMotionGeometry(
  root: MotionGroup,
  state: SpatialRuntimeState,
  changes: readonly SpatialDefinitionChange[],
): void {
  const wanted = new Set(changes.map(({ after }) => after.id)),
    activeMotions = new Map<string, ReturnType<typeof resolveCompositionMotion>>();
  const visit = (group: MotionGroup, inherited: ReturnType<typeof resolveCompositionMotion>): void => {
    if (!group.enabled) {
      return;
    }
    const members = resolveCompositionMotion(group.memberMotion, inherited);
    for (const child of group.children) {
      if (!child.enabled) {
        continue;
      }
      const motion = resolveCompositionMotion(child.motion, members);
      if (wanted.has(child.id)) {
        activeMotions.set(child.id, motion);
      }
      if (child.children) {
        visit(child as MotionGroup, members);
      }
    }
  };
  visit(root, { mode: 'still', settings: defaultMotionSettings });

  for (const { after } of changes) {
    const motion = activeMotions.get(after.id);
    if (!motion || motion.mode === 'still') {
      continue;
    }
    const pose = state.poses[after.id];
    if (!pose) {
      throw Error(`Missing runtime pose '${after.id}'`);
    }
    assertMotionGeometry(
      after,
      after.frame,
      after.initialVelocity,
      after.orbit,
      after.wander,
      motion,
      'authored',
    );
    assertMotionGeometry(after, pose.frame, pose.velocity, pose.orbit, pose.wander, motion, 'runtime');
  }
}
/** Auto and the histogram measure the scene square on this grid whatever the density or view. */
const statisticsLattice = squareLattice(64);
/** A view root carries its grid and the density that sets its published step (the lattice may coarsen it). */
const loopDerivatives = ['curl', 'divergence'] as const;
type LoopDerivative = (typeof loopDerivatives)[number];
type RootRequest = RequestedFieldRef &
  Readonly<{
    statistics?: true;
    grid?: string;
    samples?: number;
    loopDerivative?: LoopDerivative;
  }>;
const loopRootKey = (name: LoopDerivative) => `loop-probe:${name}`;
function loopNativeRoots(requests: readonly RootRequest[], program: OrderedFieldProgram) {
  const roots = new Map<string, number>();
  requests.forEach(({ loopDerivative }, i) => {
    if (loopDerivative) {
      roots.set(loopRootKey(loopDerivative), program.requests[i].nativeRoot);
    }
  });
  return roots;
}
const publishedKey = (grid: string, ref: FieldRef) => `${grid}|${fieldRefKey(ref)}`;
type ScalarChannel = Readonly<{
  key: string;
  ref: FieldRef<ScalarSelection>;
  policy: ScalarPolicy;
  grid: string;
}>;
/** Each view's scalar state, keyed by (view, quantity): one per scalar quantity its layers read. */
function scalarChannels(workspace: MainWorkspace, available: OutputAvailable): ScalarChannel[] {
  return workspace.viewState.views.flatMap((view) =>
    viewScalars(view, available).map((ref) => ({
      key: scalarChannelKey(view.id, ref),
      ref,
      policy: policyOf(view, ref),
      grid: viewGridKey(workspace, view),
    })),
  );
}
/** Every scalar ref gets one statistics root; each grid gets a root per output its views show. */
function requestsFor(
  workspace: MainWorkspace,
  lattices: ReadonlyMap<string, Lattice>,
  available: OutputAvailable,
  views = activeViews(workspace),
  includeLoop = true,
): RootRequest[] {
  const statistics = new Map<string, FieldRef>(),
    viewed = new Map<string, RootRequest>();
  const add = (grid: string, samples: number, ref: FieldRef) => {
    const lattice = lattices.get(grid)!;
    viewed.set(publishedKey(grid, ref), { ref, lattice, grid, samples });
    if (typeOf(ref) === 'scalar') {
      statistics.set(fieldRefKey(ref), ref);
    }
  };
  for (const view of views) {
    const grid = viewGridKey(workspace, view),
      samples = viewSamples(workspace, view);
    add(grid, samples, view.subject);
    for (const scalar of viewScalars(view, available)) {
      add(grid, samples, scalar);
    }
    const { ribbons } = drawnQuantities(drawnLook(view), view.subject, available);
    if (ribbons) {
      add(grid, samples, ribbons);
    }
    for (const reading of drawnNumericReadings(view, available)) {
      if (typeOf(reading) === 'angle') {
        add(grid, samples, reading);
      }
    }
  }
  const loop = workspace.probes.loop;
  const loopView = includeLoop && loop && views.find(({ id }) => id === loop.view);
  const vector = loopView && loopView.subject;
  const loopRoots: RootRequest[] = [];
  if (
    loopView &&
    vector &&
    available(vector) &&
    ((vector.output === 'velocity' && !vector.derive) ||
      (vector.output === 'named' && vector.kind === 'vector' && !vector.derive))
  ) {
    const h = lattices.get(viewGridKey(workspace, loopView))!.h;
    for (const op of loopDerivatives) {
      loopRoots.push({
        ref: { ...vector, derive: [{ op }] },
        lattice: { i0: 0, j0: 0, nx: 2, ny: 2, h },
        loopDerivative: op,
      });
    }
  }
  return [
    ...[...statistics.values()].map((ref) => ({
      ref,
      lattice: statisticsLattice,
      statistics: true as const,
    })),
    ...viewed.values(),
    ...loopRoots,
  ];
}
function availableOutputs(index: ReadonlyMap<string, FieldObjectDefinition>): OutputAvailable {
  return (ref) => fieldOutputAvailable(index, ref);
}
function sameLattice(a: Lattice, b: Lattice): boolean {
  return a.i0 === b.i0 && a.j0 === b.j0 && a.nx === b.nx && a.ny === b.ny && a.h === b.h;
}
function sameLattices(a: ReadonlyMap<string, Lattice>, b: ReadonlyMap<string, Lattice>): boolean {
  return (
    a.size === b.size && [...a].every(([grid, lattice]) => b.has(grid) && sameLattice(lattice, b.get(grid)!))
  );
}
/** Request indexes by published key (grid and ref): the root on the grid and the ref's statistics root. */
function rootsByRef(requested: readonly RootRequest[]) {
  const statisticsOf = new Map<string, number>(),
    rootsOf = new Map<string, { grid: string; view: number; statistics?: number }>();
  requested.forEach((item, i) => {
    if (item.statistics) {
      statisticsOf.set(fieldRefKey(item.ref), i);
    }
  });
  requested.forEach((item, i) => {
    if (!item.statistics && !item.loopDerivative) {
      rootsOf.set(publishedKey(item.grid!, item.ref), {
        grid: item.grid!,
        view: i,
        statistics: statisticsOf.get(fieldRefKey(item.ref)),
      });
    }
  });
  return rootsOf;
}
function prepareNativeAnalyticDisplays(
  document: FieldDocument,
  index: ReadonlyMap<string, FieldObjectDefinition>,
  program: OrderedFieldProgram,
  prepared: ReturnType<typeof prepareFieldProgram>,
): ReadonlyMap<number, NativeAnalyticDisplayPreparation> {
  const displays = new Map<number, NativeAnalyticDisplayPreparation>();
  program.roots.forEach((root, rootIndex) => {
    const membership = prepareFieldScalarDiagnostics(document, index, program, rootIndex),
      wavePhaseMembership =
        root.nativeOutput.nativeKind === 'scalar'
          ? prepareFieldWavePhaseDiagnostics(document, index, program, rootIndex)
          : undefined,
      preparation = prepareFieldDisplayWgsl(prepared, rootIndex, membership, wavePhaseMembership),
      sources = membership.eligible
        ? membership.members.map(({ object, selection }) => {
            const source = index.get(object);
            if (source?.kind === 'field' && source.producer.kind === 'influence') {
              return { id: source.id, ...(source.color === undefined ? {} : { color: source.color }) };
            }
            if (
              source?.kind === 'complex-field' &&
              source.producer.kind === 'orbital' &&
              selection.kind === 'scalar' &&
              selection.output === 'amplitude' &&
              selection.projection === 'density-influence'
            ) {
              return { id: source.id };
            }
            if (
              selection.kind === 'scalar' &&
              selection.output === 'value' &&
              'projection' in selection &&
              selection.projection === 'shape-influence'
            ) {
              if (source?.kind === 'field' && source.producer.kind === 'shape') {
                return { id: source.id, ...(source.color === undefined ? {} : { color: source.color }) };
              }
              if (
                source?.kind === 'group' &&
                source.aggregate?.kind === 'scalar' &&
                source.aggregate.units === 'world'
              ) {
                return { id: source.id };
              }
            }
            throw Error(`Scalar diagnostic source '${object}' has no admitted influence color`);
          })
        : [];
    displays.set(rootIndex, { preparation, sources });
  });
  return displays;
}
function sameNames(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((name) => b.has(name));
}
/** `state` with the merges (removed objects, absorbed strengths) of `merged`: what a program packs while it lags. */
function withMerges(state: SpatialRuntimeState, merged: SpatialRuntimeState): SpatialRuntimeState {
  if (merged === state) {
    return state;
  }
  const poses = { ...state.poses };
  for (const [id, pose] of Object.entries(poses)) {
    const then = merged.poses[id];
    // An unchanged pose keeps its identity: `drawnPoses` blends only poses the last slice produced.
    if (pose.removed === then?.removed && pose.absorbedStrength === then?.absorbedStrength) {
      continue;
    }
    const { removed: _removed, absorbedStrength: _absorbed, ...rest } = pose;
    poses[id] = {
      ...rest,
      ...(then?.removed ? { removed: true } : {}),
      ...(then?.absorbedStrength === undefined ? {} : { absorbedStrength: then.absorbedStrength }),
    };
  }
  return { ...state, poses };
}
function canReuseAnalyticDisplays(
  current: Scene,
  prepared: ReturnType<typeof prepareFieldProgram>,
  packed: ReturnType<typeof prepareFieldWgsl>,
) {
  const program = prepared.program,
    previous = current.program;
  if (
    current.computeTopology !== packed.topologyKey ||
    current.packedParameterBytes !== packed.params.byteLength ||
    current.packedInputBytes !== packed.inputBufferByteLength ||
    previous.instructions.length !== program.instructions.length ||
    previous.roots.length !== program.roots.length ||
    previous.instructions.some(
      (instruction, index) =>
        instruction.id !== program.instructions[index].id ||
        instruction.kind !== program.instructions[index].kind,
    ) ||
    previous.roots.some((root, index) => {
      const next = program.roots[index];
      const shapeRingChanged =
        program.instructions[next.instruction].kind === 'shape' &&
        (current.analyticDisplays.get(index)?.preparation.exactRingShape !== undefined) !==
          prepared.descriptors.some(
            (descriptor) =>
              descriptor.instruction === next.instruction &&
              descriptor.kind === 'shape' &&
              descriptor.exactDepth,
          );
      return (
        root.object !== next.object ||
        root.instruction !== next.instruction ||
        root.sampleOffset !== next.sampleOffset ||
        JSON.stringify(root.lattice) !== JSON.stringify(next.lattice) ||
        JSON.stringify(root.nativeSelection) !== JSON.stringify(next.nativeSelection) ||
        shapeRingChanged
      );
    })
  ) {
    return false;
  }
  const cached = current.analyticDisplays.values().next().value?.preparation.residentInputs;
  if (!cached) {
    return prepared.residentInputs.length === 0;
  }
  // Numeric input frames live in the new parameter loan; compare layout/identity here.
  return (
    cached.length === prepared.residentInputs.length &&
    cached.every((input, index) => {
      const next = prepared.residentInputs[index];
      return (
        input.id === next.id &&
        input.instruction === next.instruction &&
        input.wordOffset === next.wordOffset &&
        input.samples === next.samples &&
        input.dimensions[0] === next.dimensions[0] &&
        input.dimensions[1] === next.dimensions[1]
      );
    })
  );
}
function requestSignature(requested: readonly RootRequest[], channels: readonly ScalarChannel[]) {
  return JSON.stringify([
    requested.map((item) => [
      fieldRefKey(item.ref),
      item.grid ?? null,
      item.statistics === true,
      item.loopDerivative,
    ]),
    channels.map(({ key }) => key),
  ]);
}
function appearanceAvailability(
  ref: FieldRef,
  output: FieldOutputDescriptor,
  display: NativeAnalyticDisplayPreparation | undefined,
): NonNullable<FieldSessionOutput['appearanceAvailability']> {
  const nativeScalar =
      typeOf(ref) === 'scalar' &&
      output.reconstruction.kind !== 'after-reconstruction' &&
      display !== undefined,
    scalarDiagnostics = display?.preparation.scalarDiagnostics,
    waveDiagnostics = display?.preparation.wavePhaseDiagnostics;
  return {
    sourceColors: !nativeScalar
      ? 'Source colors require an eligible native scalar influence root.'
      : scalarDiagnostics === undefined
        ? 'Source colors require authored diagnostic membership.'
        : scalarDiagnostics.eligible
          ? null
          : scalarDiagnostics.reason,
    wavePhase: !nativeScalar
      ? 'Wave phase shading requires a native scalar influence field.'
      : waveDiagnostics && waveDiagnostics.members.length > 0
        ? null
        : 'Wave phase shading needs an enabled wave source in this scalar field.',
  };
}
function scalarPolicyKeys(workspace: MainWorkspace, available: OutputAvailable) {
  return new Set(
    workspace.viewState.views.flatMap((view) =>
      viewScalarPolicyQuantities(view, available).map((ref) => scalarChannelKey(view.id, ref)),
    ),
  );
}
/** Whether two policies finalize alike: Auto's settings and Breathe. */
function sameFinalizeSettings(a: ScalarPolicy, b: ScalarPolicy) {
  return (
    a.autoThreshold === b.autoThreshold &&
    a.rangeMode === b.rangeMode &&
    a.autoRule === b.autoRule &&
    a.autoFraction === b.autoFraction &&
    a.attackSeconds === b.attackSeconds &&
    a.holdSeconds === b.holdSeconds &&
    a.memorySeconds === b.memorySeconds &&
    a.breathe?.amount === b.breathe?.amount &&
    a.breathe?.period === b.breathe?.period
  );
}
/** A rule change or ticking Auto level re-fits at once, since the memory would otherwise belong to the old rule. */
function autoRefit(before: ScalarPolicy, after: ScalarPolicy) {
  return before.autoRule !== after.autoRule || (!before.autoThreshold && after.autoThreshold);
}
function policyUpdates(command: FieldSessionCommand): ReadonlyMap<string, FieldScalarPolicyUpdate> {
  const result = new Map<string, FieldScalarPolicyUpdate>();
  if (command.kind !== 'workspace' && command.kind !== 'edit') {
    return result;
  }
  for (const update of command.policyUpdates ?? []) {
    const key = update.channel;
    if (
      typeof key !== 'string' ||
      result.has(key) ||
      !Number.isSafeInteger(update.revision) ||
      update.revision < 0 ||
      (update.threshold !== undefined && !Number.isFinite(update.threshold)) ||
      (update.bounds !== undefined &&
        (!Number.isFinite(update.bounds.min) ||
          !Number.isFinite(update.bounds.max) ||
          update.bounds.min >= update.bounds.max))
    ) {
      throw Error('Invalid or duplicate scalar policy update');
    }
    result.set(key, update);
  }
  return result;
}
function scalarConfig(
  policy: ScalarPolicy,
  time: number,
  sceneSeconds: number,
  reset: boolean,
  update?: FieldScalarPolicyUpdate,
): FieldGpuScalarFrameConfig {
  return {
    rule: policy.autoRule,
    fraction: policy.autoFraction,
    attackSeconds: policy.attackSeconds,
    holdSeconds: policy.holdSeconds,
    memorySeconds: policy.memorySeconds,
    autoRange: policy.rangeMode === 'auto',
    autoLevel: policy.autoThreshold,
    sceneSeconds,
    breatheOffset: breatheOffset(policy, time),
    reset,
    threshold: update?.threshold ?? policy.threshold,
    bounds: update?.bounds ?? policy.bounds,
    applyManualThreshold: update?.threshold !== undefined,
    applyManualBounds: update?.bounds !== undefined,
  };
}
function policyRevisionMap(
  workspace: MainWorkspace,
  available: OutputAvailable,
  updates: ReadonlyMap<string, FieldScalarPolicyUpdate>,
  previous?: Scene,
) {
  const keys = scalarPolicyKeys(workspace, available);
  const result = new Map([...(previous?.policyRevisions ?? [])].filter(([key]) => keys.has(key)));
  for (const [key, update] of updates) {
    if (!keys.has(key) || update.revision < (result.get(key) ?? 0)) {
      throw Error('Scalar policy update targets a missing output or stale revision');
    }
    result.set(key, update.revision);
  }
  return result;
}
function scalarIdentity(
  channel: string,
  output: FieldRef<ScalarSelection>,
  descriptor: FieldOutputDescriptor,
  target: FieldGeneration,
  time: number,
  revision: number,
) {
  return {
    channel,
    generation: target,
    time,
    output,
    latticeId: descriptor.lattice.id,
    policyRevision: revision,
  };
}
function scalarReset(
  previous: FieldOutputDescriptor | undefined,
  next: FieldOutputDescriptor,
  replacement: boolean,
) {
  return (
    replacement ||
    !previous ||
    previous.units !== next.units ||
    JSON.stringify(previous.reconstruction) !== JSON.stringify(next.reconstruction)
  );
}
function mergePolicyUpdate(
  prior: FieldScalarPolicyUpdate | undefined,
  next: FieldScalarPolicyUpdate | undefined,
) {
  if (!next) {
    return prior;
  }
  const threshold = next.threshold ?? prior?.threshold,
    bounds = next.bounds ?? prior?.bounds;
  return {
    channel: next.channel,
    revision: next.revision,
    ...(threshold === undefined ? {} : { threshold }),
    ...(bounds === undefined ? {} : { bounds }),
  };
}
/** What a view shows, as published on its grid. */
/** What decides the display shaders of the active views: their Look, X-ray and contour mode. */
function drawnShading(workspace: MainWorkspace): string {
  return JSON.stringify(
    activeViews(workspace).map((view) => [view.id, view.look, view.xray, subjectContourMode(view)]),
  );
}
/** What a program needs compiled before it can draw (`compileAhead`). */
type CompileTarget = Readonly<{
  workspace: MainWorkspace;
  requested: readonly RootRequest[];
  program: OrderedFieldProgram;
  analyticDisplays: ReadonlyMap<number, NativeAnalyticDisplayPreparation>;
  /** The evaluator's code; absent where the drawn program stays. */
  evaluatorCode?: string;
  rootKind(nativeRoot: number): number;
  /** Each grid's bound role libraries, for the grids that keep their adapter. */
  mediumRoles?: ReadonlyMap<string, GridMedium['roles']>;
  /** The solvers of grids the commit creates, whose pipelines the new adapters take. */
  newSolvers?: readonly GridSolver[];
}>;
/** Each role's bound library per grid, absent where it is unbound, disabled or the grid is not compiled (frozen, Painted). */
function gridMediumRolesOf(
  grids: ReturnType<typeof sceneGrids>,
  prepared: Readonly<{ bound: ReadonlyMap<string, string> }>,
): Map<string, GridMedium['roles']> {
  return new Map(
    grids.map(({ node }) => [
      node.id,
      gridMediumRoles(node.grid.solver).map((role) => {
        const input = node.grid.inputs[role.key];
        return input && prepared.bound.get(input.object);
      }),
    ]),
  );
}
function viewOutput(
  current: Pick<Scene, 'workspace' | 'outputs'>,
  id: number,
  source?: 'threshold' | FieldRef,
) {
  const view = activeView(current.workspace, id);
  if (!view) {
    return undefined;
  }
  const grid = viewGridKey(current.workspace, view);
  const ref =
    source === 'threshold'
      ? viewThresholdQuantity(view, (ref) => current.outputs.has(publishedKey(grid, ref)))
      : (source ?? view.subject);
  const published = ref && current.outputs.get(publishedKey(grid, ref));
  return ref && published ? { ref, published } : undefined;
}
function recordingOutput(current: Scene, id: number) {
  const view = activeView(current.workspace, id);
  const ref = view && drawnNumericReadings(view, availableOutputs(current.index))[0];
  return ref && viewOutput(current, id, ref);
}
function recordingContextFor(current: Scene, streamId: number): FieldSessionRecordingContext | undefined {
  const point = current.workspace.probes.point;
  if (!current.workspace.probes.recording || !point) {
    return undefined;
  }
  const target = recordingOutput(current, point.view);
  if (!target) {
    return undefined;
  }
  const output = target.published;
  const outputDescriptor = structuredClone(output.value.descriptor);
  return Object.freeze({
    streamId,
    output: Object.freeze(structuredClone(target.ref)),
    descriptor: outputDescriptor,
    latticeId: outputDescriptor.lattice.id,
    point: Object.freeze([...point.position]) as readonly [number, number],
  });
}
function recordingContextKey(stream: FieldSessionRecordingContext): string {
  return JSON.stringify([fieldRefKey(stream.output), stream.point, stream.descriptor]);
}
function recordingContextForError(
  current: Scene,
  streamId: number,
): FieldSessionRecordingContext | undefined {
  const point = current.workspace.probes.point;
  if (!current.workspace.probes.recording || !point) {
    return undefined;
  }
  const target = recordingOutput(current, point.view);
  if (!target) {
    return undefined;
  }
  const output = target.published;
  return Object.freeze({
    streamId,
    output: Object.freeze(structuredClone(target.ref)),
    descriptor: structuredClone(output.value.descriptor),
    latticeId: output.value.descriptor.lattice.id,
    point: Object.freeze([...point.position]) as readonly [number, number],
  });
}
type UpdateTimingPhase = Exclude<keyof FieldSessionUpdateTimings, 'basis'>;
type MutableUpdateTimings = {
  basis: 'update-wall';
} & { -readonly [K in UpdateTimingPhase]?: number };
function addUpdateTiming(timings: MutableUpdateTimings, phase: UpdateTimingPhase, started: number) {
  timings[phase] = (timings[phase] ?? 0) + performance.now() - started;
}
const outputKey = (output: OutputReport) => `${output.format}/${output.colorSpace}/${output.toneMapping}`;
function presentationTarget(surface: Surface, raster: ViewRaster) {
  if (surface.canvas.width !== raster.width) {
    surface.canvas.width = raster.width;
  }
  if (surface.canvas.height !== raster.height) {
    surface.canvas.height = raster.height;
  }
  return surface.presentation.getCurrentTexture();
}

type RecordingRecordMetadata = Omit<FieldSessionRecordingObservation, 'value'> &
  Readonly<{ phaseAvailable: boolean }>;
type RecordingStream = {
  context: FieldSessionRecordingContext;
  ring: FieldGpuScalarRecordingRing;
  sequence: number;
  pending: RecordingRecordMetadata[];
  inFlight?: Promise<void>;
  failed: boolean;
  closed: boolean;
};
/** Everything on this instance is serialised, so a failing GPU promise would stall the queue; one deadline per operation. */
const operationLimitMs = 120000;
const operationTimeoutFailure = {
  code: 'execution',
  message: 'Field execution stopped responding; reload the surface and explicitly reset the recipe',
} as const;
let nextSession = 0;

export type FieldSessionApi = {
  readonly ready: Promise<FieldSessionCapabilities>;
  replace(document: FieldDocument, workspace: MainWorkspace): Promise<FieldSessionCommit>;
  /** `replace` that does not wait for shaders; answers `compiling` like `editAhead`, and the caller asks again. */
  replaceAhead(
    document: FieldDocument,
    workspace: MainWorkspace,
  ): Promise<FieldSessionCommit | FieldSessionCompiling>;
  edit(
    operations: readonly FieldEditOperation[],
    workspace?: MainWorkspace,
    spatialReplay?: 'restart-affected',
    policyUpdates?: readonly FieldScalarPolicyUpdate[],
    history?: true,
  ): Promise<FieldSessionCommit>;
  /**
   * `edit` that does not wait for shaders: when the new program's pipelines are not compiled it starts them, changes
   * nothing and answers `compiling`, so the caller keeps advancing and drawing the scene as it is and sends the edit
   * again when `ready` settles.
   */
  editAhead(
    operations: readonly FieldEditOperation[],
    workspace?: MainWorkspace,
    spatialReplay?: 'restart-affected',
    policyUpdates?: readonly FieldScalarPolicyUpdate[],
    history?: true,
  ): Promise<FieldSessionCommit | FieldSessionCompiling>;
  /** `snap` re-fits Auto to the field as it is now: after a finished edit, and for Fit colors now. */
  setWorkspace(
    workspace: MainWorkspace,
    policyUpdates?: readonly FieldScalarPolicyUpdate[],
    snap?: AutoSnap,
  ): Promise<FieldSessionWorkspaceResult>;
  /** `setWorkspace` that does not wait for the shaders its views' new Looks need; answers `compiling` like `editAhead`. */
  setWorkspaceAhead(
    workspace: MainWorkspace,
    policyUpdates?: readonly FieldScalarPolicyUpdate[],
    snap?: AutoSnap,
  ): Promise<FieldSessionWorkspaceResult | FieldSessionCompiling>;
  /** `input` holds dragged objects and launches released ones (fx-oi6xf). */
  advance(seconds: number, cursor?: WorldCursor, input?: SpatialMotionInput): Promise<FieldSessionCommit>;
  /**
   * Live input to a grid: Restart, then drops at world positions, then an event its solver knows. Drops and `start` set
   * off a grid that waits. It applies before the next slices, adds no
   * history and shows even while paused.
   */
  gridInput(
    id: string,
    input: Readonly<{ restart?: boolean; pokes?: readonly GridPoke[]; event?: string; start?: true }>,
  ): Promise<FieldSessionCommit>;
  /**
   * Restart time: the current document and workspace from time 0. Poses start over, every grid restarts, Auto
   * re-fits and recording starts a new stream. Adds no history. A Loop lap does the same inside `advance`, as `keep`.
   */
  restartTime(mode?: RestartMode): Promise<FieldSessionCommit>;
  resetRecording(): Promise<FieldSessionRecordingResetResult>;
  /** Draws every visible surface if anything changed since the last draw; undefined when nothing did. */
  draw(): Promise<FieldFrame | undefined>;
  /**
   * Forces a draw of the scene showing and copies each view's canvas into `overlay` at its place over it, in the
   * draw's own task after that view's submit. False when nothing was drawn. Serialised before later operations,
   * so a replacement queued after it replaces the scene only once the copy is made.
   * Optional artwork draws immediately afterward in the submitted pane's CSS coordinates.
   */
  captureNextDraw(overlay: HTMLCanvasElement, options?: FieldCaptureOptions): Promise<boolean>;
  /** The capture is serialised with every other operation; the read after it is not. */
  observe(spec: FieldSessionObserveSpec, basisDocument: number): Promise<FieldSessionCapturedObservation>;
  observeLoop(probe: LoopProbe, revision: number, basisDocument: number): Promise<FieldSessionLoopCapture>;
  loopProbeLattice(view: number): Lattice | undefined;
  /** Copies a native Wave node rectangle in the observation FIFO, then maps it outside the command queue. */
  captureWaveRectangle(request: WaveRectangleRequest): Promise<WaveRectangleCapture>;
  /** Read a focus behind the accepted Index lens from its native mean-square plane, even when Show uses Value. */
  observeLensFocus(view: number, basisDocument: number): Promise<FieldLensFocusObservation | null>;
  attachView(surface: FieldSurfaceId, canvas: HTMLCanvasElement): Promise<void>;
  detachView(surface: FieldSurfaceId): Promise<void>;
  resizeView(surface: FieldSurfaceId, raster: ViewRaster): void;
  viewRevision(surface: FieldSurfaceId): number;
  /** A hidden surface keeps its attachment and raster but is not planned, so it costs no GPU time. */
  setViewVisible(surface: FieldSurfaceId, visible: boolean): void;
  /** Covered surfaces skip raster work only when both requested and displayed layouts cover them. */
  setViewCoverage(surface: FieldSurfaceId, requestedCovered: boolean, displayedCovered: boolean): void;
  setProfiling(enabled: boolean): void;
  /** The app's display setting. HDR output follows it; SDR output ignores the headroom. */
  setDisplay(display: DisplaySettings): void;
  /** Lays new food into the pans of a stove, as hot as they are. Adds no history. */
  freshFood(): void;
  dispose(): void;
};
/**
 * The execution instance. GPU context, evaluator, queries, scene, surfaces and recording streams live
 * here, on the thread that presents; `generation.session` is one instance's lifetime.
 */
export class FieldSession implements FieldSessionApi {
  readonly ready: Promise<FieldSessionCapabilities>;
  private readonly instance: FieldSessionApi;
  constructor(canvas: HTMLCanvasElement, options: FieldSessionOptions = {}) {
    this.instance = createFieldSession(canvas, options);
    this.ready = this.instance.ready;
  }
  replace(...args: Parameters<FieldSessionApi['replace']>) {
    return this.instance.replace(...args);
  }
  edit(...args: Parameters<FieldSessionApi['edit']>) {
    return this.instance.edit(...args);
  }
  editAhead(...args: Parameters<FieldSessionApi['editAhead']>) {
    return this.instance.editAhead(...args);
  }
  replaceAhead(...args: Parameters<FieldSessionApi['replaceAhead']>) {
    return this.instance.replaceAhead(...args);
  }
  setWorkspaceAhead(...args: Parameters<FieldSessionApi['setWorkspaceAhead']>) {
    return this.instance.setWorkspaceAhead(...args);
  }
  setWorkspace(...args: Parameters<FieldSessionApi['setWorkspace']>) {
    return this.instance.setWorkspace(...args);
  }
  advance(...args: Parameters<FieldSessionApi['advance']>) {
    return this.instance.advance(...args);
  }
  gridInput(...args: Parameters<FieldSessionApi['gridInput']>) {
    return this.instance.gridInput(...args);
  }
  restartTime(...args: Parameters<FieldSessionApi['restartTime']>) {
    return this.instance.restartTime(...args);
  }
  resetRecording() {
    return this.instance.resetRecording();
  }
  draw() {
    return this.instance.draw();
  }
  captureNextDraw(...args: Parameters<FieldSessionApi['captureNextDraw']>) {
    return this.instance.captureNextDraw(...args);
  }
  observe(...args: Parameters<FieldSessionApi['observe']>) {
    return this.instance.observe(...args);
  }
  loopProbeLattice(view: number) {
    return this.instance.loopProbeLattice(view);
  }
  observeLoop(...args: Parameters<FieldSessionApi['observeLoop']>) {
    return this.instance.observeLoop(...args);
  }
  captureWaveRectangle(request: WaveRectangleRequest) {
    return this.instance.captureWaveRectangle(request);
  }
  observeLensFocus(...args: Parameters<FieldSessionApi['observeLensFocus']>) {
    return this.instance.observeLensFocus(...args);
  }
  attachView(...args: Parameters<FieldSessionApi['attachView']>) {
    return this.instance.attachView(...args);
  }
  detachView(...args: Parameters<FieldSessionApi['detachView']>) {
    return this.instance.detachView(...args);
  }
  resizeView(...args: Parameters<FieldSessionApi['resizeView']>) {
    this.instance.resizeView(...args);
  }
  viewRevision(...args: Parameters<FieldSessionApi['viewRevision']>) {
    return this.instance.viewRevision(...args);
  }
  setViewVisible(...args: Parameters<FieldSessionApi['setViewVisible']>) {
    this.instance.setViewVisible(...args);
  }
  setViewCoverage(...args: Parameters<FieldSessionApi['setViewCoverage']>) {
    this.instance.setViewCoverage(...args);
  }
  setProfiling(...args: Parameters<FieldSessionApi['setProfiling']>) {
    this.instance.setProfiling(...args);
  }
  setDisplay(...args: Parameters<FieldSessionApi['setDisplay']>) {
    this.instance.setDisplay(...args);
  }
  freshFood() {
    this.instance.freshFood();
  }
  dispose() {
    this.instance.dispose();
  }
}

type HeatReading = Pick<FieldSubmittedView, 'pans' | 'temperatures' | 'house'>;
/** What the gauges of these scenes read of their grid, and how often in scene seconds; a house needs every plane. */
const heatGauges: Partial<Record<ObjectAppearance, Readonly<{ all: boolean; every: number }>>> = {
  stove: { all: false, every: 0.1 },
  window: { all: false, every: 0.1 },
  'heat-sink': { all: false, every: 0.1 },
  house: { all: true, every: 0.4 },
};
function heatGauge(appearance: ObjectAppearance, nx: number, ny: number, size: number) {
  if (appearance === 'house') {
    const read = createHouseGauge(nx, ny, size);
    return (planes: Float32Array): HeatReading => ({ house: read(planes) });
  }
  if (appearance === 'stove') {
    const pans = createPanGauge(nx, ny, size);
    return (temperature: Float32Array, time: number): HeatReading => ({ pans: pans(temperature, time) });
  }
  const read = createThermometers(appearance, nx, ny, size);
  return (temperature: Float32Array): HeatReading => ({ temperatures: read(temperature) });
}

function createFieldSession(canvas: HTMLCanvasElement, options: FieldSessionOptions): FieldSessionApi {
  const session = ++nextSession;
  let disposed = false,
    shutdownError: Error | undefined,
    profilingEnabled = false,
    appDisplay: DisplaySettings = displayDefaults,
    announced: OutputReport | undefined,
    drawn: string | undefined,
    needsDraw = false,
    sequence = 0,
    latticeSequence = 0,
    observationPending: Promise<void> | undefined;
  let context: WebGpuContext | undefined,
    evaluator: FieldWebGpu | undefined,
    queries: FieldWebGpuQueries | undefined,
    emitterTables: EmitterTableFill | undefined;
  let inputs: ReturnType<typeof createFieldWebGpuInputs> | undefined, scene: Scene | undefined;
  let drawnLookPreview: FieldLookPreview | undefined;
  let showEvaluator: FieldWebGpu | undefined;
  let showCompile: { code: string; choice: FieldShowPreview } | undefined;
  let refusedShow: FieldShowPreview | undefined;
  const trailHistory = new ObjectTrailHistory();
  let latestTrails: readonly ObjectTrail[] | undefined;
  let generation: FieldGeneration = { session, document: 0, update: 0 };
  const surfaces = new Map<FieldSurfaceId, Surface>();
  /** One adapter per grid, holding its running state. */
  const grids = new Map<string, GridAdapter>();
  const hiddenWaves = new Map<string, HiddenWave>();
  let appliedHeat = new Map<string, ThermalBasis>();
  /**
   * Every grid's published value, which `grid-sample` reads, then the emitters' distance tables; grown, never shrunk,
   * after the planning boundary.
   */
  let gridOutputs: VgpuBuffer | undefined;
  /** Configured canvases whose attach is still awaiting its view; teardown unconfigures them while attached to the document. */
  const attaching = new Set<GPUCanvasContext>();
  /** Raster, revision and visibility asked for a surface, kept so an ask made before it attaches still applies. */
  const viewIntents = new Map<
    FieldSurfaceId,
    {
      raster?: ViewRaster;
      revision: number;
      visible?: boolean;
      requestedCovered?: boolean;
      displayedCovered?: boolean;
    }
  >();
  const submittedViews = new Map<FieldSurfaceId, FieldSubmittedView>();
  const controlsInFlight = new Map<string, FieldGpuScalarFrameCapture>();
  // Keys whose latest frame was skipped because a read was in flight; re-captured when idle, so a
  // paused scene ends with the statistics of its last frame.
  const controlsStale = new Set<string>();
  let activeRecording: RecordingStream | undefined,
    recordingStreamId = 0,
    recordingFaulted = false,
    recordingCleanupPending: RecordingStream | undefined;
  type ControlsFailure = { identity: FieldGpuScalarFrameIdentity; revision: number; error: unknown };
  let readyResolve!: (value: FieldSessionCapabilities) => void, readyReject!: (reason: Error) => void;
  const ready = new Promise<FieldSessionCapabilities>((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  void ready.catch(() => undefined);

  function emit(event: FieldSessionEvent): void {
    try {
      options.onEvent?.(event);
    } catch (error) {
      console.error('Field session observer failed', error);
    }
  }
  // One FIFO chain serialises every operation that touches the GPU or the scene: WebGpuContext.run refuses a
  // concurrent call, and an observation capture must not interleave with a step.
  /** A merge program the driver refused, reported by the next advance that would have used it. */
  let refusedProgram: unknown;
  let tail: Promise<void> = Promise.resolve(),
    queued = 0,
    idleQueued = false;
  function link<T>(operation: () => Promise<T>): Promise<T> {
    if (disposed) {
      return Promise.reject(shutdownError);
    }
    queued++;
    const result = tail.then(() => {
      queued--;
      if (disposed) {
        throw shutdownError;
      }
      return withDeadline(operation);
    });
    const next = () => {
      if (queued === 0) {
        scheduleIdle();
      }
    };
    tail = result.then(next, next);
    return result;
  }
  /** The timer starts when the operation does, so a queue behind a compile does not spend it. */
  const running = new Set<(error: Error) => void>();
  function withDeadline<T>(operation: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => fail(operationTimeoutFailure), operationLimitMs);
      running.add(reject);
      operation()
        .then(resolve, reject)
        .finally(() => {
          clearTimeout(timer);
          running.delete(reject);
        });
    });
  }
  /** Work nobody asked for: retire a failed recording, read recorded samples, read stale controls. */
  function idleNeeded() {
    return !!recordingCleanupPending || recordingUnread() || idleControlKeys().length > 0;
  }
  function scheduleIdle() {
    if (disposed || idleQueued || !idleNeeded()) {
      return;
    }
    idleQueued = true;
    link(async () => {
      idleQueued = false;
      if (recordingCleanupPending) {
        await retireFailedRecording(recordingCleanupPending);
      } else if (recordingUnread()) {
        await flushRecording(activeRecording!);
      } else if (idleControlKeys().length) {
        await refreshControls();
      }
    }).catch(() => undefined);
  }
  function fail(failed: FieldSessionFailure): void {
    if (disposed) {
      return;
    }
    emit({ kind: 'error', failure: failed, generation });
    shutdown(new FieldSessionError(failed.code, failed.message));
  }
  function contextLost(
    lost: FieldSessionFailure,
    cause: 'device-lost' | 'context-error' = 'context-error',
  ): void {
    if (!disposed) {
      emit({ kind: 'context-lost', cause, failure: lost, generation });
      fail(lost);
    }
  }
  function toError(error: unknown, code: FieldSessionFailure['code']): FieldSessionError {
    if (error instanceof FieldSessionError) {
      return error;
    }
    const failed = failure(error, context?.status === 'failed' ? 'context-lost' : code);
    return new FieldSessionError(failed.code, failed.message);
  }
  function setGpuTimingStamp(generation: FieldGeneration, time: number, commandId?: number): void {
    context?.profiling.setStamp({
      generation: { ...generation },
      time,
      ...(commandId === undefined ? {} : { commandId }),
    });
  }
  function alive() {
    if (disposed) {
      throw new FieldSessionError('disposed', 'Field execution disposed');
    }
    if (!context || !evaluator || !queries || !inputs) {
      throw new FieldSessionError('capability', 'Field execution is not initialized');
    }
    context.assertAlive();
  }
  /**
   * The range each grid's view roots should span now: its visible surfaces, else its hidden ones (which keep the
   * full-window size), or the scene square when it has none attached.
   */
  function wantedLattices(workspace: MainWorkspace): ReadonlyMap<string, Lattice> {
    const groups = new Map<string, WorkspaceView[]>();
    for (const view of activeViews(workspace)) {
      const grid = viewGridKey(workspace, view);
      groups.set(grid, [...(groups.get(grid) ?? []), view]);
    }
    const lattices = new Map<string, Lattice>(),
      cells = clampDisplay(appDisplay, analysisCells()).analysisCells;
    for (const [grid, views] of groups) {
      const samples = viewSamples(workspace, views[0]),
        attached = views.flatMap((view) => surfaces.get(view.id) ?? []),
        visible = attached.filter((surface) => surface.visible),
        rasters = (visible.length ? visible : attached).map((surface) => surface.raster);
      lattices.set(
        grid,
        rasters.length
          ? analysisLattice(samples, views[0].fixedGrid === true, workspace.camera, rasters, cells)
          : squareLattice(samples + 1),
      );
    }
    return lattices;
  }
  /** Says each view's drawn density when any changes. */
  function announceGrid(workspace: MainWorkspace, lattices: ReadonlyMap<string, Lattice>) {
    const views = new Map(
        activeViews(workspace).map((view) => [
          view.id,
          drawnSamples(lattices.get(viewGridKey(workspace, view))!),
        ]),
      ),
      key = JSON.stringify([...views]);
    if (drawn !== key) {
      drawn = key;
      emit({ kind: 'analysis-grid', drawnSamples: views });
    }
  }
  /** The device's cap on the grid, unbounded until the context exists. */
  function analysisCells(): number {
    const { limits } = context?.capabilities ?? {};
    return limits ? analysisCellCap(limits.maxBufferSize, limits.maxStorageBufferBindingSize) : Infinity;
  }
  function queryAt(
    program: OrderedFieldProgram,
    i: number,
    field: Pick<FieldWebGpu, 'output'> = evaluator!,
  ): FieldGpuQueryInput {
    const request = program.requests[i];
    return {
      root: field.output(request.nativeRoot),
      selection: request.selection,
      ...(request.referencePhase === undefined ? {} : { referencePhase: request.referencePhase }),
    };
  }
  function descriptor(
    key: string,
    ref: FieldRef,
    program: OrderedFieldProgram,
    requestIndex: number,
    h: number,
    previous: Scene | 'preview' | undefined,
  ): FieldOutputDescriptor {
    const request = program.requests[requestIndex],
      root = program.roots[request.nativeRoot];
    const prior = previous === 'preview' ? undefined : previous?.outputs.get(key)?.value.descriptor;
    const instruction = program.instructions[root.instruction];
    // Pointwise magnitude/direction and amplitude projections follow component reconstruction; derivatives are roots.
    return {
      ref,
      units: request.outputUnits,
      evaluation:
        instruction.kind === 'resident-input' || instruction.kind === 'grid-sample' ? 'sampled' : 'analytic',
      lattice: {
        id: previous === 'preview' ? 0 : prior?.lattice.h === h ? prior.lattice.id : ++latticeSequence,
        h,
      },
      reconstruction:
        ref.output === 'amplitude' && ref.derive
          ? {
              kind: 'after-reconstruction',
              source: { object: ref.object, output: 'amplitude' },
              derive: [{ ...ref.derive[0] }],
            }
          : ref.output === 'velocity' && ref.derive?.[0].op === 'magnitude'
            ? {
                kind: 'after-reconstruction',
                source: { object: ref.object, output: 'velocity', meaning: 'velocity' },
                derive: [{ op: 'magnitude' }],
              }
            : ref.output === 'velocity' && ref.derive?.[0].op === 'direction'
              ? {
                  kind: 'after-reconstruction',
                  source: { object: ref.object, output: 'velocity', meaning: 'velocity' },
                  derive: [{ op: 'direction' }],
                }
              : ref.output === 'named' && ref.kind === 'vector' && ref.derive?.[0].op === 'direction'
                ? {
                    kind: 'after-reconstruction',
                    source: { object: ref.object, output: 'named', kind: 'vector', name: ref.name },
                    derive: [{ op: 'direction' }],
                  }
                : {
                    kind: 'component-bilinear',
                    components: root.nativeOutput.nativeKind === 'scalar' ? 1 : 2,
                  },
      validity: typeOf(ref) === 'angle' ? 'nonzero-magnitude' : 'operand-validity',
      outside: 'unavailable',
    };
  }
  function outputsOf(
    requested: readonly RootRequest[],
    program: OrderedFieldProgram,
    packed: PreparedFieldProgram,
    displays: ReadonlyMap<number, NativeAnalyticDisplayPreparation>,
    field: Pick<FieldWebGpu, 'output'>,
    phaseUnavailable: (ref: FieldRef) => boolean,
    previous: Scene | 'preview' | undefined,
  ) {
    const outputs = new Map<string, PublishedOutput>();
    const nativeRoots = loopNativeRoots(requested, program);
    for (const [key, { view, grid, statistics }] of rootsByRef(requested)) {
      const { ref, samples } = requested[view];
      const native = program.requests[view].nativeRoot;
      const query = queryAt(program, view, field);
      const output = descriptor(key, ref, program, view, 1 / samples!, previous);
      nativeRoots.set(key, native);
      outputs.set(key, {
        key,
        query,
        statsQuery: statistics === undefined ? query : queryAt(program, statistics, field),
        value: {
          grid,
          descriptor: output,
          appearanceAvailability: appearanceAvailability(ref, output, displays.get(native)),
          ...(phaseUnavailable(ref)
            ? { note: noSteadyEmitterNote, phaseless: true as const }
            : fasterThanWaves(packed, program.roots[native].closure)
              ? { note: fasterThanWavesNote }
              : {}),
        },
      });
    }
    return { outputs, nativeRoots };
  }
  function settleScalarPolicies(
    previous: Scene | undefined,
    next: Scene,
    usedFrames: ReadonlySet<string>,
    usedDormant: ReadonlySet<string>,
    replacement: boolean,
    updates: ReadonlyMap<string, FieldScalarPolicyUpdate>,
  ) {
    const dormant = next.dormantPolicies as Map<string, DormantPolicy>;
    const policyKeys = scalarPolicyKeys(next.workspace, availableOutputs(next.index));
    const retained = (key: string, descriptor: FieldOutputDescriptor) => {
      if (replacement || !policyKeys.has(key)) {
        return false;
      }
      try {
        return fieldOutputUnits(next.index, descriptor.ref) === descriptor.units;
      } catch {
        return false;
      }
    };
    for (const [key, policy] of previous?.dormantPolicies ?? []) {
      if (usedDormant.has(key)) {
        continue;
      }
      if (!next.scalarFrames.has(key) && retained(key, policy.descriptor)) {
        dormant.set(key, { ...policy, update: mergePolicyUpdate(policy.update, updates.get(key)) });
      } else {
        queries!.releaseScalarPolicy(policy.state);
      }
    }
    for (const [key, frame] of previous?.scalarFrames ?? []) {
      if (usedFrames.has(key)) {
        continue;
      }
      const descriptor = previous!.outputs.get(previous!.channelOutputs.get(key)!)!.value.descriptor;
      if (!next.scalarFrames.has(key) && retained(key, descriptor)) {
        dormant.set(key, {
          state: queries!.detachScalarPolicy(frame),
          descriptor,
          sceneAt: previous!.state.time,
          update: updates.get(key),
        });
      } else {
        queries!.releaseScalarFrame(frame);
      }
    }
  }
  async function copyControls(
    current: Scene,
    captures: FieldGpuScalarFrameCapture[],
    failures: ControlsFailure[],
    keys?: ReadonlySet<string>,
  ): Promise<boolean> {
    let attempted = false;
    for (const [key, frame] of current.scalarFrames) {
      if (keys && !keys.has(key)) {
        continue;
      }
      if (controlsInFlight.has(key)) {
        controlsStale.add(key);
        continue;
      }
      attempted = true;
      try {
        // With the histogram: X-ray's Field analytics shows it, and it adds 256 bytes to the copy.
        const capture = await queries!.captureScalarFrame(frame, true);
        controlsInFlight.set(key, capture);
        captures.push(capture);
      } catch (error) {
        failures.push({ identity: frame.identity, revision: frame.revision, error });
      }
    }
    return attempted;
  }
  function reportRecordingFailure(stream: RecordingStream, error: unknown) {
    if (stream.failed || stream.closed) {
      return;
    }
    stream.failed = true;
    if (activeRecording === stream) {
      activeRecording = undefined;
    }
    recordingFaulted = true;
    emit({
      kind: 'recording-error',
      stream: stream.context,
      throughSequence: stream.sequence,
      failure: failure(error, 'observation'),
    });
    recordingCleanupPending = stream;
  }
  function failRecordingStart(stream: FieldSessionRecordingContext, error: unknown) {
    recordingFaulted = true;
    emit({
      kind: 'recording-error',
      stream,
      throughSequence: 0,
      failure: failure(error, 'observation'),
    });
  }
  async function flushRecording(stream: RecordingStream): Promise<void> {
    if (stream.failed || !stream.pending.length) {
      return;
    }
    const metadata = stream.pending.slice();
    try {
      const capture = await queries!.captureScalarRecording(stream.ring);
      if (capture.count !== metadata.length) {
        throw Error('Recording ring metadata count does not match its captured samples');
      }
      stream.pending.splice(0, metadata.length);
      let read!: Promise<void>;
      read = (async () => {
        try {
          const readbackStarted = performance.now();
          const samples = await queries!.readScalarRecordingCapture(capture);
          const readbackMs = performance.now() - readbackStarted;
          if (samples.length !== metadata.length) {
            throw Error('Recording capture returned an incomplete sample batch');
          }
          if (stream.failed || stream.closed) {
            return;
          }
          const observations = metadata.map((entry, index) => {
            const sample: FieldGpuSample = samples[index];
            if (sample.kind !== FIELD_GPU_SAMPLE_ABI.scalarKind) {
              throw Error('Recording capture returned a non-scalar sample');
            }
            const { phaseAvailable, ...metadata } = entry,
              value =
                phaseAvailable && sample.nativeValid && Number.isFinite(sample.components[0])
                  ? sample.components[0]
                  : null;
            return Object.freeze({
              ...metadata,
              generation: Object.freeze({ ...metadata.generation }),
              value,
            });
          });
          emit({
            kind: 'recording-batch',
            readbackMs,
            stream: stream.context,
            observations: Object.freeze(observations),
            closed: false,
          });
        } catch (error) {
          reportRecordingFailure(stream, error);
        } finally {
          if (stream.inFlight === read) {
            stream.inFlight = undefined;
          }
          // Picks up samples appended during this read, which no later command may come to read when paused.
          scheduleIdle();
        }
      })();
      stream.inFlight = read;
    } catch (error) {
      reportRecordingFailure(stream, error);
    }
  }
  /**
   * Appended samples that no read is picking up. Reading them as soon as the previous read lands keeps the plot
   * following the recording (fx-bnm); one read in flight sets the cadence.
   */
  function recordingUnread(): boolean {
    const stream = activeRecording;
    return !!stream && !stream.failed && !stream.closed && !stream.inFlight && stream.pending.length > 0;
  }
  async function waitForRecordingRoom(stream: RecordingStream, forceDrain = false): Promise<void> {
    if (stream.failed || (!forceDrain && stream.pending.length < FIELD_GPU_SCALAR_RECORDING_CAPACITY)) {
      return;
    }
    if (stream.inFlight) {
      await stream.inFlight;
    }
    if (!stream.failed) {
      await flushRecording(stream);
    }
  }
  async function appendRecordingSample(
    current: Scene,
    sampleGeneration: FieldGeneration,
    commandId: number | undefined,
    fixedStep: boolean,
  ): Promise<void> {
    const stream = activeRecording;
    if (!stream || stream.failed || stream.closed) {
      return;
    }
    const point = current.workspace.probes.point,
      target = point && recordingOutput(current, point.view),
      output = target?.published;
    if (!point || !target || !output || fieldRefKey(target.ref) !== fieldRefKey(stream.context.output)) {
      reportRecordingFailure(
        stream,
        Error('Accepted recording point no longer resolves to its scalar output'),
      );
      return;
    }
    const metadata: RecordingRecordMetadata = Object.freeze({
      sequence: ++stream.sequence,
      generation: Object.freeze({ ...sampleGeneration }),
      time: current.state.time,
      fixedStep,
      phaseAvailable: !readsPhase(target.ref) || output.value.phaseless !== true,
    });
    try {
      setGpuTimingStamp(sampleGeneration, current.state.time, commandId);
      let appended = await queries!.appendScalarRecordingPoint(
        stream.ring,
        output.query,
        point.position,
        directRead(current, output),
      );
      if (!appended) {
        await waitForRecordingRoom(stream, true);
        if (stream.failed) {
          return;
        }
        appended = await queries!.appendScalarRecordingPoint(
          stream.ring,
          output.query,
          point.position,
          directRead(current, output),
        );
      }
      if (!appended) {
        throw Error('Recording ring remained full after draining its unread batch');
      }
      stream.pending.push(metadata);
    } catch (error) {
      reportRecordingFailure(stream, error);
    }
  }
  async function closeRecording(stream: RecordingStream): Promise<void> {
    if (stream.failed || stream.closed) {
      return;
    }
    while (!stream.failed) {
      if (stream.inFlight) {
        await stream.inFlight;
      }
      if (stream.failed || !stream.pending.length) {
        break;
      }
      await flushRecording(stream);
    }
    if (stream.failed) {
      return;
    }
    try {
      queries!.retireScalarRecordingRing(stream.ring);
      stream.closed = true;
      if (activeRecording === stream) {
        activeRecording = undefined;
      }
      emit({
        kind: 'recording-batch',
        stream: stream.context,
        observations: Object.freeze([]),
        closed: true,
      });
    } catch (error) {
      reportRecordingFailure(stream, error);
    }
  }
  async function resetRecordingStream(): Promise<number> {
    const retiredThroughStreamId = recordingStreamId;
    const stream = activeRecording ?? recordingCleanupPending;
    if (stream) {
      activeRecording = undefined;
      if (recordingCleanupPending === stream) {
        recordingCleanupPending = undefined;
      }
      stream.closed = true;
      stream.pending.length = 0;
      if (stream.inFlight) {
        await stream.inFlight;
      }
      queries!.discardScalarRecordingRing(stream.ring);
      queries!.retireScalarRecordingRing(stream.ring);
    }
    recordingFaulted = false;
    if (scene) {
      await reconcileRecording(scene, false);
    }
    return retiredThroughStreamId;
  }
  async function reconcileRecording(current: Scene, replacement: boolean): Promise<void> {
    let desired: FieldSessionRecordingContext | undefined;
    try {
      desired = recordingContextFor(current, recordingStreamId + 1);
    } catch (error) {
      const active = activeRecording,
        invalidContext = recordingContextForError(current, recordingStreamId + 1);
      if (active) {
        await closeRecording(active);
      }
      if (!active?.failed && invalidContext) {
        failRecordingStart(invalidContext, error);
      } else if (!active?.failed && active) {
        failRecordingStart(active.context, error);
      }
      return;
    }
    const active = activeRecording;
    if (
      active &&
      (replacement || !desired || recordingContextKey(active.context) !== recordingContextKey(desired))
    ) {
      await closeRecording(active);
    }
    if (!desired) {
      recordingFaulted = false;
      return;
    }
    if (replacement && !active?.failed) {
      recordingFaulted = false;
    }
    if (recordingFaulted || activeRecording) {
      return;
    }
    const recordingContext = Object.freeze({ ...desired, streamId: ++recordingStreamId });
    try {
      const ring = await queries!.createScalarRecordingRing();
      activeRecording = {
        context: recordingContext,
        ring,
        sequence: 0,
        pending: [],
        failed: false,
        closed: false,
      };
    } catch (error) {
      failRecordingStart(recordingContext, error);
    }
  }
  async function retireFailedRecording(stream: RecordingStream): Promise<void> {
    try {
      if (stream.inFlight) {
        await stream.inFlight;
      }
      if (stream.pending.length) {
        const capture = await queries!.captureScalarRecording(stream.ring);
        stream.pending.length = 0;
        await queries!.readScalarRecordingCapture(capture).catch(() => undefined);
      }
      queries!.retireScalarRecordingRing(stream.ring);
    } catch {
      // Context loss or a second map failure leaves disposal as the final owner cleanup.
    }
    if (recordingCleanupPending === stream) {
      recordingCleanupPending = undefined;
    }
  }
  function controlsFailure(identity: FieldGpuScalarFrameIdentity, revision: number, error: unknown) {
    if (disposed) {
      return;
    }
    if (context?.status === 'failed') {
      contextLost(failure(error, 'context-lost'));
    } else {
      emit({
        kind: 'scalar-controls-error',
        identity,
        revision,
        failure: failure(error, 'observation'),
      });
    }
  }
  function startControlReads(captures: FieldGpuScalarFrameCapture[], failures: ControlsFailure[]) {
    if (disposed) {
      return;
    }
    for (const failed of failures) {
      controlsFailure(failed.identity, failed.revision, failed.error);
    }
    for (const capture of captures) {
      const key = capture.identity.channel,
        query = queries!;
      const readbackStarted = performance.now();
      void query
        .readCapture(capture)
        .then((observation) => {
          emit({
            kind: 'scalar-controls',
            observation,
            readbackMs: performance.now() - readbackStarted,
          });
        })
        .catch((error) => {
          controlsFailure(capture.identity, capture.revision, error);
        })
        .finally(() => {
          if (controlsInFlight.get(key) === capture) {
            controlsInFlight.delete(key);
          }
          if (controlsStale.has(key)) {
            scheduleIdle();
          }
        });
    }
  }
  function diagnostics(started: number, timings?: MutableUpdateTimings) {
    const field = evaluator!.stats,
      input = inputs!.stats,
      query = queries!.stats;
    return {
      updateMs: performance.now() - started,
      ...(timings ? { timings: { ...timings } } : {}),
      parameterUploadBytes: field.parameterUploadBytes + query.parameterUploadBytes,
      inputUploadBytes: input.inputUploadBytes,
      readbackBytes: query.readbackBytes,
      liveBuffers: field.liveBuffers + input.liveBuffers + query.liveBuffers,
    };
  }
  /** The output's display code with the evaluator buffers it reads, for point reads anywhere in the world. */
  function directRead(current: Scene, output: PublishedOutput): FieldGpuDirectRead {
    return directRoot(current, current.nativeRoots.get(output.key)!);
  }
  function directRoot(current: Scene, nativeRoot: number): FieldGpuDirectRead {
    const display = current.analyticDisplays.get(nativeRoot)!;
    const residentInputs = inputs!.buffer();
    return {
      code: display.preparation.code,
      parameters: evaluator!.parameters(),
      ...(residentInputs ? { inputs: residentInputs } : {}),
      ...(gridOutputs ? { gridOutputs: gridOutputs.gpu } : {}),
    };
  }
  const magnetMotion = createMagnetMotion();
  /** Per tank how far it has turned: the spin may change on the way, so the angle adds up. */
  const turned = new Map<string, { time: number; angle: number }>();
  function turntableOf(current: ViewField, grid: string, tank: string, f0: number) {
    const { x, y, size } = spatialWorldFrames(current.document.root, drawnSpatialState(current.state)).get(
      tank,
    )!;
    const { time } = current.state;
    const last = turned.get(grid);
    // On a screen whose y points down a positive Coriolis frequency, twice the turn rate, is clockwise.
    const spin = f0 / 2;
    const from = last && last.time <= time ? last : { time: 0, angle: 0 };
    const angle = (from.angle + spin * (time - from.time)) % (2 * Math.PI);
    turned.set(grid, { time, angle });
    return { x, y, radius: size, spin, angle };
  }
  function openAirOf(current: ViewField, { id, frame, grid }: GridFieldObject) {
    const { x, y, size } = spatialWorldFrames(current.document.root, drawnSpatialState(current.state)).get(
      id,
    )!;
    const scale = size / frame.size;
    return {
      x,
      y: y + (grid.extent.height * scale) / 2,
      halfWidth: (grid.extent.width * scale) / 2,
      height: grid.extent.height * scale,
    };
  }
  function planView(current: ViewField, id: FieldSurfaceId, surface: Surface, buffers: ViewBuffers) {
    const workspace = current.workspace,
      view = activeView(workspace, id),
      target = view && viewOutput(current, id);
    if (!view || !target || !surface.visible) {
      return undefined;
    }
    const output = target.published;
    const raster = surface.raster;
    if (Math.max(raster.width, raster.height) > context!.capabilities.limits.maxTextureDimension2D) {
      throw Error('View exceeds actual device texture limits');
    }
    // The lines' quantity, and each other layer's where it reads another (`drawnScalars`).
    const available = availableOutputs(current.index);
    const drawn = drawnQuantities(drawnLook(view), view.subject, available),
      { lines: scalar, field: fieldScalar, ...lattice } = drawnScalars(view, available, drawn),
      fieldRef = drawn.field,
      angularFieldRef = fieldRef && typeOf(fieldRef) === 'angle' ? fieldRef : undefined;
    const grid = viewGridKey(workspace, view),
      frameOf = (ref: FieldRef) => current.scalarFrames.get(scalarChannelKey(id, ref));
    const sourceOf = (ref: FieldRef) => {
      const key = publishedKey(grid, ref);
      return {
        root: current.outputs.get(key)!.query.root,
        display: current.analyticDisplays.get(current.nativeRoots.get(key)!)!.preparation,
      };
    };
    const angularField: FieldViewAngularQuantity | undefined = angularFieldRef
      ? { ...sourceOf(angularFieldRef), ref: angularFieldRef }
      : undefined;
    const policy = scalar ? policyOf(view, scalar) : undefined;
    const scalarFrame = scalar ? frameOf(scalar) : undefined;
    // Scalar outputs take the colour range from the scalar frame on the GPU; this is the fallback.
    const colorBounds = policy?.bounds ?? { min: 0, max: 1 };
    const threshold = view.xray ? viewThresholdQuantity(view, available) : undefined;
    const { look: passLookModel, quantities, ...pass } = passLook(drawnLook(view), view.subject, available);
    let look = passLookModel;
    const quantityOf = (ref: FieldRef<ScalarSelection>) => {
      const { threshold, bounds } = policyOf(view, ref),
        frame = frameOf(ref);
      return {
        ...sourceOf(ref),
        ref,
        threshold,
        colorBounds: bounds,
        ...(frame ? { scalarFrame: frame } : {}),
      };
    };
    const contourMode = subjectContourMode(view);
    // A carried Look whose appearance can't show here draws the plain field; the Look and its reason stay in the UI.
    const appearance =
      look.shading === 'mix' ? 'sourceColors' : look.shading === 'phase' ? 'wavePhase' : undefined;
    if (appearance && output.value.appearanceAvailability[appearance]) {
      look.shading = 'heatmap';
    }
    const phaseUnavailable = (ref: FieldRef) =>
      readsPhase(ref) && current.outputs.get(publishedKey(grid, ref))?.value.phaseless === true;
    const fieldPhaseUnavailable =
      (look.shading === 'phase' && phaseUnavailable(view.subject)) ||
      (pass.phaseDensityBounds !== undefined && phaseUnavailable(view.subject)) ||
      (quantities.field !== undefined && phaseUnavailable(quantities.field));
    const linesUnavailable = quantities.lines !== undefined && phaseUnavailable(quantities.lines),
      analysisUnavailable = quantities.analysis !== undefined && phaseUnavailable(quantities.analysis),
      causticsUnavailable = quantities.caustics !== undefined && phaseUnavailable(quantities.caustics),
      arrowsUnavailable = quantities.arrows !== undefined && phaseUnavailable(quantities.arrows),
      phaseSubjectUnavailable = phaseUnavailable(view.subject),
      singularitiesUnavailable = look.overlays.phaseSingularities === true && phaseSubjectUnavailable;
    if (
      fieldPhaseUnavailable ||
      linesUnavailable ||
      analysisUnavailable ||
      causticsUnavailable ||
      arrowsUnavailable ||
      singularitiesUnavailable
    ) {
      look = {
        ...look,
        ...(fieldPhaseUnavailable ? { shading: 'shadingNone' as const, relief: false } : {}),
        ...(linesUnavailable ? { levels: false, coloredLevels: false } : {}),
        ...(causticsUnavailable ? { caustics: false } : {}),
        ...(arrowsUnavailable ? { gradient: false } : {}),
        overlays: {
          ...look.overlays,
          ...(linesUnavailable ? { contour: false } : {}),
          ...(analysisUnavailable
            ? { grid: false, points: false, values: false, criticalPoints: false, phaseSingularities: false }
            : {}),
          ...(singularitiesUnavailable ? { phaseSingularities: false } : {}),
          ...(phaseSubjectUnavailable ? { readout: false } : {}),
        },
      };
    }
    const contourAt = layerOf(view.look, 'contours')?.at;
    const wetShoreline =
      contourAt === '@grid.wet.threshold' && scalar !== undefined && hasWetShoreline(current.index, scalar);
    if (contourAt === '@grid.wet.threshold' && !wetShoreline) {
      look = { ...look, overlays: { ...look.overlays, contour: false } };
    }
    const display = current.analyticDisplays.get(current.nativeRoots.get(output.key)!)!;
    const analyticDisplay: FieldAnalyticDisplay = {
      root: output.query.root,
      preparation: display.preparation,
      parameters: buffers.parameters,
      ...(buffers.resident ? { inputs: buffers.resident } : {}),
      ...(buffers.published ? { gridOutputs: buffers.published } : {}),
      sources: display.sources,
      ...(display.preparation.wavePhaseDiagnostics
        ? { wavePhaseDiagnostics: display.preparation.wavePhaseDiagnostics }
        : {}),
    };
    const xray =
      threshold && !phaseUnavailable(threshold)
        ? scalar && fieldRefKey(threshold) === fieldRefKey(scalar)
          ? true
          : { ...quantityOf(threshold), ambiguity: policyOf(view, threshold).ambiguity }
        : undefined;
    const gridObject = current.index.get(view.subject.object);
    if (look.particles && look.ribbonStart === 'line' && look.ribbonLine === '@gas.inlet') {
      const frame =
        gridObject?.kind === 'grid' && kindOf(view.subject) === 'vector'
          ? spatialWorldFrames(current.document.root, drawnSpatialState(current.state)).get(gridObject.id)
          : undefined;
      const line = gridObject?.kind === 'grid' && frame && gasInletLine(gridObject, frame);
      look = line ? { ...look, ribbonLine: line } : { ...look, particles: false };
    }
    const water =
      gridObject?.kind === 'grid' && gridObject.grid.solver === 'shallow-water' ? gridObject.grid : undefined;
    // Real water needs a water grid's own planes; another field keeps its colours.
    if (look.shading === 'sea' && !water) {
      look = { ...look, shading: 'heatmap' };
    }
    const ground = water?.inputs.ground?.object;
    const beachMaterial =
      water &&
      ground &&
      (look.shading === 'sea' ||
        (view.look.frame?.objects === 'skins' && current.index.get(ground)?.appearance === 'beach')) &&
      enabledSourceLeaves(current.document.root, ground, current.state).length
        ? { seaLevel: water.params.seaLevel }
        : undefined;
    const turntable =
      water &&
      ground &&
      view.look.frame?.objects === 'skins' &&
      current.index.get(ground)?.appearance === 'turntable' &&
      enabledSourceLeaves(current.document.root, ground, current.state).length
        ? turntableOf(current, gridObject!.id, ground, water.params.f0)
        : undefined;
    const openAir =
      gridObject?.kind === 'grid' &&
      gridObject.appearance === 'campfire' &&
      view.look.frame?.objects === 'skins' &&
      look.shading === 'schlieren'
        ? openAirOf(current, gridObject)
        : undefined;
    const bowl =
      gridObject?.kind === 'grid' &&
      gridObject.appearance === 'stirred-bowl' &&
      view.look.frame?.objects === 'skins' &&
      look.shading === 'shadingNone' &&
      enabledSourceLeaves(current.document.root, gridObject.id, current.state).length
        ? grids.get(gridObject.id)
        : undefined;
    const vessel =
      bowl?.crank &&
      vesselPicture(
        bowl,
        spatialWorldFrames(current.document.root, drawnSpatialState(current.state)).get(gridObject!.id)!,
        gridObject!.frame,
      );
    const cylinder =
      gridObject?.kind === 'grid' &&
      gridObject.appearance === 'piston' &&
      view.look.frame?.objects === 'skins' &&
      look.shading === 'shadingNone' &&
      enabledSourceLeaves(current.document.root, gridObject.id, current.state).length
        ? grids.get(gridObject.id)
        : undefined;
    const piston =
      cylinder &&
      pistonPicture(
        cylinder,
        spatialWorldFrames(current.document.root, drawnSpatialState(current.state)).get(gridObject!.id)!,
        gridObject!.frame,
      );
    const block =
      gridObject?.kind === 'grid' &&
      [
        'city-block',
        'bridge',
        'cooling-circuit',
        'towers',
        'tree',
        'strings',
        'tornado',
        'avalanche',
        'reactor-core',
        'petrol-engine',
        'sand',
        'cloud-chamber',
        'ship',
        'glass-pane',
        'wine-glass',
        'glass-drop',
        'stressed-plastic',
        'electric-machine',
        'stirling-engine',
        'tokamak',
        'building',
        'plates',
        'steam-train',
        'machine-room',
        'earth-in-wind',
        'weather',
        'harbour',
        'storm-land',
      ].includes(gridObject.appearance ?? '') &&
      view.look.frame?.objects === 'skins' &&
      look.shading === 'shadingNone' &&
      enabledSourceLeaves(current.document.root, gridObject.id, current.state).length
        ? grids.get(gridObject.id)
        : undefined;
    const blockAxes = block && {
      ...gridCellAxes(
        gridObject as GridFieldObject,
        spatialWorldFrames(current.document.root, drawnSpatialState(current.state)).get(gridObject!.id)!,
      ),
      nodes: block.nodes,
    };
    const city = block?.city && {
        ...block.city,
        ...blockAxes!,
        shown: view.look.frame?.skinView,
        clock: current.state.time,
      },
      bridge = block?.bridge && { ...block.bridge, ...blockAxes!, shown: view.look.frame?.skinView },
      heatPump = block?.heatPump && {
        ...block.heatPump,
        ...blockAxes!,
        byPressure: view.look.frame?.skinView === 'pressure',
      },
      towers = block?.towers && { ...block.towers, ...blockAxes!, shown: view.look.frame?.skinView },
      strings = block?.strings && { ...block.strings, ...blockAxes! },
      tree = block?.tree && { ...block.tree, ...blockAxes!, shown: view.look.frame?.skinView },
      wine = block?.wine && { ...block.wine, ...blockAxes! },
      reactor = block?.reactor,
      petrol = block?.petrol,
      rain = block?.rain && {
        ...block.rain,
        frame: spatialWorldFrames(current.document.root, drawnSpatialState(current.state)).get(
          gridObject!.id,
        )!,
      },
      avalanche = block?.avalanche && { ...block.avalanche, ...blockAxes! },
      harbour = block?.harbour && {
        ...block.harbour,
        frame: spatialWorldFrames(current.document.root, drawnSpatialState(current.state)).get(
          gridObject!.id,
        )!,
        grid: (gridObject as GridFieldObject).grid,
        // The part of the wave that runs out comes after the wave itself.
        word:
          gridOutputLayout(current.document).offsets.get(gridObject!.id)! +
          block.harbour.picture[0] * block.harbour.picture[1],
      },
      sand = block?.sand && { ...block.sand, ...blockAxes!, shown: view.look.frame?.skinView },
      cloudChamber = block?.cloudChamber && { ...block.cloudChamber, ...blockAxes! },
      ship = block?.ship && { ...block.ship, ...blockAxes!, shown: view.look.frame?.skinView },
      building = block?.building && {
        ...block.building,
        ...blockAxes!,
        shown: view.look.frame?.skinView,
      },
      solarWind = block?.solarWind && {
        ...block.solarWind,
        ...blockAxes!,
        shown: view.look.frame?.skinView,
      },
      fault = block?.fault && {
        ...block.fault,
        ...blockAxes!,
        shown: view.look.frame?.skinView,
      },
      machineRoom = block?.machineRoom && {
        ...block.machineRoom,
        ...blockAxes!,
        shown: view.look.frame?.skinView,
      },
      stirling = block?.stirling && { ...block.stirling, ...blockAxes! },
      tokamak = block?.tokamak && {
        ...block.tokamak,
        ...blockAxes!,
        shown: view.look.frame?.skinView,
      },
      motor = block?.motor && { ...block.motor, ...blockAxes! },
      steam = block?.steam && {
        ...block.steam,
        ...blockAxes!,
        heat: view.look.frame?.skinView === 'heat',
        wagons: (gridObject as GridFieldObject).grid.params.wagons,
      },
      plastic = block?.plastic && {
        ...block.plastic,
        ...blockAxes!,
        filters: view.look.frame?.skinView === 'forces' || view.look.frame?.skinView === 'stripes',
        room: view.look.frame?.skinView !== 'stripes',
      },
      drop = block?.drop && { ...block.drop, ...blockAxes!, shown: view.look.frame?.skinView },
      glass = block?.glass && {
        ...block.glass,
        ...blockAxes!,
        shown: view.look.frame?.skinView,
      };
    const tunnel =
      gridObject?.kind === 'grid' &&
      gridObject.appearance === 'wind-tunnel' &&
      labSetup(gridObject.grid) &&
      !current.document.symmetry &&
      view.look.frame?.objects === 'skins' &&
      enabledSourceLeaves(current.document.root, gridObject.id, current.state).length
        ? grids.get(gridObject.id)
        : undefined;
    const wind = tunnel && {
      ...windPicture(current, gridObject as GridFieldObject, tunnel),
      open: look.shading !== 'shadingNone',
      pressure: view.look.frame?.skinView === 'pressure',
    };
    const magnetFrames =
      gridObject?.kind === 'grid' &&
      onMagnets(gridObject) &&
      (gridObject.appearance === 'filings-paper' || gridObject.appearance === 'brake-lanes') &&
      view.look.frame?.objects === 'skins' &&
      look.shading === 'shadingNone' &&
      enabledSourceLeaves(current.document.root, gridObject.id, current.state).length
        ? spatialWorldFrames(current.document.root, drawnSpatialState(current.state))
        : undefined;
    let filings: FieldViewRequest['filings'];
    if (magnetFrames && gridObject?.kind === 'grid') {
      const { nx, ny } = gridLattice(gridObject.grid, gridObject.frame),
        { permeability, filings: count = 0 } = gridObject.grid.params;
      filings = {
        table: packMagnetTable(magnetPieces(current.document, gridObject, magnetFrames), permeability),
        count,
        ...gridCellAxes(gridObject, magnetFrames.get(gridObject.id)!),
        nodes: [nx, ny],
        // After the potential and the field's two components.
        word: gridOutputLayout(current.document).offsets.get(gridObject.id)! + 3 * nx * ny,
        ...(gridObject.appearance === 'brake-lanes' && { track: brakeTrack }),
      };
    }
    const nuclei =
      gridObject?.kind === 'grid' &&
      gridObject.appearance === 'nuclei-sheet' &&
      view.look.frame?.objects === 'skins' &&
      look.shading === 'shadingNone' &&
      enabledSourceLeaves(current.document.root, gridObject.id, current.state).length
        ? grids.get(gridObject.id)?.chain
        : undefined;
    const chain: FieldViewRequest['chain'] =
      nuclei && gridObject?.kind === 'grid'
        ? {
            ...nuclei.picture,
            ...gridCellAxes(
              gridObject,
              spatialWorldFrames(current.document.root, drawnSpatialState(current.state)).get(gridObject.id)!,
            ),
            size: gridObject.grid.size,
            nodes: grids.get(gridObject.id)!.nodes,
            word: gridOutputLayout(current.document).offsets.get(gridObject.id)!,
          }
        : undefined;
    const atoms =
      gridObject?.kind === 'grid' &&
      enabledSourceLeaves(current.document.root, gridObject.id, current.state).length
        ? grids.get(gridObject.id)?.atoms
        : undefined;
    let poolFloor: FieldViewRequest['poolFloor'];
    if (
      gridObject?.kind === 'grid' &&
      gridObject.grid.solver === 'wave' &&
      gridObject.appearance === 'pool-floor' &&
      view.look.frame?.objects === 'skins' &&
      enabledSourceLeaves(current.document.root, gridObject.id, current.state).length
    ) {
      const frame = spatialWorldFrames(current.document.root, drawnSpatialState(current.state)).get(
        gridObject.id,
      )!;
      const [a, b, c, d, e, f] = gridCellTransform(gridObject, frame);
      const { nx, ny } = gridLattice(gridObject.grid, gridObject.frame);
      poolFloor = { x: [a, b, c, nx], y: [d, e, f, ny], cellsPerTile: gridObject.grid.size * 0.1, shade: 1 };
      // A hidden light layer keeps its saved floor depth.
      look = { ...look, causticDepth: layerOf(view.look, 'caustics')?.depth };
    }
    if (
      gridObject?.kind === 'group' &&
      gridObject.appearance === 'water-lens' &&
      view.look.frame?.objects === 'skins' &&
      look.caustics
    ) {
      // Tiles of 10 cm as far as one can see: cells of a tile each, from 100 left and above the world's corner. Dark, so
      // that a brighter spot still looks brighter.
      poolFloor = { x: [10, 0, 100, 201], y: [0, 10, 100, 201], cellsPerTile: 1, shade: 0.2 };
    }
    const quake =
      gridObject?.kind === 'grid' &&
      gridObject.grid.solver === 'elastic' &&
      gridObject.grid.params.ground > 0 &&
      view.look.frame?.objects === 'skins' &&
      enabledSourceLeaves(current.document.root, gridObject.id, current.state).length
        ? quakeSkinWords(
            gridObject,
            current.document.root,
            spatialWorldFrames(current.document.root, drawnSpatialState(current.state)),
            view.look.frame.skinView === 'forces' ? 2 : look.shading === 'shadingNone' ? 1 : 0,
          )
        : undefined;
    let lightPicture: FieldViewRequest['lightPicture'], lightRays: FieldViewRequest['lightRays'];
    if (
      gridObject?.kind === 'grid' &&
      gridObject.grid.solver === 'light' &&
      quantities.field?.object === gridObject.id &&
      quantities.field.output === 'density'
    ) {
      const { nx, ny } = gridLattice(gridObject.grid, gridObject.frame),
        state = drawnSpatialState(current.state),
        frames = spatialWorldFrames(current.document.root, state),
        [a, b, c, d, e, f] = gridCellTransform(gridObject, frames.get(gridObject.id)!),
        base = gridOutputLayout(current.document).offsets.get(gridObject.id)!,
        word = (name: string) => base + gridOutputPlane(gridObject.grid, nx * ny, name).word,
        // Where the light drawn past the grid comes from: the lamp's beam where it passes closest to the glass, so
        // that the beam stays straight with the glass in it or not. Kept inside the grid's rim.
        { glass: pane, lamp } = gridObject.grid.inputs,
        beam = lamp && frames.get(lamp.object),
        body = pane && frames.get(pane.object),
        along = beam && { x: Math.cos(beam.rotation), y: Math.sin(beam.rotation) },
        reach = beam && body ? Math.max(0, (body.x - beam.x) * along!.x + (body.y - beam.y) * along!.y) : 0,
        source = beam
          ? { x: beam.x + reach * along!.x, y: beam.y + reach * along!.y }
          : (body ?? frames.get(gridObject.id)!);
      // The shader reads the picture a twentieth of its height in from the rim; the origin stays inside that.
      const inset = Math.ceil(0.06 * ny) + 1;
      lightPicture = {
        ...(gridObject.grid.params.runOn && {
          origin: [
            Math.min(Math.max(a * source.x + b * source.y + c, inset), nx - 1 - inset),
            Math.min(Math.max(d * source.x + e * source.y + f, inset), ny - 1 - inset),
          ],
        }),
        x: [a, b, c, nx],
        y: [d, e, f, ny],
        words: [word('red'), word('green'), word('blue')],
        level: 1 - gridObject.grid.params.rays,
      };
      const light = gridRays(current.document, state, gridObject.grid);
      lightRays = light && { light, level: gridObject.grid.params.rays };
    }
    if (gridObject?.kind === 'grid') {
      grids
        .get(gridObject.id)
        ?.bolt?.look(
          stormPlaces(
            gridObject,
            current.index,
            spatialWorldFrames(current.document.root, drawnSpatialState(current.state)),
          ),
        );
    }
    let air: FieldViewRequest['air'];
    if (
      gridObject?.kind === 'grid' &&
      enabledSourceLeaves(current.document.root, gridObject.id, current.state).length
    ) {
      const pictured = airShown(gridObject, view.look, quantities.field);
      if (pictured) {
        const { nx, ny } = gridLattice(gridObject.grid, gridObject.frame),
          frames = spatialWorldFrames(current.document.root, drawnSpatialState(current.state)),
          [a, b, c, d, e, f] = gridCellTransform(gridObject, frames.get(gridObject.id)!),
          base = gridOutputLayout(current.document).offsets.get(gridObject.id)!,
          { density, pressure } = gridObject.grid.params;
        air = {
          ...pictured,
          time: grids.get(gridObject.id)?.since ?? 0,
          clock: current.state.time,
          // The picture of thunder counts in the bolts' marks, two to a cell.
          ...(pictured.kind === 'thunder'
            ? { x: [2 * a, 2 * b, 2 * c + 0.5, 2 * nx], y: [2 * d, 2 * e, 2 * f + 0.5, 2 * ny] }
            : { x: [a, b, c, nx], y: [d, e, f, ny] }),
          words:
            pictured.kind === 'thunder' || pictured.kind === 'radar'
              ? [base + nx * ny, base]
              : pictured.kind === 'lightning'
                ? // Its light, then the lines of it behind all three outputs.
                  [base, base + 3 * nx * ny]
                : pictured.kind === 'campfire'
                  ? [base + gridOutputPlane(gridObject.grid, nx * ny, 'value').word, 0]
                  : [base, base + gridOutputPlane(gridObject.grid, nx * ny, 'pressure').word],
          density: density ?? 1,
          pressure: pressure ?? 1,
          ...(pictured.kind === 'thunder'
            ? valley(current, gridObject, frames)
            : airThings(pictured.kind, gridObject, current.index, frames, {
                time: grids.get(gridObject.id)?.since ?? 0,
                flown: grids.get(gridObject.id)?.flown ?? 0,
                speed: grids.get(gridObject.id)?.cruise ?? 0,
                front: boomGauge?.front,
                quick: grids.get(gridObject.id)?.quick,
                bolt: grids.get(gridObject.id)?.bolt,
                hangs: grids.get(gridObject.id)?.hangs,
                damage: pictured.kind === 'blast' ? blastHouse?.damage(`${current.restarts}`) : undefined,
              })),
        };
      }
    }
    const isingSites =
      gridObject?.kind === 'grid' &&
      gridObject.grid.solver === 'ising' &&
      gridObject.appearance === 'ising-sites' &&
      view.look.frame?.objects === 'skins' &&
      look.shading === 'heatmap' &&
      quantities.field?.object === gridObject.id &&
      quantities.field.output === 'value';
    const relief = tiltedRelief(workspace),
      cloud = workspace.camera.tilt?.cloud && fieldCloud(current.document, drawnSpatialState(current.state));
    const request: FieldViewRequest = {
      surface: id,
      ...(!viewCapture && surface.requestedCovered && surface.displayedCovered && { computeOnly: true }),
      ...(isingSites && { isingSites: true }),
      ...(beachMaterial && { beachMaterial }),
      ...(turntable && { turntable }),
      ...(openAir && { openAir }),
      ...(poolFloor && { poolFloor }),
      ...(quake && { quake }),
      ...(lightPicture && { lightPicture }),
      ...(lightRays && { lightRays }),
      ...(vessel && { vessel }),
      ...(piston && { piston }),
      ...(city && { city }),
      ...(bridge && { bridge }),
      ...(glass && { glass }),
      ...(plastic && { plastic }),
      ...(fault && { fault }),
      ...(steam && { steam }),
      ...(machineRoom && { machineRoom }),
      ...(motor && { motor }),
      ...(stirling && { stirling }),
      ...(tokamak && { tokamak }),
      ...(solarWind && { solarWind }),
      ...(building && { building }),
      ...(heatPump && { heatPump }),
      ...(towers && { towers }),
      ...(block?.tornado && { tornado: block.tornado }),
      ...(drop && { drop }),
      ...(tree && { tree }),
      ...(wine && { wine }),
      ...(strings && { strings }),
      ...(avalanche && { avalanche }),
      ...(reactor && { reactor }),
      ...(petrol && { petrol: petrol.shown }),
      ...(sand && { sand }),
      ...(cloudChamber && { cloudChamber }),
      ...(ship && { ship }),
      ...(rain && { rain }),
      ...(harbour && { harbour }),
      ...(wind && { wind }),
      ...(filings && { filings }),
      ...(air && { air }),
      ...(gridObject?.kind === 'grid' &&
        onMagnets(gridObject) &&
        quantities.arrows?.object === gridObject.id &&
        quantities.arrows.output === 'value' && { magneticArrows: true }),
      ...(chain && { chain }),
      ...(atoms && !piston && { atoms }),
      output: view.subject,
      analyticDisplay,
      ...(contourMode ? { contourMode } : {}),
      ...(typeof contourAt === 'number' ? { contourAt } : {}),
      ...(wetShoreline ? { wetShoreline: true } : {}),
      ...(xray ? { xray } : {}),
      ...(scalarFrame ? { scalarFrame } : {}),
      look,
      ...(policy && scalar ? { scalarPolicy: { ...policy, output: scalar } } : {}),
      ...(scalar ? { lines: sourceOf(scalar) } : {}),
      ...(angularField && look.shading === 'cyclic'
        ? { field: angularField }
        : fieldScalar
          ? { field: quantityOf(fieldScalar) }
          : {}),
      ...(Object.keys(lattice).length
        ? {
            lattice: Object.fromEntries(
              Object.entries(lattice).map(([kind, ref]) => [kind, quantityOf(ref)]),
            ) as FieldViewRequest['lattice'],
          }
        : {}),
      ...(quantities.ribbons
        ? { ribbons: { ...sourceOf(quantities.ribbons), ref: quantities.ribbons } }
        : {}),
      colorBounds,
      dither: true,
      headroom: appDisplay.headroom,
      supersampling: appDisplay.supersampling,
      simulationTime: current.state.time,
      simulationEpoch: current.restarts,
      ...(look.particles && look.ribbonStart === 'sources'
        ? {
            sources: enabledSourceStates(current.document.root, current.state, current.document.root.id),
          }
        : {}),
      ...pass,
      ...(relief && { relief: { ...relief, exact: !!viewCapture || !workspace.playback.playing } }),
      ...(cloud && { cloud }),
      camera: workspace.camera,
      raster,
    };
    return { root: output.query.root, request, revision: surface.revision };
  }
  /**
   * Starts every pipeline a program needs that is not ready, all at once: the field's compute, each visible view's
   * display with the ribbons its Look draws, the point probe's read and the medium pass of the grids that keep their
   * adapter. Each view's display is the one its Look in `target.workspace` draws. Undefined when all are ready;
   * otherwise settles once they are, and rejects if the driver refuses one.
   */
  function compileAhead(target: CompileTarget): Promise<void> | undefined {
    const { workspace } = target,
      pending: Promise<void>[] = [];
    if (target.evaluatorCode !== undefined && !evaluator!.ready(target.evaluatorCode)) {
      pending.push(evaluator!.compile(target.evaluatorCode));
    }
    const rootsOf = rootsByRef(target.requested),
      displayOf = (view: WorkspaceView, ref = view.subject) => {
        const roots = rootsOf.get(publishedKey(viewGridKey(workspace, view), ref)),
          nativeRoot = roots && target.program.requests[roots.view].nativeRoot;
        return nativeRoot === undefined
          ? undefined
          : { nativeRoot, display: target.analyticDisplays.get(nativeRoot)?.preparation };
      };
    // The art slots `planView` passes: the lines' quantity, then the Field's where it reads another (or an angle).
    const slotsOf = (view: WorkspaceView, shading: string): ArtSlots => {
      const available = (ref: FieldRef) => rootsOf.has(publishedKey(viewGridKey(workspace, view), ref));
      const drawn = drawnQuantities(drawnLook(view), view.subject, available),
        { lines: linesRef, field: fieldScalar } = drawnScalars(view, available, drawn),
        angular = shading === 'cyclic' && drawn.field && typeOf(drawn.field) === 'angle',
        fieldRef = angular ? drawn.field : fieldScalar,
        lines = linesRef && displayOf(view, linesRef),
        field = fieldRef && displayOf(view, fieldRef);
      const slot = (shown: ReturnType<typeof displayOf>, ref: FieldRef | undefined) =>
        shown?.display && ref && { display: shown.display, kind: target.rootKind(shown.nativeRoot), ref };
      const linesSlot = slot(lines, linesRef),
        fieldSlot = slot(field, fieldRef);
      return { ...(linesSlot ? { lines: linesSlot } : {}), ...(fieldSlot ? { field: fieldSlot } : {}) };
    };
    for (const [id, surface] of surfaces) {
      const view = surface.visible ? activeView(workspace, id) : undefined,
        shown = view && displayOf(view);
      if (!view || !shown?.display) {
        continue;
      }
      const { look, quantities } = passLook(drawnLook(view), view.subject, (ref) =>
          rootsOf.has(publishedKey(viewGridKey(workspace, view), ref)),
        ),
        rootKind = target.rootKind(shown.nativeRoot),
        marching = subjectContourMode(view) === 'marching-squares';
      // A shading the output cannot show draws the plain field, as `planView` does.
      let code: string;
      const slots = slotsOf(view, look.shading);
      try {
        code = analyticDisplayCode(look.shading, rootKind, shown.display, marching, slots);
      } catch {
        code = analyticDisplayCode('heatmap', rootKind, shown.display, marching, slots);
      }
      const { ribbons } = quantities,
        followed = ribbons && displayOf(view, ribbons),
        particles = look.particles
          ? {
              field: particleField(ribbons ?? view.subject),
              code: followed?.display
                ? analyticDisplayCode(
                    'heatmap',
                    target.rootKind(followed.nativeRoot),
                    followed.display,
                    false,
                  )
                : code,
            }
          : undefined;
      const lines = drawsLines(look);
      if (!surface.renderer.ready(code, particles, lines)) {
        pending.push(surface.renderer.compile(code, particles, lines));
      }
    }
    const point = workspace.probes.recording ? workspace.probes.point : undefined,
      probed = point && activeView(workspace, point.view),
      probeCode = probed && displayOf(probed)?.display?.code;
    if (typeof probeCode === 'string' && !queries!.readyDirect(probeCode)) {
      pending.push(queries!.compileDirect(probeCode));
    }
    for (const solver of new Set(target.newSolvers)) {
      if (!gridSolverReady(context!, solver)) {
        pending.push(compileGridSolver(context!, solver));
      }
    }
    for (const [id, roles] of target.mediumRoles ?? []) {
      const adapter = grids.get(id);
      if (adapter && !adapter.mediumReady(roles)) {
        pending.push(adapter.prepareMedium(roles));
      }
    }
    return pending.length ? Promise.all(pending).then(() => undefined) : undefined;
  }
  /**
   * Pan, zoom and resize move the range the view roots span, never the document or the state. This re-plans the same
   * ones onto the new range and evaluates it, leaving Flow, recording and Auto untouched.
   */
  async function syncLattice(): Promise<void> {
    const current = scene!,
      want = wantedLattices(current.workspace);
    if (sameLattices(want, current.viewLattices)) {
      return;
    }
    const workspace = current.workspace,
      requested = requestsFor(workspace, want, availableOutputs(current.index));
    const program = createOrderedFieldProgram(
      current.document,
      current.index,
      requested,
      removedObjects(current.programState),
      current.frozenMedium,
    );
    const gridLayout = gridOutputLayout(current.document),
      layout = describeFieldInputs(program, current.index),
      liveProgram = prepareFieldProgram(
        program,
        current.document,
        withMerges(current.state, current.programState),
        layout.bindings,
        gridLayout.offsets,
        emitterTableSpace(want, gridLayout.words),
        current.emitterHistory,
      ),
      preparedProgram = current.heat ? { ...liveProgram, heat: current.heat } : liveProgram,
      prepared = prepareFieldWgsl(preparedProgram),
      analyticDisplays = prepareNativeAnalyticDisplays(
        current.document,
        current.index,
        program,
        preparedProgram,
      );
    const words = publishedWords(preparedProgram, gridLayout.words);
    if (words > gridLayout.words) {
      const published = gridOutputBuffer(words);
      emitterTables!.fill(preparedProgram.descriptors, published);
      writeEmitterHistory(preparedProgram, published);
    }
    await evaluator!.evaluate(prepared, inputs!.buffer(), gridOutputs?.gpu);
    const outputs = new Map<string, PublishedOutput>(),
      nativeRoots = loopNativeRoots(requested, program);
    for (const [key, roots] of rootsByRef(requested)) {
      const i = roots.view,
        query = queryAt(program, i);
      nativeRoots.set(key, program.requests[i].nativeRoot);
      outputs.set(key, {
        ...current.outputs.get(key)!,
        query,
        statsQuery: roots.statistics === undefined ? query : queryAt(program, roots.statistics),
      });
    }
    scene = {
      ...current,
      program,
      nativeRoots,
      analyticDisplays,
      outputs,
      viewLattices: want,
      computeTopology: prepared.topologyKey,
      packedParameterBytes: prepared.params.byteLength,
      packedInputBytes: prepared.inputBufferByteLength,
    };
    announceGrid(workspace, want);
  }
  /** What the canvases should be, from the app's display setting, this browser and what the display reports now. */
  function wantedOutput(): OutputReport {
    return resolveOutput(
      appDisplay.hdr,
      context!.capabilities.canvasFormat,
      context!.capabilities.float16Canvas,
      readDisplay(),
    );
  }
  /** Says what the canvases are, once per change, so a paused scene shows it too. */
  function announce(output: OutputReport) {
    if (JSON.stringify(output) !== JSON.stringify(announced)) {
      announced = output;
      emit({ kind: 'output', output });
    }
  }
  /** Reconfigures the canvas and swaps the view's pipelines when the wanted output changed (switch or display). */
  async function followOutput(surface: Surface) {
    const wanted = wantedOutput();
    announce(wanted);
    if (outputKey(wanted) !== outputKey(surface.output)) {
      const renderer = await createFieldWebGpuView(context!, wanted);
      if (disposed) {
        renderer.dispose();
        return;
      }
      configureOutput(surface.presentation, context!.device.gpu, wanted);
      surface.renderer.dispose();
      surface.previewRenderer?.dispose();
      surface.previewRenderer = undefined;
      surface.renderer = renderer;
    }
    surface.output = wanted;
  }
  /** Set only while `captureNextDraw` draws: copies one view canvas into the overlay. */
  let viewCapture:
    | ((view: HTMLCanvasElement, submitted: FieldSubmittedView, current: Scene) => void)
    | undefined;
  function showReady(field: FieldWebGpu, code: string, choice: FieldShowPreview) {
    if (field.ready(code)) {
      return true;
    }
    if (showCompile?.code !== code) {
      const compiling = { code, choice };
      showCompile = compiling;
      const complete = (failed: boolean) => {
        if (showCompile === compiling && !disposed) {
          showCompile = undefined;
          if (failed && options.readLookPreview?.() === choice) {
            refusedShow = choice;
          }
          needsDraw = true;
        }
      };
      void field.compile(code).then(
        () => complete(false),
        () => complete(true),
      );
    }
    return false;
  }
  /** Show uses the same document, poses and published grid values as the accepted draw. Its roots and Auto
   * frames are separate GPU resources held only for this draw. */
  async function prepareShow(current: Scene, choice: FieldShowPreview) {
    if (refusedShow === choice) {
      return;
    }
    let workspace = current.workspace;
    if ('looks' in choice) {
      for (const [id, look] of choice.looks) {
        workspace = withViewLook(workspace, [id], look, 'preview');
      }
    } else {
      workspace = withSelectedOutput(workspace, choice.views, choice.output);
    }
    const views = activeViews(workspace).filter(
      (view) =>
        surfaces.get(view.id)?.visible &&
        (viewCapture ||
          !surfaces.get(view.id)?.requestedCovered ||
          !surfaces.get(view.id)?.displayedCovered) &&
        ('looks' in choice
          ? choice.looks.has(view.id)
          : choice.views.includes(view.id) &&
            fieldRefKey(view.subject) !== fieldRefKey(activeView(current.workspace, view.id)!.subject)),
    );
    if (!views.length || workspace === current.workspace) {
      return;
    }
    const lattices = current.viewLattices;
    const { document, index } = current;
    const available = availableOutputs(index);
    const requested = requestsFor(workspace, lattices, available, views, false);
    const program = createOrderedFieldProgram(
      document,
      index,
      requested,
      removedObjects(current.programState),
      new Set(
        sceneGrids(document)
          .filter(({ node }) => node.grid.solver === 'heat')
          .map(({ node }) => node.id),
      ),
    );
    const resident = inputs!.forPreview(describeFieldInputs(program, index), current.heat !== undefined);
    let scratch: VgpuBuffer | undefined;
    const ownedFrames: FieldGpuScalarFrame[] = [];
    const release = () => {
      if (!disposed) {
        ownedFrames.forEach((frame) => queries!.releaseScalarFrame(frame));
      }
      scratch?.destroy();
      resident.release?.();
    };
    let retained = false;
    try {
      const gridLayout = gridOutputLayout(document);
      const packedLive = prepareFieldProgram(
        program,
        document,
        withMerges(current.state, current.programState),
        resident.bindings,
        gridLayout.offsets,
        emitterTableSpace(lattices, gridLayout.words),
        current.emitterHistory,
      );
      const packed = current.heat ? { ...packedLive, heat: current.heat } : packedLive;
      const prepared = prepareFieldWgsl(packed);
      const field = (showEvaluator ??= createFieldWebGpu(context!));
      if (!showReady(field, prepared.code, choice) || options.readLookPreview?.() !== choice) {
        return;
      }
      const words = publishedWords(packed, gridLayout.words);
      const { maxBufferSize, maxStorageBufferBindingSize } = context!.capabilities.limits;
      if (words * 4 > Math.min(maxBufferSize, maxStorageBufferBindingSize)) {
        return;
      }
      if (words > gridLayout.words) {
        scratch = context!.device.createBuffer({ size: words * 4, usage: ['storage', 'copy_dst'] });
        if (gridLayout.words) {
          const encoder = context!.device.gpu.createCommandEncoder();
          encoder.copyBufferToBuffer(gridOutputs!.gpu, 0, scratch.gpu, 0, gridLayout.words * 4);
          context!.submit(encoder);
        }
        emitterTables!.fill(packed.descriptors, scratch.gpu);
        writeEmitterHistory(packed, scratch.gpu);
      }
      const published = scratch?.gpu ?? gridOutputs?.gpu;
      await field.evaluate(prepared, resident.buffer, published);
      if (options.readLookPreview?.() !== choice) {
        return;
      }
      const analyticDisplays = prepareNativeAnalyticDisplays(document, index, program, packed);
      const frames = spatialWorldFrames(document.root, drawnSpatialState(current.state));
      const { outputs, nativeRoots } = outputsOf(
        requested,
        program,
        packed,
        analyticDisplays,
        field,
        (ref) => {
          const node = index.get(ref.object);
          return (
            node?.kind === 'grid' && gridPhaseUnavailable(node, gridEmitters(document, node, frames), ref)
          );
        },
        'preview',
      );
      const scalarFrames = new Map(current.scalarFrames);
      for (const { key, grid, ref, policy } of scalarChannels(workspace, available)) {
        const output = outputs.get(publishedKey(grid, ref));
        if (output && !scalarFrames.has(key)) {
          const frame = await queries!.updateScalarFrame(
            output.statsQuery,
            scalarConfig(policy, current.state.time, 0, true),
            scalarIdentity(key, ref, output.value.descriptor, generation, current.state.time, 0),
          );
          ownedFrames.push(frame);
          scalarFrames.set(key, frame);
          if (options.readLookPreview?.() !== choice) {
            return;
          }
        }
      }
      const drawing: ViewField = {
        ...current,
        workspace,
        outputs,
        nativeRoots,
        analyticDisplays,
        scalarFrames,
      };
      const buffers: ViewBuffers = { parameters: field.parameters(), resident: resident.buffer, published };
      retained = true;
      return { drawing, buffers, release, viewIds: new Set(views.map((view) => view.id)) };
    } finally {
      if (!retained) {
        release();
      }
    }
  }
  const gaugeReads = createPresentationReads<readonly number[]>({ keepWhilePending: true });
  /** Per wind tunnel the running gauge and its latest reading, which a drag or a tilt carries on. */
  const windReads = new Map<
    string,
    {
      restarts: number;
      time: number;
      gauge: ReturnType<typeof createWindGauge>;
      holes?: ReturnType<typeof createWingHoles>;
      pending?: Promise<void>;
      value?: readonly WindReading[];
      skin?: WingSkin;
    }
  >();
  const valley = (
    { document, index }: Pick<Scene, 'document' | 'index'>,
    grid: GridFieldObject,
    frames: ReadonlyMap<string, CompositionFrame>,
  ) => {
    const places = valleyPlaces(grid, document, index, frames),
      { storm, published } = grids.get(grid.id) ?? {};
    storm?.look(places.mountains, places.listener);
    return {
      ...thunderPicture(grid, storm ?? { strikes: [], since: 0 }, places),
      state: published,
    };
  };
  let boomGauge: ReturnType<typeof createBoomGauge> | undefined;
  const blastSounds = createBlastListener(),
    districtSounds = createDistrictListener(),
    citySounds = createCityListener(),
    buildingSounds = createBuildingListener(),
    tubeSounds = createTubeListener(tubeListener),
    shockSounds = createShockListener(),
    knockSounds = createKnockListener(),
    locoSounds = createLocoListener(),
    fireSounds = createFireListener(),
    windSounds = createWindListener(),
    townSounds = createTownListener(),
    townShaking = createShaking(),
    cityShaking = createShaking();
  /** How fast the ground moves where it brings houses down: in world units a second in the town, and as
   * fields/city-rock.wgsl gives the rock's waves under the street. */
  const townWreck = 0.045,
    cityWreck = 22;
  let waterEar: ReturnType<typeof createWaterEar> | undefined,
    flumeGauge: ReturnType<typeof createFlumeGauge> | undefined,
    roomGauge: ReturnType<typeof createRoomGauge> | undefined,
    strikeEar: ReturnType<typeof createStrikeEar> | undefined,
    tapEar: ReturnType<typeof createTapEar> | undefined,
    surfEar: ReturnType<typeof createSurfEar> | undefined,
    groundEar: ReturnType<typeof createGroundEar> | undefined,
    toneEar: ReturnType<typeof createToneEar> | undefined,
    fireEar: ReturnType<typeof createFireEar> | undefined,
    fireHeat: FireHeat | undefined,
    cityRoom: ReturnType<typeof createCityRoom> | undefined;
  let peakGauges: ReturnType<typeof createPeakGauges> | undefined,
    wallGauges: ReturnType<typeof createWallGauges> | undefined,
    pushGauge: ReturnType<typeof createPushGauge> | undefined,
    blastHouse: ReturnType<typeof createBlastHouse> | undefined,
    thunderGauge: ReturnType<typeof createPushGauge> | undefined,
    stemFinder: ReturnType<typeof createMachStemFinder> | undefined,
    gasSides: ReturnType<typeof createGasSides> | undefined;
  const beachDepths = createPresentationReads<BeachDepths>({ keepWhilePending: true });
  /** Per heat scene what its thermometers read; a stove's food carries on when a burner is dragged. */
  const heatReads = new Map<
    string,
    {
      restarts: number;
      /** The size its gauge was made for: another one has other nodes. */
      size: number;
      time: number;
      gauge?: (temperature: Float32Array, time: number) => HeatReading;
      pending?: Promise<void>;
      value?: HeatReading;
    }
  >();
  /** Per magnet or barrier what its gauge has gathered since Restart, whatever was set on the way. */
  const gatherings = new Map<
    string,
    {
      restarts: number;
      size: number;
      time: number;
      read: (current: Scene, grid: GridFieldObject) => Promise<Gathered>;
      pending?: Promise<void>;
      value?: Gathered;
    }
  >();
  const stripes = createStripes();
  const opticalHalfAdder = createOpticalHalfAdderReader();
  const directionalCoupler = createDirectionalCouplerReader();
  const opticalTwoBit = createOpticalTwoBitAdder();
  let twoBitReadout: OpticalTwoBitReadout | undefined;
  let forceSum: PlaneSum | undefined;

  const framesOf = (current: Scene) =>
    spatialWorldFrames(current.document.root, drawnSpatialState(current.state));

  /** What the gauges in the flume of the dam read. */
  function flumeOf(current: Scene, grid: GridFieldObject) {
    const adapter = grids.get(grid.id);
    if (grid.appearance !== 'water-tank' || !gridOutputs || !adapter || adapter.halted) {
      return undefined;
    }
    const frames = framesOf(current),
      [a, b, c, d, e, f] = gridCellTransform(grid, frames.get(grid.id)!),
      block = current.index.get('test-block'),
      at = block?.enabled ? frames.get(block.id) : undefined,
      high = at && at.size * Math.hypot(a, d);
    return (flumeGauge ??= createFlumeGauge(context!))(
      adapter,
      gridOutputs.gpu,
      gridOutputLayout(current.document).offsets.get(grid.id)!,
      at && block?.kind === 'field' && block.producer.kind === 'shape' && block.producer.shape === 'box'
        ? {
            x: a * at.x + b * at.y + c,
            y: d * at.x + e * at.y + f,
            halfWidth: high! * block.producer.aspect,
            halfHeight: high!,
            rotation: at.rotation + Math.atan2(d, a),
          }
        : undefined,
    );
  }

  /** What the armchair's sensors and the unit's meters in a room read. */
  function roomOf(current: Scene, grid: GridFieldObject) {
    const adapter = grids.get(grid.id),
      { vents } = grid.grid.inputs;
    if (grid.appearance !== 'furnished-room' || !gridOutputs || !adapter || adapter.halted) {
      return undefined;
    }
    const frames = framesOf(current),
      [a, b, c, d, e, f] = gridCellTransform(grid, frames.get(grid.id)!),
      cells = Math.hypot(a, d),
      unit = vents && current.index.get(vents.object),
      at = unit?.enabled ? frames.get(unit.id) : undefined,
      down = ((vents?.mapping.direction ?? 0) * Math.PI) / 180;
    return (roomGauge ??= createRoomGauge(context!))(
      adapter,
      gridOutputs.gpu,
      gridOutputLayout(current.document).offsets.get(grid.id)!,
      { first: -c / a, cells, floor: adapter.nodes[1] - 0.5 },
      at && unit?.kind === 'field' && unit.producer.kind === 'shape' && unit.producer.shape === 'box'
        ? {
            x: a * at.x + b * at.y + c,
            y: d * at.x + e * at.y + f,
            along: cells * at.size * unit.producer.aspect,
            across: cells * at.size,
            blow: { x: Math.cos(down), y: Math.sin(down) },
            world: { x: at.x, y: at.y },
          }
        : undefined,
    );
  }

  /** What the tube, the splashing water or the storm sounds like, for those that are listened to here. */
  function hearGrid(current: Scene, grid: GridFieldObject): Omit<SceneHearing, 'now'> | undefined {
    const adapter = grids.get(grid.id);
    if (!adapter || adapter.halted) {
      return undefined;
    }
    const { solver, edges, params } = grid.grid;
    if (grid.appearance === 'glass-tube') {
      return { sounds: tubeSounds(grid) };
    }
    if (grid.appearance === 'water-tank') {
      return { sounds: (waterEar ??= createWaterEar(context!))(adapter) };
    }
    if (grid.appearance === 'shock-tube-window') {
      return { sounds: shockSounds(adapter.shock, grid) };
    }
    if (onMagnets(grid)) {
      const { now, knocks } = magnetMotion.knocks(grid.id) ?? { now: 0, knocks: [] };
      return { sounds: knockSounds(adapter.since, now, knocks) };
    }
    if (adapter.sand) {
      return { sounds: [], steady: sandSounds(adapter.sand.reading.stirred, params.grain) };
    }
    const place = (id: string) => framesOf(current).get(id);
    const outputs = gridOutputs?.gpu,
      offset = outputs && gridOutputLayout(current.document).offsets.get(grid.id);
    const tap = grid.appearance === 'water-table' && current.index.get('tap');
    if (outputs && offset !== undefined && tap) {
      const ear = (tapEar ??= createTapEar(context!));
      return { sounds: [], steady: ear(adapter, outputs, offset, place('tap')!.x, tap.enabled) };
    }
    /** Where the microphone hangs in cells of the grid, and where it starts. */
    const heardAt = (start: ViewPoint): HeardAt => {
      const [a, b, c, d, e, f] = gridCellTransform(grid, place(grid.id)!),
        cell = ({ x, y }: ViewPoint) => [a * x + b * y + c, d * x + e * y + f] as const;
      return [cell(microphonePlaced(current.document.root) ?? start), cell(start)];
    };
    if (outputs && offset !== undefined && grid.appearance === 'campfire') {
      const { nx, ny } = gridLattice(grid.grid, grid.frame);
      fireHeat = (fireEar ??= createFireEar(context!))(
        adapter.since,
        outputs,
        offset + gridOutputPlane(grid.grid, nx * ny, 'value').word,
        [nx, ny],
        1 / grid.grid.size,
        heardAt(fireMicrophone),
      );
      return fireSounds(adapter.since, fireHeat);
    }
    if (outputs && offset !== undefined && solver === 'shallow-water' && edges === 'open') {
      const { nx, ny } = gridLattice(grid.grid, grid.frame),
        surf = (surfEar ??= createSurfEar(context!))(
          adapter.since,
          outputs,
          offset,
          [nx, ny],
          1 / grid.grid.size,
          heardAt(seaMicrophone),
        );
      return { sounds: [], steady: surf && surfSounds(surf) };
    }
    if (grid.appearance !== 'storm-plain') {
      return undefined;
    }
    const frames = framesOf(current),
      microphone = microphonePlaced(current.document.root);
    return {
      sounds: (strikeEar ??= createStrikeEar())(adapter, microphone),
      room: microphone && houseRoom(microphone, boxOf(current.index.get('church-walls'), frames)),
    };
  }

  /** What fans, pans and bodies in the wind sound like, silent before their first reading. */
  function hearAir(
    current: Scene,
    { appearance: scene, grid: { inputs, params } }: GridFieldObject,
    pans: HeatReading['pans'] = [],
    wind: readonly WindReading[] = [],
  ): SceneHearing['steady'] {
    // A reading may come after its body has gone.
    const sides = () => {
        const frames = spatialWorldFrames(current.document.root, drawnSpatialState(current.state));
        return (id: string) => Math.max(-0.7, Math.min(0.7, 1.2 * ((frames.get(id)?.x ?? 0.5) - 0.5)));
      },
      runs = (...ids: string[]) =>
        ids.every((id) => current.index.get(id)?.enabled && !current.state.poses[id]?.removed) ? 1 : 0;
    if (scene === 'wind-tunnel') {
      // A post in the wind hums with the beat of its swirls, as a wire does.
      const holds = (what: ObjectAppearance) =>
        [...current.index.values()].some(({ appearance }) => appearance === what);
      if (holds('wind-post')) {
        return [tone('post', pitches.wire * (wind[0]?.beat?.turns ?? 1), wind[0]?.beat?.swing ?? 0)];
      }
      // A ball would only hiss.
      if (holds('wind-ball')) {
        return undefined;
      }
      const side = sides();
      return windSounds(
        current.state.time,
        wind.map(({ id, drag }) => ({ id, drag, wind: params.inflow, side: side(id) })),
        windSpeed,
      );
    }
    if (scene === 'stove') {
      return fryingSounds(pans.map(({ boils }) => boils));
    }
    if (scene === 'heat-sink' && inputs.fan) {
      const { object, mapping } = inputs.fan;
      return fanSounds((runs(object, 'fan') * mapping.speed) / fullFan, sides()('fan'));
    }
    if (inputs.vents?.object === 'room-ac') {
      return roomAirSounds(runs('room-ac') * inputs.vents.mapping.speed * roomMetres, sides()('room-ac'));
    }
    return undefined;
  }

  /** The ground and the damage in an earthquake town. */
  function hearTown(town: TownFelt): Omit<SceneHearing, 'now'> {
    const [house, tower] = town.places,
      places = [house, townNeighbour, tower],
      shares = town.shaking.map((speed) => speed / townWreck),
      // Of both sides, what shakes there most.
      sides = [0, 1].map((side) =>
        Math.max(...shares.map((share, k) => share * (places[k] >= 0.5 === (side === 1) ? 1 : 0.4))),
      ),
      quarter = (x: number) => Math.max(0, Math.min(3, Math.floor(4 * x)));
    return {
      sounds: townSounds(town, {
        house: quarter(house),
        neighbour: quarter(townNeighbour),
        tower: quarter(tower),
      }),
      steady: rumbleSounds(townShaking(town.since, sides)),
    };
  }

  /** What the microphone in a city hears; without one, what is heard from the middle in front, of a whole city that of the picture. */
  function hearCity(
    current: Scene,
    grid: GridFieldObject,
    adapter: GridAdapter,
    city: CityPicture,
    camera: ViewCamera,
  ): SceneHearing {
    const { since } = adapter,
      frames = framesOf(current),
      microphone = microphonePlaced(current.document.root),
      place = microphone && placeInCity(microphone, { ...grid, frame: frames.get(grid.id)! }),
      room = (cityRoom ??= createCityRoom(context!))(adapter, city, place),
      [fault] = city.faults,
      moves = fault && city.time < fault.start + cityQuake.rings,
      [left, right] = moves ? (groundEar ??= createGroundEar(context!))(since, city.rock) : [0, 0],
      // Both sides are heard at either ear.
      shares = [
        [left, right],
        [right, left],
      ].map(([near, far]) => Math.sqrt(0.8 * near ** 2 + 0.2 * far ** 2) / cityWreck);
    return {
      now: since,
      sounds: citySounds(
        city,
        since,
        // Not dragged, in a whole city one stands before the middle of the picture.
        place ?? (wholeCity(grid.grid.params) ? beforePicture(camera.x, grid.frame, city.width) : undefined),
      ),
      ...(cityShakesSoil(grid.grid.params) && {
        steady: cityRumble(cityShaking(since, shares), place),
      }),
      ...(room && { room }),
    };
  }

  /** What is heard of a house in the round, from the side at which it is looked at. */
  function hearBuilding(
    { column, row, ...house }: NonNullable<FieldViewRequest['building']>,
    since: number,
    turn: number,
  ): SceneHearing {
    const [x, y] = [column, row].map((way) => way.x * Math.cos(turn) - way.y * Math.sin(turn)),
      long = Math.hypot(x, y) || 1;
    return { now: since, sounds: buildingSounds(house, since, [x / long, y / long]) };
  }

  /** The pressures along the middle of a shock tube. */
  function tubePressures(current: Scene, grid: GridFieldObject, exact: boolean) {
    const source = gridOutputs?.gpu;
    if (!source || !grids.has(grid.id)) {
      return undefined;
    }
    return gaugeReads.get(grid.id, String(current.restarts), generation, current.state.time, exact, () => {
      const { nx, ny } = gridLattice(grid.grid, grid.frame),
        base = gridOutputLayout(current.document).offsets.get(grid.id)!,
        middle = base + gridOutputPlane(grid.grid, nx * ny, 'pressure').word + Math.round((ny - 1) / 2) * nx;
      return readWords(
        context!,
        source,
        tubeLayout.gauges.map((at) => ({ word: middle + Math.round(at * (nx - 1)), count: 1 })),
      ).then((values) => [...values]);
    });
  }

  /** The largest forces on the town's two houses and its tower in this quake. */
  async function townFelt(
    current: Scene,
    grid: GridFieldObject,
    [house, tower]: readonly number[],
    exact: boolean,
  ): Promise<TownFelt | undefined> {
    const source = gridOutputs?.gpu,
      since = grids.get(grid.id)?.since;
    if (!source || since === undefined) {
      return undefined;
    }
    const forces = await gaugeReads.get(
      grid.id,
      String(current.restarts),
      generation,
      current.state.time,
      exact,
      () => {
        const { nx, ny } = gridLattice(grid.grid, grid.frame),
          // The instruments follow four planes and the displacement's two.
          first = gridOutputLayout(current.document).offsets.get(grid.id)! + 6 * nx * ny,
          column = (x: number) => Math.max(0, Math.min(nx - 1, Math.floor(x * grid.grid.size))),
          at = (x: number, row: number) => ({ word: first + row * nx + column(x), count: 1 }),
          velocity =
            gridOutputLayout(current.document).offsets.get(grid.id)! +
            gridOutputPlane(grid.grid, nx * ny, 'velocity').word,
          // A little under the surface.
          ground = (x: number) => ({
            word: velocity + 2 * (Math.round((townSurface(x) + 0.006) * grid.grid.size) * nx + column(x)),
            count: 2,
          });
        return readWords(context!, source, [
          at(house, townForces.house),
          at(townNeighbour, townForces.house),
          at(tower, townForces.tower),
          ...[house, townNeighbour, tower].map(ground),
        ]).then((values) => [...values, house, tower]);
      },
    );
    return (
      forces && {
        house: forces[0],
        neighbour: forces[1],
        tower: forces[2],
        shaking: [3, 5, 7].map((k) => Math.hypot(forces[k], forces[k + 1])),
        places: forces.slice(9),
        since,
      }
    );
  }

  function beachDepthsFor(current: Scene, grid: GridFieldObject, exact: boolean) {
    const source = gridOutputs?.gpu;
    if (!source || !grids.has(grid.id)) {
      return undefined;
    }
    return beachDepths.get(
      grid.id,
      String(current.restarts),
      generation,
      current.state.time,
      exact,
      async () => {
        const { nx, ny } = gridLattice(grid.grid, grid.frame);
        const row = Math.round((ny - 1) * 0.42);
        const base = gridOutputLayout(current.document).offsets.get(grid.id)!;
        const plane = gridOutputPlane(grid.grid, nx * ny, 'depth');
        const gpu = context!.device.gpu;
        const staging = gpu.createBuffer({ size: 4 * nx, usage: 0x08 | 0x01 });
        try {
          const encoder = gpu.createCommandEncoder();
          encoder.copyBufferToBuffer(source, 4 * (base + plane.word + row * nx), staging, 0, 4 * nx);
          context!.submit(encoder);
          await staging.mapAsync(0x01);
          return { grid: grid.id, row, ...beachDepthSites(new Float32Array(staging.getMappedRange())) };
        } finally {
          staging.destroy();
        }
      },
    );
  }

  async function heatFor(current: Scene, grid: GridFieldObject, exact: boolean) {
    const source = gridOutputs?.gpu;
    if (!source || !grids.has(grid.id)) {
      return undefined;
    }
    const { time } = current.state;
    const { size } = grid.grid;
    let read = heatReads.get(grid.id);
    if (!read || read.restarts !== current.restarts || read.size !== size || time < read.time) {
      read = { restarts: current.restarts, size, time: -Infinity };
      heatReads.set(grid.id, read);
    }
    const reading = read;
    const { all, every } = heatGauges[grid.appearance!]!;
    if (!reading.pending && time - reading.time >= every) {
      const { nx, ny } = gridLattice(grid.grid, grid.frame);
      const word = all ? 0 : gridOutputPlane(grid.grid, nx * ny, 'value').word;
      const start = 4 * (gridOutputLayout(current.document).offsets.get(grid.id)! + word);
      const bytes = 4 * (all ? gridOutputBlockWords(grid.grid, nx * ny) : nx * ny);
      const gpu = context!.device.gpu;
      const staging = gpu.createBuffer({ size: bytes, usage: 0x08 | 0x01 });
      const encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(source, start, staging, 0, bytes);
      context!.submit(encoder);
      reading.time = time;
      const gauge = (reading.gauge ??= heatGauge(grid.appearance!, nx, ny, size));
      reading.pending = staging
        .mapAsync(0x01)
        .then(() => {
          reading.value = gauge(new Float32Array(staging.getMappedRange()), time);
        })
        // The picture is submitted without its readings.
        .catch(() => undefined)
        .finally(() => {
          staging.destroy();
          reading.pending = undefined;
        });
    }
    if (exact) {
      await reading.pending;
    }
    return reading.value;
  }

  /** Reads every spin, and the temperature and push the middle ones were last stepped with. */
  function magnetReader() {
    const gauge = createMagnetGauge();
    return async (current: Scene, { id, grid, frame }: GridFieldObject): Promise<Gathered> => {
      const { nx, ny } = gridLattice(grid, frame),
        nodes = nx * ny,
        middle = Math.floor(ny / 2) * nx + Math.floor(nx / 2),
        adapter = grids.get(id)!,
        { params } = adapter.definition,
        [spins, [warmer, push]] = await Promise.all([
          readWords(context!, gridOutputs!.gpu, [
            { word: gridOutputLayout(current.document).offsets.get(id)!, count: nodes },
          ]),
          // The planes after the initial state's: added to the temperature and to the push.
          readWords(context!, adapter.inspect().medium, [
            { word: nodes + middle, count: 1 },
            { word: 2 * nodes + middle, count: 1 },
          ]),
        ]);
      return { magnet: gauge(spins, params.temperature + warmer, params.field + push) };
    };
  }

  /** Reads the wave on every node, for an upright barrier that it flies towards. */
  function tunnelReader({ grid, frame }: GridFieldObject) {
    const { nx, ny } = gridLattice(grid, frame),
      gauge = createTunnelGauge(nx, ny, grid.size);
    return async (current: Scene, node: GridFieldObject): Promise<Gathered> => {
      const wall = barrierColumn(node, current.index, framesOf(current));
      if (wall === undefined) {
        return {};
      }
      const { since } = grids.get(node.id)!,
        psi = await readWords(context!, gridOutputs!.gpu, [
          { word: gridOutputLayout(current.document).offsets.get(node.id)!, count: 2 * nx * ny },
        ]);
      return { tunnel: gauge(psi, since, wall, node.grid.params.momentumX / node.grid.size) };
    };
  }

  /** What the gauge of a magnet or a barrier says, for a grid that has one. */
  async function gatheredFor(current: Scene, grid: GridFieldObject, exact: boolean) {
    const { solver, size } = grid.grid,
      adapter = grids.get(grid.id);
    if (
      !gridOutputs ||
      !adapter ||
      adapter.halted ||
      (solver !== 'ising' && (solver !== 'quantum' || !grid.grid.inputs.potential))
    ) {
      return undefined;
    }
    const { time } = current.state;
    let gathering = gatherings.get(grid.id);
    if (
      !gathering ||
      gathering.restarts !== current.restarts ||
      gathering.size !== size ||
      time < gathering.time
    ) {
      gathering = {
        restarts: current.restarts,
        size,
        time: -Infinity,
        read: solver === 'ising' ? magnetReader() : tunnelReader(grid),
      };
      gatherings.set(grid.id, gathering);
    }
    const reading = gathering;
    if (!reading.pending && time - reading.time >= 0.05) {
      reading.time = time;
      reading.pending = reading
        .read(current, grid)
        .then((value) => {
          reading.value = value;
        })
        // The picture is submitted without its instrument.
        .catch(() => undefined)
        .finally(() => {
          reading.pending = undefined;
        });
    }
    if (exact) {
      await reading.pending;
    }
    return reading.value;
  }

  /** What the screen of a grid with an electron gun shows beside the picture. */
  function electronsOf({ index }: Scene, { id, grid, appearance }: GridFieldObject) {
    const picture = grids.get(id)?.electrons;
    if (!picture) {
      return undefined;
    }
    if (appearance === 'quantum-stripes') {
      const { flux, fireRepeatedly: _again, ...params } = grid.params,
        walls = grid.inputs.walls && index.get(grid.inputs.walls.object);
      return {
        hits: [],
        stripes: stripes(JSON.stringify([id, grid.size, grid.extent, params, walls]), flux, picture),
      };
    }
    return appearance === 'quantum-apparatus' ? { hits: picture.hits } : undefined;
  }

  /** The things of a scene that are switched on, by their ids. */
  function standingIn({ document }: Pick<Scene, 'document'>, state: SpatialRuntimeState) {
    const enabled = new Map<string, FieldObjectDefinition>();
    const collect = (node: FieldObjectDefinition) => {
      if (node.enabled && !state.poses[node.id]?.removed) {
        enabled.set(node.id, node);
        if (node.kind === 'group') {
          node.children.forEach(collect);
        }
      }
    };
    collect(document.root);
    return enabled;
  }

  /** What draws a laboratory tunnel and the wing or the cars in it. */
  function windPicture(
    current: Pick<Scene, 'document' | 'state'>,
    grid: GridFieldObject,
    { definition, nodes, wing }: GridAdapter,
  ): Omit<FieldWind, 'open' | 'pressure'> {
    const state = drawnSpatialState(current.state),
      frames = spatialWorldFrames(current.document.root, state),
      tilt = wing?.tilt ?? 0;
    return {
      frame: frames.get(grid.id)!,
      grid: definition,
      nodes,
      // After the flow's two components, its swirl and its density.
      word: gridOutputLayout(current.document).offsets.get(grid.id)! + 4 * nodes[0] * nodes[1],
      tilt,
      bodies: holdsWing(definition) ? [] : windBodies(grid, standingIn(current, state), frames),
      time: current.state.time,
    };
  }

  async function windFor(current: Scene, grid: GridFieldObject, exact: boolean) {
    const adapter = grids.get(grid.id);
    if (!adapter || current.document.symmetry || adapter.halted || !adapter.definition.params.inflow) {
      return undefined;
    }
    const { time } = current.state;
    let read = windReads.get(grid.id);
    if (!read || read.restarts !== current.restarts || time < read.time) {
      read = { restarts: current.restarts, time: -Infinity, gauge: createWindGauge() };
      windReads.set(grid.id, read);
    }
    const reading = read;
    // Lift and drag swing about once a second.
    if (!reading.pending && time - reading.time >= 0.05) {
      const state = drawnSpatialState(current.state);
      const enabled = standingIn(current, state);
      const frames = spatialWorldFrames(current.document.root, state);
      const frame = frames.get(grid.id)!;
      const tilt = adapter.wing?.tilt ?? 0;
      const bodies = windBodies(grid, enabled, frames, tilt);
      const regions = windForceRegions(grid, frame, bodies, adapter.nodes);
      const { definition } = adapter;
      reading.time = time;
      if (!regions) {
        reading.value = undefined;
        return undefined;
      }
      forceSum ??= createPlaneSum(context!.device.gpu);
      const { meanSquare } = adapter.inspect();
      const { inflow, viscosity, spin } = definition.params;
      const setup = labSetup(definition),
        outputs = gridOutputs?.gpu,
        word = gridOutputLayout(current.document).offsets.get(grid.id),
        // Cars measure anew wherever one of them has been moved to, or another stands ahead.
        order = bodies.toSorted((a, b) => a.frame.x - b.frame.x),
        placed = order.map(({ form, frame: { x } }) => `${form} ${x.toFixed(3)}`).join(' ');
      reading.pending = Promise.all([
        Promise.all(
          bodies.map(async (body, at) => {
            const sums = await forceSum!.read(meanSquare, adapter.nodes, 2, regions[at]);
            const length = (definition.reynoldsLength ?? lbmReynoldsLengthRange.initial) * body.frame.size;
            return reading.gauge(time, {
              id: body.id,
              key: JSON.stringify([body.form, length, inflow, viscosity]),
              setting:
                setup === 'cars'
                  ? Number(order[0] !== body)
                  : setup === 'wing'
                    ? tilt
                    : spin
                      ? 10 * spin
                      : (body.frame.rotation * 180) / Math.PI,
              ...(setup === 'cars' ? { place: placed } : setup !== 'wing' && { place: '' }),
              hold: setup ? windHolds[setup] : windHolds.ball,
              passing: length / inflow,
              ...lbmCoefficients(definition, length, [sums[0], sums[1]]),
            });
          }),
        ),
        setup === 'wing' && outputs && word !== undefined
          ? (reading.holes ??= createWingHoles(context!))(
              outputs,
              word,
              definition,
              adapter.nodes,
              tilt,
              time,
            )
          : undefined,
      ])
        .then(([value, skin]) => {
          reading.value = value.every(({ drag, lift }) => Number.isFinite(drag + lift)) ? value : undefined;
          reading.skin = reading.value && skin;
        })
        .catch(() => {
          // The picture is submitted without its instrument.
          reading.value = undefined;
        })
        .finally(() => {
          reading.pending = undefined;
        });
    }
    if (exact) {
      await reading.pending;
    }
    return reading.value && { value: reading.value, skin: reading.skin };
  }

  async function renderViews(preview?: FieldLookPreview, only?: FieldSurfaceId): Promise<FieldDrawError[]> {
    if (!scene || disposed) {
      return [];
    }
    setGpuTimingStamp(generation, scene.state.time);
    const errors: FieldDrawError[] = [];
    try {
      await syncLattice();
    } catch (error) {
      errors.push({
        surface: surfaces.keys().next().value ?? 0,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    const current = scene;
    const show = preview && !('palette' in preview) ? preview : undefined;
    let prepared: Awaited<ReturnType<typeof prepareShow>>;
    if (show) {
      try {
        prepared = await prepareShow(current, show);
      } catch {
        // A speculative program can be too large or fail to compile. Keep drawing the accepted scene.
        refusedShow = show;
      }
    }
    async function draw(
      id: FieldSurfaceId,
      surface: Surface,
      renderer: FieldWebGpuView,
      field: ViewField,
      buffers: ViewBuffers,
      override?: FieldLookPreview,
    ) {
      const plan = planView(field, id, surface, buffers);
      const accepted = activeView(current.workspace, id);
      if (plan && accepted) {
        const presenting = surface.visible && (!plan.request.computeOnly || !!viewCapture);
        const previewLook =
          override && 'looks' in override ? activeView(field.workspace, id)?.look : undefined;
        const skin = presenting && (previewLook ?? accepted.look).frame?.objects === 'skins';
        const grid = skin ? current.index.get(accepted.subject.object) : undefined;
        const exact = !!viewCapture || !current.workspace.playback.playing;
        const opticsGridId = presenting ? opticalHalfAdder.gridId() : undefined;
        const couplerGridId = presenting ? directionalCoupler.gridId() : undefined;
        const opticsSource = (opticsGridId || couplerGridId) && gridOutputs?.gpu;
        const offsets = opticsSource ? gridOutputLayout(current.document).offsets : undefined;
        const opticsOffset = opticsGridId ? offsets?.get(opticsGridId) : undefined;
        const opticsAdapter = opticsGridId ? grids.get(opticsGridId) : undefined;
        const optics =
          opticsSource && opticsOffset !== undefined && opticsAdapter
            ? await opticalHalfAdder.read({
                context: context!,
                source: opticsSource,
                frames: () => spatialWorldFrames(current.document.root, current.state),
                offset: opticsOffset,
                generation,
                time: current.state.time,
                exact,
                halted: opticsAdapter.halted,
              })
            : undefined;
        const couplerOffset = couplerGridId ? offsets?.get(couplerGridId) : undefined;
        const couplerAdapter = couplerGridId ? grids.get(couplerGridId) : undefined;
        const coupler =
          opticsSource && couplerOffset !== undefined && couplerAdapter
            ? await directionalCoupler.read({
                context: context!,
                source: opticsSource,
                frames: () => spatialWorldFrames(current.document.root, current.state),
                offset: couplerOffset,
                generation,
                time: current.state.time,
                exact,
                halted: couplerAdapter.halted,
              })
            : undefined;
        const painted = drawnQuantities(drawnLook(accepted), accepted.subject).field;
        const beach =
          presenting &&
          plan.request.beachMaterial &&
          painted?.output === 'named' &&
          painted.name === 'depth' &&
          grid?.kind === 'grid' &&
          grid.grid.solver === 'shallow-water' &&
          grid.enabled
            ? await beachDepthsFor(current, grid, exact)
            : undefined;
        const gauges =
          presenting && plan.request.air?.kind === 'tube' && grid?.kind === 'grid'
            ? await tubePressures(current, grid, exact)
            : undefined;
        const town =
          presenting &&
          plan.request.quake &&
          grid?.kind === 'grid' &&
          grid.grid.params.ground === quakeGround.town
            ? await townFelt(current, grid, plan.request.quake.slice(4, 6), exact)
            : undefined;
        const ears = town
          ? hearTown(town)
          : presenting && grid?.kind === 'grid'
            ? hearGrid(current, grid)
            : undefined;
        const crank = grid && grids.get(grid.id)?.crank;
        const moved = plan.request.piston && grid && grids.get(grid.id);
        const lanes = grid && magnetMotion.watches(grid.id);
        const chain = plan.request.chain && grid && grids.get(grid.id)?.chain;
        if (grid) {
          grids.get(grid.id)?.hearFrom?.(microphonePlaced(current.document.root));
        }
        const city = grid && grids.get(grid.id)?.city,
          steamLook = grid && grids.get(grid.id)?.steamLook,
          bridge = grid && grids.get(grid.id)?.bridge,
          pane = grid && grids.get(grid.id)?.glass,
          core = grid && grids.get(grid.id)?.reactor,
          engine = plan.request.petrol && grid && grids.get(grid.id)?.petrol,
          heatPump = plan.request.heatPump && grid && grids.get(grid.id)?.heatPump,
          towers = plan.request.towers && grid && grids.get(grid.id)?.towers,
          sand = plan.request.sand && grid && grids.get(grid.id)?.sand,
          ship = plan.request.ship && grid && grids.get(grid.id)?.ship,
          {
            building,
            plastic,
            tornado,
            tree,
            fault,
            machineRoom,
            wine: goblet,
            strings,
            avalanche,
            cloudChamber,
            motor,
            stirling,
            tokamak,
            drop,
            solarWind,
          } = plan.request;
        const heat =
          presenting &&
          grid?.kind === 'grid' &&
          grid.enabled &&
          (grid.grid.solver === 'heat' || grid.grid.solver === 'air' || grid.grid.solver === 'house') &&
          grid.appearance &&
          heatGauges[grid.appearance]
            ? await heatFor(current, grid, exact)
            : undefined;
        const { air } = plan.request;
        let push: PushTrace | undefined,
          losses: HouseLosses | undefined,
          stems: readonly MachStem[] | undefined,
          heard: ThunderTrace | undefined;
        const charges = grid && air?.kind === 'blast' ? grids.get(grid.id)?.charges : undefined;
        const storm = grid && air?.kind === 'thunder' ? grids.get(grid.id)?.storm : undefined;
        if (presenting && air && gridOutputs && storm?.strikes.length) {
          const { since, strikes } = storm;
          heard = {
            now: since,
            flashes: strikes.map(({ sound }) => sound.at),
            counted: countedStrike(strikes),
            points: await (thunderGauge ??= createPushGauge(context!, 60, 0)).read(
              `${current.restarts}`,
              since,
              gridOutputs.gpu,
              [listenerWord(air)],
              1,
              exact,
            ),
          };
        }
        let peaks: FieldSubmittedView['peaks'], district: SceneHearing | undefined;
        if (presenting && air?.kind === 'district' && gridOutputs && grid?.kind === 'grid') {
          const { params } = grid.grid,
            { since, charges = [] } = grids.get(grid.id)!,
            { at, gauges } = await (peakGauges ??= createPeakGauges(context!)).read(
              air,
              gridOutputs.gpu,
              since,
              exact,
            ),
            listener = gauges.find(({ id }) => id === districtListener),
            // In a house one hears, through its walls, what reaches the outside of them.
            gauge =
              listener?.push !== undefined
                ? listener
                : listener?.outside && { ...listener, ...listener.outside };
          district = {
            now: since,
            sounds: districtSounds({
              since,
              charges,
              sound: Math.sqrt((gasGamma * air.pressure) / air.density),
              gauge: gauge && { ...gauge, at },
              walls: (wallGauges ??= createWallGauges(context!))(
                air,
                gridOutputs.gpu,
                since,
                charges.at(-1)?.at ?? -Infinity,
              ),
            }),
            ...(listener?.outside && { room: cottage }),
          };
          peaks = {
            gauges,
            // Before the first one, where that will be.
            from: charges.at(-1) ?? {
              x: grid.frame.x + params.burstX,
              y: grid.frame.y + params.burstY,
            },
          };
        }
        if (presenting && air?.kind === 'blast' && gridOutputs) {
          const { time } = current.state;
          if (air.things[1][2]) {
            const run = `${current.restarts}`,
              { since } = grids.get(grid!.id)!;
            blastHouse ??= createBlastHouse(context!);
            if (charges?.some(({ at }) => since - at < actsSeconds)) {
              await blastHouse.follow(run, air, gridOutputs.gpu, since, exact);
            }
            losses = houseLosses(blastHouse.damage(run));
            push = await (pushGauge ??= createPushGauge(context!)).read(
              `${current.restarts}:${air.things[1].join()}`,
              time,
              gridOutputs.gpu,
              houseGaugeWords(air),
              air.pressure,
              exact,
            );
          }
          stems = await (stemFinder ??= createMachStemFinder(context!)).read(
            `${current.restarts}:${JSON.stringify(air.things)}`,
            time,
            air,
            gridOutputs.gpu,
            exact,
          );
        }
        const microphone =
          air?.kind === 'blast' || air?.kind === 'boom' ? microphonePlaced(current.document.root) : undefined;
        const flying = grid && grids.get(grid.id),
          boom =
            presenting && air?.kind === 'boom' && gridOutputs && flying
              ? await (boomGauge ??= createBoomGauge(context!)).read(
                  String(current.restarts),
                  current.state.time,
                  air,
                  (microphone ?? boomMicrophone).y,
                  gridOutputs.gpu,
                  flying.flown,
                  flying.cruise ?? 0,
                  exact,
                )
              : undefined;
        const sides =
          presenting && plan.request.atoms && grid?.kind === 'grid' && grid.grid.solver === 'gas'
            ? await (gasSides ??= createGasSides(context!)).read(
                `${current.restarts}:${grid.id}:${plan.request.atoms.count}:${grid.grid.params.temperature}`,
                current.state.time,
                plan.request.atoms,
                exact,
              )
            : undefined;
        const speed = air?.kind === 'bullet' && grid ? grids.get(grid.id)?.cruise : undefined;
        const wind =
          presenting &&
          grid?.kind === 'grid' &&
          grid.enabled &&
          grid.grid.solver === 'lbm' &&
          grid.appearance === 'wind-tunnel'
            ? await windFor(current, grid, exact)
            : undefined;
        const gathered =
            presenting && grid?.kind === 'grid' && grid.enabled
              ? await gatheredFor(current, grid, exact)
              : undefined,
          flume = presenting && grid?.kind === 'grid' && grid.enabled && flumeOf(current, grid),
          room = presenting && grid?.kind === 'grid' && grid.enabled && roomOf(current, grid),
          electrons = presenting && grid?.kind === 'grid' && grid.enabled && electronsOf(current, grid);
        const toned =
            !wind &&
            presenting &&
            // A microphone over waves or a source; other scenes with one hear it in their own way.
            (current.document.callouts ||
              (microphoneOf(current.document.root) &&
                (grid?.kind !== 'grid' || grid.grid.solver === 'wave'))) &&
            (await (toneEar ??= createToneEar(context!))(
              current,
              gridOutputs?.gpu,
              () => gridOutputLayout(current.document).offsets,
              exact,
            )),
          steady = toned
            ? [toned]
            : presenting && grid?.kind === 'grid' && grid.enabled
              ? hearAir(current, grid, heat?.pans, wind?.value)
              : undefined;
        await renderer.render(
          plan.root,
          plan.request,
          () =>
            !override || override === options.readLookPreview?.()
              ? presentationTarget(surface, plan.request.raster)
              : undefined,
          () => {
            const focus = lensFocusOf(current, id);
            const submitted: FieldSubmittedView = {
              surface: id,
              revision: plan.revision,
              raster: plan.request.raster,
              camera: plan.request.camera,
              ...(plan.request.relief && { relief: renderer.reliefMap }),
              output: accepted.subject,
              generation: { ...generation },
              ...(previewLook && { previewLook }),
              ...(focus && { lensFocus: focus.basis }),
              ...(gauges && { tube: { pressures: gauges, since: grids.get(grid!.id)?.since ?? 0 } }),
              ...(ears && { hearing: { now: grids.get(grid!.id)!.since, ...ears } }),
              ...(ears && { struck: grids.get(grid!.id)!.bolt?.struck }),
              ...(ears &&
                grid?.appearance === 'campfire' &&
                fireHeat && { flame: flameCelsius(fireHeat.hottest) }),
              ...(town && { town }),
              ...(sides && { sides }),
              ...(crank && { crankTurns: crank.turns }),
              ...(moved && moved.piston && { piston: { ...moved.piston, since: moved.since } }),
              ...(push && { push }),
              ...(losses && { losses }),
              ...(peaks && { peaks }),
              ...(district && { hearing: district }),
              ...(boom && { boom, hearing: { now: current.state.time, sounds: boom.sounds } }),
              ...(stems && { stems }),
              ...(heard && { thunder: heard }),
              ...(air?.kind === 'radar' &&
                grid?.kind === 'grid' && {
                  radar: {
                    heard: grids.get(grid.id)?.radar,
                    things: radarThings(
                      grid,
                      current.index,
                      spatialWorldFrames(current.document.root, drawnSpatialState(current.state)),
                    ),
                  },
                }),
              ...(charges &&
                air && {
                  hearing: {
                    now: grids.get(grid!.id)!.since,
                    sounds: blastSounds(charges, air, microphone),
                    room: microphone && houseRoom(microphone, air.things[1]),
                  },
                }),
              ...(storm && {
                hearing: {
                  now: storm.since,
                  sounds: storm.strikes.map(({ sound }) => sound),
                  around: 'night',
                },
              }),
              ...(speed !== undefined &&
                air && {
                  flight: {
                    mach: speed / Math.sqrt((gasGamma * air.pressure) / air.density),
                    nose: flightNose(air),
                  },
                }),
              ...(lanes && { lanes }),
              ...(chain && { chain: chain.readout() }),
              ...(city &&
                grid?.kind === 'grid' && {
                  cityStanding: city.standing,
                  cityBall: city.ball,
                  hearing: hearCity(current, grid, grids.get(grid.id)!, city, plan.request.camera),
                }),
              ...(building && {
                buildingStanding: building,
                hearing: hearBuilding(
                  building,
                  grids.get(grid!.id)!.since,
                  plan.request.camera.tilt?.turn ?? 0,
                ),
              }),
              ...(pane && { hearing: { now: grids.get(grid!.id)!.since, sounds: pane.sounds } }),
              ...(bridge && {
                bridgeCrossing: bridge.crossing,
                hearing: { now: bridge.time, sounds: bridge.sounds },
              }),
              ...(heatPump && { heatPump: heatPump.state }),
              ...(towers && {
                towers: towers.reading,
                hearing: { now: grids.get(grid!.id)!.since, sounds: towers.sounds },
              }),
              ...(tornado && {
                tornado: tornado.reading,
                hearing: { now: grids.get(grid!.id)!.since, ...tornado.hearing },
              }),
              ...(tree && {
                tree: tree.reading,
                hearing: { now: grids.get(grid!.id)!.since, ...tree.hearing },
              }),
              ...(goblet && {
                wine: goblet.reading,
                hearing: { now: grids.get(grid!.id)!.since, sounds: goblet.sounds, steady: goblet.steady },
              }),
              ...(strings && {
                strings: strings.reading,
                hearing: { now: grids.get(grid!.id)!.since, sounds: [], strings: strings.loan },
              }),
              ...(avalanche && { avalanche: avalanche.reading }),
              // Its readings and controls stay beside the Heat view too.
              ...(core && { reactor: core.live }),
              ...(engine && {
                petrol: engine.board,
                hearing: {
                  now: grids.get(grid!.id)!.since,
                  sounds: [],
                  engine: engine.noise,
                  room: workshop,
                },
              }),
              ...(drop && {
                drop: drop.reading,
                hearing: { now: grids.get(grid!.id)!.since, sounds: drop.sounds },
              }),
              ...(sand && { sand: sand.reading }),
              ...(cloudChamber && { cloudChamber: cloudChamber.reading }),
              ...(ship && { ship: ship.reading }),
              ...(plastic && { plastic: plastic.reading }),
              ...(solarWind && { solarWind: solarWind.reading }),
              ...(steamLook && {
                steam: steamLook,
                hearing: {
                  now: grids.get(grid!.id)!.since,
                  ...locoSounds(grids.get(grid!.id)!.since, steamLook, steamLook.late),
                },
              }),
              ...(fault && {
                fault: fault.reading,
                hearing: {
                  now: current.state.time,
                  sounds: [],
                  steady: rumbleSounds(fault.reading.shakes),
                },
              }),
              ...(machineRoom && { machineRoom: machineRoom.reading }),
              ...(plan.request.harbour && { harbour: plan.request.harbour.reading }),
              ...(motor && { motor: motor.reading }),
              ...(tokamak && { tokamak: tokamak.moment }),
              ...(stirling && {
                stirling: stirling.reading,
                hearing: { now: grids.get(grid!.id)!.since, sounds: [], steady: stirling.steady },
              }),
              ...(plan.request.rain && {
                rain: {
                  heard: plan.request.rain.turns > 0,
                  close: !!plan.request.rain.close,
                  inside: plan.request.rain.inside,
                  storm: plan.request.rain.storm?.reading,
                },
              }),
              ...(wind && { wind: wind.value, ...(wind.skin && { wingSkin: wind.skin }) }),
              ...gathered,
              ...(electrons && { electrons }),
              ...(flume && { flume }),
              ...(room && { room }),
              ...(steady && { hearing: { now: current.state.time, sounds: [], steady } }),
              ...(beach && { beachDepths: beach }),
              ...heat,
              ...(optics && { opticalHalfAdder: optics }),
              ...(coupler && { directionalCoupler: coupler }),
            };
            viewCapture?.(surface.canvas, submitted, current);
            submittedViews.set(id, submitted);
          },
        );
        needsDraw ||= renderer.late;
      }
    }
    try {
      const buffers: ViewBuffers = {
        parameters: evaluator!.parameters(),
        resident: inputs!.buffer(),
        published: gridOutputs?.gpu,
      };
      for (const [id, surface] of surfaces) {
        if (only !== undefined && id !== only) {
          continue;
        }
        try {
          await followOutput(surface);
          const computeOnly = surface.requestedCovered && surface.displayedCovered && !viewCapture;
          if (
            show &&
            prepared?.viewIds.has(id) &&
            surface.visible &&
            !computeOnly &&
            show === options.readLookPreview?.()
          ) {
            try {
              surface.previewRenderer ??= await createFieldWebGpuView(context!, surface.output);
              await draw(id, surface, surface.previewRenderer, prepared.drawing, prepared.buffers, show);
              continue;
            } catch {
              refusedShow = show;
            }
          }
          const palette = preview && 'palette' in preview && preview.views.includes(id) ? preview : undefined;
          const drawing = palette
            ? {
                ...current,
                workspace: withViewLookChanges(current.workspace, [id], {
                  scale: { quantity: palette.quantity, palette: palette.palette },
                }),
              }
            : current;
          await draw(id, surface, surface.renderer, drawing, buffers, palette);
        } catch (error) {
          errors.push({ surface: id, message: error instanceof Error ? error.message : String(error) });
        }
      }
    } finally {
      prepared?.release();
    }
    return errors;
  }
  function gridOutputBuffer(words: number): GPUBuffer {
    const bytes = words * 4;
    if (!gridOutputs || gridOutputs.options.size < bytes) {
      const retired = gridOutputs;
      gridOutputs = context!.device.createBuffer({ size: bytes, usage: ['storage', 'copy_src', 'copy_dst'] });
      if (retired) {
        // A growth outside a command (a view's lattice change) keeps the grids' published values.
        const encoder = context!.device.gpu.createCommandEncoder();
        encoder.copyBufferToBuffer(retired.gpu, 0, gridOutputs.gpu, 0, retired.options.size);
        context!.device.gpu.queue.submit([encoder.finish()]);
        context!.deferCleanup(() => retired.destroy());
      }
    }
    return gridOutputs.gpu;
  }
  /** The views' span, which emitter tables cover, and where they go: after the grids' published values. */
  function emitterTableSpace(lattices: ReadonlyMap<string, Lattice>, gridWords: number): EmitterTableSpace {
    const spans = [...lattices.values()];
    return {
      extent: {
        left: Math.min(...spans.map((l) => l.i0 * l.h)),
        top: Math.min(...spans.map((l) => l.j0 * l.h)),
        right: Math.max(...spans.map((l) => (l.i0 + l.nx - 1) * l.h)),
        bottom: Math.max(...spans.map((l) => (l.j0 + l.ny - 1) * l.h)),
      },
      firstWord: gridWords,
    };
  }
  /** Words of `gridOutputs` the grids, the planned emitter tables and the recorded paths use. */
  function publishedWords(prepared: PreparedFieldProgram, gridWords: number): number {
    let words = gridWords;
    for (const entry of prepared.descriptors) {
      if (entry.kind === 'complex-emitter' && entry.table) {
        words = Math.max(words, entry.table.wordOffset + 2 * entry.table.count);
      }
      if (entry.kind === 'complex-emitter' && entry.history) {
        words = Math.max(words, entry.history.wordOffset + entry.history.samples.length);
      }
    }
    return words;
  }
  /** Writes each moving emitter's recorded path where the plan put it, in queue order before the field evaluation. */
  function writeEmitterHistory(prepared: PreparedFieldProgram, target: GPUBuffer): void {
    for (const entry of prepared.descriptors) {
      if (entry.kind === 'complex-emitter' && entry.history) {
        context!.device.gpu.queue.writeBuffer(target, entry.history.wordOffset * 4, entry.history.samples);
      }
    }
  }
  async function execute(command: FieldSessionCommand): Promise<CommandResult> {
    const id = ++sequence;
    const started = performance.now();
    const timings: MutableUpdateTimings = { basis: 'update-wall' };
    // Adapters this update created; a failed update disposes them, a committed one hands them to `grids`.
    let createdGrids: GridAdapter[] = [];
    const releasePrepared: (() => void)[] = [];
    const controlCaptures: FieldGpuScalarFrameCapture[] = [],
      controlsErrors: ControlsFailure[] = [];
    let topology: Readonly<{ addedIds: readonly string[]; removedIds: readonly string[] }> = {
      addedIds: [],
      removedIds: [],
    };
    let structuralEdit = false;
    try {
      alive();
      if (command.kind === 'reset-recording') {
        const retiredThroughStreamId = await resetRecordingStream();
        return { kind: 'recording-reset', generation, retiredThroughStreamId };
      }
      setGpuTimingStamp(generation, scene?.state.time ?? 0, id);
      if (activeRecording) {
        await waitForRecordingRoom(activeRecording);
      }
      const planningStarted = performance.now();
      let document: FieldDocument, workspace: MainWorkspace, state: SpatialRuntimeState;
      let index: ReadonlyMap<string, FieldObjectDefinition>;
      let restarting = false;
      let gridRestartIds: readonly string[] = [];
      let spatialChanges: readonly SpatialDefinitionChange[] = [];
      if (command.kind === 'replace') {
        document = command.document;
        workspace = copyMainWorkspace(command.workspace);
        index = validateMainWorkspaceBindings(document, workspace);
        state = createSpatialState(document.root);
      } else {
        if (!scene) {
          throw Error('Load a recipe before editing, stepping or setting its workspace');
        }
        document = scene.document;
        index = scene.index;
        state = scene.state;
        workspace = scene.workspace;
        if (command.kind === 'edit') {
          const edited = applyFieldEdits(document, command.operations);
          document = edited.document;
          gridRestartIds = edited.gridRestartIds;
          topology = { addedIds: edited.addedIds, removedIds: edited.removedIds };
          structuralEdit = command.operations.some(
            (operation) => operation.kind === 'insert-object' || operation.kind === 'remove-object',
          );
          index = indexTree(document);
          spatialChanges = edited.spatialTargets.map((target) => {
            const before = scene!.index.get(target),
              after = index.get(target);
            if (!after) {
              throw Error(`Spatial edit target '${target}' is missing from the admitted document`);
            }
            return { before: before ?? after, after };
          });
        }
        const workspaceIntent =
          command.kind === 'workspace' || command.kind === 'edit' ? command.workspace : undefined;
        if (workspaceIntent) {
          workspace = copyMainWorkspace(workspaceIntent);
          if (workspace.scalarAggregate !== scene.workspace.scalarAggregate) {
            throw Error('Workspace intents cannot replace the designated scalar aggregate');
          }
        }
        if (command.kind === 'edit') {
          if (structuralEdit) {
            assertRemovedOutputsUnused(workspace, topology.removedIds);
            workspace = cleanRemovedWorkspaceReferences(workspace, topology.removedIds);
          }
          validateAdmittedWorkspaceBindings(document, workspace, index);
          const presentation = command.operations.filter(isPresentationEdit);
          if (presentation.length && presentation.length === command.operations.length) {
            if (workspaceIntent || command.policyUpdates?.length) {
              const updated = await execute({
                kind: 'workspace',
                workspace,
                policyUpdates: command.policyUpdates,
                compileAhead: command.compileAhead,
              });
              if (updated.kind === 'compiling') {
                return updated;
              }
            }
            if (document !== scene.document) {
              scene = { ...scene, document, index };
              needsDraw = true;
            }
            return {
              kind: 'commit',
              generation,
              time: scene.state.time,
              poses: drawnPoses(scene.state),
              opticalHalfAdderBasis: opticalHalfAdder.acceptedBasis(),
              directionalCouplerBasis: directionalCoupler.acceptedBasis(),
              opticalTwoBit: twoBitReadout,
              ...(latestTrails?.length ? { trails: latestTrails } : {}),
              ...(isWaiting(scene.document, scene.going) && { waiting: true as const }),
              outputs: [...scene.outputs.values()].map((output) => output.value),
              diagnostics: diagnostics(started, timings),
            };
          }
        }
      }
      if (command.kind === 'edit' && (topology.addedIds.length || topology.removedIds.length)) {
        state = reconcileSpatialTopology(document.root, state, topology);
        const addedChanges = topology.addedIds.map((id) => {
          const node = index.get(id)!;
          return { before: node, after: node };
        });
        assertSpatialTargetMotionGeometry(document.root, state, addedChanges);
      }
      if (command.kind === 'edit' && spatialChanges.length) {
        state = reconcileSpatialEdits(document.root, state, spatialChanges, command.spatialReplay);
        assertSpatialTargetMotionGeometry(document.root, state, spatialChanges);
      }
      if (command.kind === 'edit') {
        // A new place and velocity together are a new start; a place alone is a drag, which moves the running body.
        const restarted = spatialChanges.filter(
          ({ before, after }) =>
            command.spatialReplay ||
            (before.frame !== after.frame && before.initialVelocity !== after.initialVelocity),
        );
        state = turnStarts(document.root, state, [
          ...topology.addedIds,
          ...restarted.map(({ after }) => after.id),
        ]);
      }
      const available = availableOutputs(index);
      const channels = scalarChannels(workspace, available);
      const previousPolicies = new Map(
        scene
          ? scalarChannels(scene.workspace, availableOutputs(scene.index)).map(
              ({ key, policy }) => [key, policy] as const,
            )
          : [],
      );
      const lattices = wantedLattices(workspace),
        requested = requestsFor(workspace, lattices, available),
        signature = requestSignature(requested, channels);
      const updates = policyUpdates(command),
        policyRevisions = policyRevisionMap(
          workspace,
          available,
          updates,
          command.kind === 'replace' ? undefined : scene,
        );
      for (const { key, policy } of channels) {
        const dormant = command.kind === 'replace' ? undefined : scene?.dormantPolicies.get(key);
        validateScalarFrameConfig(
          scalarConfig(policy, 0, 0, false, mergePolicyUpdate(dormant?.update, updates.get(key))),
        );
      }
      if (command.kind === 'workspace' && signature === scene!.requestedSignature) {
        // Same program; a Look or contour mode that changes what a view draws may still need its display compiled.
        const compiling =
          command.compileAhead && drawnShading(scene!.workspace) !== drawnShading(workspace)
            ? compileAhead({
                workspace,
                requested,
                program: scene!.program,
                analyticDisplays: scene!.analyticDisplays,
                rootKind: (root) => evaluator!.output(root).kind,
              })
            : undefined;
        if (compiling) {
          return { kind: 'compiling', ready: compiling };
        }
        addUpdateTiming(timings, 'planningMs', planningStarted);
        const scalarFrames = new Map(scene!.scalarFrames),
          changedPolicies = new Set<string>();
        const analysisStarted = performance.now();
        for (const { key, ref, policy } of channels) {
          const output = scene!.outputs.get(scene!.channelOutputs.get(key)!)!,
            before = previousPolicies.get(key) ?? policy,
            snapping =
              autoSnapped(command.kind === 'workspace' ? command.snap : undefined, key) ||
              autoRefit(before, policy);
          if (!updates.has(key) && sameFinalizeSettings(policy, before) && !snapping) {
            continue;
          }
          scalarFrames.set(
            key,
            await queries!.updateScalarFrame(
              output.statsQuery,
              scalarConfig(policy, scene!.state.time, 0, snapping, updates.get(key)),
              scalarIdentity(
                key,
                ref,
                output.value.descriptor,
                generation,
                scene!.state.time,
                policyRevisions.get(key) ?? 0,
              ),
              scalarFrames.get(key),
            ),
          );
          changedPolicies.add(key);
        }
        addUpdateTiming(timings, 'analysisMs', analysisStarted);
        const dormantPolicies = new Map(
          [...scene!.dormantPolicies].map(
            ([key, policy]) =>
              [key, { ...policy, update: mergePolicyUpdate(policy.update, updates.get(key)) }] as const,
          ),
        );
        scene = { ...scene!, workspace, scalarFrames, dormantPolicies, policyRevisions };
        await reconcileRecording(scene, false);
        const observationCopyStarted = performance.now();
        const copiedControls = await copyControls(scene, controlCaptures, controlsErrors, changedPolicies);
        if (copiedControls) {
          addUpdateTiming(timings, 'observationCopyMs', observationCopyStarted);
        }
        needsDraw = true;
        return {
          kind: 'workspace',
          generation,
          outputs: [...scene.outputs.values()].map((output) => output.value),
          diagnostics: diagnostics(started, timings),
        };
      }
      // One scene step covers the elapsed time. Recording steps in fixed slices of it, so an advance owes zero, one
      // or several of them.
      let owedSteps = command.kind === 'replace' ? 0 : scene!.owedSteps,
        stepsTaken = 0;
      // A lap is a cut: when the advance reaches the Loop length, the scene restarts instead and the overshoot,
      // under one frame of scene time, is dropped.
      restarting =
        command.kind === 'restart' ||
        (command.kind === 'advance' &&
          !!workspace.playback.loop &&
          state.time + command.seconds >= workspace.playback.loop);
      let going =
          command.kind === 'restart' && command.mode !== 'keep'
            ? command.mode === 'start'
            : command.kind !== 'replace' && scene!.going,
        triggered = command.kind === 'replace' ? undefined : scene!.triggered;
      if (command.kind === 'restart' && command.mode === 'wait') {
        triggered = undefined;
      }
      if (command.kind === 'grid-input') {
        going ||= command.start === true || command.pokes.length > 0 || command.event !== undefined;
        if (command.event !== undefined) {
          triggered = { id: command.id, event: command.event };
        }
      }
      const letGo =
        command.kind === 'advance'
          ? [
              ...[...(scene!.state.held ?? [])].filter((id) => !command.input?.held?.includes(id)),
              ...Object.keys(command.input?.launch ?? {}),
            ]
          : [];
      going ||= sceneGrids(document).some(
        ({ node }) =>
          node.grid.waits &&
          // Firing again and again is not one event, so there is nothing to wait for.
          (node.grid.params.fireRepeatedly === 1 || letGo.some((id) => movedByGrid(node, index.get(id)))),
      );
      const secondsOf = (node: GridFieldObject) =>
        command.kind === 'advance' && !restarting && (going || !node.grid.waits) ? command.seconds : 0;
      const trailSeconds = activeViews(workspace).reduce((longest, view) => {
        const layer = layerOf(view.look, 'trails');
        // Edits at the same scene time can still update a hidden trail's source color.
        return layer && (command.kind !== 'advance' || on(layer))
          ? Math.max(longest, layer.seconds ?? trailSettings.seconds.value)
          : longest;
      }, 0);
      const sliceRate = sliceRateOf(document);
      const trailSamples =
        command.kind === 'advance' && !restarting && trailSeconds
          ? trailSliceSamples(document.root, document.root.id, state, sliceRate, trailSeconds)
          : undefined;
      if (restarting) {
        // A fresh update number keeps matching observations to frames; the old time is gone with the old poses.
        const held = command.kind === 'advance' ? new Set(command.input?.held) : state.held;
        state = {
          ...createSpatialState(document.root),
          update: state.update + 1,
          ...(held?.size ? { held } : {}),
        };
        owedSteps = 0;
      } else if (command.kind === 'advance') {
        // While the scene waits, what moves by itself stands too, as if a hand held it.
        const waits = isWaiting(document, going),
          owed = owedSteps + command.seconds * fixedStepsPerSecond;
        stepsTaken = takeFixedSteps(owed);
        owedSteps = owed - stepsTaken;
        state = advanceSpatialState(
          document.root,
          state,
          command.seconds,
          sliceRate,
          command.cursor,
          document.root.id,
          waits
            ? { ...command.input, held: [...(command.input?.held ?? []), ...moversIn(document.root)] }
            : command.input,
          trailSamples?.sample,
        );
      }
      const input = command.kind === 'advance' ? command.input : undefined;
      const followed = followGridBodies(
        document,
        state,
        command.kind === 'replace' ? new Map() : grids,
        command.kind === 'advance' && !restarting ? command.seconds : 0,
        (id) =>
          (input ? input.held?.includes(id) : state.held?.has(id))
            ? 'held'
            : input?.launch?.[id] ||
                (command.kind !== 'advance' && scene?.state.poses[id] !== state.poses[id])
              ? 'placed'
              : undefined,
      );
      state = magnetMotion.advance(
        document,
        followed.state,
        (at) => spatialWorldFrames(document.root, drawnSpatialState(at)),
        secondsOf,
        new Set(input ? input.held : state.held),
        command.kind === 'edit' && scene?.state.poses !== state.poses,
        restarting || command.kind === 'replace',
        workspace.playback.playing,
      );
      const target: FieldGeneration = {
        session,
        document: generation.document + (command.kind === 'edit' || command.kind === 'replace' ? 1 : 0),
        update: state.update,
      };
      setGpuTimingStamp(target, state.time, id);
      // The shader's emitter positions and the history behind its retarded times read the same drawn poses.
      const frames = spatialWorldFrames(document.root, drawnSpatialState(state));
      const gridsInScene = sceneGrids(document);
      const thermalPlans = gridsInScene.flatMap(({ node, running }) => {
        if (node.grid.solver !== 'heat') {
          return [];
        }
        const adapter = command.kind === 'replace' ? undefined : grids.get(node.id);
        const kept = adapter?.fits(node) ? adapter : undefined;
        const plan = thermalPlan(
          node,
          frames.get(node.id)!,
          kept,
          kept ? appliedHeat.get(node.id) : undefined,
          command.kind === 'advance' && !restarting && running ? command.seconds : 0,
          running,
          restarting ||
            gridRestartIds.includes(node.id) ||
            (command.kind === 'grid-input' && command.id === node.id && command.restart),
        );
        return plan ? [plan] : [];
      });
      const gridLayout = gridOutputLayout(document);
      // Nothing was emitted before a restart or a replacement; an edit carries the past of every emitter it moved. The
      // session keeps the result only if the update commits.
      const emitterNow = emitterPositions(index, frames);
      let emitterHistory: EmitterHistory =
        command.kind === 'replace' || restarting ? new Map() : scene!.emitterHistory;
      if (command.kind === 'edit') {
        const earlier = emitterPositions(
            scene!.index,
            spatialWorldFrames(scene!.document.root, drawnSpatialState(scene!.state)),
          ),
          moved = new Map<string, { dx: number; dy: number }>();
        for (const [id, at] of emitterNow) {
          const was = earlier.get(id);
          if (was && (was.x !== at.x || was.y !== at.y)) {
            moved.set(id, { dx: at.x - was.x, dy: at.y - was.y });
          }
        }
        emitterHistory = shiftEmitterHistory(emitterHistory, moved);
      }
      const frozenMedium = new Set(
        gridsInScene
          .filter(
            ({ node }) =>
              node.grid.solver === 'heat' &&
              !thermalPlans.some((plan) => plan.node.id === node.id && plan.apply),
          )
          .map(({ node }) => node.id),
      );
      // The program for the merges of `merged` (a state): the shader and its parameter words, not yet written anywhere.
      const planProgram = (merged: SpatialRuntimeState) => {
        const program = createOrderedFieldProgram(
          document,
          index,
          requested,
          removedObjects(merged),
          frozenMedium,
        );
        const layout = describeFieldInputs(program, index),
          liveProgram = prepareFieldProgram(
            program,
            document,
            withMerges(state, merged),
            layout.bindings,
            gridLayout.offsets,
            emitterTableSpace(lattices, gridLayout.words),
            emitterHistory,
          ),
          thermal = planThermalInputs(liveProgram, layout, thermalPlans),
          preparedProgram = thermal.program,
          prepared = prepareFieldWgsl(preparedProgram);
        const analyticDisplays =
          (command.kind === 'advance' || command.kind === 'restart') &&
          canReuseAnalyticDisplays(scene!, preparedProgram, prepared)
            ? scene!.analyticDisplays
            : prepareNativeAnalyticDisplays(document, index, program, preparedProgram);
        return { program, layout, thermal, preparedProgram, prepared, analyticDisplays };
      };
      let programState = state;
      let planned = planProgram(programState);
      // A new program draws only once its pipelines exist. An edit waits for them without committing; a merge that
      // changes the program inside an advance keeps the drawn field (the pre-merge strengths) until then, since time
      // must keep advancing. Everything below the gate is the one committing update.
      const lagging =
        command.kind === 'advance' &&
        !restarting &&
        !sameNames(removedObjects(state), removedObjects(scene!.programState));
      if (lagging && refusedProgram !== undefined) {
        // The driver refused the merge program: report it like any refusal. Playback pauses, so nothing retries.
        const refused = refusedProgram;
        refusedProgram = undefined;
        throw refused;
      }
      const ahead =
        (command.kind === 'edit' || command.kind === 'replace' || command.kind === 'workspace') &&
        command.compileAhead === true;
      if (ahead || lagging) {
        const compiling = compileAhead({
          workspace,
          requested,
          program: planned.program,
          analyticDisplays: planned.analyticDisplays,
          evaluatorCode: planned.prepared.code,
          rootKind: (root) => fieldGpuKindCode(planned.prepared.roots[root].nativeOutput.nativeKind),
          newSolvers: sceneGrids(document)
            .filter(({ node }) => command.kind === 'replace' || !grids.get(node.id)?.fits(node))
            .map(({ node }) => node.grid.solver),
          mediumRoles: gridMediumRolesOf(
            sceneGrids(document).filter(
              ({ node }) => command.kind !== 'replace' && grids.get(node.id)?.fits(node),
            ),
            planned.prepared,
          ),
        });
        if (compiling && lagging) {
          compiling.catch((error) => {
            refusedProgram ??= error ?? Error('Shader compilation failed');
          });
          programState = scene!.programState;
          planned = planProgram(programState);
        } else if (compiling) {
          return { kind: 'compiling', ready: compiling };
        }
      }
      const { program, layout, thermal, preparedProgram, prepared, analyticDisplays } = planned;
      // New grids get an adapter at rest; kept ones resample their running state at `update` when their nodes move
      // (Refine, Expand, a band change, a frame move). The device limits are checked here, before anything is written.
      const nextAppliedHeat = acceptThermalInputs(preparedProgram, layout, thermalPlans);
      const resetOptics = command.kind === 'replace' || restarting;
      const disturbedGrids = command.kind === 'grid-input' ? [command.id] : gridRestartIds;
      const twoBitPlan = opticalTwoBit.plan(
        document,
        resetOptics ? state.time : (scene?.state.time ?? state.time),
        resetOptics,
        disturbedGrids,
        (id) =>
          gridsInScene.some(({ node, running }) => node.id === id && running) &&
          (!grids.get(id)?.halted || resetOptics || disturbedGrids.includes(id)),
      );
      const nextGrids = new Map<string, GridAdapter>(),
        emitters = new Map(
          gridsInScene.map(({ node }) => [
            node.id,
            gridEmitters(document, node, frames, opticalTwoBit.applyDrives(twoBitPlan, node.id)),
          ]),
        );
      for (const { node } of gridsInScene) {
        const kept = command.kind === 'replace' ? undefined : grids.get(node.id);
        if (kept?.fits(node)) {
          checkGridLimits(context!, node, emitters.get(node.id));
          await kept.reserve(node, emitters.get(node.id));
          nextGrids.set(node.id, kept);
        } else {
          const created = await createGridAdapter(
            context!,
            node,
            state.time,
            () => emit({ kind: 'grid-halted', id: node.id }),
            emitters.get(node.id),
          );
          createdGrids.push(created);
          nextGrids.set(node.id, created);
        }
      }
      if (command.kind === 'grid-input' && !nextGrids.has(command.id)) {
        throw Error(`Grid input names no scene grid ('${command.id}')`);
      }
      const mediumRoles = gridMediumRolesOf(gridsInScene, prepared);
      const retainedHeatRoles = new Map<string, GridMedium['roles']>();
      for (const plan of thermalPlans) {
        if (plan.apply || !plan.remap || !plan.keep) {
          continue;
        }
        const libraries = prepared.heatBound.get(plan.node.id);
        retainedHeatRoles.set(
          plan.node.id,
          gridMediumRoles('heat').map((role) =>
            role.key === 'held'
              ? libraries?.held
              : role.key === 'conductivity'
                ? libraries?.conductivity
                : undefined,
          ),
        );
      }
      for (const { node } of gridsInScene) {
        const adapter = nextGrids.get(node.id)!;
        await adapter.prepareMedium(mediumRoles.get(node.id)!);
        const retained = retainedHeatRoles.get(node.id);
        if (retained) {
          await adapter.prepareMedium(retained);
        }
      }
      const { maxBufferSize, maxStorageBufferBindingSize } = context!.capabilities.limits;
      const words = publishedWords(preparedProgram, gridLayout.words);
      if (words * 4 > Math.min(maxBufferSize, maxStorageBufferBindingSize)) {
        throw Error(
          "The grids' published values exceed the device's storage binding; lower a grid's size or extent",
        );
      }
      addUpdateTiming(timings, 'planningMs', planningStarted);
      const thermalByGrid = new Map(thermalPlans.map((plan) => [plan.node.id, plan]));
      const inputFor = (
        node: GridFieldObject,
        running: boolean,
        inputBuffer: GPUBuffer | undefined,
      ): GridMedium => {
        const boundIndex = node.grid.solver === 'wave' && node.grid.inputs.index;
        const lamp = node.grid.inputs.lamp?.object;
        const row = node.grid.inputs.row?.object;
        const showers = node.grid.inputs.showers?.object;
        const retained = retainedHeatRoles.get(node.id);
        const retention = retained && thermalByGrid.get(node.id);
        return {
          roles: mediumRoles.get(node.id)!,
          params: prepared.params,
          places: prepared.places,
          inputs: inputBuffer,
          world: frames.get(node.id)!,
          ...(boundIndex && index.get(boundIndex.object)?.waveMaterial === 'glass'
            ? { waveIndexIncrement: glassIndexIncrement }
            : {}),
          ...(lamp !== undefined &&
            enabledSourceLeaves(document.root, lamp, state).length > 0 && { lamp: frames.get(lamp)! }),
          ...(row !== undefined &&
            enabledSourceLeaves(document.root, row, state).length > 0 && { row: frames.get(row)! }),
          ...(showers !== undefined && {
            showers: enabledSourceLeaves(document.root, showers, state).map(({ id }) => {
              const { x, y, size } = frames.get(id)!,
                shower = index.get(id);
              return { x, y, size, share: shower?.kind === 'field' ? shower.gain : 1, seed: showerSeed(id) };
            }),
          }),
          compiled: running,
          body: followed.bodies.get(node.id),
          ...(onMagnets(node) && {
            magnets: packMagnetTable(magnetPieces(document, node, frames), node.grid.params.permeability),
          }),
          ...(retained && retention?.keep
            ? {
                retainedHeat: {
                  inputs: retention.keep.inputs,
                  footprint: retention.footprint,
                  medium: {
                    roles: retained,
                    params: prepared.params,
                    inputs: inputBuffer,
                    world: composeCompositionFrames(retention.keep.parent, node.frame),
                  },
                },
              }
            : {}),
        };
      };
      const admitBeforeSubmit =
        gridsInScene.some(
          ({ node }) =>
            node.grid.solver === 'heat' ||
            (command.kind === 'grid-input' &&
              command.restart &&
              command.id === node.id &&
              node.grid.solver === 'wave'),
        ) ||
        (scene && sceneGrids(scene.document).some(({ node }) => node.grid.solver === 'heat'));
      const evaluate = admitBeforeSubmit ? undefined : evaluator!.prepareEvaluation(prepared);
      const inputPokes =
        admitBeforeSubmit && command.kind === 'grid-input' && command.pokes.length
          ? nextGrids.get(command.id)!.preparePokes(command.pokes, frames.get(command.id)!, command.restart)
          : undefined;
      const preflight = async () => {
        const gpu = context!.device.gpu;
        const newOutput = words > 0 && (!gridOutputs || gridOutputs.options.size < words * 4);
        const newInput =
          thermal.layout.regions.length > 0 && inputs!.buffer()?.size !== thermal.layout.byteLength;
        // The buffer can be moved only after every consumer has admitted its new binding.
        if (newOutput || newInput) {
          gpu.pushErrorScope('out-of-memory');
        }
        let published: VgpuBuffer | undefined;
        let sources: ReturnType<ReturnType<typeof createFieldWebGpuInputs>['prepareUpload']>;
        let failed: GPUError | null = null;
        try {
          sources = inputs!.prepareUpload(thermal.layout);
          releasePrepared.push(sources.release);
          if (newOutput) {
            published = context!.device.createBuffer({
              size: words * 4,
              usage: ['storage', 'copy_src', 'copy_dst'],
            });
            const candidate = published;
            releasePrepared.push(() => {
              if (gridOutputs !== candidate) {
                candidate.destroy();
              }
            });
          }
        } finally {
          if (newOutput || newInput) {
            failed = await gpu.popErrorScope();
          }
        }
        if (failed) {
          throw Error(`Scene buffers could not be reserved: ${failed.message}`);
        }
        const buffer = (published ?? gridOutputs)?.gpu;
        for (const { node, running } of gridsInScene) {
          const plan = thermalByGrid.get(node.id);
          const medium = inputFor(node, running, sources.buffer);
          await nextGrids
            .get(node.id)!
            .prepareAdvance(
              node,
              emitters.get(node.id)!,
              running ? secondsOf(node) : 0,
              restarting ||
                gridRestartIds.includes(node.id) ||
                (command.kind === 'grid-input' && command.id === node.id && command.restart),
              node.grid.solver !== 'heat' || plan?.apply ? medium : medium.retainedHeat?.medium,
              buffer!,
            );
        }
        const fillEmitterTables = await emitterTables!.prepareFill(preparedProgram.descriptors, buffer!);
        const evaluation = await evaluator!.admitEvaluation(prepared, sources.buffer, buffer);
        releasePrepared.push(evaluation.release);
        return { inputs: sources, published, buffer, evaluation, fillEmitterTables };
      };
      const admitted = admitBeforeSubmit ? await preflight() : undefined;
      let publishedGrids: GPUBuffer | undefined;
      const submitField = async () => {
        for (const { node } of gridsInScene) {
          nextGrids.get(node.id)!.update(node, emitters.get(node.id));
        }
        // Local restarts keep the scene clock. Detach in-flight gauge reads before rewriting the grid.
        for (const id of command.kind === 'grid-input' ? [command.id] : gridRestartIds) {
          const target = nextGrids.get(id)!;
          gaugeReads.forget(id);
          windReads.delete(id);
          heatReads.delete(id);
          // A stir moves water without changing its depth, so the last reading holds until the next; a drop adds some.
          if (
            command.kind !== 'grid-input' ||
            command.restart ||
            command.pokes.some(({ velocity }) => !velocity)
          ) {
            beachDepths.forget(id);
          }
          if (command.kind !== 'grid-input' || command.restart) {
            gatherings.delete(id);
            target.restart(state.time);
          }
          if (inputPokes) {
            inputPokes();
          } else if (command.kind === 'grid-input' && command.pokes.length) {
            target.poke(command.pokes, frames.get(id)!);
          }
          if (command.kind === 'grid-input' && command.event !== undefined) {
            target.trigger?.(command.event);
          }
        }
        if (restarting) {
          nextGrids.forEach((adapter) => adapter.restart(state.time));
          if (triggered) {
            nextGrids.get(triggered.id)?.trigger?.(triggered.event);
          }
        }
        const inputStarted = performance.now();
        if (admitted) {
          admitted.inputs.upload();
          if (admitted.published) {
            const old = gridOutputs;
            gridOutputs = admitted.published;
            if (old) {
              context!.deferCleanup(() => old.destroy());
            }
          }
        } else {
          inputs!.upload(thermal.layout);
        }
        addUpdateTiming(timings, 'inputMs', inputStarted);
        // After the input upload, which a medium pass will read, and before the field evaluation, which reads the
        // published values in queue order. Every command rewrites them: the buffer or a grid's offset may have moved.
        publishedGrids = admitted?.buffer ?? (words > 0 ? gridOutputBuffer(words) : undefined);
        if (command.kind === 'replace' || command.kind === 'grid-input' || restarting) {
          hiddenWaves.clear();
        }
        for (const { node, running } of gridsInScene) {
          let seconds = running ? secondsOf(node) : 0;
          if (
            node.grid.solver === 'light' &&
            node.grid.params.rays === 1 &&
            requested.every(({ ref }) => ref.object === node.id && ref.output === 'density')
          ) {
            const light = gridRays(document, drawnSpatialState(state), node.grid),
              { wave, stepped } = hiddenWave(hiddenWaves.get(node.id), light, node.grid, seconds);
            hiddenWaves.set(node.id, wave);
            seconds = stepped;
          } else {
            hiddenWaves.delete(node.id);
          }
          nextGrids
            .get(node.id)!
            .advance(
              seconds,
              publishedGrids!,
              gridLayout.offsets.get(node.id)!,
              inputFor(node, running, inputs!.buffer()),
            );
        }
        if (publishedGrids) {
          if (admitted) {
            admitted.fillEmitterTables();
          } else {
            emitterTables!.fill(preparedProgram.descriptors, publishedGrids);
          }
          writeEmitterHistory(preparedProgram, publishedGrids);
        }
        const fieldStarted = performance.now();
        if (admitted) {
          admitted.evaluation.submit();
        } else {
          await evaluate!(inputs!.buffer(), publishedGrids);
        }
        addUpdateTiming(timings, 'fieldMs', fieldStarted);
      };
      if (!admitted) {
        await submitField();
      }
      const scalarFrames = new Map<string, FieldGpuScalarFrame>();
      const usedFrames = new Set<string>(),
        usedDormant = new Set<string>();
      const analysisStarted = performance.now();
      const { outputs, nativeRoots } = outputsOf(
        requested,
        program,
        preparedProgram,
        analyticDisplays,
        admitted?.evaluation ?? evaluator!,
        (ref) =>
          gridsInScene.some(
            ({ node }) => node.id === ref.object && gridPhaseUnavailable(node, emitters.get(node.id)!, ref),
          ),
        command.kind === 'replace' ? undefined : scene,
      );
      const channelOutputs = new Map<string, string>();
      const admittedFrames = new Map<string, Awaited<ReturnType<FieldWebGpuQueries['prepareScalarFrame']>>>();
      for (const { key, ref, policy, grid } of channels) {
        const published = outputs.get(publishedKey(grid, ref))!,
          outputDescriptor = published.value.descriptor,
          previousKey = scene?.channelOutputs.get(key),
          oldDescriptor =
            previousKey === undefined ? undefined : scene?.outputs.get(previousKey)?.value.descriptor,
          dormant = command.kind === 'replace' ? undefined : scene?.dormantPolicies.get(key),
          active =
            command.kind !== 'replace' && oldDescriptor?.units === outputDescriptor.units
              ? scene?.scalarFrames.get(key)
              : undefined,
          retained = dormant?.descriptor.units === outputDescriptor.units ? dormant : undefined,
          prior = active ?? retained?.state;
        channelOutputs.set(key, published.key);
        const sceneAt = retained?.sceneAt ?? scene?.state.time ?? 0;
        const reset =
          scalarReset(
            oldDescriptor ?? retained?.descriptor,
            outputDescriptor,
            // A load or reset, and Undo and Redo, re-fit Auto to the restored field so the picture matches the
            // earlier one instead of leaving the remembered range behind (fx-3ol).
            command.kind === 'replace' || (command.kind === 'edit' && command.history === true),
          ) ||
          // A scene time that runs backwards (a replayed motion) is a new run.
          state.time < sceneAt ||
          restarting ||
          (command.kind === 'workspace' && autoSnapped(command.snap, key)) ||
          (command.kind !== 'replace' && autoRefit(previousPolicies.get(key) ?? policy, policy));
        const config = scalarConfig(
          policy,
          state.time,
          reset ? 0 : state.time - sceneAt,
          reset,
          mergePolicyUpdate(retained?.update, updates.get(key)),
        );
        const identity = scalarIdentity(
          key,
          ref,
          outputDescriptor,
          target,
          state.time,
          policyRevisions.get(key) ?? 0,
        );
        if (admitted) {
          // Awaiting the GPU here on every ordinary advance would halve the frame rate, and on every edit of a drag it
          // would hold up the picture. Those that ask for no more room than the frame before them report a failed
          // allocation through the context's uncaptured error, as the other solvers do.
          const { nx, ny } = published.statsQuery.root.lattice,
            before = active && scene!.outputs.get(previousKey!)!.statsQuery.root.lattice,
            repeats = before?.nx === nx && before.ny === ny;
          const frame = await queries!.prepareScalarFrame(
            published.statsQuery,
            config,
            identity,
            prior,
            !((command.kind === 'advance' && !restarting) || (command.kind === 'edit' && repeats)),
          );
          releasePrepared.push(frame.release);
          admittedFrames.set(key, frame);
        } else {
          scalarFrames.set(
            key,
            await queries!.updateScalarFrame(published.statsQuery, config, identity, prior),
          );
        }
        if (active) {
          usedFrames.add(key);
        } else if (retained) {
          usedDormant.add(key);
        }
      }
      if (admitted) {
        await submitField();
        for (const [key, frame] of admittedFrames) {
          scalarFrames.set(key, frame.submit());
        }
      }
      addUpdateTiming(timings, 'analysisMs', analysisStarted);
      const nextScene: Scene = {
        document,
        index,
        workspace,
        state,
        owedSteps,
        going,
        ...(triggered && { triggered }),
        restarts: (command.kind === 'replace' ? 0 : scene!.restarts) + (restarting ? 1 : 0),
        program,
        programState,
        nativeRoots,
        analyticDisplays,
        requestedSignature: signature,
        outputs,
        scalarFrames,
        channelOutputs,
        dormantPolicies: new Map(),
        policyRevisions,
        viewLattices: lattices,
        computeTopology: prepared.topologyKey,
        packedParameterBytes: prepared.params.byteLength,
        packedInputBytes: prepared.inputBufferByteLength,
        ...(frozenMedium.size ? { frozenMedium } : {}),
        ...(preparedProgram.heat
          ? {
              heat: new Map(
                [...preparedProgram.heat].map(([id, basis]) => {
                  const held = basis.held;
                  const conductivity = basis.conductivity;
                  return [
                    id,
                    {
                      ...basis,
                      ...(held && typeof held.source === 'string'
                        ? { held: { ...held, source: nextAppliedHeat.get(id)!.sources.held!.program } }
                        : {}),
                      ...(typeof conductivity === 'string'
                        ? { conductivity: nextAppliedHeat.get(id)!.sources.conductivity!.program }
                        : {}),
                    },
                  ];
                }),
              ),
            }
          : {}),
        // A play advance adds the pose it reached; a restart, lap or replacement starts the paths over. Other commands
        // leave time where it was; seeks (fx-8dj) must neither record nor drop.
        emitterHistory:
          command.kind === 'replace' || restarting
            ? seedEmitterHistory(state.time, emitterNow)
            : command.kind === 'advance'
              ? advanceEmitterHistory(emitterHistory, state.time, emitterNow)
              : new Map([...emitterHistory].filter(([id]) => emitterNow.has(id))),
      };
      alive();
      settleScalarPolicies(scene, nextScene, usedFrames, usedDormant, command.kind === 'replace', updates);
      // A position edit jumps in world space; start a fresh path instead of drawing a line through the edit.
      if (
        command.kind === 'replace' ||
        restarting ||
        state.time < (scene?.state.time ?? 0) ||
        spatialChanges.some(
          ({ before, after }) =>
            before.frame.x !== after.frame.x ||
            before.frame.y !== after.frame.y ||
            before.frame.size !== after.frame.size ||
            before.frame.rotation !== after.frame.rotation,
        )
      ) {
        trailHistory.clear();
      }
      trailHistory.discard(topology.removedIds);
      const trails = trailSeconds
        ? trailHistory.advance(
            trailSamples?.paths ?? [],
            index,
            state.time,
            trailSeconds,
            state.lastSlice && { sliceTime: state.lastSlice.index / state.lastSlice.rate, frames },
          )
        : undefined;
      latestTrails = trails;
      if (!trailSeconds && command.kind === 'advance' && state.time > scene!.state.time) {
        trailHistory.clear();
      }
      scene = nextScene;
      opticalHalfAdder.accept(document, state.time, resetOptics, disturbedGrids, (gridId) =>
        gridsInScene.some(({ node, running }) => running && node.id === gridId),
      );
      directionalCoupler.accept(document, resetOptics, disturbedGrids, (gridId) =>
        gridsInScene.some(({ node, running }) => running && node.id === gridId),
      );
      const opticalReading = opticalTwoBit.publish(
        twoBitPlan,
        state.time,
        !workspace.playback.playing,
        context!,
        publishedGrids,
        gridLayout.offsets,
        frames,
        (id) => !nextGrids.get(id)?.halted,
      );
      twoBitReadout = opticalReading instanceof Promise ? await opticalReading : opticalReading;
      if (!lagging) {
        // A refusal belongs to the lag it came from.
        refusedProgram = undefined;
      }
      for (const [gridId, adapter] of grids) {
        if (nextGrids.get(gridId) !== adapter) {
          adapter.dispose();
        }
      }
      grids.clear();
      nextGrids.forEach((adapter, gridId) => grids.set(gridId, adapter));
      appliedHeat = nextAppliedHeat;
      createdGrids = [];
      announceGrid(workspace, lattices);
      generation = target;
      await reconcileRecording(scene, command.kind === 'replace' || restarting);
      // Only a fixed step adds a point. An advance without one records nothing; any other command records the field it
      // changed, flagged so the main side replaces the latest point with it.
      if (command.kind !== 'advance' || restarting || stepsTaken > 0) {
        await appendRecordingSample(scene, generation, id, stepsTaken > 0);
      }
      if (recordingUnread()) {
        await flushRecording(activeRecording!);
      }
      const observationCopyStarted = performance.now();
      const copiedControls = await copyControls(scene, controlCaptures, controlsErrors);
      if (copiedControls) {
        addUpdateTiming(timings, 'observationCopyMs', observationCopyStarted);
      }
      needsDraw = true;
      return command.kind === 'workspace'
        ? {
            kind: 'workspace',
            generation,
            outputs: [...outputs.values()].map((output) => output.value),
            diagnostics: diagnostics(started, timings),
          }
        : {
            kind: 'commit',
            generation,
            time: state.time,
            poses: drawnPoses(state),
            opticalHalfAdderBasis: opticalHalfAdder.acceptedBasis(),
            directionalCouplerBasis: directionalCoupler.acceptedBasis(),
            opticalTwoBit: twoBitReadout,
            ...(trails?.length ? { trails } : {}),
            ...(isWaiting(document, going) && { waiting: true as const }),
            outputs: [...outputs.values()].map((output) => output.value),
            diagnostics: diagnostics(started, timings),
          };
    } catch (error) {
      createdGrids.forEach((adapter) => adapter.dispose());
      grids.forEach((adapter) => adapter.release());
      throw toError(error, 'execution');
    } finally {
      releasePrepared.forEach((release) => release());
      startControlReads(controlCaptures, controlsErrors);
    }
  }
  async function attach(id: FieldSurfaceId, target: HTMLCanvasElement) {
    alive();
    if (surfaces.has(id)) {
      throw Error(`View '${id}' is already attached`);
    }
    const presentation = target.getContext('webgpu') as GPUCanvasContext | null;
    if (!presentation) {
      throw Error('WebGPU presentation is unavailable');
    }
    const output = wantedOutput();
    announce(output);
    configureOutput(presentation, context!.device.gpu, output);
    attaching.add(presentation);
    let renderer: Awaited<ReturnType<typeof createFieldWebGpuView>>;
    try {
      renderer = await createFieldWebGpuView(context!, output);
    } catch (error) {
      if (attaching.delete(presentation)) {
        presentation.unconfigure();
      }
      throw error;
    }
    if (!attaching.delete(presentation)) {
      // Teardown already unconfigured the canvas.
      renderer.dispose();
      throw Error('Field session disposed during attachment');
    }
    const intent = viewIntents.get(id);
    surfaces.set(id, {
      canvas: target,
      presentation,
      output,
      renderer,
      raster: intent?.raster ?? {
        cssWidth: Math.max(1, target.width),
        cssHeight: Math.max(1, target.height),
        width: Math.max(1, target.width),
        height: Math.max(1, target.height),
      },
      revision: intent?.revision ?? 0,
      visible: intent?.visible ?? true,
      requestedCovered: intent?.requestedCovered ?? false,
      displayedCovered: intent?.displayedCovered ?? false,
    });
  }
  function takeSubmittedViews(): FieldSubmittedView[] {
    const views = [...submittedViews.values()];
    submittedViews.clear();
    return views;
  }
  /** The display frame's draw: nothing unless a command, resize or attach changed the picture since the last one. */
  async function drawFrame(): Promise<FieldFrame | undefined> {
    const preview = options.readLookPreview?.();
    if ((!needsDraw && preview === drawnLookPreview) || !scene) {
      return undefined;
    }
    needsDraw = false;
    drawnLookPreview = preview;
    const started = performance.now(),
      drawErrors = await renderViews(preview);
    return {
      views: takeSubmittedViews(),
      drawErrors,
      drawMs: performance.now() - started,
    };
  }
  function idleControlKeys() {
    for (const key of controlsStale) {
      if (!scene?.scalarFrames.has(key)) {
        controlsStale.delete(key);
      }
    }
    return [...controlsStale].filter((key) => !controlsInFlight.has(key));
  }
  async function refreshControls() {
    const keys = new Set(idleControlKeys()),
      captures: FieldGpuScalarFrameCapture[] = [],
      failures: ControlsFailure[] = [];
    for (const key of keys) {
      controlsStale.delete(key);
    }
    await copyControls(scene!, captures, failures, keys);
    startControlReads(captures, failures);
  }
  /** Copies the sampled plan into staging on the chain and returns the read, which does not hold the chain. */
  async function captureObservation(
    spec: FieldSessionObserveSpec,
    basisDocument: number,
  ): Promise<() => Promise<FieldSessionCapturedObservation>> {
    alive();
    const captureId = ++sequence,
      current = scene;
    if (!current || basisDocument !== generation.document) {
      throw new FieldSessionError('stale-basis', 'Observation document is no longer committed');
    }
    const source = spec.kind === 'samples' ? spec.source : undefined;
    const view = activeView(current.workspace, spec.view);
    const target =
      source === 'drawn'
        ? view &&
          drawnNumericReadings(view, availableOutputs(current.index)).some(
            (ref) => fieldRefKey(ref) === fieldRefKey(spec.output),
          )
          ? viewOutput(current, spec.view, spec.output)
          : undefined
        : viewOutput(current, spec.view, source);
    const output =
      target && fieldRefKey(target.ref) === fieldRefKey(spec.output) ? target.published : undefined;
    const key = scalarChannelKey(spec.view, spec.output);
    const policyRevision = current.policyRevisions.get(key) ?? 0;
    if (
      !output ||
      output.value.descriptor.lattice.id !== spec.latticeId ||
      policyRevision !== spec.policyRevision
    ) {
      throw new FieldSessionError(
        'stale-basis',
        'Observation output, lattice or policy is no longer committed',
      );
    }
    const stamp: FieldSessionObservationStamp = structuredClone({
      captureId,
      generation,
      time: current.state.time,
      output: output.value.descriptor.ref,
      descriptor: output.value.descriptor,
      latticeId: output.value.descriptor.lattice.id,
      policyRevision,
      geometryRevision: spec.geometryRevision,
    });
    setGpuTimingStamp(stamp.generation, stamp.time, captureId);
    const query = queries!;
    if (spec.kind === 'samples') {
      const at = spec.contributionsAt;
      if (at !== undefined && (!Number.isSafeInteger(at) || at < 0 || at >= spec.points.length)) {
        throw new FieldSessionError('capability', 'Contributions point is outside the sampled points');
      }
      const direct = directRead(current, output),
        split =
          at === undefined
            ? undefined
            : current.analyticDisplays.get(current.nativeRoots.get(output.key)!)!.preparation.contributions;
      // A one-point read with a split takes its value from sample 0 of the contributions dispatch.
      const fused = !!split?.objects.length && spec.points.length === 1,
        capture = fused ? undefined : await query.captureSamples(output.query, spec.points, direct);
      let terms;
      try {
        terms = split?.objects.length
          ? await query.captureContributions(output.query, spec.points[at!], {
              ...direct,
              contributions: split.code,
              count: split.objects.length,
            })
          : undefined;
      } catch (error) {
        // Reading releases the staged samples.
        await (capture && query.readSamplesCapture(capture).catch(() => undefined));
        throw error;
      }
      return async () => {
        const readbackStarted = performance.now();
        // Both reads start so a failure in one still releases the other.
        const [read, termSamples] = await Promise.all([
            capture && query.readSamplesCapture(capture),
            terms ? query.readSamplesCapture(terms) : [],
          ]),
          samples = read ?? termSamples.slice(0, 1),
          publishedSamples =
            output.value.phaseless === true && kindOf(spec.output) === 'scalar' && readsPhase(spec.output)
              ? samples.map((sample) => ({
                  ...sample,
                  flags: sample.flags & ~FIELD_GPU_SAMPLE_ABI.nativeValid,
                  nativeValid: false,
                }))
              : samples;
        const contributions = split && pointContributions(split, termSamples);
        return {
          ...stamp,
          kind: 'samples',
          readbackMs: performance.now() - readbackStarted,
          samples: publishedSamples,
          ...(contributions ? { contributions } : {}),
        };
      };
    }
    const cell = [...spec.cell] as [number, number],
      ambiguity = spec.ambiguity;
    let policy;
    if (spec.thresholdPolicy.kind === 'effective') {
      const frame = current.scalarFrames.get(key);
      if (!frame) {
        throw new FieldSessionError('capability', 'Effective cell capture requires a scalar policy frame');
      }
      policy = { frame, ambiguity };
    } else {
      policy = { threshold: spec.thresholdPolicy.threshold, ambiguity };
    }
    // The cell is named in the density's own step; the grid may have doubled it and starts where the view does.
    const { i0, j0, nx, ny, h } = output.query.root.lattice,
      k = Math.round(h / output.value.descriptor.lattice.h),
      column = Math.floor(cell[0] / k) - i0,
      row = Math.floor(cell[1] / k) - j0;
    if (column < 0 || row < 0 || column > nx - 2 || row > ny - 2) {
      return async () => ({
        ...stamp,
        kind: 'cell',
        cell,
        ambiguity,
        readbackMs: 0,
        observation: { available: false, offScreen: true },
        threshold: 'threshold' in policy ? Math.fround(policy.threshold) : 0,
      });
    }
    const capture = await query.captureCell(output.query, [column, row], policy);
    return async () => {
      const readbackStarted = performance.now();
      const result = await query.readCellCapture(capture);
      return {
        ...stamp,
        kind: 'cell',
        cell,
        ambiguity,
        readbackMs: performance.now() - readbackStarted,
        ...result,
      };
    };
  }
  async function readObservation<T>(
    capture: () => Promise<() => Promise<T>>,
    waitForPending = false,
  ): Promise<T> {
    // One full capture map at a time: staging holds the whole plan until its read finishes.
    let pending = observationPending;
    while (pending) {
      if (!waitForPending) {
        throw new FieldSessionError('busy', 'An observation capture is already pending');
      }
      await pending;
      pending = observationPending;
    }
    let release!: () => void;
    observationPending = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      const read = await link(capture);
      return await read();
    } catch (error) {
      const failed = toError(error, 'observation');
      if (failed.code === 'context-lost') {
        contextLost({ code: failed.code, message: failed.message });
      }
      throw failed;
    } finally {
      observationPending = undefined;
      release();
    }
  }
  function observe(spec: FieldSessionObserveSpec, basisDocument: number) {
    return readObservation(() => captureObservation(spec, basisDocument));
  }
  function loopProbeLattice(id: number): Lattice | undefined {
    const current = scene;
    const view = current && activeView(current.workspace, id);
    const surface = surfaces.get(id);
    return current && view && surface?.visible && (!surface.requestedCovered || !surface.displayedCovered)
      ? current.viewLattices.get(viewGridKey(current.workspace, view))
      : undefined;
  }
  let loopPlan:
    | {
        vertices: LoopProbe['vertices'];
        lattice: Lattice;
        vector: boolean;
        budget: number;
        plan: LoopProbePlan;
      }
    | undefined;
  function observeLoop(
    probe: LoopProbe,
    geometryRevision: number,
    basisDocument: number,
  ): Promise<FieldSessionLoopCapture> {
    return readObservation<FieldSessionLoopCapture>(async () => {
      alive();
      const current = scene;
      const view = current && activeView(current.workspace, probe.view);
      const accepted = current?.workspace.probes.loop;
      if (
        !current ||
        !view ||
        !accepted ||
        accepted.view !== probe.view ||
        basisDocument !== generation.document ||
        !sameCompositionValue(accepted.vertices, probe.vertices)
      ) {
        throw new FieldSessionError('stale-basis', 'The Loop probe is no longer accepted');
      }
      const grid = viewGridKey(current.workspace, view);
      const lattice = current.viewLattices.get(grid)!;
      const output = viewOutput(current, view.id)?.published;
      const stamp = {
        generation,
        time: current.state.time,
        view: view.id,
        geometryRevision,
        lattice,
        output: view.subject,
      };
      const subject = typeOf(view.subject);
      if (!output || output.value.phaseless || (subject !== 'scalar' && subject !== 'vector')) {
        return async () => ({
          ...stamp,
          kind: 'unavailable',
          reason: 'Choose a scalar or vector subject with a native reading.',
        });
      }
      const vector = subject === 'vector';
      const budget = clampDisplay(appDisplay, analysisCells()).analysisCells;
      if (
        !loopPlan ||
        budget !== loopPlan.budget ||
        vector !== loopPlan.vector ||
        !sameLattice(loopPlan.lattice, lattice) ||
        !sameCompositionValue(loopPlan.vertices, probe.vertices)
      ) {
        loopPlan = {
          vertices: probe.vertices,
          lattice,
          vector,
          budget,
          plan: prepareLoopProbe(probe.vertices, lattice, vector, { edge: 32768, area: budget }),
        };
      }
      const plan = loopPlan.plan;
      const derivative = (op: LoopDerivative): FieldGpuLoopInput => {
        const root = current.nativeRoots.get(loopRootKey(op));
        const request = current.program.requests.findIndex(({ nativeRoot }) => nativeRoot === root);
        if (root === undefined || request < 0) {
          throw new FieldSessionError('capability', 'The Loop derivative is unavailable on this subject.');
        }
        return { query: queryAt(current.program, request), direct: directRoot(current, root) };
      };
      setGpuTimingStamp(stamp.generation, stamp.time, ++sequence);
      const token = await queries!.captureLoop({
        plan,
        lattice,
        edge: { query: output.query, direct: directRead(current, output) },
        ...(vector && { derivatives: [derivative('curl'), derivative('divergence')] }),
      });
      return async () => {
        const start = performance.now();
        const sums = await queries!.readLoop(token);
        const latest = loopProbeLattice(view.id);
        if (!latest || generation.document !== basisDocument || !sameLattice(lattice, latest)) {
          throw new FieldSessionError('stale-basis', 'The Loop probe lattice changed during capture');
        }
        const boundaryReason = !plan.edge
          ? 'The sampled boundary exceeds the device work budget.'
          : !sums.edge
            ? 'A sampled boundary point is unavailable.'
            : undefined;
        const withStamp = {
          ...stamp,
          milliseconds: performance.now() - start,
          ...(boundaryReason && { boundaryReason }),
        };
        if (!vector) {
          return { ...withStamp, kind: 'scalar', gradient: boundaryReason ? null : 0 };
        }
        const areaReason = !plan.area
          ? 'The enclosed area is outside the analysis footprint or exceeds its budget.'
          : sums.curl === null || sums.divergence === null
            ? 'A sampled enclosed cell is unavailable.'
            : undefined;
        return {
          ...withStamp,
          kind: 'vector',
          circulation: plan.edge ? (sums.edge?.[0] ?? null) : null,
          flux: plan.edge ? (sums.edge?.[1] ?? null) : null,
          curl: plan.area ? sums.curl : null,
          divergence: plan.area ? sums.divergence : null,
          ...(areaReason && { areaReason }),
        };
      };
    });
  }
  function captureWaveRectangle(request: WaveRectangleRequest): Promise<WaveRectangleCapture> {
    return readObservation(async () => {
      alive();
      const current = scene;
      if (
        request.signal.aborted ||
        !current ||
        request.basis.session !== generation.session ||
        request.basis.document !== generation.document
      ) {
        throw new FieldSessionError('stale-basis', 'The recording no longer matches the accepted scene.');
      }
      const source = gridOutputs?.gpu;
      const { node: grid, running: enabled } =
        sceneGrids(current.document).find(({ node }) => node.id === request.grid) ?? {};
      const adapter = grids.get(request.grid);
      if (!source || !grid || !enabled || grid.grid.solver !== 'wave' || !adapter || adapter.halted) {
        throw new FieldSessionError('capability', 'Record plate needs a running Wave grid.');
      }
      const frames = spatialWorldFrames(current.document.root, drawnSpatialState(current.state));
      const pose = frames.get(grid.id)!;
      const receiver = frames.get(request.receiver);
      const axes = gridCellAxes(grid, pose);
      if (!receiver || !sameCompositionValue(axes, request.axes)) {
        throw new FieldSessionError('stale-basis', 'The recording area moved. Select it again.');
      }

      const { nx, ny } = gridLattice(grid.grid, grid.frame);
      const { column, row, width, height } = request.rectangle;
      if (
        ![column, row, width, height].every(Number.isSafeInteger) ||
        column < 0 ||
        row < 0 ||
        width < 1 ||
        height < 1 ||
        width > nx - column ||
        height > ny - row ||
        width * height < 2
      ) {
        throw new FieldSessionError('capability', 'Select at least two Wave samples inside the grid.');
      }
      const { origin, column: across, row: down } = axes;
      const half = (Math.max(width, height) - 1) / 2;
      const aperture = {
        x: origin.x + (column + half) * across.x + (row + half) * down.x,
        y: origin.y + (column + half) * across.y + (row + half) * down.y,
        size: 2 * half * Math.hypot(across.x, across.y),
        rotation: pose.rotation,
      };
      const frame = composeCompositionFrames(inverseCompositionFrame(receiver), aperture);
      const base = gridOutputLayout(current.document).offsets.get(grid.id)!;
      const plane = gridOutputPlane(grid.grid, nx * ny, request.output);
      const rowBytes = width * 4;
      const byteLength = height * rowBytes;
      const startWord = base + plane.word + row * nx + column;
      const gpuContext = context!;
      const gpu = gpuContext.device.gpu;
      if (
        byteLength > gpu.limits.maxBufferSize ||
        4 * (startWord + (height - 1) * nx) + rowBytes > source.size
      ) {
        throw new FieldSessionError('capability', 'The recording is too large. Select a smaller area.');
      }
      const stamp = { generation: Object.freeze({ ...generation }), time: current.state.time };
      setGpuTimingStamp(stamp.generation, stamp.time, ++sequence);
      const staging = gpu.createBuffer({ size: byteLength, usage: 0x08 | 0x01 });
      try {
        await gpuContext.run(async () => {
          const encoder = gpu.createCommandEncoder();
          for (let index = 0; index < height; index++) {
            encoder.copyBufferToBuffer(
              source,
              4 * (startWord + index * nx),
              staging,
              index * rowBytes,
              rowBytes,
            );
          }
          gpuContext.submit(encoder);
        });
      } catch (error) {
        staging.destroy();
        throw error;
      }
      return async () => {
        try {
          await staging.mapAsync(0x01);
          gpuContext.assertAlive();
          const mapped = new DataView(staging.getMappedRange());
          const values = Array.from({ length: width * height }, (_, index) =>
            mapped.getFloat32(index * 4, true),
          );
          return Object.freeze({
            ...stamp,
            width,
            height,
            frame: Object.freeze(frame),
            values: Object.freeze(values),
          });
        } finally {
          if (staging.mapState === 'mapped') {
            staging.unmap();
          }
          staging.destroy();
        }
      };
    }, true);
  }
  function lensFocusOf(current: Scene, view: number) {
    const { document, workspace, index, state } = current;
    const pane = activeView(workspace, view);
    const grid = pane && index.get(pane.subject.object);
    if (
      pane?.look.frame?.objects !== 'skins' ||
      grid?.kind !== 'grid' ||
      grid.grid.solver !== 'wave' ||
      !document.callouts?.some(({ anchor }) => anchor.kind === 'lens-focus' && anchor.grid === grid.id) ||
      !sceneGrids(document).some(({ node, running }) => node.id === grid.id && running)
    ) {
      return undefined;
    }
    const medium = grid.grid.inputs.index?.object;
    const lens = medium && index.get(medium);
    if (!lens || lens.kind !== 'group' || enabledSourceLeaves(document.root, lens.id, state).length !== 2) {
      return undefined;
    }
    const frames = spatialWorldFrames(document.root, drawnSpatialState(state));
    const emitters = gridEmitters(document, grid, frames).filter(({ producer }) =>
      producer.amplitude.some((component) => component !== 0),
    );
    if (emitters.some(({ producer }) => producer.waveform.kind !== 'steady')) {
      return undefined;
    }
    const region = lensFocusRegion(grid, lens, frames, emitters);
    return region && { grid, region, basis: { grid: grid.id, medium: lens.id, region: region.key } };
  }
  function observeLensFocus(view: number, basisDocument: number): Promise<FieldLensFocusObservation | null> {
    return readObservation(async () => {
      alive();
      const current = scene;
      if (!current || basisDocument !== generation.document) {
        throw new FieldSessionError('stale-basis', 'Focus document is no longer committed');
      }
      const focus = lensFocusOf(current, view);
      if (!focus || !gridOutputs) {
        return async () => null;
      }
      const { grid, region, basis } = focus;
      const base = gridOutputLayout(current.document).offsets.get(grid.id)!;
      const [nx, ny] = region.nodes;
      const plane = gridOutputPlane(grid.grid, nx * ny, 'density');
      const stamp = {
        view,
        ...basis,
        generation,
        time: current.state.time,
        captureId: ++sequence,
      };
      setGpuTimingStamp(stamp.generation, stamp.time, stamp.captureId);
      const query = queries!;
      const capture = await query.captureGridPeak({
        buffer: gridOutputs.gpu,
        wordOffset: base + plane.word,
        nodes: region.nodes,
        box: region.box,
        u: region.u,
        v: region.v,
        separationCells: region.separationCells,
      });
      return async () => {
        const peak = await query.readGridPeak(capture);
        if (
          !peak ||
          peak.count < 2 ||
          peak.maximum < 1e-8 ||
          peak.maximum - peak.minimum <= peak.maximum * 0.1 ||
          (peak.separatedMaximum !== null && peak.separatedMaximum >= peak.maximum * 0.97) ||
          generation.document !== stamp.generation.document
        ) {
          return null;
        }
        return {
          ...stamp,
          point: region.worldAt(peak.index % nx, Math.floor(peak.index / nx)),
          value: peak.maximum,
        };
      };
    });
  }
  function editCommand(
    operations: readonly FieldEditOperation[],
    workspace?: MainWorkspace,
    spatialReplay?: 'restart-affected',
    policyUpdates?: readonly FieldScalarPolicyUpdate[],
    history?: true,
  ) {
    return {
      kind: 'edit' as const,
      operations,
      ...(workspace ? { workspace } : {}),
      ...(spatialReplay ? { spatialReplay } : {}),
      ...(policyUpdates?.length ? { policyUpdates } : {}),
      ...(history ? { history } : {}),
    };
  }
  function submit<T extends CommandResult>(value: FieldSessionCommand): Promise<T> {
    return link(() => execute(value)) as Promise<T>;
  }
  function checkedRaster(raster: ViewRaster): ViewRaster {
    if (
      ![raster.cssWidth, raster.cssHeight].every((value) => Number.isFinite(value) && value > 0) ||
      ![raster.width, raster.height].every((value) => Number.isSafeInteger(value) && value > 0)
    ) {
      throw new FieldSessionError(
        'view',
        'View raster requires positive CSS and integer physical dimensions',
      );
    }
    return Object.freeze({ ...raster });
  }
  function viewIntent(id: FieldSurfaceId) {
    let intent = viewIntents.get(id);
    if (!intent) {
      intent = { revision: 0 };
      viewIntents.set(id, intent);
    }
    return intent;
  }
  /** Everything a closed instance holds: the owner of each resource releases it here. */
  function teardown() {
    stopWatchingDisplay();
    for (const surface of surfaces.values()) {
      surface.renderer.dispose();
      surface.previewRenderer?.dispose();
      surface.presentation.unconfigure();
    }
    surfaces.clear();
    for (const presentation of attaching) {
      presentation.unconfigure();
    }
    attaching.clear();
    controlsInFlight.clear();
    controlsStale.clear();
    activeRecording = undefined;
    recordingCleanupPending = undefined;
    grids.forEach((adapter) => adapter.dispose());
    grids.clear();
    hiddenWaves.clear();
    appliedHeat.clear();
    scene = undefined;
    gridOutputs?.destroy();
    gridOutputs = undefined;
    inputs?.dispose();
    queries?.dispose();
    evaluator?.dispose();
    showEvaluator?.dispose();
    emitterTables?.dispose();
    forceSum?.dispose();
    context?.dispose();
  }
  function shutdown(error: Error) {
    if (disposed) {
      return;
    }
    disposed = true;
    shutdownError = error;
    readyReject(error);
    for (const reject of running) {
      reject(error);
    }
    teardown();
  }
  async function initialize() {
    try {
      context = await createWebGpuContext();
      if (disposed) {
        // Teardown ran before the device existed; past this point it disposes the context itself.
        context.dispose();
        throw shutdownError;
      }
      context.profiling.onSample((sample) => {
        const sampleSession = sample.stamp?.generation.session;
        if (!disposed && (sampleSession === undefined || sampleSession === session)) {
          emit({ kind: 'gpu-timing', sample });
        }
      });
      context.profiling.setEnabled(profilingEnabled);
      evaluator = createFieldWebGpu(context);
      inputs = createFieldWebGpuInputs(context);
      queries = await createFieldWebGpuQueries(context);
      emitterTables = createEmitterTableFill(context);
      await attach(0, canvas);
      context.onUncapturedError((error) => contextLost(failure(error, 'context-lost')));
      void context.device.gpu.lost.then((info) => {
        if (!disposed) {
          if (activeRecording) {
            reportRecordingFailure(activeRecording, Error(`GPU device lost: ${info.message}`));
          }
          contextLost(
            {
              code: 'context-lost',
              message: `GPU device lost: ${info.message}; reset the recipe explicitly. Exact evolved-state recovery is unavailable.`,
            },
            'device-lost',
          );
        }
      });
      const limit = Math.min(
        context.capabilities.limits.maxBufferSize,
        context.capabilities.limits.maxStorageBufferBindingSize,
      );
      readyResolve({
        backend: 'webgpu',
        gpuTimingSupported: context.profiling.status !== 'unsupported',
        gpuTimingWithheld: context.capabilities.timestampsWithheld,
        maxAnalysisSamples: 1024,
        maxAnalysisCells: analysisCells(),
        maxOutputBytes: limit,
        maxInputBytes: limit,
      });
    } catch (error) {
      const initFailure =
        error instanceof WebGpuUnavailableError
          ? { code: 'webgpu-unavailable' as const, message: error.message }
          : failure(error, 'capability');
      fail(initFailure);
      throw new FieldSessionError(initFailure.code, initFailure.message);
    }
  }
  // A screen move changes what the display reports; a paused scene draws once to follow it.
  const stopWatchingDisplay = watchDisplay(() => {
    needsDraw = true;
  });
  // Initialisation is the first link, so every other operation waits for it.
  void link(initialize).catch(() => undefined);

  return {
    ready,
    replace: (document, workspace) => submit({ kind: 'replace', document, workspace }),
    replaceAhead: (document, workspace) =>
      submit({ kind: 'replace', document, workspace, compileAhead: true }),
    edit: (...args) => submit(editCommand(...args)),
    editAhead: (...args) => submit({ ...editCommand(...args), compileAhead: true }),
    setWorkspace: (workspace, policyUpdates, snap) =>
      submit({
        kind: 'workspace',
        workspace,
        ...(policyUpdates?.length ? { policyUpdates } : {}),
        ...(snap ? { snap } : {}),
      }),
    setWorkspaceAhead: (workspace, policyUpdates, snap) =>
      submit({
        kind: 'workspace',
        workspace,
        ...(policyUpdates?.length ? { policyUpdates } : {}),
        ...(snap ? { snap } : {}),
        compileAhead: true,
      }),
    advance: (seconds, cursor, input) =>
      submit({ kind: 'advance', seconds, ...(cursor ? { cursor } : {}), ...(input ? { input } : {}) }),
    gridInput: (id, input) =>
      submit({
        kind: 'grid-input',
        id,
        restart: input.restart === true,
        pokes: input.pokes ?? [],
        ...(input.event !== undefined && { event: input.event }),
        ...(input.start && { start: true }),
      }),
    restartTime: (mode = 'wait') => submit({ kind: 'restart', mode }),
    resetRecording: () => submit({ kind: 'reset-recording' }),
    draw: () => link(drawFrame),
    captureNextDraw: (overlay, capture) => {
      const visiblePanes = () =>
        [...surfaces].filter(
          ([id, pane]) =>
            pane.visible &&
            (capture?.surface === undefined || capture.surface === id) &&
            (capture?.panes === undefined || capture.panes.has(id)),
        );
      const expected = capture?.accept
        ? new Map(visiblePanes().map(([id, pane]) => [id, { pane, revision: pane.revision }]))
        : undefined;
      return link(async () => {
        const surface = capture?.surface,
          place = surface === undefined ? overlay.getBoundingClientRect() : undefined,
          context = overlay.getContext('2d');
        if (!scene || !context || (place && (place.width === 0 || place.height === 0))) {
          return false;
        }
        if (place) {
          overlay.width = Math.round(place.width * devicePixelRatio);
          overlay.height = Math.round(place.height * devicePixelRatio);
        }
        let copied = 0;
        viewCapture = (view, submitted, current) => {
          const clip = capture?.panes?.get(submitted.surface);
          if ((capture?.panes && !clip) || (expected && !expected.has(submitted.surface))) {
            return;
          }
          const basis: FieldCaptureView = {
            submitted,
            document: current.document,
            workspace: current.workspace,
            poses: drawnPoses(current.state),
            time: current.state.time,
            trails: latestTrails,
            outputs: [...current.outputs.values()].map(({ value }) => value),
          };
          if (capture?.accept?.(basis) === false) {
            return;
          }
          let x = 0,
            y = 0,
            width = view.width,
            height = view.height;
          if (place) {
            const box = view.getBoundingClientRect();
            const scaleX = overlay.width / place.width,
              scaleY = overlay.height / place.height;
            x = (box.left - place.left) * scaleX;
            y = (box.top - place.top) * scaleY;
            width = box.width * scaleX;
            height = box.height * scaleY;
          } else {
            overlay.width = width;
            overlay.height = height;
          }
          const { cssWidth, cssHeight } = submitted.raster;
          context.save();
          try {
            if (clip) {
              const scale = width / cssWidth;
              const left = clip.minX ?? 0,
                right = clip.maxX ?? cssWidth;
              context.beginPath();
              context.rect(x + left * scale, y, (right - left) * scale, height);
              context.clip();
            }
            context.drawImage(view, x, y, width, height);
            if (capture?.compose) {
              context.translate(x, y);
              context.scale(width / cssWidth, height / cssHeight);
              context.beginPath();
              context.rect(0, 0, cssWidth, cssHeight);
              context.clip();
              capture.compose(context, basis);
            }
          } finally {
            context.restore();
          }
          copied++;
        };
        try {
          // Requests with a pane basis require every requested pane. The normal draw reports failures separately.
          const only = capture?.panes?.size === 1 ? capture.panes.keys().next().value : undefined;
          await renderViews(undefined, surface ?? only);
        } finally {
          viewCapture = undefined;
        }
        // Capture does not publish normal view metadata. Redraw if it interrupted a transient preview.
        submittedViews.clear();
        needsDraw ||= drawnLookPreview !== undefined;
        drawnLookPreview = undefined;
        if (capture?.panes && copied !== capture.panes.size) {
          return false;
        }
        if (!expected) {
          return copied > 0;
        }
        const visibleNow = visiblePanes();
        return (
          copied > 0 &&
          copied === expected.size &&
          visibleNow.length === expected.size &&
          visibleNow.every(([id, pane]) => {
            const frozen = expected.get(id);
            return frozen?.pane === pane && frozen.revision === pane.revision;
          })
        );
      });
    },
    observe,
    captureWaveRectangle,
    observeLoop,
    loopProbeLattice,
    observeLensFocus,
    attachView: (surface, target) =>
      link(async () => {
        try {
          await attach(surface, target);
        } catch (error) {
          throw toError(error, 'view');
        }
        needsDraw = true;
      }),
    detachView: (surface) =>
      link(async () => {
        const attached = surfaces.get(surface);
        if (attached) {
          attached.renderer.dispose();
          attached.previewRenderer?.dispose();
          attached.presentation.unconfigure();
          surfaces.delete(surface);
        }
        viewIntents.delete(surface);
        needsDraw = true;
      }),
    resizeView(surface, raster) {
      const checked = checkedRaster(raster);
      if (disposed) {
        return;
      }
      const intent = viewIntent(surface),
        attached = surfaces.get(surface);
      intent.raster = checked;
      intent.revision++;
      if (attached) {
        attached.raster = checked;
        attached.revision = intent.revision;
      }
      needsDraw = true;
    },
    viewRevision(surface) {
      return disposed ? 0 : viewIntent(surface).revision;
    },
    setViewVisible(surface, visible) {
      if (disposed) {
        return;
      }
      viewIntent(surface).visible = visible;
      const attached = surfaces.get(surface);
      if (attached && attached.visible !== visible) {
        attached.visible = visible;
        const intent = viewIntent(surface);
        intent.revision++;
        attached.revision = intent.revision;
        if (visible) {
          // Draws at once, paused or not, at the camera and field reached meanwhile.
          needsDraw = true;
        }
      }
    },
    setViewCoverage(surface, requestedCovered, displayedCovered) {
      if (disposed) {
        return;
      }
      const intent = viewIntent(surface),
        changed = (intent.requestedCovered ?? false) !== requestedCovered,
        displayChanged = (intent.displayedCovered ?? false) !== displayedCovered;
      intent.requestedCovered = requestedCovered;
      intent.displayedCovered = displayedCovered;
      const attached = surfaces.get(surface);
      if (changed) {
        intent.revision++;
        if (attached) {
          attached.revision = intent.revision;
        }
      }
      needsDraw ||= changed || displayChanged;
      if (attached) {
        attached.requestedCovered = requestedCovered;
        attached.displayedCovered = displayedCovered;
      }
    },
    setProfiling(enabled) {
      profilingEnabled = enabled;
      context?.profiling.setEnabled(enabled);
    },
    setDisplay(next) {
      appDisplay = next;
      if (context) {
        announce(wantedOutput());
      }
      needsDraw = true;
    },
    freshFood() {
      for (const read of heatReads.values()) {
        read.gauge = undefined;
        read.time = -Infinity;
      }
      needsDraw = true;
    },
    dispose: () => shutdown(new FieldSessionError('disposed', 'Field session is disposed')),
  };
}
