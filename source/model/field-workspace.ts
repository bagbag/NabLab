import { defaultAutoTimes, maxAttackSeconds, maxHoldSeconds, maxMemorySeconds } from '../auto-threshold';
import { isSourceColorMixMode, sourceColorHex } from '../colors';
import {
  bloomSettings,
  schlierenSettings,
  causticSettings,
  copyLook,
  drawnQuantities,
  fitLook,
  gammaSettings,
  layerKinds,
  layerOf,
  levelSpacings,
  levelStyles,
  lookForAvailableOutputs,
  gridUpscales,
  objectDisplayModes,
  skinViews,
  offsetRingSettings,
  on,
  layerReason,
  patchLook,
  quantityKey,
  resolve,
  ribbonBirths,
  ribbonColorings,
  ribbonFollows,
  ribbonStarts,
  ribbonSettings,
  trailSettings,
  arrowDensitySettings,
  type Look,
  type LookPatch,
  type OutputAvailable,
  type Scale,
  type DrawnQuantities,
} from '../looks';
import { fieldPalette, paletteValidateRange } from '../palettes';
import type { SceneDefinition } from '../scenes';
import {
  fieldOutputUnits,
  validateFieldDocument,
  type FieldDocument,
  type FieldObjectDefinition,
} from './field-document';
import {
  ambiguityRules,
  atReferencePhase,
  fieldRefKey,
  referencePhaseOf,
  validateFieldRef,
  type FieldRef,
  type ScalarSelection,
} from './field-output';
import { loopVerticesValid, type LoopProbe } from './loop-probe';
import { fieldDraws, isQuantityStep, kindOf, typeOf } from './quantity';
import { validateProbePoint, type ProbePoint } from './scalar-probes';
import { sceneTilt } from './scene-relief';
import { cloudShareRange, tiltHeightRange, tiltPitchLimit } from './view-tilt';
import { viewCenterLimit, viewZoomRange, type ViewCamera } from './view-transform';

/** How art draws a scalar view's threshold line: per-pixel field lines, or real marching squares segments. */
export type ArtContourMode = 'field' | 'marching-squares';
export const artContourModes: readonly ArtContourMode[] = ['field', 'marching-squares'];
/** A scalar quantity's threshold and range policy on the scene: it stays on the view, outside the portable Look. */
export type ScalarPolicy = Readonly<
  Pick<
    SceneDefinition,
    'threshold' | 'autoThreshold' | 'autoRule' | 'autoFraction' | 'bounds' | 'ambiguity'
  > & {
    rangeMode: 'auto' | 'full' | 'estimated' | 'stress' | 'manual';
    /** Auto's times in scene seconds: see defaultAutoTimes. */
    attackSeconds: number;
    holdSeconds: number;
    memorySeconds: number;
    /** Sweeps the drawn level around the threshold; absent = off. A view setting, never an Undo step. */
    breathe?: Breathe;
  }
>;
/** `amount` is the share of half the threshold range the level swings by; `period` is in scene seconds. */
export type Breathe = Readonly<{ amount: number; period: number }>;
export const defaultBreathe: Breathe = Object.freeze({ amount: 0.45, period: 7 });
export const breathePeriodRange = Object.freeze({ min: 0.5, max: 120 });
/** The level's offset from the threshold in units of half the range, -amount..amount; 0 with Breathe off. */
export function breatheOffset(policy: ScalarPolicy, time: number): number {
  if (!policy.breathe) {
    return 0;
  }
  const cycle = time / policy.breathe.period;
  return policy.breathe.amount * Math.sin(2 * Math.PI * (cycle - Math.floor(cycle)));
}
/** A view's scalar quantity with its policy; absent means a fresh Auto. */
export type ViewPolicy = Readonly<{ quantity: FieldRef; policy: ScalarPolicy }>;
/**
 * What a view shows: its subject (the Show pick), the base of its Look's view-relative quantities, and the policy
 * of each scalar quantity it draws. In stage 2 every layer draws the subject, so only the subject has a policy.
 */
export type ViewQuantities = Readonly<{ subject: FieldRef; policies: readonly ViewPolicy[] }>;
/**
 * One view of a scene (docs/architecture.md#view-shape). `id` is unique in its scene and stays with the view, so
 * runtime state follows it when an earlier view goes; letters come from position. `samples` is the view's
 * analysis density, and `fixedGrid` pins its grid to the rectangle that fills the window at zoom 1.
 */
export type WorkspaceView = ViewQuantities &
  Readonly<{
    id: number;
    /** How art draws a scalar subject's threshold line; kept across scene loads and subject changes. */
    contourMode?: ArtContourMode;
    look: Look;
    lookId: string;
    showPresetId?: string;
    samples: number;
    fixedGrid?: true;
    /** Explicit choice for the threshold controls and technical line. Absent follows the view. */
    thresholdQuantity?: FieldRef<ScalarSelection>;
    /** A technical marching-squares line for the view's threshold quantity. */
    xray?: true;
  }>;
export type SceneProvenance =
  | Readonly<{ kind: 'preset'; id: string; seed: number }>
  | Readonly<{ kind: 'authored'; origin: 'authored' | 'imported' }>;
export type SceneViewState = Readonly<{
  provenance: SceneProvenance;
  /** At least one; the first is A. */
  views: readonly WorkspaceView[];
  inspectedCell: Readonly<{ view: number; cell: readonly [number, number] }> | null;
}>;
/** Probes belong to the view on which they were placed. */
export type ProbeWorkspace = Readonly<{
  point: Readonly<{ view: number; position: ProbePoint }> | null;
  line: Readonly<{
    view: number;
    start: ProbePoint;
    end: ProbePoint;
    /** Absent follows the first visible scalar. */
    quantity?: FieldRef<ScalarSelection>;
  }> | null;
  loop?: LoopProbe;
  recording: boolean;
}>;
export type MainWorkspace = Readonly<{
  scalarAggregate: string | null;
  viewState: SceneViewState;
  brushValue: number;
  /** While a scene sets it, it wins over every view's density; editing any view's density clears it (fx-wlm0i). */
  analysisPresetOverride?: Readonly<{ preset: 'contour-lab'; samples: number }>;
  keepCurrentLook: boolean;
  camera: ViewCamera;
  /** `loop` is a lap in scene seconds; absent or 0 = off. Each lap is a Restart time (docs/architecture.md#scene-clock). */
  playback: Readonly<{ playing: boolean; speed: number; loop?: number }>;
  tool:
    | 'pan'
    | 'edit'
    | 'paint'
    | 'inspect'
    | 'point'
    | 'line'
    | 'loop'
    | 'ribbon-point'
    | 'ribbon-line'
    | 'touch';
  editHandles: boolean;
  diagram: boolean;
  selection: readonly string[];
  probes: ProbeWorkspace;
}>;

