import { defaultAutoTimes, maxAttackSeconds, maxHoldSeconds, maxMemorySeconds } from '../auto-threshold';
import { isSourceColorMixMode, sourceColorHex } from '../colors';
import {
  bloomSettings,
  copyFlowAppearance,
  copyLook,
  copyPhaseDensityAppearance,
  levelSpacings,
  levelStyles,
  ribbonColorings,
  ribbonFollows,
  ribbonSettings,
  type FieldView,
  type FlowAppearance,
  type LookSettings,
  type PhaseDensityAppearance,
} from '../looks';
import { fieldPalette, paletteValidateRange } from '../palettes';
import type { SceneDefinition } from '../scenes';
import {
  fieldOutputUnits,
  validateFieldDocument,
  type ExperimentReferences,
  type FieldDocument,
  type FieldObjectDefinition,
} from './field-document';
import {
  fieldRefKey,
  validateFieldRef,
  type AmplitudeSelection,
  type FieldRef,
  type ScalarSelection,
  type VelocitySelection,
} from './field-output';
import { validateProbePoint, type ProbePoint } from './scalar-probes';
import { viewCenterLimit, viewZoomRange } from './view-transform';

/** How art draws a scalar view's threshold line: per-pixel field lines, or real marching squares segments. */
export type ArtContourMode = 'field' | 'marching-squares';
export const artContourModes: readonly ArtContourMode[] = ['field', 'marching-squares'];
export type ViewBinding =
  | Readonly<{
      kind: 'scalar';
      output: FieldRef<ScalarSelection>;
      shadingOverride?: FieldView;
      contourMode?: ArtContourMode;
    }>
  | Readonly<{ kind: 'velocity'; output: FieldRef<VelocitySelection>; appearance: FlowAppearance }>
  | (Readonly<{ kind: 'phase-density'; output: FieldRef<AmplitudeSelection> }> & PhaseDensityAppearance);
export type ScalarOutputPolicy = Readonly<
  Pick<
    SceneDefinition,
    'threshold' | 'autoThreshold' | 'autoRule' | 'autoFraction' | 'bounds' | 'ambiguity'
  > & {
    output: FieldRef<ScalarSelection>;
    rangeMode: 'auto' | 'full' | 'estimated' | 'stress' | 'manual';
    /** Auto's times in scene seconds: see defaultAutoTimes. */
    attackSeconds: number;
    holdSeconds: number;
    memorySeconds: number;
  }
>;
export type SceneProvenance =
  | Readonly<{ kind: 'preset'; id: string; seed: number }>
  | Readonly<{ kind: 'authored'; origin: 'authored' | 'imported' }>;
export type ModeWorkspace = Readonly<{
  provenance: SceneProvenance;
  look: LookSettings;
  lookId: string;
  primary: ViewBinding;
  comparison: ViewBinding | null;
  inspectedCell: Readonly<{ output: FieldRef<ScalarSelection>; cell: readonly [number, number] }> | null;
}>;
export type ProbeWorkspace = Readonly<{
  point: Readonly<{ output: FieldRef; position: ProbePoint }> | null;
  line: Readonly<{ output: FieldRef; start: ProbePoint; end: ProbePoint }> | null;
  recording: boolean;
}>;
export type MainWorkspace = Readonly<{
  experiments: ExperimentReferences & Readonly<{ active: 'painted' | 'living' }>;
  modes: Readonly<{
    painted: ModeWorkspace & Readonly<{ brushValue: number; preset: string }>;
    living: ModeWorkspace;
  }>;
  preferredAnalysisSamples: number;
  analysisPresetOverride?: Readonly<{ preset: 'contour-lab'; samples: number }>;
  /** The grid is the rectangle that fills the window at zoom 1, instead of following the view. */
  fixedGrid?: true;
  /** X-ray: the real marching squares over any Look, on every scalar view (`xrayLook`). */
  xray?: true;
  keepCurrentLook: boolean;
  scalarPolicies: readonly ScalarOutputPolicy[];
  camera: Readonly<{ x: number; y: number; zoom: number }>;
  playback: Readonly<{ playing: boolean; speed: number }>;
  tool: 'pan' | 'edit' | 'inspect' | 'point' | 'line';
  editHandles: boolean;
  diagram: boolean;
  selection: readonly string[];
  probes: ProbeWorkspace;
}>;

