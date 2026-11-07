import { signal } from '@preact/signals';

import { xrayLook } from '../looks';
import { sameFieldGeneration } from '../model/field-generation';
import { fieldRefKey, type FieldRef, type ScalarSelection } from '../model/field-output';
import type { MainWorkspace } from '../model/field-workspace';
import type { ViewTransform } from '../model/view-transform';
import type {
  FieldSessionCapturedObservation,
  FieldSessionObservationStamp,
  FieldSessionObserveSpec,
  FieldSessionCommit,
} from '../runtime/field-session';
import type { FieldGpuScalarFrameObservation } from '../runtime/field-webgpu-queries';
import type { SampleValueLabel } from './sample-value-overlay';
import { planSampleValues, type SampleValuePlan } from './sample-value-plan';

export type ValueLabelHost = Readonly<{
  workspace: () => MainWorkspace;
  acceptedWorkspace: () => MainWorkspace;
  commit: () => FieldSessionCommit | null;
  raster: () => Readonly<{ cssWidth: number; cssHeight: number }>;
  presentedPrimary: () => Readonly<{ commit: FieldSessionCommit; view: ViewTransform }> | undefined;
  effectiveStatistics: (
    output: FieldRef<ScalarSelection>,
  ) => FieldGpuScalarFrameObservation['statistics'] | undefined;
  policyRevision: (output: FieldRef) => number;
  /** A replacement is queued or running, so the accepted scene is about to be discarded. */
  replacementOutstanding: () => boolean;
  /** The controller's shared gate on observation reads; see MainController.observationsAdmitted. */
  observationsAdmitted: () => boolean;
  disposed: () => boolean;
  probeReading: () => boolean;
  captureProbes: () => void;
  observe: (spec: FieldSessionObserveSpec) => Promise<FieldSessionCapturedObservation>;
  recordReadback: (kind: string, milliseconds: number | undefined, time: number) => void;
  reportFailure: (message: string, status: string) => void;
}>;

/** Owns primary-view sample labels: when their geometry is stale and the capture that refreshes them. */
export class ValueLabelCoordinator {
  readonly labels = signal<readonly SampleValueLabel[]>([]);
  readonly captureStamp = signal<FieldSessionObservationStamp | null>(null);
  private measure: ((text: string) => number) | undefined;
  private key: string | undefined;
  /** Session, mode and output: what a held reading belongs to. A view change keeps it. */
  private identity: string | undefined;
  /** Last read values by world node; labels show the ones the current plan still has. */
  private held = new Map<string, number>();
  private plan: SampleValuePlan | undefined;
  private geometryRevision = 0;
  private frameKey: string | undefined;
  private inFlight: object | undefined;
  private refresh:
    | {
        plan: SampleValuePlan;
        identity: string;
        geometryRevision: number;
        policyRevision: number;
        output: FieldRef;
        latticeId: number;
      }
    | undefined;

  constructor(private readonly host: ValueLabelHost) {}