function copyRef<R extends FieldRef>(ref: R): R {
  return { ...ref, ...(ref.derive ? { derive: ref.derive.map((step) => ({ ...step })) } : {}) };
}
export function copyScalarPolicy(policy: ScalarPolicy): ScalarPolicy {
  return {
    threshold: policy.threshold,
    autoThreshold: policy.autoThreshold,
    autoRule: policy.autoRule,
    autoFraction: policy.autoFraction,
    bounds: { min: policy.bounds.min, max: policy.bounds.max },
    ambiguity: policy.ambiguity,
    rangeMode: policy.rangeMode,
    attackSeconds: policy.attackSeconds,
    holdSeconds: policy.holdSeconds,
    memorySeconds: policy.memorySeconds,
    ...(policy.breathe ? { breathe: { ...policy.breathe } } : {}),
  };
}
export function copyWorkspaceView(view: WorkspaceView): WorkspaceView {
  return {
    id: view.id,
    subject: copyRef(view.subject),
    policies: view.policies.map((entry) => ({
      quantity: copyRef(entry.quantity),
      policy: copyScalarPolicy(entry.policy),
    })),
    ...(view.contourMode === undefined ? {} : { contourMode: view.contourMode }),
    look: copyLook(view.look),
    lookId: view.lookId,
    ...(view.showPresetId === undefined ? {} : { showPresetId: view.showPresetId }),
    samples: view.samples,
    ...(view.fixedGrid === undefined ? {} : { fixedGrid: true as const }),
    ...(view.xray === undefined ? {} : { xray: true as const }),
    ...(view.thresholdQuantity === undefined ? {} : { thresholdQuantity: copyRef(view.thresholdQuantity) }),
  };
}
export function copySceneViewState(viewState: SceneViewState): SceneViewState {
  return {
    provenance:
      viewState.provenance.kind === 'preset'
        ? { kind: 'preset', id: viewState.provenance.id, seed: viewState.provenance.seed }
        : { kind: 'authored', origin: viewState.provenance.origin },
    views: viewState.views.map(copyWorkspaceView),
    inspectedCell:
      viewState.inspectedCell === null
        ? null
        : { view: viewState.inspectedCell.view, cell: [...viewState.inspectedCell.cell] },
  };
}
export function copyMainWorkspace(workspace: MainWorkspace): MainWorkspace {
  const { scalarAggregate, viewState, brushValue, probes } = workspace;
  return {
    scalarAggregate,
    viewState: copySceneViewState(viewState),
    brushValue,
    ...(workspace.analysisPresetOverride === undefined
      ? {}
      : {
          analysisPresetOverride: {
            preset: workspace.analysisPresetOverride.preset,
            samples: workspace.analysisPresetOverride.samples,
          },
        }),
    keepCurrentLook: workspace.keepCurrentLook,
    camera: {
      x: workspace.camera.x,
      y: workspace.camera.y,
      zoom: workspace.camera.zoom,
      ...(workspace.camera.tilt && { tilt: { ...workspace.camera.tilt } }),
    },
    playback: {
      playing: workspace.playback.playing,
      speed: workspace.playback.speed,
      ...(workspace.playback.loop === undefined ? {} : { loop: workspace.playback.loop }),
    },
    tool: workspace.tool,
    editHandles: workspace.editHandles,
    diagram: workspace.diagram,
    selection: [...workspace.selection],
    probes: {
      ...(probes.loop && {
        loop: { view: probes.loop.view, vertices: probes.loop.vertices.map(([x, y]) => [x, y]) },
      }),
      recording: probes.recording,
      point: probes.point === null ? null : { view: probes.point.view, position: [...probes.point.position] },
      line:
        probes.line === null
          ? null
          : {
              view: probes.line.view,
              start: [...probes.line.start],
              end: [...probes.line.end],
              ...(probes.line.quantity ? { quantity: copyRef(probes.line.quantity) } : {}),
            },
    },
  };
}

export function defaultScalarPolicy(): ScalarPolicy {
  return {
    threshold: 0.5,
    autoThreshold: true,
    autoRule: 'otsu',
    autoFraction: 0.5,
    bounds: { min: 0, max: 1 },
    ambiguity: 'center',
    rangeMode: 'auto',
    ...defaultAutoTimes,
  };
}
/** `output` as a view's subject; a scalar with `policy` keeps it, else it starts at Auto. */
export function viewQuantities(output: FieldRef, policy?: ScalarPolicy): ViewQuantities {
  return {
    subject: copyRef(output),
    policies:
      policy && typeOf(output) === 'scalar'
        ? [{ quantity: copyRef(output), policy: copyScalarPolicy(policy) }]
        : [],
  };
}
/** The Look a view draws: X-ray lays an Analysis grid, points and values over a Look that shows none, and leaves the Look itself alone. */
export function drawnLook(
  view: Pick<WorkspaceView, 'subject' | 'look' | 'xray' | 'thresholdQuantity'>,
): Look {
  const analysis = layerOf(view.look, 'analysis');
  if (!view.xray || on(analysis)) {
    return view.look;
  }
  return patchLook(view.look, {
    layers: {
      analysis: analysis
        ? { hidden: undefined }
        : { quantity: viewThresholdQuantity(view), grid: true, points: true, values: true },
    },
  });
}
/** The policy of the scalar quantity `ref` on `view`: the one written for it, else a fresh Auto. */
export function policyOf(view: ViewQuantities, ref: FieldRef): ScalarPolicy {
  const key = fieldRefKey(ref);
  return view.policies.find((entry) => fieldRefKey(entry.quantity) === key)?.policy ?? defaultScalarPolicy();
}
/**
 * The scalar quantities a view evaluates, by the layer reading each (`drawnQuantities`). `lines` is the Contours'
 * (else the Field's, else a scalar subject, else a complex subject's density) so threshold and Auto stay live; every
 * other entry is present only where it reads another quantity than `lines`.
 */
export function drawnScalars(
  view: ViewQuantities & Pick<WorkspaceView, 'look' | 'xray' | 'thresholdQuantity'>,
  available?: OutputAvailable,
  resolved: DrawnQuantities = drawnQuantities(drawnLook(view), view.subject, available),
): Readonly<{
  lines?: FieldRef<ScalarSelection>;
  field?: FieldRef<ScalarSelection>;
  analysis?: FieldRef<ScalarSelection>;
  caustics?: FieldRef<ScalarSelection>;
  arrows?: FieldRef<ScalarSelection>;
}> {
  const { lines: rawLines, ...others } = resolved;
  const drawnLines = rawLines && typeOf(rawLines) === 'scalar' ? rawLines : undefined;
  const lines =
    drawnLines ??
    (typeOf(view.subject) === 'scalar'
      ? view.subject
      : typeOf(view.subject) === 'complex'
        ? ({ object: view.subject.object, output: 'amplitude', derive: [{ op: 'density' }] } as FieldRef)
        : undefined);
  return Object.fromEntries([
    ...(lines ? [['lines', lines]] : []),
    ...Object.entries(others).filter(
      ([, ref]) => typeOf(ref) === 'scalar' && (!lines || fieldRefKey(ref) !== fieldRefKey(lines)),
    ),
  ]) as ReturnType<typeof drawnScalars>;
}
/** The distinct scalar quantities a view evaluates (`drawnScalars`), the lines' first. */
export function viewScalars(
  view: ViewQuantities & Pick<WorkspaceView, 'look' | 'xray' | 'thresholdQuantity'>,
  available?: OutputAvailable,
): FieldRef<ScalarSelection>[] {
  const refs = Object.values(drawnScalars(view, available));
  return refs.filter((ref, i) => refs.findIndex((other) => fieldRefKey(other) === fieldRefKey(ref)) === i);
}

