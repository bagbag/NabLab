import type { FieldDocument } from '../model/field-document';
import type { FieldEditOperation } from '../model/field-edits';
import type { FieldGeneration } from '../model/field-generation';
import type { FieldOutputDescriptor, FieldRef, ScalarSelection } from '../model/field-output';
import type { MainWorkspace, ScalarOutputPolicy } from '../model/field-workspace';
import type { ViewCamera, ViewRaster } from '../model/view-transform';
import type { FieldGpuSample } from './field-gpu-layout';
import type {
  FieldGpuCellObservation,
  FieldGpuPoint,
  FieldGpuScalarFrameIdentity,
  FieldGpuScalarFrameObservation,
} from './field-webgpu-queries';
import type { SpatialRuntimeState, WorldCursor } from './spatial-state';
import type { WebGpuProfilerSample } from './webgpu-profiler';

/** Exact code-version capability used only to replay an accepted history entry. */
export type FieldCustomCodeGrant = Readonly<{ id: string; code: string }>;

export type FieldSurfaceId = 'primary' | 'comparison';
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
  maxAnalysisSamples: number;
  maxOutputBytes: number;
  maxInputBytes: number;
}>;
export type FieldSessionWorkerTimings = Readonly<{
  /** These are worker elapsed intervals, not GPU execution durations. */
  basis: 'worker-wall';
  mode: 'strict' | 'native';
  planningMs?: number;
  customMs?: number;
  inputMs?: number;
  fieldMs?: number;
  analysisMs?: number;
  flowMs?: number;
  drawMs?: number;
  observationCopyMs?: number;
}>;
export type FieldSessionDiagnostics = Readonly<{
  /** Worker wall time includes custom waits and readback; GPU execution is reported only when measured. */
  updateMs: number;
  drawMs?: number;
  gpuMs?: number;
  timings?: FieldSessionWorkerTimings;
  parameterUploadBytes: number;
  inputUploadBytes: number;
  readbackBytes: number;
  liveBuffers: number;
}>;
export type FieldSessionOutput = Readonly<{
  descriptor: FieldOutputDescriptor;
  appearanceAvailability?: Readonly<{
    /** null means supported; otherwise this is the view's unavailable reason. */
    sourceColors: string | null;
    wavePhase: string | null;
  }>;
}>;
export type FieldSessionCommit = Readonly<{
  kind: 'commit';
  generation: FieldGeneration;
  time: number;
  poses: SpatialRuntimeState['poses'];
  outputs: readonly FieldSessionOutput[];
  diagnostics: FieldSessionDiagnostics;
  drawErrors: readonly Readonly<{ surface: FieldSurfaceId; message: string }>[];
  submittedViews?: readonly FieldSubmittedView[];
}>;
export type FieldSessionFrameSubmitted = Readonly<
  Omit<FieldSessionCommit, 'kind' | 'outputs'> & {
    kind: 'frame-submitted';
    outputs: readonly Pick<FieldSessionOutput, 'descriptor' | 'appearanceAvailability'>[];
  }
