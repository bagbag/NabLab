import { signal } from '@preact/signals';

import { passLook } from '../looks';
import { sameFieldGeneration } from '../model/field-generation';
import { fieldRefKey, type FieldRef } from '../model/field-output';
import { drawnScalars, viewGridKey, type MainWorkspace, type WorkspaceView } from '../model/field-workspace';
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
  outputAvailable?: (ref: FieldRef) => boolean;
  workspace: () => MainWorkspace;
  acceptedWorkspace: () => MainWorkspace;
  commit: () => FieldSessionCommit | null;
  presented: (view: number) => Readonly<{ commit: FieldSessionCommit; view: ViewTransform }> | undefined;
  effectiveStatistics: (
    view: number,
    output: FieldRef,
  ) => FieldGpuScalarFrameObservation['statistics'] | undefined;
  policyRevision: (view: number, output: FieldRef) => number;
  /** A replacement is queued or running, so the accepted scene is about to be discarded. */
  replacementOutstanding: () => boolean;
  /** The controller's shared gate on observation reads; see MainController.observationsAdmitted. */
  observationsAdmitted: () => boolean;
  /** The analysis cell budget the session draws with, so labels sit on the drawn grid's nodes. */
  analysisCells: () => number;
  disposed: () => boolean;
  probeReading: () => boolean;
  captureProbes: () => void;
  observe: (spec: FieldSessionObserveSpec) => Promise<FieldSessionCapturedObservation>;
  recordReadback: (kind: string, milliseconds: number | undefined, time: number) => void;
  reportFailure: (message: string, status: string) => void;
}>;
type Refresh = {
  plan: SampleValuePlan;
  identity: string;
  geometryRevision: number;
  policyRevision: number;
  output: FieldRef;
  latticeId: number;
};
/** One view's labels: when their geometry is stale and the capture that refreshes them. */
type ViewLabels = {
  key?: string;
  /** Session, mode, view and output: what a held reading belongs to. A camera change keeps it. */
  identity?: string;
  /** Last read values by world node; labels show the ones the current plan still has. */
  held: Map<string, number>;
  plan?: SampleValuePlan;
  geometryRevision: number;
  frameKey?: string;
  refresh?: Refresh;
};

/** Owns every view's sample labels; captures run one at a time, as the session observes one at a time. */
export class ValueLabelCoordinator {
  readonly labels = signal<ReadonlyMap<number, readonly SampleValueLabel[]>>(new Map());
  readonly captureStamp = signal<FieldSessionObservationStamp | null>(null);
  private measure: ((text: string) => number) | undefined;
  private views = new Map<number, ViewLabels>();
  private inFlight: object | undefined;
  /** The view read last; the next capture takes the next pending view after it, so no view starves while playing. */
  private lastRead = -1;

  constructor(private readonly host: ValueLabelHost) {}