/** Policy bookkeeping includes dormant authored choices and the readings actually in use. */
export function viewScalarPolicyQuantities(
  view: ViewQuantities & Pick<WorkspaceView, 'look' | 'xray' | 'thresholdQuantity'>,
  available: OutputAvailable,
): FieldRef<ScalarSelection>[] {
  const refs = [...viewScalars(view, available), ...viewScalars(view)];
  return refs.filter((ref, i) => refs.findIndex((other) => fieldRefKey(other) === fieldRefKey(ref)) === i);
}
/** Observable numeric readings (scalars and wrapped angles) in the Look's drawing order. */
export function drawnNumericReadings(
  view: Pick<WorkspaceView, 'subject' | 'look' | 'xray' | 'thresholdQuantity'>,
  available?: OutputAvailable,
): FieldRef<ScalarSelection>[] {
  const { subject } = view,
    look = lookForAvailableOutputs(drawnLook(view), subject, available);
  const { field, lines, arrows, caustics, analysis } = drawnQuantities(look, subject);
  const fieldLayer = layerOf(look, 'field');
  const cyclic =
    fieldLayer && on(fieldLayer) && fieldLayer.draw === 'cyclic'
      ? resolve(subject, fieldLayer.quantity)
      : undefined;
  const cyclicRef =
    cyclic?.type === 'angle'
      ? typeOf(cyclic.ref) === 'angle'
        ? cyclic.ref
        : cyclic.draw.at(-1)?.op === 'direction' && typeOf(cyclic.ref) === 'vector'
          ? ({ ...cyclic.ref, derive: [{ op: 'direction' }] } as FieldRef)
          : undefined
      : undefined;
  const cyclicNativeVectorDirection =
    cyclic?.type === 'angle' && typeOf(cyclic.ref) === 'vector' && cyclic.draw.at(-1)?.op === 'direction';
  const cyclicIsViewRelativePhase =
    typeOf(subject) === 'complex' &&
    !!fieldLayer?.quantity &&
    'from' in fieldLayer.quantity &&
    fieldLayer.quantity.from === 'view';
  const contours = layerOf(look, 'contours');
  const ribbons = layerOf(look, 'ribbons');
  const analysisLayer = layerOf(look, 'analysis');
  const hasAnalysis =
    analysisLayer &&
    (analysisLayer.grid || analysisLayer.points || analysisLayer.values || analysisLayer.criticalPoints);
  const measure = [
    ...(cyclicRef && !cyclicNativeVectorDirection && !cyclicIsViewRelativePhase ? [cyclicRef] : []),
    field,
    on(contours) && (on(contours?.threshold) || on(contours?.levels) || on(contours?.rings))
      ? lines
      : undefined,
    arrows,
    ribbons && on(ribbons) && !layerReason(ribbons, subject) ? subject : undefined,
    caustics,
    hasAnalysis ? analysis : undefined,
    cyclicNativeVectorDirection || cyclicIsViewRelativePhase ? cyclicRef : undefined,
  ];
  const quantities = new Map<string, FieldRef<ScalarSelection>>();
  for (const ref of measure) {
    if (ref && kindOf(ref) === 'scalar') {
      quantities.set(fieldRefKey(ref), ref as FieldRef<ScalarSelection>);
    }
  }
  // Skins without any layer are a picture of the subject, so it can still be read.
  if (look.frame?.objects === 'skins' && !look.layers.some(on) && typeOf(subject) === 'scalar') {
    return [subject as FieldRef<ScalarSelection>];
  }
  return [...quantities.values()];
}

export function lineProbeQuantity(
  workspace: MainWorkspace,
  available?: OutputAvailable,
): FieldRef<ScalarSelection> | undefined {
  const line = workspace.probes.line;
  const view = line && activeView(workspace, line.view);
  const readings = view ? drawnNumericReadings(view, available) : [];
  return (
    (line?.quantity && readings.find((ref) => fieldRefKey(ref) === fieldRefKey(line.quantity!))) ??
    readings[0]
  );
}

/** An explicit line choice lasts only while the placed view draws that reading. */
export function withEligibleLineProbe(workspace: MainWorkspace): MainWorkspace {
  const line = workspace.probes.line;
  if (!line?.quantity) {
    return workspace;
  }
  const resolved = lineProbeQuantity(workspace);
  if (resolved && fieldRefKey(resolved) === fieldRefKey(line.quantity)) {
    return workspace;
  }
  const { quantity: _unavailable, ...geometry } = line;
  return { ...workspace, probes: { ...workspace.probes, line: geometry } };
}

/** Numeric readings available to the threshold controls, with Field ahead of Contours. */
export function thresholdChoices(
  view: Pick<WorkspaceView, 'subject' | 'look'>,
  available?: OutputAvailable,
): FieldRef<ScalarSelection>[] {
  const { field, ...drawn } = drawnQuantities(view.look, view.subject, available);
  const quantities = new Map<string, FieldRef<ScalarSelection>>();
  for (const ref of [field, ...Object.values(drawn)]) {
    if (ref && typeOf(ref) === 'scalar') {
      quantities.set(fieldRefKey(ref), ref as FieldRef<ScalarSelection>);
    }
  }
  if (!quantities.size && typeOf(view.subject) === 'scalar') {
    return [view.subject as FieldRef<ScalarSelection>];
  }
  return [...quantities.values()];
}

export function viewThresholdQuantity(
  view: Pick<WorkspaceView, 'subject' | 'look' | 'thresholdQuantity'>,
  available?: OutputAvailable,
): FieldRef<ScalarSelection> | undefined {
  const choices = thresholdChoices(view, available);
  const key = fieldRefKey(view.thresholdQuantity ?? view.subject);
  return choices.find((ref) => fieldRefKey(ref) === key) ?? choices[0];
}

/** A Look or scene edit can remove the reading explicitly selected on a view. */
export function withEligibleThreshold(view: WorkspaceView): WorkspaceView {
  const selected = view.thresholdQuantity;
  if (!selected || thresholdChoices(view).some((ref) => fieldRefKey(ref) === fieldRefKey(selected))) {
    return view;
  }
  const { thresholdQuantity: _removed, ...rest } = view;
  return rest;
}

/** The policy of a scalar subject (a fresh Auto when none is written); undefined for a Flow or complex subject. */
export function subjectPolicy(view: ViewQuantities): ScalarPolicy | undefined {
  return typeOf(view.subject) === 'scalar' ? policyOf(view, view.subject) : undefined;
}
/** `view` with `ref`'s policy replaced by `policy` (docs/layered-view.md, Policies: one per scalar quantity). */
export function withPolicy<V extends ViewQuantities>(view: V, ref: FieldRef, policy: ScalarPolicy): V {
  const key = fieldRefKey(ref);
  return {
    ...view,
    policies: [
      ...view.policies.filter((entry) => fieldRefKey(entry.quantity) !== key),
      { quantity: copyRef(ref), policy: copyScalarPolicy(policy) },
    ],
  };
}
/** A scalar subject's contour mode; a Flow or complex subject has none. */
export function subjectContourMode(view: WorkspaceView): ArtContourMode | undefined {
  return typeOf(view.subject) === 'scalar' ? view.contourMode : undefined;
}
/** Analysis density a new view starts with. */
export const defaultViewSamples = 64;
export function defaultSceneViewState(output: FieldRef | ViewQuantities, look: Look): SceneViewState {
  const quantities = 'object' in output ? viewQuantities(output) : output;
  return {
    provenance: { kind: 'authored', origin: 'authored' },
    views: [
      { id: 0, ...quantities, look: copyLook(look), lookId: 'recommended', samples: defaultViewSamples },
    ],
    inspectedCell: null,
  };
}
/** Callers supply a full Look and an output when no scalar aggregate supplies one. */
export function defaultMainWorkspace(
  scalarAggregate: string | null,
  look: Look,
  output?: ViewQuantities,
): MainWorkspace {
  const primary =
    output ??
    (scalarAggregate !== null ? viewQuantities({ object: scalarAggregate, output: 'value' }) : undefined);
  if (!primary) {
    throw Error('The scene needs an explicit output without a scalar aggregate');
  }
  const workspace: MainWorkspace = {
    scalarAggregate,
    viewState: defaultSceneViewState(primary, look),
    brushValue: 1,
    keepCurrentLook: false,
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    playback: { playing: true, speed: 1 },
    tool: 'pan',
    editHandles: true,
    diagram: false,
    selection: [],
    probes: { point: null, line: null, recording: false },
  };
  validateMainWorkspace(workspace);
  return workspace;
}