>;
export type FieldSessionPublication = FieldSessionCommit | FieldSessionFrameSubmitted;
/** Explicit numeric intent remains distinct from freezing the GPU's effective Auto channel. */
export type FieldScalarPolicyUpdate = Readonly<{
  output: FieldRef<ScalarSelection>;
  revision: number;
  threshold?: number;
  bounds?: ScalarOutputPolicy['bounds'];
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
  ambiguity: 'center' | 'high' | 'low';
  observation: FieldGpuCellObservation;
}>;
export type FieldSessionObserveSpec = Readonly<{
  output: FieldRef;
  latticeId: number;
  policyRevision: number;
  geometryRevision: number;
}> &
  (
    | Readonly<{
        kind: 'samples';
        coordinates: 'world' | 'lattice';
        points: readonly FieldGpuPoint[];
      }>
    | Readonly<{
        kind: 'cell';
        cell: readonly [number, number];
        ambiguity: 'center' | 'high' | 'low';
        thresholdPolicy: Readonly<{ kind: 'effective' }> | Readonly<{ kind: 'explicit'; threshold: number }>;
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
  | (FieldSessionObservationStamp & Readonly<{ kind: 'samples'; samples: readonly FieldGpuSample[] }>)
  | (FieldSessionObservationStamp &
      Readonly<{
        kind: 'cell';
        cell: readonly [number, number];
        ambiguity: 'center' | 'high' | 'low';
        threshold: number;
        observation: FieldGpuCellObservation;
      }>);
export type FieldSessionWorkspaceResult = Readonly<{
  kind: 'workspace';
  generation: FieldGeneration;
  outputs: readonly FieldSessionOutput[];
  diagnostics: FieldSessionDiagnostics;
  drawErrors: FieldSessionCommit['drawErrors'];
  submittedViews?: readonly FieldSubmittedView[];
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
  generation: FieldGeneration;
  output: FieldRef;
}>;

export type FieldSessionCommand =
  | Readonly<{
      kind: 'replace';
      document: FieldDocument;
      workspace: MainWorkspace;
      activateCustomCode: boolean;
      customCodeGrants?: readonly FieldCustomCodeGrant[];
    }>
  | Readonly<{
      kind: 'edit';
      operations: readonly FieldEditOperation[];
      activateCustomCode: boolean;
      customCodeGrants?: readonly FieldCustomCodeGrant[];
      workspace?: MainWorkspace;
      spatialReplay?: 'restart-affected';
      policyUpdates?: readonly FieldScalarPolicyUpdate[];
      /** Undo or Redo: the Auto policy snaps to the restored field so the picture matches the earlier one. */
      history?: true;
    }>
  | Readonly<{ kind: 'advance'; ticks: number; cursor?: WorldCursor }>
  | Readonly<{
      kind: 'workspace';
      workspace: MainWorkspace;
      policyUpdates?: readonly FieldScalarPolicyUpdate[];
    }>
  | Readonly<{
      kind: 'gather';
      output: FieldRef;
      latticeId: number;
      points: readonly (readonly [number, number])[];
      coordinates?: 'world' | 'lattice';
    }>
  | Readonly<{
      kind: 'inspect-cell';
      output: FieldRef;
      latticeId: number;
      cell: readonly [number, number];
      threshold: number;
      ambiguity: 'center' | 'high' | 'low';
    }>
  | Readonly<{ kind: 'reset-recording' }>;

export type FieldSessionRequest =
  | Readonly<{ kind: 'init'; session: number; canvas: OffscreenCanvas }>
  | Readonly<{ kind: 'request-profiling'; session: number; enabled: boolean }>
  | Readonly<{
      kind: 'attach-view';
      session: number;
      id: number;
      surface: FieldSurfaceId;
      canvas: OffscreenCanvas;
    }>
  | Readonly<{ kind: 'detach-view'; session: number; id: number; surface: FieldSurfaceId }>
  | Readonly<{ kind: 'set-view-visible'; session: number; surface: FieldSurfaceId; visible: boolean }>
  | Readonly<{
      kind: 'resize-view';
      session: number;
      surface: FieldSurfaceId;
      revision: number;
      raster: ViewRaster;
    }>
  | Readonly<{
      kind: 'command';
      session: number;
      id: number;
      basis: FieldGeneration;
      command: FieldSessionCommand;
    }>
  | Readonly<{
      kind: 'observe';
      session: number;
      id: number;
      basisDocument: number;
      spec: FieldSessionObserveSpec;
    }>
  | Readonly<{ kind: 'custom-port'; session: number; connection: number; port: MessagePort }>
  | Readonly<{ kind: 'custom-failure'; session: number; connection: number; message: string }>
  | Readonly<{ kind: 'dispose'; session: number }>;

export type FieldSessionReply =
  | Readonly<{ kind: 'view-submitted'; session: number; view: FieldSubmittedView }>
  | Readonly<{ kind: 'ready'; session: number; capabilities: FieldSessionCapabilities }>
  | Readonly<{ kind: 'gpu-timing'; session: number; sample: WebGpuProfilerSample }>
  | Readonly<{ kind: 'init-error'; session: number; failure: FieldSessionFailure }>
  | Readonly<{
      kind: 'scalar-controls';
      session: number;
      observation: FieldGpuScalarFrameObservation;
      readbackMs?: number;
    }>
  | Readonly<{
      kind: 'scalar-controls-error';
      session: number;
      identity: FieldGpuScalarFrameIdentity;
      revision: number;
      failure: FieldSessionFailure;
    }>
  | Readonly<{
      kind: 'observation-result';
      session: number;
      id: number;
      observation: FieldSessionCapturedObservation;
    }>
  | (FieldSessionRecordingBatchEvent & Readonly<{ session: number }>)
  | (FieldSessionRecordingErrorEvent & Readonly<{ session: number }>)
  | Readonly<{
      kind: 'observation-error';
      session: number;
      id: number;
      failure: FieldSessionFailure;
    }>
  | Readonly<{
      kind: 'result';
      session: number;
      id: number;
      result:
        | FieldSessionPublication
        | FieldSessionObservation
        | FieldSessionCell
        | FieldSessionWorkspaceResult
        | FieldSessionRecordingResetResult;
    }>
  // Sent periodically while a command executes so the session can tell a slow await from a hang.
  | Readonly<{ kind: 'busy'; session: number; id: number }>
  | Readonly<{ kind: 'view-ready'; session: number; id: number; surface: FieldSurfaceId }>
  | Readonly<{ kind: 'view-error'; session: number; surface: FieldSurfaceId; failure: FieldSessionFailure }>
  | Readonly<{
      kind: 'rejected';
      session: number;
      id: number;
      generation: FieldGeneration;
      failure: FieldSessionFailure;
    }>
  | Readonly<{ kind: 'need-custom'; session: number; connection: number }>
  | Readonly<{ kind: 'drop-custom'; session: number; connection: number }>
  | Readonly<{
      kind: 'context-lost';
      session: number;
      generation: FieldGeneration;
      failure: FieldSessionFailure;
    }>
  | Readonly<{ kind: 'disposed'; session: number }>;