  get reading(): boolean {
    return !!this.inFlight;
  }
  setMeasure(measureText: (text: string) => number) {
    this.measure = measureText;
    this.key = undefined;
    this.reconcile();
  }
  private show() {
    const { plan, held } = this;
    this.labels.value =
      plan?.positions.flatMap((position, index) => {
        const value = held.get(String(plan.worldPoints[index]));
        return value === undefined ? [] : [{ ...position, value }];
      }) ?? [];
  }
  private clear() {
    this.identity = undefined;
    this.held = new Map();
    this.plan = undefined;
    this.key = undefined;
    this.frameKey = undefined;
    this.refresh = undefined;
    this.labels.value = [];
    this.captureStamp.value = null;
  }
  reconcile() {
    const { host } = this,
      workspace = host.workspace(),
      commit = host.commit();
    const mode = workspace.modes[workspace.experiments.active];
    const output = commit?.outputs.find(
      (entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(mode.primary.output),
    );
    const raster = host.raster();
    const presented = host.presentedPrimary();
    if (
      host.replacementOutstanding() ||
      !commit ||
      !presented ||
      !output ||
      mode.primary.kind !== 'scalar' ||
      !(workspace.xray ? xrayLook(mode.look) : mode.look).overlays.values ||
      !this.measure ||
      raster.cssWidth <= 0 ||
      raster.cssHeight <= 0 ||
      workspace.experiments.active !== host.acceptedWorkspace().experiments.active
    ) {
      this.clear();
      return;
    }
    if (!sameFieldGeneration(presented.commit.generation, commit.generation)) {
      this.refresh = undefined;
      return;
    }
    const statistics = host.effectiveStatistics(mode.primary.output);
    const numericBounds =
      statistics?.available &&
      statistics.validCount > 0 &&
      statistics.min !== undefined &&
      statistics.max !== undefined &&
      Number.isFinite(statistics.min) &&
      Number.isFinite(statistics.max)
        ? { min: statistics.min, max: statistics.max }
        : undefined;
    const plan = planSampleValues({
      descriptor: output.descriptor,
      view: presented.view,
      fixed: workspace.fixedGrid === true,
      ...(numericBounds ? { numericBounds } : {}),
      measureText: this.measure,
    });
    if (!plan?.points.length) {
      this.clear();
      return;
    }
    const key = JSON.stringify([
      commit.generation.session,
      workspace.experiments.active,
      output.descriptor,
      plan.geometryKey,
    ]);
    const identity = JSON.stringify([
      commit.generation.session,
      workspace.experiments.active,
      output.descriptor,
    ]);
    if (identity !== this.identity) {
      this.identity = identity;
      this.held = new Map();
      this.captureStamp.value = null;
    }
    this.plan = plan;
    if (key !== this.key) {
      this.key = key;
      this.frameKey = undefined;
      this.geometryRevision++;
      this.show();
    }
    const policyRevision = host.policyRevision(output.descriptor.ref);
    const frameKey = JSON.stringify([commit.generation, key, policyRevision]);
    if (frameKey === this.frameKey) {
      return;
    }
    this.frameKey = frameKey;
    this.refresh = {
      identity,
      plan,
      output: output.descriptor.ref,
      latticeId: output.descriptor.lattice.id,
      geometryRevision: this.geometryRevision,
      policyRevision,
    };
  }
  async captureLabels() {
    const { host } = this;
    if (this.inFlight || host.probeReading() || !this.refresh || !host.observationsAdmitted()) {
      return;
    }
    const pending = this.refresh;
    this.refresh = undefined;
    this.inFlight = pending;
    try {
      const capture = await host.observe({
        kind: 'samples',
        points: pending.plan.worldPoints,
        output: pending.output,
        latticeId: pending.latticeId,
        geometryRevision: pending.geometryRevision,
        policyRevision: pending.policyRevision,
      });
      host.recordReadback('values', capture.readbackMs, capture.time);
      if (host.disposed() || this.identity !== pending.identity) {
        return;
      }
      if (capture.kind !== 'samples' || capture.samples.length !== pending.plan.points.length) {
        throw Error('Sample labels require one complete captured plan');
      }
      this.held = new Map(
        pending.plan.worldPoints.flatMap((point, index) => {
          const sample = capture.samples[index];
          return sample.nativeValid && Number.isFinite(sample.components[0])
            ? [[String(point), sample.components[0]] as const]
            : [];
        }),
      );
      this.show();
      const { samples: _samples, ...stamp } = capture;
      this.captureStamp.value = stamp;
    } catch (error) {
      if (!host.disposed() && this.identity === pending.identity) {
        host.reportFailure(
          error instanceof Error ? error.message : String(error),
          'Sample values unavailable',
        );
      }
    } finally {
      this.inFlight = undefined;
      host.captureProbes();
      if (!host.disposed() && this.refresh) {
        void this.captureLabels();
      }
    }
  }
}