/** The scene's views. */
export function activeViews(workspace: MainWorkspace): readonly WorkspaceView[] {
  return workspace.viewState.views;
}
export function activeView(workspace: MainWorkspace, id: number): WorkspaceView | undefined {
  return activeViews(workspace).find((view) => view.id === id);
}
/** Requested analysis only; family/device caps and authored data layouts have other owners. */
export function viewSamples(workspace: MainWorkspace, view: WorkspaceView): number {
  return workspace.analysisPresetOverride?.samples ?? view.samples;
}
/** Views with the same key share one analysis grid and one evaluation per output. */
export function viewGridKey(workspace: MainWorkspace, view: WorkspaceView): string {
  return `${viewSamples(workspace, view)}${view.fixedGrid ? ' fixed' : ''}`;
}
/** Per-view scalar state (threshold, Auto memory, contour segments) is keyed by view and output. */
export function scalarChannelKey(view: number, output: FieldRef): string {
  return `${view}/${fieldRefKey(output)}`;
}
/** Position letters: A, B, … Z, then AA, AB, … */
export function viewLetter(index: number): string {
  const letter = String.fromCharCode(65 + (index % 26));
  return index < 26 ? letter : viewLetter(Math.floor(index / 26) - 1) + letter;
}

// Named intent reducers: pure workspace rewrites, tested without a session. A reducer whose intent
// does not apply returns its input, so callers can skip an update by identity.
export function withPlaying(workspace: MainWorkspace, playing: boolean): MainWorkspace {
  return { ...workspace, playback: { ...workspace.playback, playing } };
}
/** Playback Speed, in scene seconds per wall second; the frame loop reaches it up to its per-frame scene-time cap. */
export const speedRange = { min: 0.0625, max: 100 } as const;
export function withSpeed(workspace: MainWorkspace, speed: number): MainWorkspace {
  return { ...workspace, playback: { ...workspace.playback, speed } };
}
/** A lap in scene seconds, 0 = off. */
export const loopRange = { min: 0, max: 3600 } as const;
export function withLoop(workspace: MainWorkspace, loop: number): MainWorkspace {
  return { ...workspace, playback: { ...workspace.playback, loop } };
}
export function withTool(workspace: MainWorkspace, tool: MainWorkspace['tool']): MainWorkspace {
  return { ...workspace, tool };
}
export function withZoom(workspace: MainWorkspace, zoom: number): MainWorkspace {
  return { ...workspace, camera: { ...workspace.camera, zoom } };
}
export function withFittedCamera(workspace: MainWorkspace): MainWorkspace {
  return { ...workspace, camera: { ...workspace.camera, x: 0.5, y: 0.5, zoom: 1 } };
}
export function withKeepCurrentLook(workspace: MainWorkspace, keepCurrentLook: boolean): MainWorkspace {
  return { ...workspace, keepCurrentLook };
}
export function withEditHandles(workspace: MainWorkspace, editHandles: boolean): MainWorkspace {
  return { ...workspace, editHandles };
}
export function withDiagram(workspace: MainWorkspace, diagram: boolean): MainWorkspace {
  return { ...workspace, diagram };
}
export function withBrushValue(workspace: MainWorkspace, brushValue: number): MainWorkspace {
  return { ...workspace, brushValue };
}
/** Rewrites the targeted scene views; returns the input when nothing changed. */
function withViews(
  workspace: MainWorkspace,
  targets: readonly number[],
  edit: (view: WorkspaceView) => WorkspaceView,
): MainWorkspace {
  const { viewState } = workspace;
  let changed = false;
  const views = viewState.views.map((view) => {
    if (!targets.includes(view.id)) {
      return view;
    }
    const next = withEligibleThreshold(edit(view));
    changed ||= next !== view;
    return next;
  });
  return changed ? withEligibleLineProbe({ ...workspace, viewState: { ...viewState, views } }) : workspace;
}
/** A view's density edit also ends a scene's density for every view (fx-wlm0i). */
export function withViewSamples(
  workspace: MainWorkspace,
  targets: readonly number[],
  samples: number,
): MainWorkspace {
  sampleCount(samples);
  const { analysisPresetOverride: _override, ...retained } = workspace;
  return withViews(retained, targets, (view) => (view.samples === samples ? view : { ...view, samples }));
}
export function withViewFixedGrid(
  workspace: MainWorkspace,
  targets: readonly number[],
  fixed: boolean,
): MainWorkspace {
  return withViews(workspace, targets, (view) => {
    if ((view.fixedGrid === true) === fixed) {
      return view;
    }
    const { fixedGrid: _fixed, ...retained } = view;
    return fixed ? { ...retained, fixedGrid: true } : retained;
  });
}
export function withViewThresholdQuantity(
  workspace: MainWorkspace,
  targets: readonly number[],
  quantity?: FieldRef,
): MainWorkspace {
  return withViews(workspace, targets, (view) => {
    if (!quantity) {
      if (!view.thresholdQuantity) {
        return view;
      }
      const { thresholdQuantity: _removed, ...rest } = view;
      return rest;
    }
    const key = fieldRefKey(quantity);
    if (view.thresholdQuantity && fieldRefKey(view.thresholdQuantity) === key) {
      return view;
    }
    const choice = thresholdChoices(view).find((ref) => fieldRefKey(ref) === key);
    return choice ? { ...view, thresholdQuantity: copyRef(choice) } : view;
  });
}

export function withViewXray(
  workspace: MainWorkspace,
  targets: readonly number[],
  xray: boolean,
): MainWorkspace {
  return withViews(workspace, targets, (view) => {
    if ((view.xray === true) === xray) {
      return view;
    }
    const { xray: _xray, ...retained } = view;
    return xray ? { ...retained, xray: true } : retained;
  });
}
/** A Look edit (`patchLook`) applied to each targeted view, so views keep what they differ in; the Look becomes custom. */
export function withViewLookChanges(
  workspace: MainWorkspace,
  targets: readonly number[],
  changes: LookPatch,
): MainWorkspace {
  return withViews(workspace, targets, (view) => ({
    ...view,
    look: fitLook(patchLook(view.look, changes), view.subject),
    lookId: 'custom',
  }));
}
/** A preset pick replaces each targeted view's Look, fitted to its subject (Q4). */
export function withViewLook(
  workspace: MainWorkspace,
  targets: readonly number[],
  look: Look,
  lookId: string,
  showPresetId?: string,
): MainWorkspace {
  return withViews(workspace, targets, ({ showPresetId: _previousShow, ...view }) => ({
    ...view,
    look: fitLook(copyLook(look), view.subject),
    lookId,
    ...(showPresetId === undefined ? {} : { showPresetId }),
  }));
}
/** A Flow or complex subject has no contour mode to set. */
export function withArtContourMode(
  workspace: MainWorkspace,
  targets: readonly number[],
  contourMode: ArtContourMode,
): MainWorkspace {
  return withViews(workspace, targets, (view) =>
    typeOf(view.subject) === 'scalar' && (view.contourMode ?? 'field') !== contourMode
      ? { ...view, contourMode }
      : view,
  );
}
/** Each scalar subject's policy becomes `edit` of the policy it shows; Flow and complex subjects have none. */
export function withViewPolicy(
  workspace: MainWorkspace,
  targets: readonly number[],
  edit: (policy: ScalarPolicy, view: WorkspaceView) => ScalarPolicy,
): MainWorkspace {
  return withViews(workspace, targets, (view) => {
    const policy = subjectPolicy(view);
    return policy ? withPolicy(view, view.subject, edit(policy, view)) : view;
  });
}
/**
 * `view` shows `output` with its Look fitted to it (Q4). Policies of quantities the Look no longer draws go, so a new
 * output starts at Auto (fx-fztbj) while an absolute quantity it still draws keeps its own. The contour mode stays;
 * the Look panel offers Berlin on outputs that pivot at zero (fx-cykp9).
 */