function copyRef<S extends ScalarSelection | VelocitySelection | AmplitudeSelection>(
  ref: FieldRef<S>,
): FieldRef<S> {
  return { ...ref, ...('projection' in ref ? { projection: { ...ref.projection } } : {}) };
}
export function copyViewBinding(view: ViewBinding): ViewBinding {
  switch (view.kind) {
    case 'scalar':
      return {
        kind: view.kind,
        output: copyRef(view.output),
        ...(view.shadingOverride === undefined ? {} : { shadingOverride: view.shadingOverride }),
        ...(view.contourMode === undefined ? {} : { contourMode: view.contourMode }),
      };
    case 'velocity':
      return {
        kind: view.kind,
        output: copyRef(view.output),
        appearance: copyFlowAppearance(view.appearance),
      };
    case 'phase-density':
      return { kind: view.kind, output: copyRef(view.output), ...copyPhaseDensityAppearance(view) };
  }
}
export function copyModeWorkspace(mode: ModeWorkspace): ModeWorkspace {
  return {
    provenance:
      mode.provenance.kind === 'preset'
        ? { kind: 'preset', id: mode.provenance.id, seed: mode.provenance.seed }
        : { kind: 'authored', origin: mode.provenance.origin },
    look: copyLook(mode.look),
    lookId: mode.lookId,
    primary: copyViewBinding(mode.primary),
    comparison: mode.comparison === null ? null : copyViewBinding(mode.comparison),
    inspectedCell:
      mode.inspectedCell === null
        ? null
        : { output: copyRef(mode.inspectedCell.output), cell: [...mode.inspectedCell.cell] },
  };
}
export function copyMainWorkspace(workspace: MainWorkspace): MainWorkspace {
  const { experiments, modes, probes } = workspace;
  return {
    experiments: {
      painted: experiments.painted,
      living: experiments.living,
      scalarAggregate: experiments.scalarAggregate,
      active: experiments.active,
    },
    modes: {
      painted: {
        ...copyModeWorkspace(modes.painted),
        brushValue: modes.painted.brushValue,
        preset: modes.painted.preset,
      },
      living: copyModeWorkspace(modes.living),
    },
    preferredAnalysisSamples: workspace.preferredAnalysisSamples,
    ...(workspace.analysisPresetOverride === undefined
      ? {}
      : {
          analysisPresetOverride: {
            preset: workspace.analysisPresetOverride.preset,
            samples: workspace.analysisPresetOverride.samples,
          },
        }),
    ...(workspace.fixedGrid === undefined ? {} : { fixedGrid: true as const }),
    ...(workspace.xray === undefined ? {} : { xray: true as const }),
    keepCurrentLook: workspace.keepCurrentLook,
    scalarPolicies: workspace.scalarPolicies.map((policy) => ({
      output: copyRef(policy.output),
      threshold: policy.threshold,
      autoThreshold: policy.autoThreshold,
      autoRule: policy.autoRule,
      autoFraction: policy.autoFraction,
      bounds: { ...policy.bounds },
      ambiguity: policy.ambiguity,
      rangeMode: policy.rangeMode,
      attackSeconds: policy.attackSeconds,
      holdSeconds: policy.holdSeconds,
      memorySeconds: policy.memorySeconds,
    })),
    camera: { x: workspace.camera.x, y: workspace.camera.y, zoom: workspace.camera.zoom },
    playback: { playing: workspace.playback.playing, speed: workspace.playback.speed },
    tool: workspace.tool,
    editHandles: workspace.editHandles,
    diagram: workspace.diagram,
    selection: [...workspace.selection],
    probes: {
      recording: probes.recording,
      point:
        probes.point === null
          ? null
          : { output: copyRef(probes.point.output), position: [...probes.point.position] },
      line:
        probes.line === null
          ? null
          : { output: copyRef(probes.line.output), start: [...probes.line.start], end: [...probes.line.end] },
    },
  };
}