  get reading(): boolean {
    return !!this.inFlight;
  }
  setMeasure(measureText: (text: string) => number) {
    this.measure = measureText;
    for (const state of this.views.values()) {
      state.key = undefined;
    }
    this.reconcile();
  }
  private show() {
    const labels = new Map<number, readonly SampleValueLabel[]>();
    for (const [view, { plan, held }] of this.views) {
      const shown =
        plan?.positions.flatMap((position, index) => {
          const value = held.get(String(plan.worldPoints[index]));
          return value === undefined ? [] : [{ ...position, value }];
        }) ?? [];
      if (shown.length) {
        labels.set(view, shown);
      }
    }
    this.labels.value = labels;
  }
  reconcile() {
    const workspace = this.host.workspace(),
      views = workspace.modes[workspace.experiments.active].views;
    const previous = this.views;
    this.views = new Map();
    for (const view of views) {
      const state = previous.get(view.id) ?? { held: new Map(), geometryRevision: 0 };
      if (this.reconcileView(workspace, view, state)) {
        this.views.set(view.id, state);
      }
    }
    this.show();
    if (!this.views.size) {
      this.captureStamp.value = null;
    }
  }
  /** False when the view shows no labels now. */
  private reconcileView(workspace: MainWorkspace, view: WorkspaceView, state: ViewLabels): boolean {
    const { host } = this,
      commit = host.commit(),
      grid = viewGridKey(workspace, view);
    // Labels read what the Analysis layer classifies: its own quantity, else the lines' (as the session draws it).
    const { analysis, lines } = drawnScalars(view, host.outputAvailable),
      quantity = analysis ?? lines;
    const output =
      quantity &&
      commit?.outputs.find(
        (entry) => entry.grid === grid && fieldRefKey(entry.descriptor.ref) === fieldRefKey(quantity),
      );
    const presented = host.presented(view.id);
    if (
      host.replacementOutstanding() ||
      !commit ||
      !presented ||
      !output ||
      !passLook(view.look, view.subject, host.outputAvailable).look.overlays.values ||
      !this.measure ||
      presented.view.raster.cssWidth <= 0 ||
      presented.view.raster.cssHeight <= 0 ||
      workspace.experiments.active !== host.acceptedWorkspace().experiments.active
    ) {
      return false;
    }
    if (!sameFieldGeneration(presented.commit.generation, commit.generation)) {
      state.refresh = undefined;
      return true;
    }
    const statistics = host.effectiveStatistics(view.id, output.descriptor.ref);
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
      fixed: view.fixedGrid === true,
      cellBudget: host.analysisCells(),
      ...(numericBounds ? { numericBounds } : {}),
      measureText: this.measure,
    });
    if (!plan?.points.length) {
      return false;
    }
    const identity = JSON.stringify([
      commit.generation.session,
      workspace.experiments.active,
      view.id,
      output.descriptor,
    ]);
    const key = JSON.stringify([identity, plan.geometryKey]);
    if (identity !== state.identity) {
      state.identity = identity;
      state.held = new Map();
    }
    state.plan = plan;
    if (key !== state.key) {
      state.key = key;
      state.frameKey = undefined;
      state.geometryRevision++;
    }
    const policyRevision = host.policyRevision(view.id, output.descriptor.ref);
    const frameKey = JSON.stringify([commit.generation, key, policyRevision]);
    if (frameKey !== state.frameKey) {
      state.frameKey = frameKey;
      state.refresh = {
        identity,
        plan,
        output: output.descriptor.ref,
        latticeId: output.descriptor.lattice.id,
        geometryRevision: state.geometryRevision,
        policyRevision,
      };
    }
    return true;
  }
  async captureLabels() {
    const { host } = this;
    const waiting = [...this.views].filter(([, state]) => state.refresh);
    const next = waiting.find(([view]) => view > this.lastRead) ?? waiting[0];
    if (this.inFlight || host.probeReading() || !next || !host.observationsAdmitted()) {
      return;
    }
    const [view, state] = next,
      pending = state.refresh!;
    this.lastRead = view;
    state.refresh = undefined;
    this.inFlight = pending;
    try {
      const capture = await host.observe({
        kind: 'samples',
        view,
        points: pending.plan.worldPoints,
        output: pending.output,
        latticeId: pending.latticeId,
        geometryRevision: pending.geometryRevision,
        policyRevision: pending.policyRevision,
      });
      host.recordReadback('values', capture.readbackMs, capture.time);
      const current = this.views.get(view);
      if (host.disposed() || current?.identity !== pending.identity) {
        return;
      }
      if (capture.kind !== 'samples' || capture.samples.length !== pending.plan.points.length) {
        throw Error('Sample labels require one complete captured plan');
      }
      current.held = new Map(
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
      if (!host.disposed() && this.views.get(view)?.identity === pending.identity) {
        host.reportFailure(
          error instanceof Error ? error.message : String(error),
          'Sample values unavailable',
        );
      }
    } finally {
      this.inFlight = undefined;
      host.captureProbes();
      if (!host.disposed() && [...this.views.values()].some((candidate) => candidate.refresh)) {
        void this.captureLabels();
      }
    }
  }
}