function withOutput(view: WorkspaceView, output: FieldRef): WorkspaceView {
  const look = fitLook(view.look, output),
    drawn = drawnQuantities(look, output),
    kept = new Set(Object.values(drawn).map((ref) => fieldRefKey(ref)));
  return {
    ...view,
    look,
    subject: copyRef(output),
    policies: view.policies.filter((entry) => kept.has(fieldRefKey(entry.quantity))),
  };
}
/** An inspected cell on a changed view goes. */
function withoutInspectedCell(next: MainWorkspace, previous: MainWorkspace, targets: readonly number[]) {
  if (next === previous) {
    return previous;
  }
  const { viewState } = next;
  return viewState.inspectedCell && targets.includes(viewState.inspectedCell.view)
    ? { ...next, viewState: { ...viewState, inspectedCell: null } }
    : next;
}
/** Each targeted view shows `output` (`withOutput`). */
export function withSelectedOutput(
  workspace: MainWorkspace,
  targets: readonly number[],
  output: FieldRef,
): MainWorkspace {
  const next = withViews(workspace, targets, (view) =>
    fieldRefKey(view.subject) === fieldRefKey(output) && kindOf(view.subject) === kindOf(output)
      ? view
      : withOutput(view, output),
  );
  return withoutInspectedCell(next, workspace, targets);
}
/**
 * Each targeted view showing signed amplitude projects its own object at `referencePhase`. Only the output turns:
 * the threshold policy and an inspected cell stay, so a typed level follows the nodal lines (fx-p2s5n, fx-kad1u).
 */
export function withReferencePhase(
  workspace: MainWorkspace,
  targets: readonly number[],
  referencePhase: number,
): MainWorkspace {
  return withViews(workspace, targets, (view) => {
    const shown = referencePhaseOf(view.subject);
    if (shown === undefined || shown === referencePhase) {
      return view;
    }
    const subject = atReferencePhase(view.subject, referencePhase) as FieldRef;
    return { ...view, ...viewQuantities(subject, subjectPolicy(view)) };
  });
}
/** A policy edit over what a view shows: Auto level and Auto range resume together; unticking freezes the range. */
export function editedScalarPolicy(shown: ScalarPolicy, changes: Partial<ScalarPolicy>): ScalarPolicy {
  const edited = { ...shown, ...changes };
  if (changes.autoThreshold !== undefined) {
    edited.rangeMode = changes.autoThreshold
      ? 'auto'
      : shown.rangeMode === 'auto'
        ? 'manual'
        : shown.rangeMode;
  } else if (changes.rangeMode === 'auto') {
    edited.autoThreshold = true;
  }
  return edited;
}
/**
 * Adds an exact copy of `source` with a fresh id, including its contour mode and X-ray state. Returns the new view's
 * id with the workspace.
 */