export function defaultScalarOutputPolicy(output: FieldRef<ScalarSelection>): ScalarOutputPolicy {
  return {
    output: copyRef(output),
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
export function defaultModeWorkspace(
  output: FieldRef<ScalarSelection> | ViewBinding,
  look: LookSettings,
): ModeWorkspace {
  const primary: ViewBinding =
    'object' in output ? { kind: 'scalar', output: copyRef(output) } : copyViewBinding(output);
  return {
    provenance: { kind: 'authored', origin: 'authored' },
    look: copyLook(look),
    lookId: 'recommended',
    primary,
    comparison: null,
    inspectedCell: null,
  };
}
/** Callers supply actual branch ids and full Look profiles; defaults never infer a catalog identity. */
export function defaultMainWorkspace(
  experiments: ExperimentReferences,
  looks: Readonly<{ painted: LookSettings; living: LookSettings }>,
  livingOutput?: ViewBinding,
): MainWorkspace {
  const painted: FieldRef<ScalarSelection> = { object: experiments.painted, kind: 'scalar', output: 'value' };
  const living: ViewBinding =
    experiments.scalarAggregate !== null
      ? { kind: 'scalar', output: { object: experiments.scalarAggregate, kind: 'scalar', output: 'value' } }
      : (livingOutput ??
        (() => {
          throw Error('An explicit Living output is required without a scalar aggregate');
        })());
  const workspace: MainWorkspace = {
    experiments: { ...experiments, active: 'living' },
    modes: {
      painted: { ...defaultModeWorkspace(painted, looks.painted), brushValue: 1, preset: 'islands' },
      living: defaultModeWorkspace(living, looks.living),
    },
    preferredAnalysisSamples: 64,
    keepCurrentLook: false,
    scalarPolicies: [
      defaultScalarOutputPolicy(painted),
      ...(living.kind === 'scalar' ? [defaultScalarOutputPolicy(living.output)] : []),
    ],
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
/** Requested analysis only; family/device caps and authored data layouts have other owners. */
export function requestedAnalysisSamples(workspace: MainWorkspace): number {
  return workspace.analysisPresetOverride?.samples ?? workspace.preferredAnalysisSamples;
}
export function withPreferredAnalysisSamples(workspace: MainWorkspace, samples: number): MainWorkspace {
  sampleCount(samples);
  const { analysisPresetOverride: _override, ...retained } = workspace;
  return { ...retained, preferredAnalysisSamples: samples };
}

// Named intent reducers: pure workspace rewrites, tested without a session. A reducer whose intent
// does not apply returns its input, so callers can skip an update by identity.
export function withActiveExperiment(workspace: MainWorkspace, active: 'painted' | 'living'): MainWorkspace {
  return {
    ...workspace,
    experiments: { ...workspace.experiments, active },
    selection: [],
    probes: { point: null, line: null, recording: false },
  };
}
export function withPlaying(workspace: MainWorkspace, playing: boolean): MainWorkspace {
  return { ...workspace, playback: { ...workspace.playback, playing } };
}
/** Playback Speed, in scene seconds per wall second; the frame loop reaches it up to its per-frame scene-time cap. */
export const speedRange = { min: 0.1, max: 100 } as const;
export function withSpeed(workspace: MainWorkspace, speed: number): MainWorkspace {
  return { ...workspace, playback: { ...workspace.playback, speed } };
}
export function withTool(workspace: MainWorkspace, tool: MainWorkspace['tool']): MainWorkspace {
  return { ...workspace, tool };
}
export function withZoom(workspace: MainWorkspace, zoom: number): MainWorkspace {
  return { ...workspace, camera: { ...workspace.camera, zoom } };
}
export function withFittedCamera(workspace: MainWorkspace): MainWorkspace {
  return { ...workspace, camera: { x: 0.5, y: 0.5, zoom: 1 } };
}
export function withKeepCurrentLook(workspace: MainWorkspace, keepCurrentLook: boolean): MainWorkspace {
  return { ...workspace, keepCurrentLook };
}
export function withEditHandles(workspace: MainWorkspace, editHandles: boolean): MainWorkspace {
  return { ...workspace, editHandles };
}
export function withFixedGrid(workspace: MainWorkspace, fixed: boolean): MainWorkspace {
  const { fixedGrid: _fixed, ...retained } = workspace;
  return fixed ? { ...retained, fixedGrid: true } : retained;
}
export function withXray(workspace: MainWorkspace, xray: boolean): MainWorkspace {
  const { xray: _xray, ...retained } = workspace;
  return xray ? { ...retained, xray: true } : retained;
}
export function withDiagram(workspace: MainWorkspace, diagram: boolean): MainWorkspace {
  return { ...workspace, diagram };
}
export function withBrushValue(workspace: MainWorkspace, brushValue: number): MainWorkspace {
  return { ...workspace, modes: { ...workspace.modes, painted: { ...workspace.modes.painted, brushValue } } };
}
/** Enabling copies the active primary binding, reusing a retained comparison; a scalar B starts with A's shading and the other contour mode. */
export function withComparison(workspace: MainWorkspace, enabled: boolean): MainWorkspace {
  const active = workspace.experiments.active,
    mode = workspace.modes[active],
    primary = copyViewBinding(mode.primary);
  const comparison = enabled
    ? (mode.comparison ??
      (primary.kind === 'scalar'
        ? {
            kind: 'scalar' as const,
            output: primary.output,
            contourMode:
              (primary.contourMode ?? 'field') === 'field'
                ? ('marching-squares' as const)
                : ('field' as const),
          }
        : primary))
    : null;
  return { ...workspace, modes: { ...workspace.modes, [active]: { ...mode, comparison } } };
}
export function withComparisonShading(workspace: MainWorkspace, shadingOverride: FieldView): MainWorkspace {
  const active = workspace.experiments.active,
    mode = workspace.modes[active];
  return mode.comparison?.kind === 'scalar'
    ? {
        ...workspace,
        modes: {
          ...workspace.modes,
          [active]: { ...mode, comparison: { ...mode.comparison, shadingOverride } },
        },
      }
    : workspace;
}
/** Each side of the split view keeps its own contour mode; a non-scalar side has none. */
export function withArtContourMode(
  workspace: MainWorkspace,
  contourMode: ArtContourMode,
  side: 'primary' | 'comparison',
): MainWorkspace {
  const active = workspace.experiments.active,
    mode = workspace.modes[active],
    view = mode[side];
  return view?.kind === 'scalar'
    ? { ...workspace, modes: { ...workspace.modes, [active]: { ...mode, [side]: { ...view, contourMode } } } }
    : workspace;
}
export function withLookSettings(
  workspace: MainWorkspace,
  mode: 'painted' | 'living',
  look: LookSettings,
  lookId: string,
): MainWorkspace {
  return { ...workspace, modes: { ...workspace.modes, [mode]: { ...workspace.modes[mode], look, lookId } } };
}
/** Replaces the output's policy with an edit built from the values shown, so the workspace stores what's shown. */
export function withEditedScalarPolicy(workspace: MainWorkspace, edited: ScalarOutputPolicy): MainWorkspace {
  const key = fieldRefKey(edited.output);
  return workspace.scalarPolicies.some((policy) => fieldRefKey(policy.output) === key)
    ? {
        ...workspace,
        scalarPolicies: workspace.scalarPolicies.map((policy) =>
          fieldRefKey(policy.output) === key ? edited : policy,
        ),
      }
    : workspace;
}
/** Binds the active mode to an output with that family's default view, and adds a scalar's default policy. */
export function withSelectedOutput(workspace: MainWorkspace, output: FieldRef): MainWorkspace {
  const active = workspace.experiments.active,
    mode = workspace.modes[active];
  const primary: ViewBinding =
    output.kind === 'scalar'
      ? { kind: 'scalar', output }
      : output.kind === 'complex'
        ? { kind: 'phase-density', output, densityBounds: [0, 1] }
        : {
            kind: 'velocity',
            output,
            appearance: { arrows: true, arrowDensity: 3, arrowColor: '#75f1d1' },
          };
  return {
    ...workspace,
    modes: { ...workspace.modes, [active]: { ...mode, primary, inspectedCell: null } },
    scalarPolicies:
      output.kind === 'scalar' &&
      !workspace.scalarPolicies.some((policy) => fieldRefKey(policy.output) === fieldRefKey(output))
        ? [...workspace.scalarPolicies, defaultScalarOutputPolicy(output)]
        : workspace.scalarPolicies,
  };
}
export function withFittedThreshold(workspace: MainWorkspace, output: FieldRef): MainWorkspace {
  const policy = workspace.scalarPolicies.find(
    (candidate) => fieldRefKey(candidate.output) === fieldRefKey(output),
  );
  return policy
    ? {
        ...workspace,
        scalarPolicies: workspace.scalarPolicies.map((candidate) =>
          candidate === policy ? { ...policy, rangeMode: 'auto', autoThreshold: true } : candidate,
        ),
      }
    : workspace;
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
function shading(value: unknown): void {
  oneOf(value, ['shadingNone', 'solid', 'heatmap', 'mix', 'phase', 'direction']);
}
function scalarRef(value: unknown): asserts value is FieldRef<ScalarSelection> {
  validateFieldRef(value);
  if (value.kind !== 'scalar') {
    throw Error('Scalar output required');
  }
}
function bounds(value: { min: number; max: number }): void {
  requireRecord(value);
  paletteValidateRange(value.min, value.max);
}
export function validateWorkspaceLook(look: LookSettings): void {
  requireRecord(look);
  shading(look.shading);
  fieldPalette(look.palette);
  oneOf(look.colorRange, ['field', 'threshold', 'fixed']);
  if (look.cyclicIntensity !== undefined) {
    oneOf(look.cyclicIntensity, ['validity', 'magnitude']);
  }
  if (look.fixedColorBounds !== undefined) {
    bounds(look.fixedColorBounds);
  }
  if (look.colorRange === 'fixed' && look.fixedColorBounds === undefined) {
    throw Error('Fixed colors require bounds');
  }
  between(look.levelCount, 2, 16);
  if (!Number.isInteger(look.levelCount)) {
    throw Error('Level count must be integral');
  }
  between(look.arrowDensity, 1, 5);
  if (!Number.isInteger(look.arrowDensity)) {
    throw Error('Arrow density must be integral');
  }
  between(look.colorBoost, 0, 1);
  if (!isSourceColorMixMode(look.mixMode)) {
    throw Error('Invalid color mixing');
  }
  boolean(look.coloredLevels);
  if (look.levelSpacing !== undefined) {
    oneOf(
      look.levelSpacing,
      levelSpacings.map((spacing) => spacing.id),
    );
  }
  if (look.levelStyle !== undefined) {
    oneOf(
      look.levelStyle,
      levelStyles.map((style) => style.id),
    );
  }
  for (const effect of [look.relief, look.bloom, look.colorScale, look.particles]) {
    if (effect !== undefined) {
      boolean(effect);
    }
  }
  for (const [key, range] of [
    ['bloomLine', bloomSettings.line],
    ['bloomField', bloomSettings.field],
    ['bloomThreshold', bloomSettings.threshold],
    ['bloomSpread', bloomSettings.spread],
    ['bloomRings', bloomSettings.rings],
    ['brightness', bloomSettings.brightness],
    ['reliefStrength', bloomSettings.relief],
    ['ribbonSpeed', ribbonSettings.speed],
    ['ribbonCount', ribbonSettings.count],
    ['ribbonTail', ribbonSettings.tail],
    ['ribbonWidth', ribbonSettings.width],
    ['ribbonOpacity', ribbonSettings.opacity],
    ['ribbonLifetime', ribbonSettings.lifetime],
    ['ribbonGlow', ribbonSettings.glow],
    ['ribbonSwirl', ribbonSettings.swirl],
  ] as const) {
    if (look[key] !== undefined) {
      between(look[key], range.min, range.max);
    }
  }
  for (const count of [look.ribbonCount, look.ribbonTail]) {
    if (count !== undefined && !Number.isInteger(count)) {
      throw Error('Ribbon count and tail must be integral');
    }
  }
  if (look.ribbonFollow !== undefined) {
    oneOf(
      look.ribbonFollow,
      ribbonFollows.map((follow) => follow.id),
    );
  }
  if (look.ribbonColoring !== undefined) {
    oneOf(
      look.ribbonColoring,
      ribbonColorings.map((coloring) => coloring.id),
    );
  }
  if (look.ribbonColor !== undefined) {
    sourceColorHex({ id: 'ribbon-color', color: look.ribbonColor });
  }
  if (look.bloomTint !== undefined) {
    sourceColorHex({ id: 'bloom-tint', color: look.bloomTint });
  }
  if (look.contourColor !== undefined) {
    sourceColorHex({ id: 'contour-color', color: look.contourColor });
  }
  if (look.brightnessAt !== undefined) {
    oneOf(look.brightnessAt, ['before', 'after']);
  }
  boolean(look.levels);
  boolean(look.gradient);
  requireRecord(look.overlays);
  for (const key of ['contour', 'grid', 'points', 'values', 'markers', 'orbitPaths'] as const) {
    boolean(look.overlays[key]);
  }
}
export function validateViewBinding(view: ViewBinding, comparison = false): void {
  requireRecord(view);
  validateFieldRef(view.output);
  switch (view.kind) {
    case 'scalar':
      scalarRef(view.output);
      if (view.shadingOverride !== undefined) {
        if (!comparison) {
          throw Error('Primary scalar shading belongs to the shared Look');
        }
        shading(view.shadingOverride);
      }
      if (view.contourMode !== undefined && !artContourModes.includes(view.contourMode)) {
        throw Error('Unknown art contour mode');
      }
      return;
    case 'velocity': {
      if (view.output.kind !== 'vector') {
        throw Error('Velocity view requires velocity output');
      }
      const appearance = view.appearance;
      requireRecord(appearance);
      boolean(appearance.arrows);
      finite(appearance.arrowDensity);
      if (appearance.arrowDensity <= 0) {
        throw Error('Flow arrow density must be positive');
      }
      sourceColorHex({ id: 'flow-arrow', color: appearance.arrowColor });
      if (typeof appearance.arrowColor !== 'string') {
        throw Error('Flow arrow color required');
      }
      return;
    }
    case 'phase-density':
      if (view.output.kind !== 'complex') {
        throw Error('Phase-density view requires amplitude output');
      }
      if (!Array.isArray(view.densityBounds) || view.densityBounds.length !== 2) {
        throw Error('Density bounds require two values');
      }
      paletteValidateRange(view.densityBounds[0], view.densityBounds[1]);
      if (view.densityBounds[0] < 0) {
        throw Error('Density bounds must be nonnegative');
      }
      return;
    default:
      throw Error('Unsupported view binding');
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
function validateMode(mode: ModeWorkspace): void {
  requireRecord(mode);
  validateSceneProvenance(mode.provenance);
  validateWorkspaceLook(mode.look);
  id(mode.lookId);
  validateViewBinding(mode.primary);
  if (mode.comparison !== null) {
    validateViewBinding(mode.comparison, true);
  }
  if (mode.inspectedCell !== null) {
    requireRecord(mode.inspectedCell);
    scalarRef(mode.inspectedCell.output);
    const cell = mode.inspectedCell.cell;
    if (!Array.isArray(cell) || cell.length !== 2 || !Array.from(cell).every(Number.isSafeInteger)) {
      throw Error('Invalid inspected cell');
    }
  }
}
/** Finite structure and port shapes only. Joint document validation resolves ids, branch membership,
 * output availability/units, selection ancestry and inspected-cell lattice bounds. */
export function validateMainWorkspace(workspace: MainWorkspace): void {
  requireRecord(workspace);
  requireRecord(workspace.experiments);
  const experiments = workspace.experiments;
  id(experiments.painted);
  id(experiments.living);
  if (experiments.scalarAggregate !== null) {
    id(experiments.scalarAggregate);
  }
  const experimentIds = [experiments.painted, experiments.living];
  if (experiments.scalarAggregate !== null) {
    experimentIds.push(experiments.scalarAggregate);
  }
  if (new Set(experimentIds).size !== experimentIds.length) {
    throw Error('Experiment references must be distinct');
  }
  oneOf(experiments.active, ['painted', 'living']);
  requireRecord(workspace.modes);
  validateMode(workspace.modes.painted);
  validateMode(workspace.modes.living);
  finite(workspace.modes.painted.brushValue);
  id(workspace.modes.painted.preset);
  sampleCount(workspace.preferredAnalysisSamples);
  if (workspace.fixedGrid !== undefined && workspace.fixedGrid !== true) {
    throw Error('Fixed grid is either absent or true');
  }
  if (workspace.xray !== undefined && workspace.xray !== true) {
    throw Error('X-ray is either absent or true');
  }
  if (workspace.analysisPresetOverride !== undefined) {
    requireRecord(workspace.analysisPresetOverride);
    if (workspace.analysisPresetOverride.preset !== 'contour-lab') {
      throw Error('Invalid analysis preset override');
    }
    sampleCount(workspace.analysisPresetOverride.samples);
  }
  boolean(workspace.keepCurrentLook);
  if (!Array.isArray(workspace.scalarPolicies)) {
    throw Error('Scalar policies must be an array');
  }
  const refs = new Set<string>();
  for (const policy of workspace.scalarPolicies) {
    requireRecord(policy);
    scalarRef(policy.output);
    const key = fieldRefKey(policy.output);
    if (refs.has(key)) {
      throw Error('Duplicate scalar output policy');
    }
    refs.add(key);
    finite(policy.threshold);
    bounds(policy.bounds);
    boolean(policy.autoThreshold);
    oneOf(policy.autoRule, ['otsu', 'relative', 'zero']);
    between(policy.autoFraction, 0, 1);
    oneOf(policy.ambiguity, ['center', 'high', 'low']);
    oneOf(policy.rangeMode, ['auto', 'full', 'estimated', 'stress', 'manual']);
    between(policy.attackSeconds, 0, maxAttackSeconds);
    between(policy.holdSeconds, 0, maxHoldSeconds);
    between(policy.memorySeconds, 0, maxMemorySeconds);
  }
  requireRecord(workspace.camera);
  between(workspace.camera.x, -viewCenterLimit, viewCenterLimit);
  between(workspace.camera.y, -viewCenterLimit, viewCenterLimit);
  between(workspace.camera.zoom, viewZoomRange.min, viewZoomRange.max);
  requireRecord(workspace.playback);
  boolean(workspace.playback.playing);
  between(workspace.playback.speed, speedRange.min, speedRange.max);
  oneOf(workspace.tool, ['pan', 'edit', 'inspect', 'point', 'line']);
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
  if (probes.point !== null) {
    requireRecord(probes.point);
    validateFieldRef(probes.point.output);
    validateProbePoint(probes.point.position);
  }
  if (probes.line !== null) {
    requireRecord(probes.line);
    validateFieldRef(probes.line.output);
    validateProbePoint(probes.line.start);
    validateProbePoint(probes.line.end);
  }
}

/** Joint authored admission, without evaluating fields or inventing an effective runtime lattice. */
export function validateMainWorkspaceBindings(
  document: FieldDocument,
  workspace: MainWorkspace,
): ReadonlyMap<string, FieldObjectDefinition> {
  validateMainWorkspace(workspace);
  const index = validateFieldDocument(document, workspace.experiments);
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
  const painted = index.get(workspace.experiments.painted)!;
  const living = index.get(workspace.experiments.living)!;
  const active = workspace.experiments.active === 'painted' ? painted : living;
  const contains = (branch: FieldObjectDefinition, id: string): boolean =>
    branch.id === id || (branch.kind === 'group' && branch.children.some((child) => contains(child, id)));
  const outputInBranch = (output: FieldRef, branch: FieldObjectDefinition): void => {
    fieldOutputUnits(index, output);
    if (!contains(branch, output.object)) {
      throw Error(`Output '${output.object}' is outside experiment '${branch.id}'`);
    }
  };
  for (const [mode, branch] of [
    ['painted', painted],
    ['living', living],
  ] as const) {
    const retained = workspace.modes[mode];
    outputInBranch(retained.primary.output, branch);
    if (retained.comparison !== null) {
      outputInBranch(retained.comparison.output, branch);
    }
    if (retained.inspectedCell !== null) {
      outputInBranch(retained.inspectedCell.output, branch);
    }
  }
  // Policies belong to their output's retained branch, including inactive outputs.
  for (const policy of workspace.scalarPolicies) {
    fieldOutputUnits(index, policy.output);
    if (!contains(painted, policy.output.object) && !contains(living, policy.output.object)) {
      throw Error(`Policy output '${policy.output.object}' is outside the retained experiments`);
    }
  }
  if (workspace.probes.point !== null) {
    outputInBranch(workspace.probes.point.output, active);
  }
  if (workspace.probes.line !== null) {
    outputInBranch(workspace.probes.line.output, active);
  }
  const selected = new Set(workspace.selection);
  for (const id of selected) {
    if (id === document.root.id) {
      throw Error('The document root cannot be selected');
    }
    if (!index.has(id)) {
      throw Error(`Unknown selected object '${id}'`);
    }
    if (!contains(active, id)) {
      throw Error(`Selected object '${id}' is outside the active experiment`);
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
  checkAntichain(active, false);
  // Paint addressing uses the admitted painted producer's data layout. Cell bounds depend on
  // each output's effective runtime lattice, not that data layout or the analysis preference.
}
