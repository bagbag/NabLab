import type { FieldGeneration } from '../model/field-generation';
import type { ScalarDocument } from '../model/scalar-document';
import type {
  ScalarGpuCellInspection,
  ScalarGpuCapabilities,
  ScalarGpuStats,
  ScalarGpuSummary,
  ScalarGpuView,
} from './scalar-gpu';
import type { ScalarRuntimeState } from './scalar-state';

export { sameFieldGeneration } from '../model/field-generation';

export type ScalarSessionErrorCode =
  | 'busy'
  | 'disposed'
  | 'capability'
  | 'execution'
  | 'view'
  | 'context-lost';
export type ScalarSessionFailure = Readonly<{ code: ScalarSessionErrorCode; message: string }>;
export type ScalarSessionCommit = Readonly<{
  generation: FieldGeneration;
  time: number;
  poses: ScalarRuntimeState['poses'];
  summary: ScalarGpuSummary;
  stats: Readonly<ScalarGpuStats>;
  /** Worker wall time, including custom wait and synchronous GPU submission/readback; not GPU duration. */
  elapsedMs: number;
  drawError?: string;
}>;
export type ScalarSessionGather = Readonly<{ generation: FieldGeneration; values: Float32Array }>;
export type ScalarSessionCellInspection = Readonly<{
  generation: FieldGeneration;
  /** Actual lattice samples in row-major order: TL, TR, BL, BR. */
  values: Float32Array;
  cell: readonly [number, number];
  threshold: number;
  ambiguity: 'center' | 'high' | 'low';
  decision: ScalarGpuCellInspection;
}>;
export type ScalarSessionViewResult = Readonly<{
  generation: FieldGeneration;
  stats: Readonly<ScalarGpuStats>;
}>;
export type ScalarSessionEvent =
  | { kind: 'commit'; commit: ScalarSessionCommit }
  | { kind: 'error'; failure: ScalarSessionFailure; generation: FieldGeneration }
  | { kind: 'context-lost'; failure: ScalarSessionFailure; generation: FieldGeneration };
export type ScalarSessionCommand =
  | { kind: 'replace'; document: ScalarDocument }
  | { kind: 'edit'; document: ScalarDocument }
  | { kind: 'advance'; ticks: number }
  | { kind: 'view'; view: ScalarGpuView }
  | { kind: 'inspect-cell'; cell: readonly [number, number] }
  | { kind: 'gather'; points: readonly (readonly [number, number])[] };
export type ScalarSessionRequest =
  | { kind: 'init'; session: number; canvas: OffscreenCanvas }
  | { kind: 'command'; session: number; id: number; command: ScalarSessionCommand }
  | { kind: 'custom-port'; session: number; connection: number; port: MessagePort }
  | { kind: 'custom-failure'; session: number; connection: number; message: string }
  | { kind: 'dispose'; session: number };
export type ScalarSessionReply =
  | { kind: 'disposed'; session: number }
  | { kind: 'ready'; session: number; capabilities: ScalarGpuCapabilities }
  | { kind: 'init-error'; session: number; failure: ScalarSessionFailure }
  | {
      kind: 'result';
      session: number;
      id: number;
      result:
        | ScalarSessionCommit
        | ScalarSessionGather
        | ScalarSessionViewResult
        | ScalarSessionCellInspection;
    }
  | {
      kind: 'rejected';
      session: number;
      id: number;
      failure: ScalarSessionFailure;
      generation: FieldGeneration;
    }
  | { kind: 'need-custom'; session: number; connection: number }
  | { kind: 'drop-custom'; session: number; connection: number }
  | { kind: 'context-lost'; session: number; failure: ScalarSessionFailure; generation: FieldGeneration };