export function withAddedView(
  workspace: MainWorkspace,
  source: number,
): Readonly<{ workspace: MainWorkspace; id: number }> | undefined {
  const { viewState } = workspace,
    copied = viewState.views.find((view) => view.id === source);
  if (!copied) {
    return undefined;
  }
  const id = Math.max(...viewState.views.map((view) => view.id)) + 1,
    added: WorkspaceView = { ...copyWorkspaceView(copied), id };
  return {
    id,
    workspace: {
      ...workspace,
      viewState: { ...viewState, views: [...viewState.views, added] },
    },
  };
}
/** The view Remove discards: the one selected, only while another view exists (fx-5ahfn). */
export function removableView(
  views: readonly WorkspaceView[],
  selected: readonly number[],
): number | undefined {
  return selected.length === 1 && views.length > 1 && views.some((view) => view.id === selected[0])
    ? selected[0]
    : undefined;
}
/** Keeps only the views named, discarding the rest with the probes and inspected cell on them (fx-k1geg). */
export function withRetainedViews(workspace: MainWorkspace, kept: readonly number[]): MainWorkspace {
  const { viewState } = workspace,
    views = viewState.views.filter((view) => kept.includes(view.id));
  if (views.length === viewState.views.length || views.length === 0) {
    return workspace;
  }
  const { point, line, loop } = workspace.probes,
    keptPoint = point !== null && kept.includes(point.view) ? point : null,
    keptLine = line !== null && kept.includes(line.view) ? line : null;
  return {
    ...workspace,
    viewState: {
      ...viewState,
      views,
      inspectedCell:
        viewState.inspectedCell && kept.includes(viewState.inspectedCell.view)
          ? viewState.inspectedCell
          : null,
    },
    probes: {
      point: keptPoint,
      line: keptLine,
      ...(loop && kept.includes(loop.view) && { loop }),
      recording: keptPoint === null ? false : workspace.probes.recording,
    },
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function requireRecord(value: unknown): void {
  if (!record(value)) {
    throw Error('Workspace requires an object');
  }
}
function id(value: unknown): void {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128) {
    throw Error('Invalid workspace id');
  }
}
function finite(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw Error('Workspace value must be finite');
  }
}
function between(value: unknown, min: number, max: number): void {
  finite(value);
  if (value < min || value > max) {
    throw Error(`Workspace value must be in [${min}, ${max}]`);
  }
}
function boolean(value: unknown): void {
  if (typeof value !== 'boolean') {
    throw Error('Workspace flag must be boolean');
  }
}
function oneOf(value: unknown, values: readonly string[]): void {
  if (typeof value !== 'string' || !values.includes(value)) {
    throw Error('Unsupported workspace choice');
  }
}
function sampleCount(value: unknown): void {
  between(value, 2, 1024);
  if (!Number.isSafeInteger(value)) {
    throw Error('Analysis samples must be integral');
  }
}
function scalarRef(value: unknown): asserts value is FieldRef<ScalarSelection> {
  validateFieldRef(value);
  if (kindOf(value) !== 'scalar') {
    throw Error('Scalar output required');
  }
}
function bounds(value: { min: number; max: number }): void {
  requireRecord(value);
  paletteValidateRange(value.min, value.max);
}
/** Refuses keys outside `allowed`, so an old Look shape or a stray key fails instead of riding along. */
function only(value: unknown, allowed: readonly string[]): asserts value is Record<string, unknown> {
  requireRecord(value);
  for (const key of Object.keys(value as object)) {
    if (!allowed.includes(key)) {
      throw Error(`Unknown Look setting '${key}'`);
    }
  }
}
function optional(value: unknown, check: (value: unknown) => void): void {
  if (value !== undefined) {
    check(value);
  }
}
const present = (value: unknown) => {
  if (value !== true) {
    throw Error('A toggle is true or absent');
  }
};
function hidden(value: unknown): void {
  optional(value, present);
}
function inRange(range: Readonly<{ min: number; max: number }>, integer = false) {
  return (value: unknown) => {
    between(value, range.min, range.max);
    if (integer && !Number.isInteger(value)) {
      throw Error('Look count must be integral');
    }
  };
}
function color(value: unknown): void {
  if (typeof value !== 'string') {
    throw Error('Look color must be #rrggbb');
  }
  sourceColorHex({ id: 'look-color', color: value });
}
/** A layer's or scale's quantity: a view-relative chain, or an absolute output reference. */
function quantity(value: unknown): void {
  requireRecord(value);
  if (!('from' in (value as object))) {
    validateFieldRef(value);
    return;
  }
  if ((value as Record<string, unknown>).from === 'subject-object') {
    only(value, ['from', 'output', 'kind', 'name', 'meaning', 'derive']);
    validateFieldRef({ ...value, object: '$subject' });
    return;
  }
  only(value, ['from', 'derive']);
  if (value.from !== 'view') {
    throw Error('A view-relative quantity is from the view');
  }
  if (value.derive !== undefined) {
    if (!Array.isArray(value.derive) || value.derive.length === 0 || !value.derive.every(isQuantityStep)) {
      throw Error('Unsupported quantity steps');
    }
  }
}
const layerKeys: Readonly<Record<string, readonly string[]>> = {
  field: ['draw', 'cyclicWeight', 'relief', 'schlieren', 'fadeUnresolved', 'mixMode'],
  contours: ['at', 'threshold', 'levels', 'rings'],
  arrows: ['density', 'color'],
  ribbons: [
    'follow',
    'speed',
    'count',
    'tail',
    'width',
    'opacity',
    'lifetime',
    'coloring',
    'color',
    'glow',
    'swirl',
    'strength',
    'start',
    'sourceRing',
    'point',
    'line',
    'birth',
  ],
  trails: ['seconds', 'width', 'opacity', 'color'],
  caustics: ['depth', 'index', 'strength'],
  analysis: ['grid', 'points', 'values', 'criticalPoints', 'phaseSingularities'],
};
function validateLayer(layer: Record<string, unknown>): void {
  switch (layer.kind) {
    case 'field': {
      oneOf(layer.draw, fieldDraws);
      optional(layer.cyclicWeight, (value) => oneOf(value, ['none', 'weight']));
      optional(layer.relief, (relief) => {
        only(relief, ['hidden', 'strength']);
        hidden(relief.hidden);
        optional(relief.strength, inRange(bloomSettings.relief));
      });
      optional(layer.schlieren, (schlieren) => {
        only(schlieren, ['filter', 'angle', 'cut', 'strength']);
        optional(schlieren.filter, inRange(schlierenSettings.filter, true));
        optional(schlieren.angle, inRange(schlierenSettings.angle));
        optional(schlieren.cut, inRange(schlierenSettings.cut));
        optional(schlieren.strength, inRange(schlierenSettings.strength));
      });
      optional(layer.fadeUnresolved, boolean);
      optional(layer.mixMode, (value) => {
        if (!isSourceColorMixMode(value)) {
          throw Error('Unsupported source color mixing');
        }
      });
      return;
    }
    case 'contours':
      optional(layer.at, (value) => {
        if (value !== '@grid.wet.threshold') {
          finite(value);
          const packed = Math.fround(value);
          if (!Number.isFinite(packed) || (value !== 0 && packed === 0)) {
            throw Error('Contour level must be representable as Float32');
          }
        }
      });
      optional(layer.threshold, (threshold) => {
        only(threshold, ['hidden', 'color']);
        hidden(threshold.hidden);
        optional(threshold.color, color);
      });
      optional(layer.levels, (levels) => {
        only(levels, ['hidden', 'count', 'spacing', 'style', 'colored', 'glow']);
        hidden(levels.hidden);
        optional(levels.count, inRange({ min: 2, max: 16 }, true));
        optional(levels.spacing, (value) =>
          oneOf(
            value,
            levelSpacings.map((spacing) => spacing.id),
          ),
        );
        optional(levels.style, (value) =>
          oneOf(
            value,
            levelStyles.map((style) => style.id),
          ),
        );
        optional(levels.colored, boolean);
        optional(levels.glow, inRange(bloomSettings.rings));
      });
      optional(layer.rings, (rings) => {
        only(rings, ['hidden', 'spacing', 'count', 'width', 'glow']);
        hidden(rings.hidden);
        optional(rings.spacing, inRange(offsetRingSettings.spacing));
        optional(rings.count, inRange(offsetRingSettings.count, true));
        optional(rings.width, inRange(offsetRingSettings.width));
        optional(rings.glow, inRange(offsetRingSettings.glow));
      });
      return;
    case 'arrows':
      optional(layer.density, inRange(arrowDensitySettings, true));
      optional(layer.color, color);
      return;
    case 'ribbons':
      optional(layer.follow, (value) =>
        oneOf(
          value,
          ribbonFollows.map((follow) => follow.id),
        ),
      );
      optional(layer.speed, inRange(ribbonSettings.speed));
      optional(layer.count, inRange(ribbonSettings.count, true));
      optional(layer.tail, inRange(ribbonSettings.tail, true));
      optional(layer.width, inRange(ribbonSettings.width));
      optional(layer.opacity, inRange(ribbonSettings.opacity));
      optional(layer.lifetime, inRange(ribbonSettings.lifetime));
      optional(layer.coloring, (value) =>
        oneOf(
          value,
          ribbonColorings.map((coloring) => coloring.id),
        ),
      );
      optional(layer.color, color);
      optional(layer.glow, inRange(ribbonSettings.glow));
      optional(layer.swirl, inRange(ribbonSettings.swirl));
      optional(layer.strength, inRange(ribbonSettings.strength));
      optional(layer.start, (value) =>
        oneOf(
          value,
          ribbonStarts.map((start) => start.id),
        ),
      );
      optional(layer.sourceRing, (ring) => {
        only(ring, ['inner', 'outer']);
        between(ring.inner, ribbonSettings.sourceRing.min, ribbonSettings.sourceRing.max);
        between(ring.outer, ribbonSettings.sourceRing.min, ribbonSettings.sourceRing.max);
      });
      optional(layer.point, (point) => validateProbePoint(point as ProbePoint));
      optional(layer.line, (line) => {
        if (line === '@gas.inlet') {
          return;
        }
        if (!Array.isArray(line) || line.length !== 2) {
          throw Error('A ribbon line has two ends');
        }
        line.forEach((point) => validateProbePoint(point as ProbePoint));
      });
      optional(layer.birth, (birth) => {
        requireRecord(birth);
        const value = birth as Record<string, unknown>;
        oneOf(
          value.kind,
          ribbonBirths.map((each) => each.id),
        );
        if (value.kind === 'beam') {
          only(value, ['kind', 'direction', 'speed']);
          finite(value.direction);
          between(value.speed, ribbonSettings.birthSpeed.min, ribbonSettings.birthSpeed.max);
        } else if (value.kind === 'orbit') {
          only(value, ['kind', 'sense']);
          oneOf(String(value.sense), ['1', '-1']);
        } else {
          only(value, ['kind']);
        }
      });
      return;
    case 'trails':
      optional(layer.seconds, inRange(trailSettings.seconds));
      optional(layer.width, inRange(trailSettings.width));
      optional(layer.opacity, inRange(trailSettings.opacity));
      optional(layer.color, color);
      return;
    case 'caustics':
      optional(layer.depth, inRange(causticSettings.depth));
      optional(layer.index, inRange(causticSettings.index));
      optional(layer.strength, inRange(causticSettings.strength));
      return;
    case 'analysis':
      for (const key of layerKeys.analysis!) {
        optional(layer[key], present);
      }
      return;
  }
}
/**
 * A Look: layers one per kind in canonical order, each with known settings in range; scales one per written
 * quantity; effects and frame. Anything else, including the old flat shape, is refused (AGENTS.md: evergreen).
 */
export function validateWorkspaceLook(look: Look): void {
  only(look, ['layers', 'scales', 'effects', 'frame']);
  if (!Array.isArray(look.layers)) {
    throw Error('A Look lists its layers');
  }
  let previous = -1;
  for (const layer of look.layers as unknown[]) {
    requireRecord(layer);
    const kind = (layer as { kind?: unknown }).kind,
      order = layerKinds.indexOf(kind as Look['layers'][number]['kind']);
    if (order < 0) {
      throw Error('Unknown layer kind');
    }
    if (order <= previous) {
      throw Error('Layers come one per kind, in canonical order');
    }
    previous = order;
    only(layer, [
      'kind',
      'hidden',
      ...(kind === 'trails' ? [] : ['quantity']),
      ...layerKeys[kind as string]!,
    ]);
    hidden(layer.hidden);
    optional(layer.quantity, quantity);
    validateLayer(layer);
  }
  optional(look.scales, (scales) => {
    if (!Array.isArray(scales)) {
      throw Error('Look scales are a list');
    }
    const written = new Set<string>();
    for (const scale of scales as unknown[]) {
      only(scale, [
        'quantity',
        'palette',
        'colorRange',
        'fixedBounds',
        'boost',
        'mapping',
        'gamma',
        'reversed',
        'weightBounds',
        'weightFit',
      ]);
      quantity(scale.quantity);
      const key = quantityKey(scale.quantity as Scale['quantity']);
      if (written.has(key)) {
        throw Error('One scale per quantity');
      }
      written.add(key);
      optional(scale.palette, (value) => fieldPalette(value as string));
      optional(scale.colorRange, (value) => oneOf(value, ['field', 'threshold', 'fixed']));
      optional(scale.fixedBounds, (value) => bounds(value as { min: number; max: number }));
      if (scale.colorRange === 'fixed' && scale.fixedBounds === undefined) {
        throw Error('Fixed color range requires explicit bounds');
      }
      optional(scale.boost, (value) => between(value, 0, 1));
      optional(scale.mapping, (value) => oneOf(value, ['log', 'gamma']));
      optional(scale.gamma, inRange(gammaSettings));
      optional(scale.reversed, present);
      optional(scale.weightBounds, (value) => {
        if (!Array.isArray(value) || value.length !== 2) {
          throw Error('Density bounds require two values');
        }
        paletteValidateRange(value[0], value[1]);
        if (value[0] < 0) {
          throw Error('Density bounds must be nonnegative');
        }
      });
      optional(scale.weightFit, boolean);
    }
  });
  optional(look.effects, (effects) => {
    only(effects, ['bloom', 'brightness']);
    optional(effects.bloom, (bloom) => {
      only(bloom, ['hidden', 'line', 'field', 'threshold', 'spread', 'tint']);
      hidden(bloom.hidden);
      optional(bloom.line, inRange(bloomSettings.line));
      optional(bloom.field, inRange(bloomSettings.field));
      optional(bloom.threshold, inRange(bloomSettings.threshold));
      optional(bloom.spread, inRange(bloomSettings.spread));
      optional(bloom.tint, color);
    });
    optional(effects.brightness, (brightness) => {
      only(brightness, ['value', 'at']);
      optional(brightness.value, inRange(bloomSettings.brightness));
      optional(brightness.at, (value) => oneOf(value, ['before', 'after']));
    });
  });
  optional(look.frame, (frame) => {
    only(frame, ['gridUpscale', 'objects', 'skinView', 'orbitPaths', 'readout', 'legend']);
    optional(frame.gridUpscale, (value) =>
      oneOf(
        value,
        gridUpscales.map((choice) => choice.id),
      ),
    );
    optional(frame.objects, (value) =>
      oneOf(
        value,
        objectDisplayModes.filter(({ id }) => id !== 'off').map(({ id }) => id),
      ),
    );
    optional(frame.skinView, (value) => oneOf(value, skinViews));
    for (const key of ['orbitPaths', 'readout', 'legend']) {
      optional(frame[key], present);
    }
  });
}
function validateScalarPolicy(policy: ScalarPolicy): void {
  requireRecord(policy);
  finite(policy.threshold);
  bounds(policy.bounds);
  boolean(policy.autoThreshold);
  oneOf(policy.autoRule, ['otsu', 'relative', 'zero']);
  between(policy.autoFraction, 0, 1);
  oneOf(policy.ambiguity, ambiguityRules);
  oneOf(policy.rangeMode, ['auto', 'full', 'estimated', 'stress', 'manual']);
  between(policy.attackSeconds, 0, maxAttackSeconds);
  between(policy.holdSeconds, 0, maxHoldSeconds);
  between(policy.memorySeconds, 0, maxMemorySeconds);
  if (policy.breathe !== undefined) {
    requireRecord(policy.breathe);
    between(policy.breathe.amount, 0, 1);
    between(policy.breathe.period, breathePeriodRange.min, breathePeriodRange.max);
  }
}
/** The subject and its policies: one per scalar quantity, keyed by the resolved ref (docs/layered-view.md). */
export function validateViewQuantities(view: WorkspaceView): void {
  validateFieldRef(view.subject);
  if (view.contourMode !== undefined && !artContourModes.includes(view.contourMode)) {
    throw Error('Unknown art contour mode');
  }
  if (!Array.isArray(view.policies)) {
    throw Error('A view lists its policies');
  }
  const keys = new Set<string>();
  for (const entry of view.policies) {
    requireRecord(entry);
    scalarRef(entry.quantity);
    const key = fieldRefKey(entry.quantity);
    if (keys.has(key)) {
      throw Error('One policy per quantity');
    }
    keys.add(key);
    validateScalarPolicy(entry.policy);
  }
}
export function validateSceneProvenance(provenance: SceneProvenance): void {
  requireRecord(provenance);
  if (provenance.kind === 'preset') {
    id(provenance.id);
    between(provenance.seed, 0, 0xffffffff);
    if (!Number.isInteger(provenance.seed)) {
      throw Error('Preset seed must be an unsigned 32-bit integer');
    }
  } else if (provenance.kind === 'authored') {
    oneOf(provenance.origin, ['authored', 'imported']);
  } else {
    throw Error('Invalid scene provenance');
  }
}
function validateViewState(viewState: SceneViewState): void {
  requireRecord(viewState);
  validateSceneProvenance(viewState.provenance);
  if (!Array.isArray(viewState.views) || viewState.views.length === 0) {
    throw Error('The scene needs at least one view');
  }
  const ids = new Set<number>();
  for (const view of viewState.views) {
    requireRecord(view);
    if (!Number.isSafeInteger(view.id) || view.id < 0 || ids.has(view.id)) {
      throw Error('View ids must be distinct whole numbers');
    }
    ids.add(view.id);
    validateViewQuantities(view);
    validateWorkspaceLook(view.look);
    if (view.thresholdQuantity !== undefined) {
      scalarRef(view.thresholdQuantity);
      if (withEligibleThreshold(view) !== view) {
        throw Error('The threshold quantity must be available on its view');
      }
    }
    id(view.lookId);
    optional(view.showPresetId, id);
    sampleCount(view.samples);
    if (view.fixedGrid !== undefined && view.fixedGrid !== true) {
      throw Error('Fixed grid is either absent or true');
    }
    if (view.xray !== undefined && view.xray !== true) {
      throw Error('X-ray is either absent or true');
    }
  }
  if (viewState.inspectedCell !== null) {
    requireRecord(viewState.inspectedCell);
    const cell = viewState.inspectedCell.cell;
    if (!Array.isArray(cell) || cell.length !== 2 || !Array.from(cell).every(Number.isSafeInteger)) {
      throw Error('Invalid inspected cell');
    }
    const view = viewState.views.find((candidate) => candidate.id === viewState.inspectedCell!.view);
    if (!view || typeOf(view.subject) !== 'scalar') {
      throw Error('The inspected cell needs a scalar view');
    }
  }
}
/** Finite structure and port shapes only. Joint document validation resolves ids,
 * output availability/units, selection ancestry and inspected-cell lattice bounds. */
export function validateMainWorkspace(workspace: MainWorkspace): void {
  requireRecord(workspace);
  if (workspace.scalarAggregate !== null) {
    id(workspace.scalarAggregate);
  }
  validateViewState(workspace.viewState);
  finite(workspace.brushValue);
  if (workspace.analysisPresetOverride !== undefined) {
    requireRecord(workspace.analysisPresetOverride);
    if (workspace.analysisPresetOverride.preset !== 'contour-lab') {
      throw Error('Invalid analysis preset override');
    }
    sampleCount(workspace.analysisPresetOverride.samples);
  }
  boolean(workspace.keepCurrentLook);
  requireRecord(workspace.camera);
  between(workspace.camera.x, -viewCenterLimit, viewCenterLimit);
  between(workspace.camera.y, -viewCenterLimit, viewCenterLimit);
  between(workspace.camera.zoom, viewZoomRange.min, viewZoomRange.max);
  optional(workspace.camera.tilt, (tilt) => {
    requireRecord(tilt);
    only(tilt, ['turn', 'pitch', 'height', 'cloud', 'round']);
    between(tilt.turn, -Math.PI, Math.PI);
    between(tilt.pitch, 0, tiltPitchLimit);
    between(tilt.height, tiltHeightRange.min, tiltHeightRange.max);
    const own = sceneTilt(workspace);
    if (!own || !own.cloud !== !tilt.cloud || own.round !== tilt.round) {
      throw Error('This scene has no such tilted view');
    }
    optional(tilt.cloud, (cloud) => {
      requireRecord(cloud);
      only(cloud, ['reach', 'share', 'whole', 'opened']);
      if (cloud.reach !== own.cloud!.reach || (cloud.whole !== undefined && cloud.whole !== true)) {
        throw Error('Invalid electron cloud');
      }
      between(cloud.share, cloudShareRange.min, cloudShareRange.max);
      optional(cloud.opened, (opened) => between(opened, 0, 1));
    });
  });
  requireRecord(workspace.playback);
  boolean(workspace.playback.playing);
  between(workspace.playback.speed, speedRange.min, speedRange.max);
  if (workspace.playback.loop !== undefined) {
    between(workspace.playback.loop, loopRange.min, loopRange.max);
  }
  oneOf(workspace.tool, [
    'pan',
    'edit',
    'paint',
    'inspect',
    'point',
    'line',
    'loop',
    'ribbon-point',
    'ribbon-line',
    'touch',
  ]);
  boolean(workspace.editHandles);
  boolean(workspace.diagram);
  if (!Array.isArray(workspace.selection)) {
    throw Error('Selection must be an array');
  }
  for (const selected of workspace.selection) {
    id(selected);
  }
  if (new Set(workspace.selection).size !== workspace.selection.length) {
    throw Error('Duplicate selection');
  }
  const probes = workspace.probes;
  requireRecord(probes);
  boolean(probes.recording);
  const probeView = (view: number) => {
    if (!activeViews(workspace).some((candidate) => candidate.id === view)) {
      throw Error('A probe names a view the scene lacks');
    }
  };
  if (probes.point !== null) {
    requireRecord(probes.point);
    probeView(probes.point.view);
    validateProbePoint(probes.point.position);
  }
  if (probes.loop !== undefined) {
    requireRecord(probes.loop);
    probeView(probes.loop.view);
    if (!loopVerticesValid(probes.loop.vertices)) {
      throw Error('A Loop probe needs a closed simple polygon with 3–32 finite vertices');
    }
  }
  if (probes.line !== null) {
    requireRecord(probes.line);
    probeView(probes.line.view);
    validateProbePoint(probes.line.start);
    validateProbePoint(probes.line.end);
    if (probes.line.quantity !== undefined) {
      scalarRef(probes.line.quantity);
      if (withEligibleLineProbe(workspace) !== workspace) {
        throw Error('The line probe quantity must be drawn by its view');
      }
    }
  }
}

/** Joint authored admission, without evaluating fields or inventing an effective runtime lattice. */
export function validateMainWorkspaceBindings(
  document: FieldDocument,
  workspace: MainWorkspace,
): ReadonlyMap<string, FieldObjectDefinition> {
  validateMainWorkspace(workspace);
  const index = validateFieldDocument(document);
  validateAdmittedWorkspaceBindings(document, workspace, index);
  return index;
}

/** Resolve small view intents against an already admitted tree, without rescanning authored samples. */
export function validateAdmittedWorkspaceBindings(
  document: FieldDocument,
  workspace: MainWorkspace,
  index: ReadonlyMap<string, FieldObjectDefinition>,
): void {
  validateMainWorkspace(workspace);
  if (workspace.scalarAggregate !== null) {
    const scalar = document.root.children.find((node) => node.id === workspace.scalarAggregate);
    if (scalar?.kind !== 'group' || scalar.aggregate?.kind !== 'scalar') {
      throw Error('The designated scalar aggregate must be a scalar group in the scene root');
    }
  }
  for (const view of workspace.viewState.views) {
    fieldOutputUnits(index, view.subject);
    if (view.thresholdQuantity) {
      fieldOutputUnits(index, view.thresholdQuantity);
    }
  }
  const selected = new Set(workspace.selection);
  for (const id of selected) {
    if (id === document.root.id) {
      throw Error('The document root cannot be selected');
    }
    if (!index.has(id)) {
      throw Error(`Unknown selected object '${id}'`);
    }
  }
  const checkAntichain = (node: FieldObjectDefinition, selectedAncestor: boolean): void => {
    const isSelected = selected.has(node.id);
    if (isSelected && selectedAncestor) {
      throw Error('Selection must be an antichain');
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        checkAntichain(child, selectedAncestor || isSelected);
      }
    }
  };
  checkAntichain(document.root, false);
  // Paint addressing uses the admitted painted producer's data layout. Cell bounds depend on
  // each output's effective runtime lattice, not that data layout or the analysis preference.
}
