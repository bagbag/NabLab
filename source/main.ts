import { defaultAutoThresholdConfig, updateAutoThreshold } from './auto-threshold.ts';
import type { AutoThresholdConfig, AutoThresholdRule, AutoThresholdState } from './auto-threshold.ts';
import { sourceColorHex, sourceColorPalette } from './colors.ts';
import type { SourceColorMixMode } from './colors.ts';
import {
  addCompositionNode,
  advanceComposition,
  composeCompositionFrames,
  compositionActorEvaluate,
  compositionActorRadius,
  compositionTransformPoint,
  compositionTransformVector,
  compositionWorldEntries,
  deleteCompositionNodes,
  findCompositionNode,
  groupCompositionNodes,
  groupNode,
  identityCompositionFrame,
  inverseCompositionFrame,
  mapComposition,
  reparentCompositionNode,
  resolveCompositionMotion,
  sourceNode,
  transformCompositionOrbit,
  transformCompositionWander,
  ungroupCompositionNode,
  updateCompositionNode,
  worldCompositionSource,
} from './composition.ts';
import type {
  CompositionFrame,
  CompositionMotion,
  CompositionNode,
  CompositionWorldEntry,
  GroupNode,
  ResolvedCompositionMotion,
  SourceNode,
} from './composition.ts';
import FieldWorker from './field-worker.ts?worker';
import { defaultMotionSettings, sourceFormulas } from './field.ts';
import type { CombineMethod, FieldSource, MotionMode, MotionSettings } from './field.ts';
import { copyLook, createLook, lookAvailable, lookKeys, lookPresets, paletteDefaultBounds } from './looks.ts';
import type { FieldView, LookSettings } from './looks.ts';
import { fieldPalette, fieldPalettes, paletteColor, paletteGradient, paletteIndexer } from './palettes.ts';
import { deriveCompositionBounds } from './ranges.ts';
import { createFieldSampler } from './sampler.ts';
import { createScene, scenePresets } from './scenes.ts';
import type { SceneDefinition } from './scenes.ts';
import {
  contourCell,
  createGradientSampler,
  extractLevelContours,
  fieldDirections,
  fittedFieldRange,
  gradientArrowStyle,
  formatSampleValue,
  gridCoordinates,
  scalarValueIndices,
} from './visuals.ts';
import type { ContourCell, ContourPoint } from './visuals.ts';
type Point = { x: number; y: number };
type Cell = ContourCell;
const elementCache = new Map<string, HTMLElement>();
const byId = <T extends HTMLElement>(id: string): T => {
  let node = elementCache.get(id);
  if (!node) {
    node = document.getElementById(id)!;
    if (!node) {
      throw new Error(`Missing control: ${id}`);
    }
    elementCache.set(id, node);
  }
  return node as T;
};
function setProp<T, K extends keyof T>(node: T, key: K, value: T[K]): void {
  if (node[key] !== value) {
    node[key] = value;
  }
}
function setText(id: string, value: string): void {
  setProp(byId(id), 'textContent', value);
}
function setAttr(id: string, name: string, value: string): void {
  const node = byId(id);
  if (node.getAttribute(name) !== value) {
    node.setAttribute(name, value);
  }
}
const canvas = byId<HTMLCanvasElement>('canvas');
const comparisonCanvas = byId<HTMLCanvasElement>('comparisonCanvas');
let interactionCanvas = canvas;
const lastCanvasKeys = new WeakMap<HTMLCanvasElement, string>();
const opaqueContexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();
function opaque2D(target: HTMLCanvasElement): CanvasRenderingContext2D {
  let context = opaqueContexts.get(target);
  if (!context) {
    context = target.getContext('2d', { alpha: false })!;
    opaqueContexts.set(target, context);
  }
  return context;
}
const cellCanvas = byId<HTMLCanvasElement>('cellCanvas');
const texture = document.createElement('canvas');
const solidTexture = document.createElement('canvas');
const gridTexture = document.createElement('canvas');
const levelTexture = document.createElement('canvas');
let levelRasterKey = '',
  lastLevelRasterCandidate = '';
const mixTexture = document.createElement('canvas');
let mixedPixels: Uint8ClampedArray | null = null,
  mixSize = 0;
let phaseSamples: { angles: Float32Array; weights: Float32Array } | null = null;
const cyclicTexture = document.createElement('canvas');
let cyclicKey = '',
  legendKey = '';
let cyclicImage: ImageData | null = null,
  mixImage: ImageData | null = null,
  cyclicRampInitialized = false;
let pointerTarget: Point | null = null;
let motionSettings: MotionSettings = { ...defaultMotionSettings };
let currentScene = 'droplets',
  currentSeed = 1,
  cameraRevision = 0;
let gridKey = '';
let solidDirty = true;
let heatImage: ImageData | null = null,
  maskImage: ImageData | null = null;
let maskWords: Uint32Array | null = null;
let sampleMapKey = '',
  sampleBases = new Int32Array(),
  sampleWeights = new Float64Array();
const solidPixel = new Uint32Array(new Uint8Array([57, 188, 156, 155]).buffer)[0];
let maskThreshold = NaN;
let pickRevision = 0;
let dragStart: Point | null = null;
let dragSources: FieldSource[] = [];
type ObjectTransform = {
  id: string;
  property: 'radius' | 'strength' | 'rotation';
  node: CompositionNode;
  actor: FieldSource;
  center: Point;
  frameCenter: Point;
  parentFrame: CompositionFrame;
  start: Point;
  distance: number;
  angle: number;
  fine: boolean;
};
let hoveredObjectHandle: ObjectHandle['property'] | null = null;
type DragTarget = { point: Point; origin: Point; sources: FieldSource[]; transform?: ObjectTransform };
let transformStart: ObjectTransform | null = null;
let dragTarget: DragTarget | null = null,
  dragPump: Promise<void> | null = null;
const threshold = byId<HTMLInputElement>('threshold');
const brush = byId<HTMLInputElement>('brush');
const preset = byId<HTMLSelectElement>('preset');
const ambiguity = byId<HTMLSelectElement>('ambiguity');
const experimentControl = byId<HTMLSelectElement>('experiment');
const resolution = byId<HTMLSelectElement>('resolution');
const combination = byId<HTMLSelectElement>('combine');
const sourceList = byId<HTMLDivElement>('sourceList');
const camera = { zoom: 1, x: 0.5, y: 0.5 };
let experiment: 'painted' | 'living' = 'painted';
let n = Number(experimentControl.getAttribute('data-painted-samples') ?? resolution.value) || 16;
let preferredResolution = 64;
let field: number[][] = [];
let selected: Point | null = null;
let hover: Point | null = null;
let mode: 'pan' | 'draw' | 'inspect' = 'pan';
let activePointer: number | null = null;
let gesture: 'paint' | 'source' | 'pan' | 'pick' | 'transform' | null = null;
let previousPointer: { clientX: number; clientY: number } | null = null;
const undoHistory: number[][][] = [];
let strokeSnapshot: number[][] | null = null;
let heatmapDirty = true;
let contoursDirty = true;
let contourSegments: [Point, Point][] = [];
let contourThreshold = NaN,
  contourAmbiguity = '';
let fieldVersion = 0,
  levelCacheKey = '';
let levelContours: { level: number; segments: [ContourPoint, ContourPoint][] }[] = [];
let previewSource = 'combined';
let renderQueued = false,
  forceUIRender = false,
  animationScheduled = false;
let lastDiagnostics = -Infinity,
  lastRangeInfo = -Infinity,
  lastRangeThreshold = NaN,
  lastRangeMode = '',
  lastDiagMode = '',
  lastDiagRunning = false,
  lastDiagN = 0;
let drawTimes: number[] = [],
  displayFps = 0,
  sampleCost = 0;
function resetFps(): void {
  drawTimes = [];
  displayFps = 0;
}
function recordDrawFrame(time: number): void {
  drawTimes.push(time);
  while (drawTimes.length > 2 && drawTimes[0] < time - 1000) {
    drawTimes.shift();
  }
  const span = time - drawTimes[0];
  displayFps = span > 0 ? ((drawTimes.length - 1) * 1000) / span : 0;
}
let rangeMin = 0,
  rangeMax = 1;
const initialScene = createScene('droplets');
const worldEntryCache = new WeakMap<GroupNode, CompositionWorldEntry[]>();
function worldEntries(root: GroupNode): CompositionWorldEntry[] {
  let entries = worldEntryCache.get(root);
  if (!entries) {
    entries = compositionWorldEntries(root);
    worldEntryCache.set(root, entries);
  }
  return entries;
}
function worldSources(root: GroupNode): FieldSource[] {
  return worldEntries(root)
    .filter((entry) => entry.node.kind === 'source')
    .map((entry) => ({
      ...worldCompositionSource(entry.node as SourceNode, entry.parentFrame),
      enabled: entry.enabled,
    }));
}
let sources = worldSources(initialScene.root);
let selectedSource = sources[0]?.id ?? '';
let nextSourceId = 10;
let running = true;
let livingN = 64,
  livingThreshold = 0.5;
let painted: { field: number[][]; n: number; threshold: number; selected: Point | null } | null = null;
let lastTime: number | null = null;
let elapsedSimulation = 0;
let simulationTime = 0;
let frameCost = 0,
  drawCost = 0,
  sampleLatency = 0;
type SampleOutcome = 'applied' | 'superseded' | 'failed';
let sampleRevision = 0;
let tickGeneration = 0;
let appliedCombination = combination.value as CombineMethod;
type RangeMode = 'auto' | 'full' | 'estimated' | 'stress' | 'manual';
const fieldViews: FieldView[] = ['shadingNone', 'solid', 'heatmap', 'mix', 'phase', 'direction'];
type SceneSetup = {
  id: string;
  seed: number;
  definition: SceneDefinition;
  editorRevision: number;
  cameraRevision: number;
  rangeAction: RangeMode | 'snapshot';
  lookId?: string;
};
type LookSetup = { settings: LookSettings; id: string };
type LivingScene = {
  root: GroupNode;
  n: number;
  time: number;
  preview: string;
  view: FieldView;
  mixMode: SourceColorMixMode;
  comparison: FieldView | null;
  setup?: SceneSetup;
  lookSetup?: LookSetup;
};
const lookIds = { living: 'recommended', painted: 'custom' };
let savedLivingLook: LookSettings | null = null,
  savedPaintedLook: LookSettings | null = null;
let committedLiving: LivingScene = {
  root: initialScene.root,
  n: 64,
  time: 0,
  preview: 'combined',
  view: 'solid',
  mixMode: 'weighted',
  comparison: null,
};
let desiredLiving = committedLiving;
let paintedComparison: FieldView | null = null;
function comparisonView(): FieldView | null {
  return experiment === 'living' ? committedLiving.comparison : paintedComparison;
}
let requestedSelection = selectedSource;
let selectedNodes = new Set<string>(selectedSource ? [selectedSource] : []);
let customTimer: ReturnType<typeof setTimeout> | null = null;
let customGeneration = 0;
let customDraftDirty = false;
const viewport = { width: 1, inset: 0, span: 1 };
const rangeModes: Record<'living' | 'painted', RangeMode> = { living: 'auto', painted: 'manual' };
const autoLevels = { living: false, painted: false };
let autoFrameVersion = -1;
let autoState: AutoThresholdState | null = null,
  autoRule: AutoThresholdRule = 'otsu',
  autoFraction = 0.5;
let rangeRevision = 0,
  rangeSignature = '',
  estimationPending = false;
const rangeMessages = { living: '', painted: '' };
let thresholdDragging = false;
let deferredBounds: {
  min: number;
  max: number;
  message: string;
  revision: number;
  signature: string;
} | null = null;
let thresholdBounds = { painted: { min: 0, max: 1 }, living: { min: 0, max: 3 } };
const thresholdLevels = { painted: Number(threshold.value), living: 0.5 };
function thresholdLevel(): number {
  return thresholdLevels[experiment];
}
const colorBounds: Record<'painted' | 'living', { min: number; max: number } | null> = {
  painted: null,
  living: null,
};
const colorRangeModes: Record<'painted' | 'living', LookSettings['colorRange']> = {
  painted: 'threshold',
  living: 'threshold',
};
let autoConfig: AutoThresholdConfig = { ...defaultAutoThresholdConfig };
let colorRangeKey = '';
function displayedColorBounds(): { min: number; max: number } {
  return colorBounds[experiment] ?? thresholdBounds[experiment];
}
function fitColors(): void {
  colorRangeModes[experiment] = 'field';
  colorBounds[experiment] = fittedFieldRange(rangeMin, rangeMax, (rangeMin + rangeMax) / 2);
  colorRangeKey = rangeSourceKey();
  heatmapDirty = true;
  render();
}
function readLookUI(): LookSettings {
  return {
    shading: fieldViews.find(enabled) ?? 'shadingNone',
    cyclicIntensity: byId<HTMLSelectElement>('cyclicIntensity').value as 'validity' | 'magnitude',
    palette: byId<HTMLSelectElement>('heatPalette').value,
    colorRange: colorRangeModes[experiment],
    ...(colorRangeModes[experiment] === 'fixed' && colorBounds[experiment]
      ? { fixedColorBounds: { ...colorBounds[experiment]! } }
      : {}),
    levelCount: Number(byId<HTMLInputElement>('levelCount').value),
    arrowDensity: Number(byId<HTMLInputElement>('arrowDensity').value),
    colorBoost: Number(byId<HTMLInputElement>('heatBoost').value),
    coloredLevels: enabled('coloredLevels'),
    mixMode: byId<HTMLSelectElement>('mixMode').value as LookSettings['mixMode'],
    levels: enabled('levels'),
    gradient: enabled('gradient'),
    overlays: Object.fromEntries(
      ['contour', 'grid', 'points', 'values', 'markers', 'orbitPaths'].map((id) => [id, enabled(id)]),
    ) as LookSettings['overlays'],
  };
}
function commitLookSetup(setup: LookSetup): void {
  const look = setup.settings;
  lookIds[experiment] = setup.id;
  setProp(byId<HTMLSelectElement>('cyclicIntensity'), 'value', look.cyclicIntensity ?? 'magnitude');
  setFieldView(look.shading);
  setProp(byId<HTMLSelectElement>('mixMode'), 'value', look.mixMode);
  setProp(byId<HTMLSelectElement>('heatPalette'), 'value', look.palette);
  setProp(byId<HTMLInputElement>('levelCount'), 'value', String(look.levelCount));
  setProp(byId<HTMLInputElement>('arrowDensity'), 'value', String(look.arrowDensity));
  setProp(byId<HTMLInputElement>('heatBoost'), 'value', String(look.colorBoost));
  setProp(byId<HTMLInputElement>('coloredLevels'), 'checked', look.coloredLevels);
  for (const id of ['levels', 'gradient'] as const) {
    setProp(byId<HTMLInputElement>(id), 'checked', look[id]);
  }
  for (const [id, value] of Object.entries(look.overlays)) {
    setProp(byId<HTMLInputElement>(id), 'checked', value);
  }
  colorRangeModes[experiment] = look.colorRange;
  colorBounds[experiment] =
    look.colorRange === 'field'
      ? fittedFieldRange(rangeMin, rangeMax, (rangeMin + rangeMax) / 2)
      : look.colorRange === 'fixed'
        ? { ...(look.fixedColorBounds ?? paletteDefaultBounds(look.palette)) }
        : null;
  colorRangeKey = rangeSourceKey();
  heatmapDirty = true;
}
function pendingLookPatch(patch: Partial<SceneDefinition>, id = 'custom'): Partial<LivingScene> {
  lookIds[experiment] = id;
  if (desiredLiving.setup) {
    return {
      setup: {
        ...desiredLiving.setup,
        lookId: id,
        definition: { ...desiredLiving.setup.definition, ...patch },
      },
    };
  }
  if (desiredLiving.lookSetup) {
    return { lookSetup: { id, settings: { ...desiredLiving.lookSetup.settings, ...patch } } };
  }
  return {};
}
async function applyLook(id: string): Promise<void> {
  const settings = createLook(id, createScene(currentScene, currentSeed));
  if (!lookAvailable(id, displayedSources(), experiment === 'living')) {
    return;
  }
  if (experiment === 'painted') {
    commitLookSetup({ id, settings });
    render();
    return;
  }
  const setup = desiredLiving.setup;
  await computeLiving({
    view: settings.shading,
    mixMode: settings.mixMode,
    ...(setup
      ? {
          setup: { ...setup, lookId: id, definition: { ...setup.definition, ...settings } },
          lookSetup: undefined,
        }
      : { lookSetup: { id, settings } }),
  });
  render();
}
let editorRevision = 0;
let refreshEditorVersion: number | null = null;
let samplesPending = 0;
const sampler = createFieldSampler(() => new FieldWorker());
const picker = createFieldSampler(() => new FieldWorker());
const estimator = createFieldSampler(() => new FieldWorker());
const enabled = (id: string) => byId<HTMLInputElement>(id).checked;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const format = (v: number) => (v !== 0 && Math.abs(v) < 0.001 ? v.toExponential(2) : v.toFixed(2));
function updateRange(): void {
  fieldVersion++;
  rangeMin = Infinity;
  rangeMax = -Infinity;
  for (const row of field) {
    for (const value of row) {
      if (value < rangeMin) {
        rangeMin = value;
      }
      if (value > rangeMax) {
        rangeMax = value;
      }
    }
  }
  heatmapDirty = true;
  solidDirty = true;
  contoursDirty = true;
}
function showSceneError(error: unknown): void {
  running = false;
  byId('sceneError').textContent =
    `${error instanceof Error ? error.message : String(error)} Scene preserved; correct the source or settings to continue.`;
  byId('sceneError').hidden = false;
}
function clearSceneError(): void {
  byId('sceneError').hidden = true;
}
async function computeLiving(
  patch: Partial<LivingScene> = {},
  kind: 'edit' | 'tick' = 'edit',
  entering = false,
  draftEdit = false,
): Promise<SampleOutcome> {
  const snapshot =
    kind === 'tick' ? { ...committedLiving, ...patch } : (desiredLiving = { ...desiredLiving, ...patch });
  const revision = ++sampleRevision,
    generation = tickGeneration,
    sampleStarted = performance.now();
  const draftRevision = editorRevision,
    draftSelection = [...selectedNodes].sort().join(',');
  samplesPending++;
  let measuredWorker = 0,
    hasWorkerTiming = true;
  const recordWorker = () => {
    const ms = sampler.lastWorkerMs;
    if (typeof ms === 'number') {
      measuredWorker += ms;
    } else {
      hasWorkerTiming = false;
    }
  };
  try {
    const requestedPreview =
      snapshot.preview !== 'combined' && findCompositionNode(snapshot.root, snapshot.preview)
        ? snapshot.preview
        : 'combined';
    const preview = requestedPreview === 'combined' ? undefined : requestedPreview;
    const requestedPhase = snapshot.view === 'phase' || snapshot.comparison === 'phase';
    const requestedMix = snapshot.view === 'mix' || snapshot.comparison === 'mix' ? snapshot.mixMode : 'off';
    let next = await sampler.sampleTree(snapshot.root, snapshot.n, snapshot.time);
    if (!next || revision !== sampleRevision || (kind === 'tick' && generation !== tickGeneration)) {
      return 'superseded';
    }
    recordWorker();
    if (requestedPreview !== 'combined') {
      next = await sampler.sampleTree(snapshot.root, snapshot.n, snapshot.time, preview);
      if (next) {
        recordWorker();
      }
    }
    if (!next || revision !== sampleRevision || (kind === 'tick' && generation !== tickGeneration)) {
      return 'superseded';
    }
    const colorSize = Math.min(169, snapshot.n);
    const nextColors =
      requestedMix === 'off'
        ? null
        : await sampler.mixTree(snapshot.root, colorSize, snapshot.time, requestedMix, preview);
    if (
      revision !== sampleRevision ||
      (kind === 'tick' && generation !== tickGeneration) ||
      (requestedMix !== 'off' && !nextColors)
    ) {
      return 'superseded';
    }
    if (nextColors) {
      recordWorker();
    }
    const nextPhase = requestedPhase
      ? await sampler.phaseTree(snapshot.root, colorSize, snapshot.time, preview)
      : null;
    if (
      revision !== sampleRevision ||
      (kind === 'tick' && generation !== tickGeneration) ||
      (requestedPhase && !nextPhase)
    ) {
      return 'superseded';
    }
    if (nextPhase) {
      recordWorker();
    }
    if (entering) {
      finishStroke();
      painted = { field, n, threshold: thresholdLevel(), selected };
      experiment = 'living';
      experimentControl.value = 'living';
      setThreshold(livingThreshold);
      selected = null;
    }
    sampleLatency = performance.now() - sampleStarted;
    sampleCost = hasWorkerTiming ? measuredWorker : sampleLatency;
    const old = n,
      previousSource = selectedSource;
    previewSource = requestedPreview;
    mixedPixels = nextColors;
    mixSize = colorSize;
    phaseSamples = nextPhase;
    if (nextColors) {
      if (mixTexture.width !== mixSize) {
        mixTexture.width = mixTexture.height = mixSize;
      }
      const context = opaque2D(mixTexture);
      if (!mixImage || mixImage.data.length !== nextColors.length) {
        mixImage = context.createImageData(mixSize, mixSize);
      }
      mixImage.data.set(nextColors);
      context.putImageData(mixImage, 0, 0);
    }
    field = next;
    sources = worldSources(snapshot.root);
    n = snapshot.n;
    livingN = n;
    simulationTime = snapshot.time;
    committedLiving = { ...snapshot, preview: requestedPreview, setup: undefined, lookSetup: undefined };
    desiredLiving = committedLiving;
    setFieldView(snapshot.view);
    setProp(byId<HTMLSelectElement>('mixMode'), 'value', snapshot.mixMode);
    if (selected && old !== n) {
      selected = {
        x: Math.min(n - 2, Math.floor((selected.x / (old - 1)) * (n - 1))),
        y: Math.min(n - 2, Math.floor((selected.y / (old - 1)) * (n - 1))),
      };
    }
    setProp(resolution, 'value', String(n));
    setProp(combination, 'value', snapshot.root.method);
    appliedCombination = snapshot.root.method;
    const rootMotion = resolveCompositionMotion(snapshot.root.memberMotion, {
      mode: 'still',
      settings: defaultMotionSettings,
    });
    motionSettings = { ...rootMotion.settings };
    setProp(byId<HTMLSelectElement>('motion'), 'value', rootMotion.mode);
    syncMotionSettingsUI();
    const hadSelection = selectedNodes.size > 0;
    selectedNodes = new Set([...selectedNodes].filter((id) => !!findCompositionNode(snapshot.root, id)));
    if (hadSelection && selectedNodes.size === 0 && sources.length) {
      selectedNodes.add(sources[0].id);
    }
    selectedSource = selectedNodes.has(requestedSelection)
      ? requestedSelection
      : ([...selectedNodes][0] ?? '');
    requestedSelection = selectedSource;
    const group = sources.filter((source) => selectedNodes.has(source.id));
    if (
      customDraftDirty &&
      group.length &&
      group.every(
        (source) => source.shape === 'custom' && source.code === byId<HTMLTextAreaElement>('formula').value,
      )
    ) {
      customDraftDirty = false;
    }
    refreshSourceList();
    updateEditorOutputs();
    if (
      previousSource !== selectedSource ||
      (!customDraftDirty &&
        document.activeElement !== byId('formula') &&
        refreshEditorVersion === editorRevision)
    ) {
      refreshEditor();
    }
    refreshEditorVersion = null;
    updateRange();
    if (snapshot.setup) {
      commitSceneSetup(snapshot.setup);
    } else {
      if (snapshot.lookSetup) {
        commitLookSetup(snapshot.lookSetup);
      }
      refreshAutomaticRange();
      refreshAutoThreshold();
      if (kind === 'edit' && colorRangeModes.living === 'field' && colorRangeKey !== rangeSourceKey()) {
        fitColors();
      }
    }
    clearSceneError();
    return 'applied';
  } catch (error) {
    if (revision !== sampleRevision || (kind === 'tick' && generation !== tickGeneration)) {
      return 'superseded';
    }
    desiredLiving = committedLiving;
    setProp(byId<HTMLSelectElement>('scenePreset'), 'value', currentScene);
    setFieldView(committedLiving.view);
    setProp(byId<HTMLSelectElement>('mixMode'), 'value', committedLiving.mixMode);
    setProp(byId<HTMLSelectElement>('sourcePreview'), 'value', previewSource);
    requestedSelection = selectedSource;
    refreshEditorVersion = null;
    setProp(byId<HTMLSelectElement>('lookPreset'), 'value', lookIds[experiment]);
    const hadSelection = selectedNodes.size > 0;
    selectedNodes = new Set(
      [...selectedNodes].filter((id) => !!findCompositionNode(committedLiving.root, id)),
    );
    if (hadSelection && selectedNodes.size === 0 && sources.some((source) => source.id === selectedSource)) {
      selectedNodes.add(selectedSource);
    }
    selectedSource = selectedNodes.has(selectedSource) ? selectedSource : ([...selectedNodes][0] ?? '');
    requestedSelection = selectedSource;
    refreshSourceList();
    updateEditorOutputs();
    resolution.value = String(n);
    combination.value = appliedCombination;
    if (draftEdit) {
      if (draftRevision === editorRevision && draftSelection === [...selectedNodes].sort().join(',')) {
        byId('formulaError').textContent = error instanceof Error ? error.message : String(error);
        byId('formulaError').hidden = false;
      }
      if (/timed out/i.test(String(error))) {
        showSceneError(error);
      }
    } else {
      showSceneError(error);
    }
    render();
    return 'failed';
  } finally {
    samplesPending--;
  }
}
function reset(): void {
  if (experiment !== 'painted') {
    return;
  }
  setInteractionMode('pan');
  undoHistory.length = 0;
  field = Array.from({ length: n }, (_, y) =>
    Array.from({ length: n }, (_, x) => {
      const gx = (x / (n - 1)) * 14,
        gy = (y / (n - 1)) * 14;
      if (preset.value === 'empty') {
        return 0;
      }
      if (preset.value === 'gradient') {
        return x / (n - 1);
      }
      if (preset.value === 'saddle') {
        return clamp(0.5 + ((gx - 7.5) * (gy - 7.5) * 0.8) / 9);
      }
      return clamp(
        Math.exp(-((gx - 5) ** 2 + (gy - 6) ** 2) / 18) +
          Math.exp(-((gx - 10) ** 2 + (gy - 8) ** 2) / 14) * 0.9,
      );
    }),
  );
  selected =
    preset.value === 'saddle'
      ? {
          x: Math.min(n - 2, Math.floor((7.5 / 14) * (n - 1))),
          y: Math.min(n - 2, Math.floor((7.5 / 14) * (n - 1))),
        }
      : null;
  updateRange();
  render();
}
function resample(data: number[][], count: number): number[][] {
  const old = data.length;
  return Array.from({ length: count }, (_, py) =>
    Array.from({ length: count }, (_, px) => {
      const gx = (px / (count - 1)) * (old - 1),
        gy = (py / (count - 1)) * (old - 1);
      const x = Math.min(old - 2, Math.floor(gx)),
        y = Math.min(old - 2, Math.floor(gy)),
        u = gx - x,
        v = gy - y;
      return (
        (data[y][x] * (1 - u) + data[y][x + 1] * u) * (1 - v) +
        (data[y + 1][x] * (1 - u) + data[y + 1][x + 1] * u) * v
      );
    }),
  );
}
function setThreshold(value: number): void {
  const bounds = thresholdBounds[experiment];
  threshold.min = String(bounds.min);
  threshold.max = String(bounds.max);
  threshold.step = 'any';
  thresholdLevels[experiment] = Math.max(bounds.min, Math.min(bounds.max, value));
  threshold.value = String(thresholdLevel());
}
async function switchExperiment(next: 'painted' | 'living'): Promise<void> {
  resetFps();
  sampleRevision++;
  pickRevision++;
  rangeRevision++;
  if (estimationPending) {
    rangeSignature = '';
    estimationPending = false;
  }
  cancelCustomDraft();
  desiredLiving = committedLiving;
  if (next === experiment) {
    experimentControl.value = experiment;
    return;
  }
  if (next === 'living') {
    savedPaintedLook = readLookUI();
    const result = await computeLiving(
      savedLivingLook
        ? {
            view: savedLivingLook.shading,
            mixMode: savedLivingLook.mixMode,
            lookSetup: { settings: savedLivingLook, id: lookIds.living },
          }
        : {},
      'edit',
      true,
    );
    if (result === 'failed') {
      experimentControl.value = experiment;
    }
    elapsedSimulation = 0;
    lastTime = null;
    render();
    scheduleAnimation();
    return;
  }
  finishStroke();
  livingThreshold = thresholdLevel();
  savedLivingLook = readLookUI();
  experiment = 'painted';
  if (enabled('mix') || enabled('phase')) {
    setProp(byId<HTMLInputElement>('mix'), 'checked', false);
    setProp(byId<HTMLInputElement>('phase'), 'checked', false);
    setProp(byId<HTMLInputElement>('solid'), 'checked', true);
  }
  if (painted) {
    field = painted.field;
    n = painted.n;
    setThreshold(painted.threshold);
    selected = painted.selected;
    updateRange();
  }
  if (savedPaintedLook) {
    commitLookSetup({ settings: savedPaintedLook, id: lookIds.painted });
  }
  experimentControl.value = 'painted';
  resolution.value = String(n);
  elapsedSimulation = 0;
  lastTime = null;
  clearSceneError();
  render();
}
function syncViewport(surface: HTMLCanvasElement = canvas): DOMRect {
  const rect = surface.getBoundingClientRect();
  viewport.width = Math.max(1, rect.width);
  viewport.inset = Math.min(8, viewport.width / 4) / viewport.width;
  viewport.span = 1 - 2 * viewport.inset;
  return rect;
}
function view(v: number, axis: 'x' | 'y'): number {
  return viewport.inset + (0.5 + (v - camera[axis]) * camera.zoom) * viewport.span;
}
function world(event: { clientX: number; clientY: number }): Point {
  const rect = syncViewport(interactionCanvas);
  return {
    x:
      camera.x +
      (((event.clientX - rect.left) / rect.width - viewport.inset) / viewport.span - 0.5) / camera.zoom,
    y:
      camera.y +
      (((event.clientY - rect.top) / rect.height - viewport.inset) / viewport.span - 0.5) / camera.zoom,
  };
}
function displayedValue(point: Point): number {
  const gx = point.x * (n - 1),
    gy = point.y * (n - 1),
    x = Math.min(n - 2, Math.max(0, Math.floor(gx))),
    y = Math.min(n - 2, Math.max(0, Math.floor(gy))),
    u = gx - x,
    v = gy - y;
  return (
    (field[y][x] * (1 - u) + field[y][x + 1] * u) * (1 - v) +
    (field[y + 1][x] * (1 - u) + field[y + 1][x + 1] * u) * v
  );
}
function clampCamera(): void {
  const half = 0.5 / camera.zoom;
  camera.x = Math.max(half, Math.min(1 - half, camera.x));
  camera.y = Math.max(half, Math.min(1 - half, camera.y));
}
function setZoom(value: number, anchor?: Point): void {
  cameraRevision++;
  const previous = camera.zoom;
  camera.zoom = Math.max(1, Math.min(32, value));
  if (anchor) {
    camera.x = anchor.x - ((anchor.x - camera.x) * previous) / camera.zoom;
    camera.y = anchor.y - ((anchor.y - camera.y) * previous) / camera.zoom;
  }
  clampCamera();
  byId<HTMLInputElement>('zoom').value = String(camera.zoom);
  render();
}
function cellAt(x: number, y: number, t = thresholdLevel()): Cell {
  return contourCell(field, x, y, t, ambiguity.value as 'center' | 'high' | 'low');
}
function compositionIds(node: CompositionNode): string[] {
  return [node.id, ...(node.kind === 'group' ? node.children.flatMap(compositionIds) : [])];
}
function displayedSources(): FieldSource[] {
  if (previewSource === 'combined') {
    return sources;
  }
  const node = findCompositionNode(committedLiving.root, previewSource),
    ids = new Set(node ? compositionIds(node) : []);
  return sources.filter((source) => ids.has(source.id));
}
function getLevelContours(): typeof levelContours {
  const bounds = displayedColorBounds(),
    count = Math.max(2, Math.min(16, Math.round(Number(byId<HTMLInputElement>('levelCount').value) || 8)));
  const key = `${fieldVersion}:${bounds.min}:${bounds.max}:${count}:${ambiguity.value}`;
  if (key !== levelCacheKey) {
    levelContours = extractLevelContours(
      field,
      Array.from(
        { length: count },
        (_, i) => bounds.min + ((bounds.max - bounds.min) * (i + 1)) / (count + 1),
      ),
      ambiguity.value as 'center' | 'high' | 'low',
    );
    levelCacheKey = key;
  }
  return levelContours;
}
function withPixelText(
  context: CanvasRenderingContext2D,
  width: number,
  backingSize: number,
  draw: () => void,
): void {
  context.save();
  const ratio = backingSize / width;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  draw();
  context.restore();
}
function renderCell(cell: Cell, origin: Point): void {
  const width = Math.max(1, cellCanvas.getBoundingClientRect().width);
  const size = Math.round(width * (window.devicePixelRatio || 1));
  if (cellCanvas.width !== size || cellCanvas.height !== size) {
    cellCanvas.width = cellCanvas.height = size;
  }
  const context = cellCanvas.getContext('2d')!;
  context.setTransform(size, 0, 0, size, 0, 0);
  context.clearRect(0, 0, 1, 1);
  const pad = 0.2,
    span = 0.6;
  const local = (point: Point) => ({
    x: pad + (point.x - origin.x) * span,
    y: pad + (point.y - origin.y) * span,
  });
  context.strokeStyle = '#63738d';
  context.lineWidth = 1 / width;
  context.strokeRect(pad, pad, span, span);
  context.strokeStyle = '#75f1d1';
  context.lineWidth = 3 / width;
  for (const [start, end] of cell.segments) {
    const a = local(start),
      b = local(end);
    context.beginPath();
    context.moveTo(a.x, a.y);
    context.lineTo(b.x, b.y);
    context.stroke();
    for (const p of [a, b]) {
      context.beginPath();
      context.arc(p.x, p.y, 3 / width, 0, Math.PI * 2);
      context.fillStyle = '#fff';
      context.fill();
    }
  }
  const corners = [
    { x: pad, y: pad },
    { x: pad + span, y: pad },
    { x: pad + span, y: pad + span },
    { x: pad, y: pad + span },
  ];
  corners.forEach((p, i) => {
    context.beginPath();
    context.arc(p.x, p.y, 5 / width, 0, Math.PI * 2);
    context.fillStyle = cell.high[i] ? '#f8bc70' : '#63738d';
    context.fill();
  });
  withPixelText(context, width, size, () => {
    context.fillStyle = '#e2e9f5';
    context.textAlign = 'center';
    context.font = '12px system-ui';
    corners.forEach((p, i) =>
      context.fillText(
        `${formatSampleValue(cell.values[i])} ${cell.high[i] ? 'high' : 'low'}`,
        p.x * width,
        p.y * width + (i < 2 ? -17 : 25),
      ),
    );
  });
}

function updateHeatmap(drawHeat = enabled('heatmap'), drawSolid = enabled('solid')): void {
  const t = thresholdLevel(),
    needHeat = drawHeat && heatmapDirty,
    needSolid = drawSolid && (solidDirty || maskThreshold !== t);
  if (!needHeat && !needSolid) {
    return;
  }
  const pixels = Math.max(169, n),
    mapKey = `${n}:${pixels}`;
  if (sampleMapKey !== mapKey) {
    sampleBases = new Int32Array(pixels);
    sampleWeights = new Float64Array(pixels);
    for (let i = 0; i < pixels; i++) {
      const g = (i / (pixels - 1)) * (n - 1),
        base = Math.min(n - 2, Math.floor(g));
      sampleBases[i] = base;
      sampleWeights[i] = g - base;
    }
    sampleMapKey = mapKey;
  }
  if (needHeat && (!heatImage || texture.width !== pixels)) {
    texture.width = texture.height = pixels;
    heatImage = opaque2D(texture).createImageData(pixels, pixels);
  }
  if (needSolid && (!maskImage || solidTexture.width !== pixels)) {
    solidTexture.width = solidTexture.height = pixels;
    maskImage = solidTexture.getContext('2d')!.createImageData(pixels, pixels);
    maskWords = new Uint32Array(
      maskImage.data.buffer,
      maskImage.data.byteOffset,
      maskImage.data.byteLength / 4,
    );
  }
  const bounds = displayedColorBounds(),
    paletteId = byId<HTMLSelectElement>('heatPalette').value,
    palette = needHeat ? fieldPalette(paletteId).rgba : null,
    index = needHeat
      ? paletteIndexer(bounds.min, bounds.max, paletteId, Number(byId<HTMLInputElement>('heatBoost').value))
      : null;
  for (let py = 0; py < pixels; py++) {
    const y = sampleBases[py],
      v = sampleWeights[py],
      top = field[y],
      bottom = field[y + 1];
    for (let px = 0; px < pixels; px++) {
      const x = sampleBases[px],
        u = sampleWeights[px],
        sample =
          (top[x] * (1 - u) + top[x + 1] * u) * (1 - v) + (bottom[x] * (1 - u) + bottom[x + 1] * u) * v;
      const i = py * pixels + px;
      if (needSolid) {
        maskWords![i] = sample >= t ? solidPixel : 0;
      }
      if (needHeat) {
        const value = index!(sample),
          offset = i * 4,
          data = heatImage!.data;
        data[offset] = palette![value * 4];
        data[offset + 1] = palette![value * 4 + 1];
        data[offset + 2] = palette![value * 4 + 2];
        data[offset + 3] = 255;
      }
    }
  }
  if (needHeat) {
    opaque2D(texture).putImageData(heatImage!, 0, 0);
    heatmapDirty = false;
  }
  if (needSolid) {
    solidTexture.getContext('2d')!.putImageData(maskImage!, 0, 0);
    solidDirty = false;
    maskThreshold = t;
  }
}
function drawCyclicField(kind: 'phase' | 'direction', ctx: CanvasRenderingContext2D): void {
  const intensity = byId<HTMLSelectElement>('cyclicIntensity').value,
    size = kind === 'phase' ? mixSize : Math.min(n, 169),
    key = `${kind}:${fieldVersion}:${size}:${intensity}`;
  if (key !== cyclicKey) {
    const data = kind === 'phase' ? phaseSamples : fieldDirections(field, size);
    if (!data) {
      return;
    }
    if (cyclicTexture.width !== size) {
      cyclicTexture.width = cyclicTexture.height = size;
    }
    const context = opaque2D(cyclicTexture);
    if (!cyclicImage || cyclicImage.data.length !== size * size * 4) {
      cyclicImage = context.createImageData(size, size);
    }
    const image = cyclicImage,
      palette = fieldPalette('twilight').rgba;
    for (let i = 0; i < data.angles.length; i++) {
      const fraction = (((data.angles[i] / (2 * Math.PI)) % 1) + 1) % 1,
        index = Math.round(fraction * 255) * 4,
        offset = i * 4,
        rawWeight = data.weights[i],
        fade = clamp(rawWeight / 0.08),
        weight = intensity === 'validity' ? fade * fade * (3 - 2 * fade) : rawWeight;
      image.data[offset] = 16 * (1 - weight) + palette[index] * weight;
      image.data[offset + 1] = 23 * (1 - weight) + palette[index + 1] * weight;
      image.data[offset + 2] = 37 * (1 - weight) + palette[index + 2] * weight;
      image.data[offset + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    cyclicKey = key;
  }
  ctx.drawImage(
    cyclicTexture,
    view(0, 'x'),
    view(0, 'y'),
    viewport.span * camera.zoom,
    viewport.span * camera.zoom,
  );
}
function drawCachedGrid(
  width: number,
  size: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  ctx: CanvasRenderingContext2D,
): void {
  const key = `${n}:${size}:${width}:${camera.zoom}:${camera.x}:${camera.y}:${viewport.inset}`;
  if (key !== gridKey) {
    if (gridTexture.width !== size || gridTexture.height !== size) {
      gridTexture.width = gridTexture.height = size;
    }
    const grid = gridTexture.getContext('2d')!;
    grid.setTransform(size, 0, 0, size, 0, 0);
    grid.clearRect(0, 0, 1, 1);
    grid.strokeStyle = '#344155';
    grid.lineWidth = 1 / width;
    grid.beginPath();
    for (const coordinate of gridCoordinates(n, x0, x1)) {
      const at = view(coordinate, 'x');
      grid.moveTo(at, viewport.inset);
      grid.lineTo(at, 1 - viewport.inset);
    }
    for (const coordinate of gridCoordinates(n, y0, y1)) {
      const at = view(coordinate, 'y');
      grid.moveTo(viewport.inset, at);
      grid.lineTo(1 - viewport.inset, at);
    }
    grid.stroke();
    gridKey = key;
  }
  ctx.drawImage(gridTexture, 0, 0, 1, 1);
}
function getContours(): [Point, Point][] {
  const t = thresholdLevel(),
    method = ambiguity.value;
  if (!contoursDirty && contourThreshold === t && contourAmbiguity === method) {
    return contourSegments;
  }
  contourSegments = [];
  for (let y = 0; y < n - 1; y++) {
    for (let x = 0; x < n - 1; x++) {
      const code =
        (field[y][x] >= t ? 1 : 0) |
        (field[y][x + 1] >= t ? 2 : 0) |
        (field[y + 1][x + 1] >= t ? 4 : 0) |
        (field[y + 1][x] >= t ? 8 : 0);
      if (code !== 0 && code !== 15) {
        contourSegments.push(...cellAt(x, y).segments);
      }
    }
  }
  contourThreshold = t;
  contourAmbiguity = method;
  contoursDirty = false;
  return contourSegments;
}
function drawLevelPaths(
  target: CanvasRenderingContext2D,
  width: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
): void {
  const px = (i: number) => view(i / (n - 1), 'x'),
    py = (i: number) => view(i / (n - 1), 'y'),
    bounds = displayedColorBounds(),
    paletteId = byId<HTMLSelectElement>('heatPalette').value;
  for (const level of getLevelContours()) {
    target.beginPath();
    for (const [a, b] of level.segments) {
      if (
        Math.max(a.x, b.x) < x0 ||
        Math.min(a.x, b.x) > x1 ||
        Math.max(a.y, b.y) < y0 ||
        Math.min(a.y, b.y) > y1
      ) {
        continue;
      }
      target.moveTo(px(a.x), py(a.y));
      target.lineTo(px(b.x), py(b.y));
    }
    if (enabled('coloredLevels')) {
      target.strokeStyle = '#101725b3';
      target.lineWidth = 3 / width;
      target.stroke();
      target.strokeStyle = paletteColor(
        level.level,
        bounds.min,
        bounds.max,
        paletteId,
        Number(byId<HTMLInputElement>('heatBoost').value),
      );
    } else {
      target.strokeStyle = '#eef5ff99';
    }
    target.lineWidth = 1.25 / width;
    target.stroke();
  }
}
function drawLevels(
  width: number,
  size: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  ctx: CanvasRenderingContext2D,
): void {
  const key = JSON.stringify([
    fieldVersion,
    size,
    width,
    viewport.inset,
    camera,
    displayedColorBounds(),
    byId<HTMLInputElement>('levelCount').value,
    ambiguity.value,
    enabled('coloredLevels'),
    byId<HTMLSelectElement>('heatPalette').value,
    byId<HTMLInputElement>('heatBoost').value,
  ]);
  const cacheable = !(experiment === 'living' && running) && activePointer === null;
  if (cacheable && key === levelRasterKey) {
    ctx.drawImage(levelTexture, 0, 0, 1, 1);
    return;
  }
  if (cacheable && key === lastLevelRasterCandidate) {
    if (levelTexture.width !== size || levelTexture.height !== size) {
      levelTexture.width = levelTexture.height = size;
    }
    const target = levelTexture.getContext('2d')!;
    target.setTransform(size, 0, 0, size, 0, 0);
    target.clearRect(0, 0, 1, 1);
    drawLevelPaths(target, width, x0, x1, y0, y1);
    levelRasterKey = key;
    ctx.drawImage(levelTexture, 0, 0, 1, 1);
  } else {
    drawLevelPaths(ctx, width, x0, x1, y0, y1);
  }
  lastLevelRasterCandidate = cacheable ? key : '';
}
function updateDiagnostics(force = false): void {
  const now = performance.now();
  if (
    !force &&
    now - lastDiagnostics < 250 &&
    lastDiagMode === experiment &&
    lastDiagRunning === running &&
    lastDiagN === n
  ) {
    return;
  }
  lastDiagnostics = now;
  lastDiagMode = experiment;
  lastDiagRunning = running;
  lastDiagN = n;
  const fps = experiment === 'living' && running ? `${displayFps.toFixed(0)} FPS` : '0 FPS · paused';
  const fieldStats =
    experiment === 'living'
      ? `compute ${sampleCost.toFixed(1)} / overhead ${Math.max(0, sampleLatency - sampleCost).toFixed(1)} / draw ${drawCost.toFixed(1)} ms · t ${simulationTime.toFixed(1)}s`
      : `draw ${drawCost.toFixed(1)} ms`;
  setText('performance', `${fps} · ${fieldStats}`);
  setAttr(
    'performance',
    'title',
    'Compute: worker evaluation and packing. Overhead: queueing, message delivery and result unpacking. Draw: main-thread canvas and UI work.',
  );
}
function render(forceUI = true): void {
  if (forceUI) {
    forceUIRender = true;
  }
  if (renderQueued) {
    return;
  }
  renderQueued = true;
  requestAnimationFrame(function flushRender(time: number) {
    renderQueued = false;
    const force = forceUIRender;
    forceUIRender = false;
    const start = performance.now();
    syncComparisonLayout();
    let drew = renderNow(force);
    const comparison = comparisonView();
    if (comparison) {
      drew = renderNow(false, comparisonCanvas, comparison) || drew;
    }
    if (drew) {
      drawCost = performance.now() - start;
    }
    frameCost = sampleCost + drawCost;
    if (drew) {
      recordDrawFrame(time);
    }
    updateDiagnostics(force);
  });
}
function syncComparisonLayout(): void {
  const comparison = comparisonView();
  setProp(byId('comparisonWrap'), 'hidden', !comparison);
  setProp(byId('plotArea'), 'className', comparison ? 'plot-area comparing' : 'plot-area');
  setProp(byId('primaryCaption'), 'hidden', !comparison);
  const name = (view: FieldView) =>
    ({
      shadingNone: 'No shading',
      solid: 'Threshold fill',
      heatmap: 'Color heatmap',
      mix: 'Source colors',
      phase: 'Wave phase',
      direction: 'Field slope direction',
    })[view];
  setText(
    'primaryCaption',
    name(experiment === 'living' ? committedLiving.view : (fieldViews.find(enabled) ?? 'shadingNone')),
  );
  if (comparison) {
    setText('comparisonCaption', name(comparison));
  }
  setProp(byId<HTMLInputElement>('compare'), 'checked', !!comparison);
  setProp(byId('comparisonView'), 'hidden', !comparison);
  if (comparison) {
    setProp(byId<HTMLSelectElement>('comparisonView'), 'value', comparison);
  }
  for (const option of Array.from(byId<HTMLSelectElement>('comparisonView').options ?? [])) {
    setProp(option, 'disabled', experiment === 'painted' && ['mix', 'phase'].includes(option.value));
  }
}
function renderNow(forceUI = true, targetCanvas: HTMLCanvasElement = canvas, override?: FieldView): boolean {
  if (!field.length) {
    return false;
  }
  const canvas = targetCanvas,
    ctx = opaque2D(canvas),
    primary = canvas === byId('canvas');
  const living = experiment === 'living',
    viewMode =
      override ?? (living ? committedLiving.view : (fieldViews.find((id) => enabled(id)) ?? 'shadingNone')),
    rect = syncViewport(canvas),
    width = Math.max(1, rect.width);
  const size = Math.max(1, Math.round(width * (window.devicePixelRatio || 1)));
  const canvasKey = JSON.stringify([
    fieldVersion,
    n,
    size,
    width,
    camera.zoom,
    camera.x,
    camera.y,
    mode,
    selected,
    !living ? hover : null,
    hoveredObjectHandle,
    gesture === 'transform' ? transformStart?.property : gesture === 'source' ? 'move' : null,
    thresholdLevel(),
    viewMode,
    byId<HTMLSelectElement>('cyclicIntensity').value,
    ambiguity.value,
    [
      'contour',
      'levels',
      'gradient',
      'grid',
      'points',
      'values',
      'markers',
      'diagram',
      'orbitPaths',
      'coloredLevels',
      'editHandles',
    ].map(enabled),
    byId<HTMLInputElement>('levelCount').value,
    byId<HTMLSelectElement>('heatPalette').value,
    byId<HTMLInputElement>('heatBoost').value,
    displayedColorBounds(),
    byId<HTMLInputElement>('arrowDensity').value,
    [...selectedNodes].sort(),
    byId<HTMLSelectElement>('motion').value,
  ]);
  const drewCanvas = canvasKey !== lastCanvasKeys.get(canvas);
  if (drewCanvas) {
    if (canvas.width !== size || canvas.height !== size) {
      canvas.width = canvas.height = size;
    }
    ctx.setTransform(size, 0, 0, size, 0, 0);
    ctx.fillStyle = '#101725';
    ctx.fillRect(0, 0, 1, 1);
    const px = (i: number) => view(i / (n - 1), 'x'),
      py = (i: number) => view(i / (n - 1), 'y'),
      step = (viewport.span * camera.zoom) / (n - 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(viewport.inset, viewport.inset, viewport.span, viewport.span);
    ctx.clip();
    const shadeVisible =
      !living ||
      displayedSources().some((source) => source.enabled !== false) ||
      rangeMin !== 0 ||
      rangeMax !== 0;
    if (shadeVisible && (viewMode === 'heatmap' || viewMode === 'solid')) {
      updateHeatmap(viewMode === 'heatmap', viewMode === 'solid');
    }
    if (shadeVisible && (viewMode === 'direction' || (living && viewMode === 'phase'))) {
      drawCyclicField(living && viewMode === 'phase' ? 'phase' : 'direction', ctx);
    }
    if (shadeVisible && living && viewMode === 'mix' && mixedPixels) {
      ctx.drawImage(
        mixTexture,
        view(0, 'x'),
        view(0, 'y'),
        viewport.span * camera.zoom,
        viewport.span * camera.zoom,
      );
    }
    if (shadeVisible && viewMode === 'heatmap') {
      ctx.drawImage(
        texture,
        view(0, 'x'),
        view(0, 'y'),
        viewport.span * camera.zoom,
        viewport.span * camera.zoom,
      );
    }
    if (shadeVisible && viewMode === 'solid') {
      ctx.drawImage(
        solidTexture,
        view(0, 'x'),
        view(0, 'y'),
        viewport.span * camera.zoom,
        viewport.span * camera.zoom,
      );
    }
    if (mode === 'inspect' && selected && enabled('diagram')) {
      ctx.fillStyle = '#81fff333';
      ctx.fillRect(px(selected.x), py(selected.y), step, step);
    }
    const half = 0.5 / camera.zoom;
    const x0 = Math.max(0, Math.floor((camera.x - half) * (n - 1))),
      x1 = Math.min(n - 1, Math.ceil((camera.x + half) * (n - 1)));
    const y0 = Math.max(0, Math.floor((camera.y - half) * (n - 1))),
      y1 = Math.min(n - 1, Math.ceil((camera.y + half) * (n - 1)));
    if (living && enabled('orbitPaths')) {
      ctx.lineWidth = 1 / width;
      for (const source of sources) {
        const path = source.orbit;
        if (
          !path ||
          path.rx === 0 ||
          path.ry === 0 ||
          worldEntries(committedLiving.root).find((entry) => entry.node.id === source.id)?.motion.mode !==
            'orbit'
        ) {
          continue;
        }
        ctx.strokeStyle = sourceColorHex(source) + '70';
        ctx.beginPath();
        ctx.ellipse(
          view(path.cx, 'x'),
          view(path.cy, 'y'),
          path.rx * viewport.span * camera.zoom,
          path.ry * viewport.span * camera.zoom,
          path.angle,
          0,
          2 * Math.PI,
        );
        ctx.stroke();
      }
    }
    if (enabled('grid')) {
      drawCachedGrid(width, size, x0, x1, y0, y1, ctx);
    }
    if (enabled('levels')) {
      drawLevels(width, size, x0, x1, y0, y1, ctx);
    } else if (levelRasterKey) {
      levelTexture.width = levelTexture.height = 0;
      levelRasterKey = lastLevelRasterCandidate = '';
    }
    if (enabled('contour')) {
      ctx.strokeStyle = '#75f1d1';
      ctx.lineWidth = 2.5 / width;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const [a, b] of getContours()) {
        if (
          Math.max(a.x, b.x) < x0 ||
          Math.min(a.x, b.x) > x1 ||
          Math.max(a.y, b.y) < y0 ||
          Math.min(a.y, b.y) > y1
        ) {
          continue;
        }
        ctx.moveTo(px(a.x), py(a.y));
        ctx.lineTo(px(b.x), py(b.y));
      }
      ctx.stroke();
    }
    if (enabled('gradient')) {
      const spacing = [80, 54, 36, 26, 18][
          Math.max(0, Math.min(4, Number(byId<HTMLInputElement>('arrowDensity').value) - 1))
        ],
        stride = Math.max(1, Math.ceil(spacing / (step * width))),
        sample = createGradientSampler(field);
      const buckets: Array<{ x: number; y: number; dx: number; dy: number; length: number }[]> = Array.from(
        { length: 16 },
        () => [],
      );
      for (let y = Math.ceil(y0 / stride) * stride; y <= y1; y += stride) {
        for (let x = Math.ceil(x0 / stride) * stride; x <= x1; x += stride) {
          const startX = px(x),
            startY = py(y);
          if (
            startX < viewport.inset ||
            startX > 1 - viewport.inset ||
            startY < viewport.inset ||
            startY > 1 - viewport.inset
          ) {
            continue;
          }
          const g = sample(x, y),
            magnitude = Math.hypot(g.dx, g.dy),
            style = gradientArrowStyle(magnitude);
          if (!style) {
            continue;
          }
          const bucket = Math.round(style.opacity * 15);
          if (bucket === 0) {
            continue;
          }
          buckets[bucket].push({
            x: startX,
            y: startY,
            dx: g.dx / magnitude,
            dy: g.dy / magnitude,
            length: style.length / width,
          });
        }
      }
      ctx.save();
      ctx.strokeStyle = '#f5f8ff';
      ctx.lineWidth = 1.25 / width;
      for (let i = 1; i < buckets.length; i++) {
        if (buckets[i].length) {
          ctx.globalAlpha = (0.7 * i) / 15;
          ctx.beginPath();
          for (const arrow of buckets[i]) {
            const { x, y, dx, dy, length } = arrow,
              endX = x + dx * length,
              endY = y + dy * length,
              head = Math.min(length * 0.4, 4 / width);
            ctx.moveTo(x, y);
            ctx.lineTo(endX, endY);
            ctx.moveTo(endX - head * dx + head * 0.6 * dy, endY - head * dy - head * 0.6 * dx);
            ctx.lineTo(endX, endY);
            ctx.lineTo(endX - head * dx - head * 0.6 * dy, endY - head * dy + head * 0.6 * dx);
          }
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    const showPoints = enabled('points') && step * width >= 8,
      showValues = enabled('values');
    const valueFontSize = Math.max(10, Math.min(12, width / 52));
    let valueSpacing = 40;
    if (showValues) {
      ctx.save();
      ctx.font = `${valueFontSize}px system-ui`;
      const characters = Math.max(5, formatSampleValue(rangeMin).length, formatSampleValue(rangeMax).length);
      valueSpacing = Math.max(valueSpacing, ctx.measureText('8'.repeat(characters)).width + 4);
      ctx.restore();
    }
    const valueStride = Math.max(1, Math.ceil(valueSpacing / (step * width)));
    const hints: string[] = [];
    if (enabled('points') && !showPoints) {
      hints.push('Zoom in for point classes.');
    }
    let valuesThinned = showValues && valueStride > 1;
    const currentThreshold = thresholdLevel();
    if (showPoints) {
      for (const high of [false, true]) {
        ctx.beginPath();
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            if (field[y][x] >= currentThreshold === high) {
              const sx = px(x),
                sy = py(y),
                radius = 3.1 / width;
              ctx.moveTo(sx + radius, sy);
              ctx.arc(sx, sy, radius, 0, Math.PI * 2);
            }
          }
        }
        ctx.fillStyle = high ? '#f8bc70' : '#63738d';
        ctx.fill();
      }
    }
    if (showValues) {
      ctx.restore();
      ctx.save();
      withPixelText(ctx, width, size, () => {
        ctx.fillStyle = '#e2e9f5';
        ctx.font = `${valueFontSize}px system-ui`;
        const left = 2,
          right = width - 2;
        ctx.textBaseline = 'middle';
        const widths = new Map<string, number>();
        const columns = scalarValueIndices(
          Math.max(0, Math.ceil((camera.x - half) * (n - 1))),
          Math.min(n - 1, Math.floor((camera.x + half) * (n - 1))),
          valueStride,
        );
        const rows = scalarValueIndices(
          Math.max(0, Math.ceil((camera.y - half) * (n - 1))),
          Math.min(n - 1, Math.floor((camera.y + half) * (n - 1))),
          valueStride,
        );
        for (const y of rows) {
          for (const x of columns) {
            const sx = px(x) * width,
              sy = py(y) * width;
            if (
              sx < left - 2 ||
              sx > right + 2 ||
              sy < viewport.inset * width ||
              sy > (1 - viewport.inset) * width
            ) {
              continue;
            }
            const text = formatSampleValue(field[y][x]);
            let textWidth = widths.get(text);
            if (textWidth === undefined) {
              textWidth = ctx.measureText(text).width;
              widths.set(text, textWidth);
            }
            const drawX = sx - textWidth / 2;
            ctx.textAlign = 'left';
            ctx.fillText(text, drawX, sy);
          }
        }
      });
      ctx.beginPath();
      ctx.rect(viewport.inset, viewport.inset, viewport.span, viewport.span);
      ctx.clip();
    }
    if (valuesThinned) {
      hints.push('Values are spaced for readability; zoom in for more.');
    }
    if (primary) {
      setText('densityHint', hints.join(' '));
      setProp(byId('densityHint'), 'hidden', hints.length === 0);
    }

    if (hover && mode === 'draw' && !living) {
      ctx.beginPath();
      ctx.arc(px(hover.x), py(hover.y), 7 / width, 0, Math.PI * 2);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5 / width;
      ctx.stroke();
    }
    if (living && enabled('markers')) {
      displayedSources()
        .filter((source) => source.enabled !== false)
        .forEach((source) => {
          const x = view(source.x, 'x'),
            y = view(source.y, 'y');
          ctx.beginPath();
          ctx.arc(x, y, 11 / width, 0, Math.PI * 2);
          const color = sourceColorHex(source);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.strokeStyle = selectionCovers(source.id) ? '#fff' : color;
          ctx.lineWidth = (selectionCovers(source.id) ? 2.5 : 1) / width;
          ctx.stroke();
          withPixelText(ctx, width, size, () => {
            const rgb = parseInt(sourceColorHex(source).slice(1), 16);
            ctx.fillStyle =
              (rgb >> 16) * 0.299 + ((rgb >> 8) & 255) * 0.587 + (rgb & 255) * 0.114 > 145
                ? '#101725'
                : '#fff';
            ctx.textAlign = 'center';
            ctx.font = '11px system-ui';
            ctx.fillText(
              String(sources.findIndex((item) => item.id === source.id) + 1),
              x * width,
              y * width + 4,
            );
          });
        });
    }
    if (living && mode === 'draw' && enabled('editHandles')) {
      drawObjectHandles(ctx, width, size);
    }
    ctx.restore();
    lastCanvasKeys.set(canvas, canvasKey);
  }
  if (!primary) {
    return drewCanvas;
  }
  const visibleViews = new Set([viewMode, comparisonView()]),
    usesView = (view: FieldView) => visibleViews.has(view);
  setProp(byId<HTMLInputElement>('mix'), 'disabled', !living);
  setProp(byId<HTMLInputElement>('phase'), 'disabled', !living);
  setProp(byId('cyclicControls'), 'hidden', !usesView('phase') && !usesView('direction'));
  setProp(byId('cyclicLegend'), 'hidden', !usesView('phase') && !usesView('direction'));
  setProp(byId('phaseHelp'), 'hidden', !usesView('phase') && !usesView('direction'));
  setText(
    'phaseHelp',
    !usesView('phase') && usesView('direction')
      ? 'Direction of steepest field increase: 0° right, 90° down. Brightness shows slope strength; flat regions fade.'
      : displayedSources().some(
            (source) => sourceFormulas.find((formula) => formula.id === source.shape)?.supportsPhase,
          )
        ? 'Wave phase: hue wraps through a full cycle. Destructive interference fades toward the background.'
        : 'Choose Wave or Radial wave sources to see phase. Other shapes have no defined wave phase.',
  );
  setProp(byId('mixControls'), 'hidden', !living || !usesView('mix'));
  for (const id of [
    'livingControls',
    'sceneMotionControls',
    'combineControls',
    'previewControls',
    'sceneControls',
    'keepLookControl',
  ]) {
    setProp(byId(id), 'hidden', !living);
  }
  for (const id of ['sourceControls', 'sourcePanel']) {
    setProp(byId(id), 'hidden', !living || mode === 'inspect');
  }
  for (const id of ['paintControls', 'paintPanel']) {
    setProp(byId(id), 'hidden', living || mode === 'inspect');
  }
  setProp(byId('inspectionPanel'), 'hidden', mode !== 'inspect');
  setProp(
    byId<HTMLButtonElement>('undo'),
    'disabled',
    living || undoHistory.length === 0 || activePointer !== null,
  );
  setText('play', running ? 'Pause' : 'Play');
  setAttr('play', 'aria-pressed', String(running));
  setProp(byId<HTMLButtonElement>('step'), 'disabled', running);
  setText('brushValue', Number(brush.value).toFixed(2));
  setText('zoomValue', `${camera.zoom.toFixed(2)}×`);
  setText('speedValue', `${Number(byId<HTMLInputElement>('speed').value).toFixed(1)}×`);
  const t = thresholdLevel();
  setProp(threshold, 'min', String(thresholdBounds[experiment].min));
  setProp(threshold, 'max', String(thresholdBounds[experiment].max));
  const minInput = byId<HTMLInputElement>('thresholdMin'),
    maxInput = byId<HTMLInputElement>('thresholdMax');
  if (document.activeElement !== minInput) {
    setProp(minInput, 'value', threshold.min);
  }
  if (document.activeElement !== maxInput) {
    setProp(maxInput, 'value', threshold.max);
  }
  setText('thresholdValue', format(t));
  setProp(byId<HTMLInputElement>('autoThreshold'), 'checked', autoLevels[experiment]);
  setText(
    'rangeBounds',
    `${format(thresholdBounds[experiment].min)} … ${format(thresholdBounds[experiment].max)}`,
  );
  setProp(byId('autoRangeSettings'), 'hidden', !living || !autoLevels.living);
  setText('autoAverageValue', `${autoConfig.averagingSeconds.toFixed(2)} s`);
  setProp(byId<HTMLSelectElement>('lookPreset'), 'value', lookIds[experiment]);
  for (const option of Array.from(byId<HTMLSelectElement>('lookPreset').options ?? [])) {
    if (option.value !== 'custom') {
      setProp(option, 'disabled', !lookAvailable(option.value, displayedSources(), living));
    }
  }
  setProp(byId('autoThresholdControl'), 'hidden', !living);
  for (const [id, value] of [['autoAverage', autoConfig.averagingSeconds]] as const) {
    if (document.activeElement !== byId(id)) {
      setProp(byId<HTMLInputElement>(id), 'value', String(value));
    }
  }
  const now = performance.now();
  if (forceUI || now - lastRangeInfo >= 250 || lastRangeThreshold !== t || lastRangeMode !== experiment) {
    setText(
      'rangeInfo',
      `Sampled range ${formatSampleValue(rangeMin)} … ${formatSampleValue(rangeMax)}${t < rangeMin || t > rangeMax ? ' · threshold is outside this field range' : ''}`,
    );
    lastRangeInfo = now;
    lastRangeThreshold = t;
    lastRangeMode = experiment;
  }
  setProp(byId('heatmapLegend'), 'hidden', !usesView('heatmap') && !enabled('levels'));
  const paletteBounds = displayedColorBounds(),
    paletteName = byId<HTMLSelectElement>('heatPalette').value;
  setProp(byId('paletteControls'), 'hidden', !usesView('heatmap') && !enabled('levels'));
  const rampKey = `${paletteName}:${paletteBounds.min}:${paletteBounds.max}:${byId<HTMLInputElement>('heatBoost').value}`;
  if ((usesView('heatmap') || enabled('levels')) && legendKey !== rampKey) {
    setProp(
      byId('heatRamp').style,
      'background',
      paletteGradient(
        paletteName,
        paletteBounds.min,
        paletteBounds.max,
        Number(byId<HTMLInputElement>('heatBoost').value),
      ),
    );
    legendKey = rampKey;
  }
  if ((usesView('phase') || usesView('direction')) && !cyclicRampInitialized) {
    setProp(byId('cyclicRamp').style, 'background', paletteGradient('twilight', 0, 360));
    cyclicRampInitialized = true;
  }
  setText('heatLow', format(paletteBounds.min));
  setText('heatHigh', format(paletteBounds.max));
  setProp(byId<HTMLSelectElement>('colorRangeMode'), 'value', colorRangeModes[experiment]);
  setProp(byId('fixedColorControls'), 'hidden', colorRangeModes[experiment] !== 'fixed');
  setText('colorRangeLabel', `${format(paletteBounds.min)} … ${format(paletteBounds.max)}`);
  for (const [id, value] of [
    ['colorMin', paletteBounds.min],
    ['colorMax', paletteBounds.max],
  ] as const) {
    if (document.activeElement !== byId(id)) {
      setProp(byId<HTMLInputElement>(id), 'value', String(value));
    }
  }
  setProp(byId('gradientControls'), 'hidden', !enabled('gradient'));
  setText(
    'arrowDensityValue',
    ['Sparse', 'Low', 'Medium', 'High', 'Dense'][Number(byId<HTMLInputElement>('arrowDensity').value) - 1] ??
      'Medium',
  );
  const motionModes = new Set(motionEditorTargets().map((target) => target.resolved.mode));
  setProp(
    byId('motionSettings'),
    'hidden',
    !['attract', 'vortex', 'flow', 'turbulent', 'wander'].some((motion) =>
      motionModes.has(motion as MotionMode),
    ),
  );
  for (const [id, value] of [
    ['clusterSettings', 'attract'],
    ['vortexSettings', 'vortex'],
    ['wanderSettings', 'wander'],
  ] as const) {
    setProp(byId(id), 'hidden', !motionModes.has(value));
  }
  setProp(byId('flowSettings'), 'hidden', !motionModes.has('flow') && !motionModes.has('turbulent'));
  setText(
    'heatBoostValue',
    Number(byId<HTMLInputElement>('heatBoost').value) === 0
      ? 'Linear'
      : `${Math.round(Number(byId<HTMLInputElement>('heatBoost').value) * 100)}%`,
  );
  setProp(byId<HTMLSelectElement>('rangeMode'), 'value', rangeModes[experiment]);
  setProp(byId<HTMLOptionElement>('estimatedRangeOption'), 'disabled', !living);
  setProp(
    byId('estimateRange'),
    'hidden',
    !living || !['estimated', 'stress'].includes(rangeModes[experiment]),
  );
  setProp(byId<HTMLOptionElement>('stressRangeOption'), 'disabled', !living);
  setText('rangeStatus', rangeMessages[experiment]);
  setProp(byId('levelControls'), 'hidden', !enabled('levels'));
  setProp(cellCanvas, 'hidden', mode !== 'inspect' || !selected || !enabled('diagram'));
  if (mode !== 'inspect') {
    return drewCanvas;
  }
  const info = byId('inspection');
  if (!selected) {
    setText('inspection', 'Click a cell to inspect its corner values and contour.');
    return drewCanvas;
  }
  const cell = cellAt(selected.x, selected.y);
  if (!cellCanvas.hidden && drewCanvas) {
    renderCell(cell, selected);
  }
  const names = ['Top-left', 'Top-right', 'Bottom-right', 'Bottom-left'];
  const inspectorHTML = `<strong>Cell (${selected.x}, ${selected.y}) · case ${cell.code}</strong><br>${names.map((name, i) => `${name}: <code>${formatSampleValue(cell.values[i])}</code> ${cell.high[i] ? 'high' : 'low'}`).join('<br>')}<br><strong>${cell.segments.length} segment${cell.segments.length === 1 ? '' : 's'}</strong><br>${cell.resolution}`;
  setProp(info, 'innerHTML', inspectorHTML);
  return drewCanvas;
}
let sourceListKey = '';
const collapsedGroups = new Set<string>();
function escapeHTML(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );
}
function editorSelection(root = committedLiving.root): CompositionNode[] {
  return worldEntries(root)
    .filter((entry) => selectedNodes.has(entry.node.id))
    .map((entry) => entry.node);
}
function selectionCovers(id: string): boolean {
  return editorSelection().some((node) => compositionIds(node).includes(id));
}
function cancelCustomDraft(): void {
  if (customTimer !== null) {
    clearTimeout(customTimer);
  }
  customTimer = null;
  customGeneration++;
  customDraftDirty = false;
}
function changeSelection(ids: Iterable<string>, preferred?: string): void {
  cancelCustomDraft();
  pickRevision++;
  editorRevision++;
  const entries = worldEntries(committedLiving.root),
    requested = new Set(
      [...ids].filter(
        (id) => id !== committedLiving.root.id && !!findCompositionNode(committedLiving.root, id),
      ),
    ),
    parents = new Map(entries.map((entry) => [entry.node.id, entry.parentId]));
  selectedNodes = new Set(
    [...requested].filter((id) => {
      let parent = parents.get(id);
      while (parent) {
        if (requested.has(parent)) {
          return false;
        }
        parent = parents.get(parent);
      }
      return true;
    }),
  );
  selectedSource = preferred && selectedNodes.has(preferred) ? preferred : ([...selectedNodes][0] ?? '');
  requestedSelection = selectedSource;
  refreshEditor();
  render();
}
function toggleNodeSelection(id: string, checked: boolean): void {
  const next = new Set(selectedNodes);
  if (checked) {
    next.add(id);
  } else {
    for (const selected of selectedNodes) {
      const node = findCompositionNode(committedLiving.root, selected);
      if (!node || !compositionIds(node).includes(id)) {
        continue;
      }
      next.delete(selected);
      const expand = (candidate: CompositionNode): void => {
        if (candidate.id === id) {
          return;
        }
        if (candidate.kind === 'group' && compositionIds(candidate).includes(id)) {
          candidate.children.forEach(expand);
        } else {
          next.add(candidate.id);
        }
      };
      expand(node);
    }
  }
  changeSelection(next, id);
}
function chooseSource(id: string, toggle: boolean): boolean {
  if (!toggle && selectedNodes.has(id)) {
    return true;
  }
  if (toggle) {
    toggleNodeSelection(id, !selectionCovers(id));
  } else {
    changeSelection([id], id);
  }
  return selectedNodes.has(id);
}
function refreshSourceList(): void {
  const selectedCoverage = new Set(editorSelection().flatMap(compositionIds));
  const root = committedLiving.root,
    entries = worldEntries(root),
    byNode = new Map(entries.map((entry) => [entry.node.id, entry]));
  const key = JSON.stringify([
    entries.map(({ node, parentId, enabled }) => [
      node.id,
      node.name,
      node.kind,
      parentId,
      enabled,
      node.enabled,
      node.kind === 'group' ? node.method : node.shape,
      node.kind === 'source' ? sourceColorHex(node) : '',
    ]),
    [...collapsedGroups],
  ]);
  if (key !== sourceListKey) {
    const rows = entries
      .filter((entry) => entry.node !== root)
      .map((entry) => {
        let depth = 0,
          parent = entry.parentId;
        while (parent && parent !== root.id) {
          if (collapsedGroups.has(parent)) {
            return '';
          }
          depth++;
          parent = byNode.get(parent)!.parentId;
        }
        const node = entry.node,
          id = escapeHTML(node.id),
          name = escapeHTML(node.name),
          group = node.kind === 'group';
        return `<div class="source-row${entry.enabled ? '' : ' source-off'}" style="padding-left:${depth * 14}px">${group ? `<button class="source-branch-toggle" data-group-toggle="${id}" aria-label="${collapsedGroups.has(node.id) ? 'Expand' : 'Collapse'} ${name}" aria-expanded="${!collapsedGroups.has(node.id)}">${collapsedGroups.has(node.id) ? '▸' : '▾'}</button>` : '<span class="source-indent"></span>'}<label class="source-selection"><input type="checkbox" data-source-id="${id}">${group ? '<span>◈</span>' : `<span class="source-swatch" style="background:${sourceColorHex(node)}"></span>`}<span>${name}</span><small>${group ? `${node.children.length} · ${node.method}` : (sourceFormulas.find((shape) => shape.id === node.shape)?.name ?? 'Custom JS')}</small></label><label class="source-power" title="Enable ${name}"><input type="checkbox" data-source-enabled="${id}" aria-label="Enable ${name}"></label></div>`;
      });
    sourceList.innerHTML =
      '<div class="source-columns"><span>Select</span><span>Enabled</span></div>' + rows.join('');
    sourceListKey = key;
    byId<HTMLSelectElement>('sourcePreview').innerHTML =
      '<option value="combined">Combined field</option>' +
      entries
        .filter((entry) => entry.node !== root)
        .map(
          ({ node, enabled }) =>
            `<option value="${escapeHTML(node.id)}">${node.kind === 'group' ? '◈ ' : ''}${escapeHTML(node.name)}${enabled ? '' : ' (off)'}</option>`,
        )
        .join('');
  }
  setProp(byId<HTMLSelectElement>('sourcePreview'), 'value', previewSource);
  for (const checkbox of sourceList.querySelectorAll<HTMLInputElement>('input[data-source-id]')) {
    const id = checkbox.dataset.sourceId!,
      node = findCompositionNode(root, id)!;
    setProp(checkbox, 'checked', selectedCoverage.has(id));
    setProp(
      checkbox,
      'indeterminate',
      node.kind === 'group' &&
        !selectedCoverage.has(id) &&
        compositionIds(node).some((child) => selectedNodes.has(child)),
    );
  }
  for (const checkbox of sourceList.querySelectorAll<HTMLInputElement>('input[data-source-enabled]')) {
    setProp(
      checkbox,
      'checked',
      findCompositionNode(root, checkbox.dataset.sourceEnabled!)?.enabled !== false,
    );
  }
  const all = byId<HTMLInputElement>('allSources'),
    covered = sources.filter((source) => selectedCoverage.has(source.id)).length;
  setProp(all, 'checked', sources.length > 0 && covered === sources.length);
  setProp(all, 'indeterminate', covered > 0 && covered < sources.length);
  setProp(all, 'disabled', sources.length === 0);
  setProp(byId('sourceEditor'), 'hidden', selectedNodes.size === 0);
  setProp(byId<HTMLButtonElement>('removeSource'), 'disabled', selectedNodes.size === 0);
  setProp(byId<HTMLButtonElement>('addSource'), 'disabled', sources.length >= 32);
  setProp(
    byId<HTMLButtonElement>('ungroupSelection'),
    'disabled',
    selectedNodes.size !== 1 || editorSelection()[0]?.kind !== 'group',
  );
  setText('groupSelection', selectedNodes.size ? 'Group selection' : 'Add group');
  setText(
    'selectionSummary',
    selectedNodes.size ? `${selectedNodes.size} selected` : 'Select a source or group to edit',
  );
}
function updateEditorOutputs(): void {
  const nodes = editorSelection(),
    leaves = nodes.filter((node): node is SourceNode => node.kind === 'source');
  setProp(
    byId<HTMLInputElement>('sourceEnabled'),
    'checked',
    nodes.length > 0 && nodes.every((node) => node.enabled !== false),
  );
  setProp(
    byId<HTMLInputElement>('sourceEnabled'),
    'indeterminate',
    nodes.some((node) => node.enabled === false) && nodes.some((node) => node.enabled !== false),
  );
  setText(
    'sourceColorValue',
    leaves.length
      ? leaves.some((source) => sourceColorHex(source) !== sourceColorHex(leaves[0]))
        ? 'Mixed'
        : sourceColorHex(leaves[0])
      : '—',
  );
  for (const [key, id] of [
    ['radius', 'radiusValue'],
    ['strength', 'strengthValue'],
    ['softness', 'softnessValue'],
    ['offset', 'offsetValue'],
    ['rotation', 'rotationValue'],
  ] as const) {
    const values = nodes.map((node) =>
      key === 'radius'
        ? node.kind === 'group'
          ? node.size
          : node.radius
        : key === 'softness'
          ? node.kind === 'source'
            ? (node.softness ?? 0.12)
            : 0.12
          : key === 'offset'
            ? (node.offset ?? 0)
            : key === 'rotation'
              ? ((node.rotation ?? 0) * 180) / Math.PI
              : node[key],
    );
    setText(
      id,
      values.length && values.some((value) => value !== values[0])
        ? 'Mixed'
        : values.length
          ? format(values[0]) + (key === 'rotation' ? '°' : '')
          : '—',
    );
  }
}
function refreshEditor(): void {
  refreshSourceList();
  updateEditorOutputs();
  const nodes = editorSelection(),
    first = nodes.find((node) => node.id === selectedSource) ?? nodes[0],
    leaves = nodes.filter((node): node is SourceNode => node.kind === 'source'),
    onlyLeaves = leaves.length === nodes.length && leaves.length > 0,
    groups = nodes.filter((node): node is GroupNode => node.kind === 'group');
  setProp(byId('leafControls'), 'hidden', !onlyLeaves);
  setProp(byId('groupControls'), 'hidden', groups.length !== nodes.length || groups.length === 0);
  byId('formulaError').hidden = true;
  setProp(
    byId('softnessControls'),
    'hidden',
    !onlyLeaves ||
      !leaves.some(
        (item) =>
          item.shape === 'custom' ||
          sourceFormulas.find((shape) => shape.id === item.shape)?.supportsSoftness,
      ),
  );
  if (first) {
    const size = first.kind === 'group' ? first.size : first.radius;
    setProp(byId<HTMLInputElement>('radius'), 'max', first.kind === 'group' ? '3' : '.5');
    setProp(byId<HTMLInputElement>('radius'), 'value', String(size));
    setProp(byId<HTMLInputElement>('strength'), 'value', String(first.strength));
    setProp(byId<HTMLInputElement>('offset'), 'value', String(first.offset ?? 0));
    setProp(byId<HTMLInputElement>('rotation'), 'value', String(((first.rotation ?? 0) * 180) / Math.PI));
    setProp(byId<HTMLInputElement>('nodeName'), 'disabled', nodes.length !== 1);
    setProp(byId<HTMLInputElement>('nodeName'), 'value', nodes.length === 1 ? first.name : 'Mixed names');
    const entries = worldEntries(committedLiving.root),
      parents = new Set(nodes.map((node) => entries.find((entry) => entry.node.id === node.id)!.parentId)),
      excluded = new Set(nodes.flatMap(compositionIds));
    byId<HTMLSelectElement>('parentGroup').innerHTML =
      (parents.size > 1 ? '<option value="mixed" disabled>Mixed parents</option>' : '') +
      entries
        .filter((entry) => entry.node.kind === 'group' && !excluded.has(entry.node.id))
        .map(({ node }) => `<option value="${escapeHTML(node.id)}">${escapeHTML(node.name)}</option>`)
        .join('');
    setProp(byId<HTMLSelectElement>('parentGroup'), 'value', parents.size === 1 ? [...parents][0]! : 'mixed');
    if (groups.length) {
      setProp(
        byId<HTMLSelectElement>('groupCombine'),
        'value',
        groups.every((node) => node.method === groups[0].method) ? groups[0].method : 'mixed',
      );
    }
  }
  syncMotionSettingsUI();
  if (onlyLeaves) {
    const source = leaves.find((source) => source.id === selectedSource) ?? leaves[0],
      mixed = leaves.some(
        (other) => other.shape !== source.shape || (source.shape === 'custom' && other.code !== source.code),
      ),
      families = new Set(leaves.map((item) => formulaFamily(item.shape))),
      family = families.size > 1 ? 'mixed' : formulaFamily(source.shape);
    setProp(byId<HTMLSelectElement>('functionFamily'), 'value', family);
    fillFormulaVariants(family);
    byId<HTMLSelectElement>('formulaPreset').value = mixed ? 'mixed' : source.shape;
    byId<HTMLTextAreaElement>('formula').value = source.code;
    showFormulaDraft();
    byId<HTMLInputElement>('sourceColor').value = sourceColorHex(source);
    byId<HTMLInputElement>('softness').value = String(source.softness ?? 0.12);
  }
}
function selectionDragActors(): FieldSource[] {
  return worldEntries(committedLiving.root)
    .filter((entry) => selectedNodes.has(entry.node.id))
    .map(({ node, parentFrame, frame }) => {
      if (node.kind === 'source') {
        return worldCompositionSource(node, parentFrame);
      }
      return {
        id: node.id,
        name: node.name,
        x: frame.x,
        y: frame.y,
        vx: 0,
        vy: 0,
        radius: compositionActorRadius(node) * parentFrame.size,
        strength: node.strength,
        shape: 'group',
        code: '',
        evaluate: compositionActorEvaluate,
        ...(node.orbit ? { orbit: transformCompositionOrbit(node.orbit, parentFrame) } : {}),
        ...(node.wander ? { wander: transformCompositionWander(node.wander, parentFrame) } : {}),
      };
    });
}
type ObjectHandle = { property: 'move' | 'radius' | 'strength' | 'rotation'; point: Point };
function objectHandles(): {
  node: CompositionNode | null;
  center: Point;
  corners: Point[];
  members: FieldSource[];
  handles: ObjectHandle[];
  label: string;
} | null {
  const entries = worldEntries(committedLiving.root).filter(
    (entry) => selectedNodes.has(entry.node.id) && entry.enabled,
  );
  if (!entries.length) {
    return null;
  }
  const entry = selectedNodes.size === 1 ? entries[0] : null,
    node = entry?.node ?? null,
    angle = entry?.frame.rotation ?? 0;
  const ids = new Set(entries.flatMap((entry) => compositionIds(entry.node))),
    members = worldSources(committedLiving.root).filter(
      (source) => ids.has(source.id) && source.enabled !== false,
    );
  const origin = entry ? { x: entry.frame.x, y: entry.frame.y } : { x: 0, y: 0 },
    c = Math.cos(angle),
    s = Math.sin(angle);
  const extents = members.map((source) => ({
    x: c * (source.x - origin.x) + s * (source.y - origin.y),
    y: -s * (source.x - origin.x) + c * (source.y - origin.y),
    radius: source.radius,
  }));
  if (!extents.length) {
    for (const selected of entries) {
      extents.push({
        x: c * (selected.frame.x - origin.x) + s * (selected.frame.y - origin.y),
        y: -s * (selected.frame.x - origin.x) + c * (selected.frame.y - origin.y),
        radius: 0,
      });
    }
  }
  const left = Math.min(...extents.map((p) => p.x - p.radius)),
    right = Math.max(...extents.map((p) => p.x + p.radius)),
    top = Math.min(...extents.map((p) => p.y - p.radius)),
    bottom = Math.max(...extents.map((p) => p.y + p.radius));
  const toWorld = (x: number, y: number): Point => ({
    x: origin.x + c * x - s * y,
    y: origin.y + s * x + c * y,
  });
  const center = node?.kind === 'source' ? origin : toWorld((left + right) / 2, (top + bottom) / 2),
    pixel = 1 / (viewport.width * viewport.span * camera.zoom);
  // Controls remain screen-sized; object extents are shown separately rather than stretching the arms.
  const radius =
    (node?.kind === 'source' ? Math.max(36, Math.min(64, (members[0]?.radius ?? 0) / pixel)) : 64) * pixel;
  const at = (r: number, a: number): Point => ({
    x: center.x + Math.cos(a) * r,
    y: center.y + Math.sin(a) * r,
  });
  const handles: ObjectHandle[] = [{ property: 'move', point: center }];
  if (node) {
    handles.push(
      { property: 'radius', point: at(radius, angle) },
      { property: 'rotation', point: at(radius + 20 * pixel, angle - Math.PI / 2) },
      { property: 'strength', point: at(54 * pixel, angle + Math.PI / 2) },
    );
  }
  return {
    node,
    center,
    handles,
    members,
    corners:
      node?.kind === 'source'
        ? []
        : [toWorld(left, top), toWorld(right, top), toWorld(right, bottom), toWorld(left, bottom)],
    label: node?.name ?? `${selectedNodes.size} selected`,
  };
}
function pickObjectHandle(point: Point, pixels: number): ObjectHandle | null {
  const geometry = objectHandles();
  if (!geometry) {
    return null;
  }
  const scale = viewport.width * viewport.span * camera.zoom;
  return (
    geometry.handles.find(
      (handle) => Math.hypot(handle.point.x - point.x, handle.point.y - point.y) * scale <= pixels,
    ) ?? null
  );
}
function drawObjectHandles(ctx: CanvasRenderingContext2D, width: number, size: number): void {
  const geometry = objectHandles();
  if (!geometry) {
    return;
  }
  const center = { x: view(geometry.center.x, 'x'), y: view(geometry.center.y, 'y') };
  ctx.save();
  ctx.strokeStyle = '#a3e9dbb0';
  ctx.lineWidth = 1 / width;
  ctx.setLineDash([4 / width, 4 / width]);
  if (geometry.corners.length) {
    ctx.beginPath();
    geometry.corners.forEach((p, i) => {
      const x = view(p.x, 'x'),
        y = view(p.y, 'y');
      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.closePath();
    ctx.fillStyle = '#70dfc40b';
    ctx.fill();
    ctx.stroke();
  }
  for (const source of geometry.members) {
    ctx.beginPath();
    ctx.arc(view(source.x, 'x'), view(source.y, 'y'), 15 / width, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (geometry.node?.kind === 'source' && geometry.members[0]) {
    ctx.beginPath();
    ctx.arc(center.x, center.y, geometry.members[0].radius * viewport.span * camera.zoom, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  const active = gesture === 'transform' ? transformStart?.property : gesture === 'source' ? 'move' : null;
  for (const handle of geometry.handles) {
    const x = view(handle.point.x, 'x'),
      y = view(handle.point.y, 'y'),
      hot = handle.property === (active ?? hoveredObjectHandle);
    ctx.strokeStyle = hot ? '#fff' : '#dce9ff88';
    ctx.lineWidth = (hot ? 2 : 1) / width;
    if (handle.property !== 'move') {
      ctx.beginPath();
      ctx.moveTo(center.x, center.y);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, y, (handle.property === 'move' ? 8 : hot ? 7 : 5) / width, 0, Math.PI * 2);
    ctx.fillStyle =
      handle.property === 'strength'
        ? '#f8bc70'
        : handle.property === 'rotation'
          ? '#a697ff'
          : handle.property === 'move'
            ? '#172539'
            : '#70dfc4';
    if (handle.property !== 'move' || geometry.node?.kind !== 'source' || !enabled('markers')) {
      ctx.fill();
    }
    ctx.stroke();
    const node = geometry.node,
      label =
        handle.property === 'move'
          ? geometry.label.length > 24
            ? geometry.label.slice(0, 23) + '…'
            : geometry.label
          : handle.property === 'radius'
            ? 'Size'
            : handle.property === 'rotation'
              ? 'Rotate'
              : 'Strength';
    const value =
      !node || handle.property === 'move'
        ? ''
        : handle.property === 'radius'
          ? (node.kind === 'group' ? node.size : node.radius).toFixed(2)
          : handle.property === 'rotation'
            ? `${(((node.rotation ?? 0) * 180) / Math.PI).toFixed(2)}°`
            : node.strength.toFixed(2);
    withPixelText(ctx, width, size, () => {
      ctx.font = '11px system-ui';
      ctx.textAlign = 'left';
      const labelWidth = ctx.measureText(label).width,
        total = labelWidth + (value ? ctx.measureText(value).width + 6 : 0),
        margin = 12;
      const dx = x - center.x,
        dy = y - center.y,
        labelX =
          Math.abs(dx) < 0.01 ? x * width - total / 2 : dx < 0 ? x * width - total - 11 : x * width + 11;
      const left = Math.max(margin, Math.min(width - margin - total, labelX)),
        top = Math.max(
          margin + 10,
          Math.min(
            width - margin,
            y * width + (handle.property === 'move' ? -15 : Math.abs(dx) < 0.01 ? (dy < 0 ? -12 : 20) : 4),
          ),
        );
      ctx.fillStyle = hot ? '#101725f2' : '#101725d9';
      ctx.fillRect(left - 4, top - 11, total + 8, 16);
      ctx.fillStyle = '#e9edf7';
      ctx.fillText(label, left, top);
      if (value) {
        ctx.fillStyle = '#b7dccc';
        ctx.fillText(value, left + labelWidth + 6, top);
      }
    });
  }
  ctx.restore();
}
function updateEditingCursor(): void {
  const property =
    mode === 'draw' && experiment === 'living' && enabled('editHandles') ? hoveredObjectHandle : null;
  interactionCanvas.style.cursor =
    mode === 'pan' || gesture === 'pan'
      ? gesture === 'pan'
        ? 'grabbing'
        : 'grab'
      : gesture === 'source'
        ? 'grabbing'
        : property === 'move'
          ? 'grab'
          : property === 'radius'
            ? 'ew-resize'
            : property === 'strength'
              ? 'ns-resize'
              : property === 'rotation'
                ? 'crosshair'
                : 'crosshair';
  interactionCanvas.title =
    property === 'move'
      ? 'Drag selection'
      : property
        ? `${property === 'radius' ? 'Size' : property === 'rotation' ? 'Rotate' : 'Strength'}: drag to adjust; Alt-drag for fine adjustment.`
        : '';
}
function finishStroke(cancelDrag = true): void {
  if (cancelDrag) {
    dragTarget = null;
  }
  if (strokeSnapshot) {
    undoHistory.push(strokeSnapshot);
    if (undoHistory.length > 100) {
      undoHistory.shift();
    }
  }
  strokeSnapshot = null;
  activePointer = null;
  gesture = null;
  previousPointer = null;
  transformStart = null;
  hoveredObjectHandle = null;
  updateEditingCursor();
}
function undo(): void {
  if (experiment !== 'painted' || activePointer !== null) {
    return;
  }
  const previous = undoHistory.pop();
  if (previous) {
    field = previous;
    updateRange();
    render();
  }
}
function position(event: { clientX: number; clientY: number }, nearest: boolean): Point | null {
  const p = world(event),
    x = p.x * (n - 1),
    y = p.y * (n - 1);
  if (nearest) {
    const px = Math.round(x),
      py = Math.round(y);
    if (px < 0 || px >= n || py < 0 || py >= n || Math.hypot(x - px, y - py) > 0.5) {
      return null;
    }
    return { x: px, y: py };
  }
  if (x < 0 || y < 0 || x >= n - 1 || y >= n - 1) {
    return null;
  }
  return { x: Math.floor(x), y: Math.floor(y) };
}
function paint(event: PointerEvent): void {
  const start = previousPointer ?? event,
    spacing = (interactionCanvas.getBoundingClientRect().width * viewport.span * camera.zoom) / (n - 1);
  const steps = Math.max(
    1,
    Math.ceil(Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) / (spacing / 3)),
  );
  for (let i = 0; i <= steps; i++) {
    const p = position(
      {
        clientX: start.clientX + ((event.clientX - start.clientX) * i) / steps,
        clientY: start.clientY + ((event.clientY - start.clientY) * i) / steps,
      },
      true,
    );
    if (p && field[p.y][p.x] !== Number(brush.value)) {
      strokeSnapshot ??= field.map((row) => row.slice());
      field[p.y][p.x] = Number(brush.value);
      heatmapDirty = true;
    }
  }
  previousPointer = { clientX: event.clientX, clientY: event.clientY };
  hover = position(event, true);
  updateRange();
  render();
}
async function movePointer(event: PointerEvent): Promise<void> {
  if (gesture === 'paint') {
    paint(event);
  } else if (gesture === 'pan' && previousPointer) {
    const width = interactionCanvas.getBoundingClientRect().width;
    camera.x -= (event.clientX - previousPointer.clientX) / width / viewport.span / camera.zoom;
    camera.y -= (event.clientY - previousPointer.clientY) / width / viewport.span / camera.zoom;
    cameraRevision++;
    clampCamera();
    previousPointer = { clientX: event.clientX, clientY: event.clientY };
    render();
  } else if (gesture === 'transform' && transformStart) {
    return queueSourceDrag({
      point: world(event),
      origin: transformStart.start,
      sources: [],
      transform: transformStart,
    });
  } else if (gesture === 'source' && dragStart && dragSources.length) {
    return queueSourceDrag({ point: world(event), origin: { ...dragStart }, sources: dragSources });
  }
}
function constrainMotionDrag(root: GroupNode, actors: FieldSource[], dx: number, dy: number): Point {
  const entries = new Map(worldEntries(root).map((entry) => [entry.node.id, entry]));
  let fraction = 1;
  for (const actor of actors) {
    const entry = entries.get(actor.id);
    if (!entry || entry.motion.mode === 'still') {
      continue;
    }
    const domain = composeCompositionFrames(entry.parentFrame, entry.node.domain ?? identityCompositionFrame),
      inverse = inverseCompositionFrame(domain),
      delta = compositionTransformVector(inverse, dx, dy),
      center = compositionTransformPoint(inverse, actor.x, actor.y);
    const bounds = [{ x: center.x, y: center.y }];
    if (entry.motion.mode === 'orbit' && actor.orbit) {
      const path = transformCompositionOrbit(actor.orbit, inverse),
        c = Math.cos(path.angle),
        s = Math.sin(path.angle),
        ex = Math.hypot(path.rx * c, path.ry * s),
        ey = Math.hypot(path.rx * s, path.ry * c);
      bounds.push({ x: path.cx - ex, y: path.cy - ey }, { x: path.cx + ex, y: path.cy + ey });
    }
    if (entry.motion.mode === 'wander' && actor.wander) {
      const region = transformCompositionWander(actor.wander, inverse);
      bounds.push(
        { x: region.cx - region.outer, y: region.cy - region.outer },
        { x: region.cx + region.outer, y: region.cy + region.outer },
      );
    }
    for (const point of bounds) {
      for (const axis of ['x', 'y'] as const) {
        if (delta[axis] !== 0) {
          const limit = (delta[axis] > 0 ? 1 - point[axis] : -point[axis]) / delta[axis];
          if (limit < fraction) {
            fraction = Math.max(0, limit);
          }
        }
      }
    }
  }
  // Keep inverse-transform roundoff from putting the constrained point just outside its box.
  if (fraction < 1) {
    fraction *= 1 - 16 * Number.EPSILON;
  }
  return { x: dx * fraction, y: dy * fraction };
}
function queueSourceDrag(target: DragTarget): Promise<void> {
  dragTarget = target;
  if (dragPump) {
    return dragPump;
  }
  const task = (async () => {
    while (dragTarget) {
      const current = dragTarget;
      dragTarget = null;
      if (current.transform) {
        const edit = current.transform,
          turn = Math.atan2(current.point.y - edit.center.y, current.point.x - edit.center.x) - edit.angle,
          deltaAngle = Math.atan2(Math.sin(turn), Math.cos(turn)),
          sensitivity = edit.fine ? 0.1 : 1;
        const size = edit.node.kind === 'group' ? edit.node.size : edit.node.radius;
        const value =
          edit.property === 'rotation'
            ? Math.atan2(
                Math.sin((edit.node.rotation ?? 0) + deltaAngle * sensitivity),
                Math.cos((edit.node.rotation ?? 0) + deltaAngle * sensitivity),
              )
            : edit.property === 'strength'
              ? Math.max(
                  -5,
                  Math.min(
                    5,
                    edit.node.strength +
                      (((edit.start.y - current.point.y) * viewport.width * viewport.span * camera.zoom) /
                        60) *
                        sensitivity,
                  ),
                )
              : Math.max(
                  0.02,
                  Math.min(
                    edit.node.kind === 'group' ? 3 : 0.5,
                    size *
                      (1 +
                        (Math.hypot(current.point.x - edit.center.x, current.point.y - edit.center.y) /
                          edit.distance -
                          1) *
                          sensitivity),
                  ),
                );
        const root = updateCompositionNode(desiredLiving.root, edit.id, (node) => {
          const changed =
            edit.property === 'radius' && node.kind === 'group'
              ? { ...node, size: value }
              : { ...node, [edit.property]: value };
          if (node.kind !== 'group' || edit.property === 'strength') {
            return changed;
          }
          // Keep the visible center fixed where the group's own motion bounds permit it.
          const ratio = edit.property === 'radius' ? value / size : 1,
            turn = edit.property === 'rotation' ? value - edit.node.rotation! : 0,
            c = Math.cos(turn),
            s = Math.sin(turn);
          const dx = edit.frameCenter.x - edit.center.x,
            dy = edit.frameCenter.y - edit.center.y;
          const requested = {
            x: edit.center.x + ratio * (c * dx - s * dy) - edit.frameCenter.x,
            y: edit.center.y + ratio * (s * dx + c * dy) - edit.frameCenter.y,
          };
          const allowed = constrainMotionDrag(desiredLiving.root, [edit.actor], requested.x, requested.y);
          const position =
            allowed.x === 0 && allowed.y === 0
              ? { x: edit.node.x, y: edit.node.y }
              : compositionTransformPoint(
                  inverseCompositionFrame(edit.parentFrame),
                  edit.frameCenter.x + allowed.x,
                  edit.frameCenter.y + allowed.y,
                );
          if (Math.hypot(allowed.x - requested.x, allowed.y - requested.y) > 1e-12) {
            byId('selectionStatus').textContent = 'Motion bounds limit this transform.';
          } else if (byId('selectionStatus').textContent === 'Motion bounds limit this transform.') {
            byId('selectionStatus').textContent = '';
          }
          const delta = { x: position.x - edit.node.x, y: position.y - edit.node.y };
          return {
            ...changed,
            x: position.x,
            y: position.y,
            ...(edit.node.orbit
              ? {
                  orbit: {
                    ...edit.node.orbit,
                    cx: edit.node.orbit.cx + delta.x,
                    cy: edit.node.orbit.cy + delta.y,
                  },
                }
              : {}),
            ...(edit.node.wander
              ? {
                  wander: {
                    ...edit.node.wander,
                    cx: edit.node.wander.cx + delta.x,
                    cy: edit.node.wander.cy + delta.y,
                  },
                }
              : {}),
          };
        });
        const result = await computeLiving({ root });
        refreshEditor();
        render();
        if (result === 'failed') {
          dragTarget = null;
          break;
        }
        continue;
      }
      const xs = current.sources.map((source) => source.x),
        ys = current.sources.map((source) => source.y);
      for (const source of current.sources) {
        if (source.orbit) {
          const p = source.orbit,
            c = Math.cos(p.angle),
            s = Math.sin(p.angle),
            ex = Math.hypot(p.rx * c, p.ry * s),
            ey = Math.hypot(p.rx * s, p.ry * c);
          xs.push(p.cx - ex, p.cx + ex);
          ys.push(p.cy - ey, p.cy + ey);
        }
        if (source.wander) {
          const p = source.wander;
          xs.push(p.cx - p.outer, p.cx + p.outer);
          ys.push(p.cy - p.outer, p.cy + p.outer);
        }
      }
      const requestedX = Math.max(
          0.02 - Math.min(...xs),
          Math.min(0.98 - Math.max(...xs), current.point.x - current.origin.x),
        ),
        requestedY = Math.max(
          0.02 - Math.min(...ys),
          Math.min(0.98 - Math.max(...ys), current.point.y - current.origin.y),
        );
      const { x: dx, y: dy } = constrainMotionDrag(
        desiredLiving.root,
        current.sources,
        requestedX,
        requestedY,
      );
      const originals = new Map(current.sources.map((source) => [source.id, source]));
      const entries = new Map(worldEntries(desiredLiving.root).map((entry) => [entry.node.id, entry]));
      const root = mapComposition(desiredLiving.root, (node) => {
        const start = originals.get(node.id),
          entry = entries.get(node.id);
        if (!start || !entry) {
          return node;
        }
        const inverse = inverseCompositionFrame(entry.parentFrame),
          point = compositionTransformPoint(inverse, start.x + dx, start.y + dy),
          delta = { x: point.x - node.x, y: point.y - node.y };
        return {
          ...node,
          x: point.x,
          y: point.y,
          ...(node.orbit
            ? { orbit: { ...node.orbit, cx: node.orbit.cx + delta.x, cy: node.orbit.cy + delta.y } }
            : {}),
          ...(node.wander
            ? { wander: { ...node.wander, cx: node.wander.cx + delta.x, cy: node.wander.cy + delta.y } }
            : {}),
        };
      });
      const result = await computeLiving({ root });
      render();
      if (result === 'failed') {
        dragTarget = null;
        break;
      }
    }
  })();
  dragPump = task;
  void task.finally(() => {
    if (dragPump === task) {
      dragPump = null;
    }
    if (dragTarget) {
      void queueSourceDrag(dragTarget);
    }
  });
  return task;
}
function beginSourceDrag(point: Point, pointerId: number): void {
  editorRevision++;
  if (dragPump) {
    sampleRevision++;
  }
  dragTarget = null;
  dragStart = point;
  dragSources = selectionDragActors();
  activePointer = pointerId;
  gesture = 'source';
  updateEditingCursor();
}
for (const canvas of [byId<HTMLCanvasElement>('canvas'), comparisonCanvas]) {
  canvas.addEventListener('pointerdown', (event) => {
    if (activePointer !== null || event.button !== 0) {
      return;
    }
    interactionCanvas = canvas;
    const pickToken = ++pickRevision;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    if (mode === 'pan' || event.shiftKey) {
      activePointer = event.pointerId;
      gesture = 'pan';
      previousPointer = { clientX: event.clientX, clientY: event.clientY };
      updateEditingCursor();
      return;
    }
    if (mode === 'inspect') {
      editorRevision++;
      selected = position(event, false);
      render();
      return;
    }
    if (experiment === 'painted') {
      activePointer = event.pointerId;
      gesture = 'paint';
      previousPointer = null;
      paint(event);
      return;
    }
    const point = world(event),
      rect = canvas.getBoundingClientRect(),
      width = rect.width,
      toggle = event.ctrlKey || event.metaKey;
    const control = enabled('editHandles')
      ? pickObjectHandle(point, event.pointerType === 'touch' ? 18 : 10)
      : null;
    if (control) {
      hoveredObjectHandle = control.property;
      if (control.property === 'move') {
        beginSourceDrag(point, event.pointerId);
      } else {
        editorRevision++;
        const geometry = objectHandles()!,
          node = geometry.node!,
          entry = worldEntries(committedLiving.root).find((entry) => entry.node.id === node.id)!;
        transformStart = {
          id: node.id,
          property: control.property,
          node,
          actor: selectionDragActors().find((actor) => actor.id === node.id)!,
          center: geometry.center,
          frameCenter: { x: entry.frame.x, y: entry.frame.y },
          parentFrame: entry.parentFrame,
          start: point,
          distance: Math.hypot(point.x - geometry.center.x, point.y - geometry.center.y),
          angle: Math.atan2(point.y - geometry.center.y, point.x - geometry.center.x),
          fine: event.altKey,
        };
        activePointer = event.pointerId;
        gesture = 'transform';
      }
      updateEditingCursor();
      render();
      return;
    }

    const handleRadius = event.pointerType === 'touch' ? 22 : 12;
    const hit = displayedSources()
      .filter((source) => source.enabled !== false)
      .reduce<FieldSource | undefined>((best, source) => {
        const distance = (s: FieldSource) =>
          Math.hypot(
            view(s.x, 'x') * width + rect.left - event.clientX,
            view(s.y, 'y') * width + rect.top - event.clientY,
          );
        return distance(source) < handleRadius && (!best || distance(source) < distance(best))
          ? source
          : best;
      }, undefined);
    if (hit) {
      if (chooseSource(hit.id, toggle)) {
        beginSourceDrag(point, event.pointerId);
      }
      render();
      return;
    }
    if (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) {
      return;
    }
    if (displayedValue(point) < thresholdLevel()) {
      if (!toggle) {
        changeSelection([]);
      }
      byId('selectionStatus').textContent = '';
      return;
    }
    activePointer = event.pointerId;
    gesture = 'pick';
    void picker
      .pickTree(
        committedLiving.root,
        point.x,
        point.y,
        simulationTime,
        previewSource === 'combined' ? undefined : previewSource,
      )
      .then((id) => {
        if (pickToken !== pickRevision || experiment !== 'living' || mode !== 'draw') {
          return;
        }
        const source = sources.find((source) => source.id === id),
          held = activePointer === event.pointerId;
        if (source) {
          const retained = chooseSource(source.id, toggle);
          if (held && retained) {
            beginSourceDrag(point, event.pointerId);
          }
        } else if (!toggle) {
          changeSelection([]);
        }
        byId('selectionStatus').textContent = '';
        render();
      })
      .catch((error) => {
        if (pickToken === pickRevision) {
          byId('selectionStatus').textContent = error instanceof Error ? error.message : String(error);
          render();
        }
      });
  });
  canvas.addEventListener('pointermove', (event) => {
    if (activePointer !== null && interactionCanvas !== canvas) {
      return;
    }
    interactionCanvas = canvas;
    const target = world(event);
    pointerTarget = target.x >= 0 && target.x <= 1 && target.y >= 0 && target.y <= 1 ? target : null;
    if (event.pointerId === activePointer) {
      movePointer(event);
    } else if (activePointer === null) {
      hover = position(event, true);
      const next =
          mode === 'draw' && experiment === 'living' && enabled('editHandles')
            ? (pickObjectHandle(target, event.pointerType === 'touch' ? 18 : 10)?.property ?? null)
            : null,
        changed = next !== hoveredObjectHandle;
      hoveredObjectHandle = next;
      updateEditingCursor();
      if (experiment === 'painted' || changed) {
        render();
      }
    }
  });
  canvas.addEventListener('pointerup', (event) => {
    if (event.pointerId !== activePointer) {
      return;
    }
    void movePointer(event);
    finishStroke(false);
    render();
  });
  for (const name of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(name, (event) => {
      if ((event as PointerEvent).pointerId !== activePointer) {
        return;
      }
      pickRevision++;
      finishStroke();
      hover = null;
      render();
    });
  }
  canvas.addEventListener('pointerleave', () => {
    pointerTarget = null;
    if (activePointer === null) {
      hover = null;
      hoveredObjectHandle = null;
      updateEditingCursor();
      render();
    }
  });
  canvas.addEventListener(
    'wheel',
    (event) => {
      interactionCanvas = canvas;
      event.preventDefault();
      setZoom(camera.zoom * Math.exp(-event.deltaY * 0.002), world(event));
    },
    { passive: false },
  );
}
function setInteractionMode(next: typeof mode): void {
  pickRevision++;
  editorRevision++;
  finishStroke();
  mode = next;
  for (const surface of [canvas, comparisonCanvas]) {
    surface.style.cursor = mode === 'pan' ? 'grab' : 'crosshair';
    surface.title = '';
  }
  for (const button of ['pan', 'draw', 'inspect']) {
    byId(button).classList.toggle('active', button === next);
    setAttr(button, 'aria-pressed', String(button === next));
  }
}
for (const id of ['pan', 'draw', 'inspect'] as const) {
  byId(id).addEventListener('click', () => {
    setInteractionMode(id);
    render();
  });
}
byId('fit').addEventListener('click', () => {
  camera.x = camera.y = 0.5;
  setZoom(1);
});
byId('zoom').addEventListener('input', () => setZoom(Number(byId<HTMLInputElement>('zoom').value)));
byId('undo').addEventListener('click', undo);
function adjustFocusedSelect(event: KeyboardEvent): boolean {
  const select = event.target as HTMLSelectElement | null;
  if (
    select?.tagName !== 'SELECT' ||
    select.multiple ||
    select.disabled ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.isComposing
  ) {
    return false;
  }
  const direction =
    event.key === 'ArrowDown' || event.key === 'ArrowRight'
      ? 1
      : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
        ? -1
        : 0;
  if (!direction && event.key !== 'Home' && event.key !== 'End') {
    return false;
  }
  event.preventDefault();
  const options = Array.from(select.options).filter(
    (option) =>
      !option.disabled &&
      !(
        option.parentElement?.tagName === 'OPTGROUP' && (option.parentElement as HTMLOptGroupElement).disabled
      ),
  );
  if (!options.length) {
    return true;
  }
  const current = options.findIndex((option) => option.value === select.value);
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? options.length - 1
        : current < 0
          ? direction > 0
            ? 0
            : options.length - 1
          : Math.max(0, Math.min(options.length - 1, current + direction));
  if (options[next].value !== select.value) {
    select.value = options[next].value;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return true;
}
window.addEventListener('keydown', (event) => {
  if (adjustFocusedSelect(event)) {
    return;
  }
  const target = event.target as HTMLElement;
  if (
    (event.ctrlKey || event.metaKey) &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'z' &&
    !['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName) &&
    !target.isContentEditable
  ) {
    event.preventDefault();
    undo();
  }
});
experimentControl.addEventListener('change', () =>
  switchExperiment(experimentControl.value as 'living' | 'painted'),
);
resolution.addEventListener('change', async () => {
  finishStroke();
  const count = Number(resolution.value),
    old = n;
  if (![16, 17, 32, 64, 128, 256, 512].includes(count)) {
    return;
  }
  if (experiment === 'living') {
    preferredResolution = count;
    const result = await computeLiving({ n: count });
    if (result === 'failed') {
      resolution.value = String(n);
    }
  } else {
    field = resample(field, count);
    undoHistory.length = 0;
    updateRange();
    n = count;
    if (selected) {
      selected = {
        x: Math.min(n - 2, Math.floor((selected.x / (old - 1)) * (n - 1))),
        y: Math.min(n - 2, Math.floor((selected.y / (old - 1)) * (n - 1))),
      };
    }
  }
  render();
});
preset.addEventListener('change', reset);
byId('reset').addEventListener('click', reset);
for (const id of [
  'brush',
  'ambiguity',
  'contour',
  'grid',
  'points',
  'values',
  'diagram',
  'markers',
  'orbitPaths',
  'editHandles',
  'levelCount',
  'coloredLevels',
  'arrowDensity',
]) {
  byId(id).addEventListener('input', () => {
    if (['contour', 'grid', 'points', 'values', 'markers', 'orbitPaths'].includes(id)) {
      const overlays =
        desiredLiving.setup?.definition.overlays ??
        desiredLiving.lookSetup?.settings.overlays ??
        readLookUI().overlays;
      void amendPendingScene({ overlays: { ...overlays, [id]: enabled(id) } });
    }
    if (id === 'ambiguity') {
      void amendPendingScene({ ambiguity: ambiguity.value as 'center' | 'high' | 'low' });
    }
    if (id === 'levelCount') {
      void amendPendingScene({ levelCount: Number(byId<HTMLInputElement>(id).value) });
    }
    render();
    if (id === 'arrowDensity') {
      void amendPendingScene({ arrowDensity: Number(byId<HTMLInputElement>(id).value) });
    }
    if (id === 'coloredLevels') {
      void amendPendingScene({ coloredLevels: enabled(id) });
    }
  });
}
function setColorRange(policy: LookSettings['colorRange'], bounds?: { min: number; max: number }): void {
  colorRangeModes[experiment] = policy;
  if (policy === 'field') {
    fitColors();
  } else {
    colorBounds[experiment] =
      policy === 'fixed'
        ? {
            ...(bounds ??
              colorBounds[experiment] ??
              paletteDefaultBounds(byId<HTMLSelectElement>('heatPalette').value)),
          }
        : null;
  }
  void amendPendingScene({
    colorRange: policy,
    ...(policy === 'fixed'
      ? { fixedColorBounds: { ...colorBounds[experiment]! } }
      : { fixedColorBounds: undefined }),
  });
  heatmapDirty = true;
  render();
}
byId('fitColors').addEventListener('click', () => setColorRange('field'));
byId('colorRangeMode').addEventListener('change', () =>
  setColorRange(byId<HTMLSelectElement>('colorRangeMode').value as LookSettings['colorRange']),
);
byId('paletteDefaults').addEventListener('click', () =>
  setColorRange('fixed', paletteDefaultBounds(byId<HTMLSelectElement>('heatPalette').value)),
);
for (const id of ['colorMin', 'colorMax']) {
  byId(id).addEventListener('change', () => {
    const min = Number(byId<HTMLInputElement>('colorMin').value),
      max = Number(byId<HTMLInputElement>('colorMax').value);
    if (
      Number.isFinite(min) &&
      Number.isFinite(max) &&
      min < max &&
      Math.max(Math.abs(min), Math.abs(max)) <= 1e6
    ) {
      setColorRange('fixed', { min, max });
    } else {
      render();
    }
  });
}
byId('cyclicIntensity').addEventListener('change', () => {
  void amendPendingScene({
    cyclicIntensity: byId<HTMLSelectElement>('cyclicIntensity').value as 'validity' | 'magnitude',
  });
  render();
});
byId('heatBoost').addEventListener('input', () => {
  heatmapDirty = true;
  void amendPendingScene({ colorBoost: Number(byId<HTMLInputElement>('heatBoost').value) });
  render();
});
byId('heatPalette').addEventListener('change', () => {
  heatmapDirty = true;
  void amendPendingScene({ palette: byId<HTMLSelectElement>('heatPalette').value });
  render();
});
threshold.addEventListener('input', () => {
  thresholdLevels[experiment] = Number(threshold.value);
  freezeAutoThreshold();
  void amendPendingScene(
    { threshold: thresholdLevel(), autoThreshold: false, bounds: { ...thresholdBounds[experiment] } },
    'manual',
  );
  render();
});
for (const id of ['levels', 'gradient'] as const) {
  byId(id).addEventListener('input', () => {
    void amendPendingScene({ [id]: enabled(id) });
    render();
  });
}
byId('speed').addEventListener('input', () => {
  void amendPendingScene({ speed: Number(byId<HTMLInputElement>('speed').value) });
  render();
});

function setFieldView(view: FieldView): void {
  for (const id of fieldViews) {
    setProp(byId<HTMLInputElement>(id), 'checked', id === view);
  }
}
for (const id of fieldViews) {
  byId(id).addEventListener('input', async () => {
    if (!enabled(id)) {
      render();
      return;
    }
    setFieldView(id);
    const patch = pendingLookPatch({ shading: id });
    if (experiment === 'living') {
      await computeLiving({ view: id, ...patch });
    }
    render();
  });
}
async function updateComparison(): Promise<void> {
  const comparison = enabled('compare')
    ? (byId<HTMLSelectElement>('comparisonView').value as FieldView)
    : null;
  if (experiment === 'living') {
    await computeLiving({ comparison });
  } else {
    paintedComparison = comparison === 'mix' || comparison === 'phase' ? null : comparison;
  }
  render();
}
byId('compare').addEventListener('change', updateComparison);
byId('comparisonView').addEventListener('change', updateComparison);
byId('mixMode').addEventListener('change', async () => {
  const mixMode = byId<HTMLSelectElement>('mixMode').value as LookSettings['mixMode'],
    patch = pendingLookPatch({ mixMode });
  if (experiment === 'living') {
    await computeLiving({ mixMode, ...patch });
  }
  render();
});
combination.addEventListener('change', async () => {
  if (experiment === 'living') {
    const result = await computeLiving({
      root: { ...desiredLiving.root, method: combination.value as CombineMethod },
    });
    if (result === 'failed') {
      combination.value = appliedCombination;
    }
  }
  render();
});
byId('sourcePreview').addEventListener('change', async () => {
  pickRevision++;
  await computeLiving({ preview: byId<HTMLSelectElement>('sourcePreview').value });
  render();
});
sourceList.addEventListener('change', (event) => {
  const checkbox = event.target as HTMLInputElement,
    id = checkbox.dataset.sourceId;
  if (checkbox.dataset.sourceEnabled) {
    void setSourcesEnabled([checkbox.dataset.sourceEnabled], checkbox.checked);
    return;
  }
  if (!id) {
    return;
  }
  toggleNodeSelection(id, checkbox.checked);
});
async function setSourcesEnabled(ids: string[], active: boolean): Promise<void> {
  pickRevision++;
  editorRevision++;
  const selected = new Set(ids);
  await computeLiving({
    root: mapComposition(desiredLiving.root, (node) =>
      selected.has(node.id) ? { ...node, enabled: active } : node,
    ),
  });
  render();
}
sourceList.addEventListener('click', (event) => {
  const id = (event.target as HTMLElement).dataset.groupToggle;
  if (!id) {
    return;
  }
  if (collapsedGroups.has(id)) {
    collapsedGroups.delete(id);
  } else {
    collapsedGroups.add(id);
  }
  refreshSourceList();
});
let nextGroupId = 1;
byId('groupSelection').addEventListener('click', async () => {
  cancelCustomDraft();
  pickRevision++;
  editorRevision++;
  finishStroke();
  try {
    while (findCompositionNode(desiredLiving.root, `group-${nextGroupId}`)) {
      nextGroupId++;
    }
    const id = `group-${nextGroupId++}`;
    const root = selectedNodes.size
      ? groupCompositionNodes(desiredLiving.root, [...selectedNodes], id, {
          name: `Group ${nextGroupId - 1}`,
        })
      : addCompositionNode(
          desiredLiving.root,
          desiredLiving.root.id,
          groupNode(id, [], { name: `Group ${nextGroupId - 1}` }),
        );
    selectedNodes = new Set([id]);
    requestedSelection = id;
    await computeLiving({ root });
    refreshEditor();
    render();
  } catch (error) {
    showSceneError(error);
    render();
  }
});
byId('ungroupSelection').addEventListener('click', async () => {
  cancelCustomDraft();
  pickRevision++;
  editorRevision++;
  finishStroke();
  const node = editorSelection(desiredLiving.root)[0];
  if (selectedNodes.size !== 1 || node?.kind !== 'group') {
    return;
  }
  const ids = node.children.map((child) => child.id),
    root = ungroupCompositionNode(desiredLiving.root, node.id);
  selectedNodes = new Set(ids);
  requestedSelection = ids[0] ?? '';
  await computeLiving({ root });
  refreshEditor();
  render();
});
byId('nodeName').addEventListener('change', async () => {
  pickRevision++;
  editorRevision++;
  const ids = [...selectedNodes],
    name = byId<HTMLInputElement>('nodeName').value.trim();
  if (ids.length !== 1 || !name) {
    refreshEditor();
    return;
  }
  await computeLiving({
    root: updateCompositionNode(desiredLiving.root, ids[0], (node) => ({ ...node, name })),
  });
  refreshEditor();
  render();
});
byId('parentGroup').addEventListener('change', async () => {
  pickRevision++;
  editorRevision++;
  try {
    let root = desiredLiving.root;
    const parent = byId<HTMLSelectElement>('parentGroup').value;
    for (const id of selectedNodes) {
      root = reparentCompositionNode(root, id, parent);
    }
    await computeLiving({ root });
    refreshEditor();
    render();
  } catch (error) {
    showSceneError(error);
    render();
  }
});
byId('groupCombine').addEventListener('change', async () => {
  pickRevision++;
  editorRevision++;
  const value = byId<HTMLSelectElement>('groupCombine').value;
  if (value === 'mixed') {
    return;
  }
  const method = value as CombineMethod;
  const ids = new Set(selectedNodes);
  await computeLiving({
    root: mapComposition(desiredLiving.root, (node) =>
      node.kind === 'group' && ids.has(node.id) ? { ...node, method } : node,
    ),
  });
  render();
});
byId('sourceEnabled').addEventListener('change', () =>
  setSourcesEnabled([...selectedNodes], enabled('sourceEnabled')),
);
byId('allSources').addEventListener('change', () =>
  changeSelection(byId<HTMLInputElement>('allSources').checked ? sources.map((source) => source.id) : []),
);
byId('addSource').addEventListener('click', async () => {
  cancelCustomDraft();
  pickRevision++;
  editorRevision++;
  if (worldSources(desiredLiving.root).length >= 32) {
    return;
  }
  while (!!findCompositionNode(desiredLiving.root, `source-${nextSourceId}`)) {
    nextSourceId++;
  }
  const shape = sourceFormulas[0],
    id = `source-${nextSourceId++}`;
  const source: FieldSource = {
    id,
    name: `Source ${worldSources(desiredLiving.root).length + 1}`,
    x: 0.5,
    y: 0.5,
    vx: 0.09,
    vy: -0.07,
    radius: 0.16,
    strength: 1,
    color: sourceColorPalette[(nextSourceId - 1) % sourceColorPalette.length],
    softness: 0.12,
    shape: shape.id,
    code: shape.expression,
    evaluate: shape.evaluate,
  };
  const active = findCompositionNode(desiredLiving.root, selectedSource),
    entry = worldEntries(desiredLiving.root).find((entry) => entry.node.id === selectedSource),
    parent = active?.kind === 'group' ? active.id : (entry?.parentId ?? desiredLiving.root.id);
  requestedSelection = id;
  selectedNodes = new Set([id]);
  await computeLiving({ root: addCompositionNode(desiredLiving.root, parent, sourceNode(source)) });
  render();
});
byId('removeSource').addEventListener('click', async () => {
  cancelCustomDraft();
  pickRevision++;
  editorRevision++;
  const root = deleteCompositionNodes(desiredLiving.root, [...selectedNodes]);
  requestedSelection = worldSources(root)[0]?.id ?? '';
  selectedNodes = new Set(requestedSelection ? [requestedSelection] : []);
  await computeLiving({ root });
  render();
});
function showFormulaDraft(): void {
  const id = byId<HTMLSelectElement>('formulaPreset').value;
  byId('customEditor').hidden = id !== 'custom';
  byId('presetExpression').textContent = sourceFormulas.find((shape) => shape.id === id)?.expression ?? '';
}
function formulaFamily(id: string): string {
  return id === 'custom'
    ? 'custom'
    : (sourceFormulas.find((formula) => formula.id === id)?.family ?? 'shapes');
}
const familyVariants: Record<string, string> = {
  shapes: 'blob',
  noise: 'noise',
  waves: 'wave',
  custom: 'custom',
};
function fillFormulaVariants(family: string): void {
  const key = family;
  if (byId('formulaPreset').getAttribute('data-family') !== key) {
    byId('formulaPreset').innerHTML =
      '<option value="mixed" disabled>Mixed variants</option>' +
      sourceFormulas
        .filter((shape) => family === 'mixed' || shape.family === family)
        .map((shape) => `<option value="${shape.id}">${shape.name}</option>`)
        .join('') +
      (family === 'custom' || family === 'mixed' ? '<option value="custom">Custom JavaScript</option>' : '');
    setAttr('formulaPreset', 'data-family', key);
  }
  setProp(byId('variantControls'), 'hidden', family === 'custom');
}
byId('functionFamily').addEventListener('change', async () => {
  const family = byId<HTMLSelectElement>('functionFamily').value;
  if (family === 'mixed') {
    return;
  }
  fillFormulaVariants(family);
  byId<HTMLSelectElement>('formulaPreset').value = familyVariants[family];
  await changeFormulaPreset();
});
fillFormulaVariants('shapes');
async function applySourceProperty(
  property: 'shape' | 'radius' | 'strength' | 'softness' | 'offset' | 'color' | 'rotation',
  ids = [...selectedNodes],
  customCode?: string,
): Promise<void> {
  pickRevision++;
  if (!ids.length) {
    return;
  }
  try {
    let patch: Partial<FieldSource>;
    if (property === 'shape') {
      const shape = byId<HTMLSelectElement>('formulaPreset').value;
      if (shape === 'mixed') {
        return;
      }
      const preset = sourceFormulas.find((formula) => formula.id === shape);
      patch = {
        shape,
        code:
          shape === 'custom'
            ? (customCode ?? byId<HTMLTextAreaElement>('formula').value)
            : preset!.expression,
      };
    } else if (property === 'color') {
      const color = byId<HTMLInputElement>('sourceColor').value;
      if (!/^#[0-9a-f]{6}$/i.test(color)) {
        throw new Error('Color must be a six-digit hex value');
      }
      patch = { color };
    } else {
      const input = byId<HTMLInputElement>(property),
        value = Number(input.value),
        min =
          property === 'radius'
            ? 0.02
            : property === 'softness'
              ? 0.01
              : property === 'offset'
                ? -1
                : property === 'rotation'
                  ? -180
                  : -5,
        max =
          property === 'radius'
            ? ids.some((id) => findCompositionNode(desiredLiving.root, id)?.kind === 'source')
              ? 0.5
              : 3
            : property === 'softness'
              ? 0.6
              : property === 'offset'
                ? 1
                : property === 'rotation'
                  ? 180
                  : 5;
      if (!input.value.trim() || !Number.isFinite(value) || value < min || value > max) {
        throw new Error(
          `${property === 'radius' ? 'Size' : property === 'softness' ? 'Softness' : property === 'offset' ? 'Value offset' : 'Strength'} must be ${min}–${max}.`,
        );
      }
      patch = { [property]: property === 'rotation' ? (value * Math.PI) / 180 : value };
    }
    const group = new Set(ids),
      root = mapComposition(desiredLiving.root, (node) => {
        if (!group.has(node.id)) {
          return node;
        }
        if (node.kind === 'group') {
          if (['shape', 'color', 'softness'].includes(property)) {
            return node;
          }
          return property === 'radius' ? { ...node, size: patch.radius! } : { ...node, ...patch };
        }
        return { ...node, ...patch };
      });
    refreshEditorVersion = editorRevision;
    const result = await computeLiving({ root }, 'edit', false, true);
    if (result === 'applied') {
      byId('formulaError').hidden = true;
    }
    updateEditorOutputs();
    render();
  } catch (error) {
    byId('formulaError').textContent = error instanceof Error ? error.message : String(error);
    byId('formulaError').hidden = false;
  }
}
async function changeFormulaPreset(): Promise<void> {
  cancelCustomDraft();
  pickRevision++;
  editorRevision++;
  const preset = sourceFormulas.find((shape) => shape.id === byId<HTMLSelectElement>('formulaPreset').value);
  if (preset) {
    byId<HTMLTextAreaElement>('formula').value = preset.expression;
  }
  const id = byId<HTMLSelectElement>('formulaPreset').value;
  familyVariants[formulaFamily(id)] = id;
  showFormulaDraft();
  await applySourceProperty('shape');
}
byId('formulaPreset').addEventListener('change', changeFormulaPreset);
for (const id of ['radius', 'strength', 'softness', 'offset', 'rotation'] as const) {
  byId(id).addEventListener('input', async () => {
    pickRevision++;
    editorRevision++;
    byId(
      id === 'radius'
        ? 'radiusValue'
        : id === 'softness'
          ? 'softnessValue'
          : id === 'offset'
            ? 'offsetValue'
            : id === 'rotation'
              ? 'rotationValue'
              : 'strengthValue',
    ).textContent = format(Number(byId<HTMLInputElement>(id).value));
    await applySourceProperty(id);
  });
}
byId('sourceColor').addEventListener('input', async () => {
  editorRevision++;
  await applySourceProperty('color');
  updateEditorOutputs();
});
byId('formula').addEventListener('input', () => {
  if (customTimer !== null) {
    clearTimeout(customTimer);
  }
  const generation = ++customGeneration,
    ids = [...selectedNodes],
    code = byId<HTMLTextAreaElement>('formula').value;
  pickRevision++;
  editorRevision++;
  customDraftDirty = true;
  customTimer = setTimeout(async () => {
    customTimer = null;
    if (generation !== customGeneration) {
      return;
    }
    await applySourceProperty('shape', ids, code);
  }, 350);
});
function rangeCombination(): CombineMethod {
  return previewSource === 'combined' ? appliedCombination : 'sum';
}
function rangeSourceKey(): string {
  const key = (node: CompositionNode): unknown =>
    node.kind === 'source'
      ? [
          node.id,
          node.kind,
          node.shape,
          node.strength,
          node.offset,
          node.enabled,
          node.radius,
          node.rotation,
          node.softness,
          node.code,
          node.motion,
        ]
      : [
          node.id,
          node.kind,
          node.method,
          node.strength,
          node.offset,
          node.enabled,
          node.size,
          node.rotation,
          node.motion,
          node.memberMotion,
          node.children.map(key),
        ];
  return JSON.stringify([previewSource, key(committedLiving.root)]);
}

function applyFittedBounds(bounds: { min: number; max: number }, message: string): void {
  if (thresholdDragging) {
    deferredBounds = { ...bounds, message, revision: rangeRevision, signature: rangeSourceKey() };
    return;
  }
  thresholdBounds[experiment] = fittedFieldRange(bounds.min, bounds.max, thresholdLevel());
  heatmapDirty = true;
  setThreshold(thresholdLevel());
  rangeMessages[experiment] = message;
}
function refreshAutomaticRange(force = false): void {
  if (experiment !== 'living') {
    return;
  }
  const key = rangeSourceKey();
  if (!force && rangeSignature === key) {
    return;
  }
  rangeSignature = key;
  if (rangeModes.living === 'manual') {
    return;
  }
  if (rangeModes.living === 'auto') {
    autoState = null;
    refreshAutoThreshold();
    return;
  }
  if (rangeModes.living === 'estimated' || rangeModes.living === 'stress') {
    void estimateRange();
    return;
  }
  const bounds = deriveCompositionBounds(
    committedLiving.root,
    previewSource === 'combined' ? undefined : previewSource,
  );
  if (bounds) {
    rangeRevision++;
    applyFittedBounds(bounds, '');
  } else {
    rangeModes.living = 'stress';
    void estimateRange();
  }
}
function refreshAutoThreshold(force = false): void {
  if (experiment !== 'living' || !autoLevels.living || thresholdDragging) {
    return;
  }
  if (autoState && autoFrameVersion === fieldVersion && !force) {
    return;
  }
  autoState = updateAutoThreshold(autoState, field, performance.now(), autoRule, autoFraction, autoConfig);
  autoFrameVersion = fieldVersion;
  if (rangeModes.living === 'auto') {
    const before = thresholdBounds.living,
      next = { ...autoState.bounds };
    thresholdBounds.living = next;
    if (!colorBounds.living && (before.min !== next.min || before.max !== next.max)) {
      heatmapDirty = true;
    }
  }
  setThreshold(autoState.level);
}
function freezeAutoThreshold(): void {
  autoLevels[experiment] = false;
  autoState = null;
  if (rangeModes[experiment] === 'auto') {
    rangeModes[experiment] = 'manual';
  }
}
async function estimateRange(): Promise<void> {
  if (experiment !== 'living') {
    return;
  }
  const mode = rangeModes.living === 'stress' ? 'stress' : 'typical';
  const token = ++rangeRevision,
    key = rangeSourceKey();
  rangeModes.living = mode === 'stress' ? 'stress' : 'estimated';
  rangeSignature = key;
  rangeMessages[experiment] = 'Estimating sampled layouts…';
  estimationPending = true;
  render();
  try {
    const result = await estimator.estimateTree(
      committedLiving.root,
      simulationTime,
      7123,
      { mode, speed: Number(byId<HTMLInputElement>('speed').value) },
      previewSource === 'combined' ? undefined : previewSource,
    );
    if (!result || token !== rangeRevision || key !== rangeSourceKey() || experiment !== 'living') {
      return;
    }
    applyFittedBounds(result, '');
    render();
  } catch (error) {
    if (token === rangeRevision && experiment === 'living') {
      rangeMessages[experiment] =
        `Estimate failed; previous range retained. ${error instanceof Error ? error.message : String(error)}`;
      render();
    }
  } finally {
    if (token === rangeRevision) {
      estimationPending = false;
    }
  }
}
function updateThresholdBounds(): void {
  const min = Number(byId<HTMLInputElement>('thresholdMin').value),
    max = Number(byId<HTMLInputElement>('thresholdMax').value);
  if (
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    min >= max ||
    Math.abs(min) > 1e6 ||
    Math.abs(max) > 1e6 ||
    max - min <= 0
  ) {
    render();
    return;
  }
  rangeRevision++;
  estimationPending = false;
  rangeModes[experiment] = 'manual';
  rangeMessages[experiment] = '';
  freezeAutoThreshold();
  thresholdBounds[experiment] = { min, max };
  heatmapDirty = true;
  setThreshold(thresholdLevel());
  void amendPendingScene(
    { autoThreshold: false, bounds: { ...thresholdBounds[experiment] }, threshold: thresholdLevel() },
    'manual',
  ).then(() => render());
  render();
}
function fitCurrentRange(): void {
  freezeAutoThreshold();
  rangeRevision++;
  estimationPending = false;
  if (desiredLiving.setup) {
    void amendPendingScene({ autoThreshold: false }, 'snapshot').then(() => render());
    return;
  }
  rangeModes[experiment] = 'manual';
  applyFittedBounds({ min: rangeMin, max: rangeMax }, '');
  render();
}
byId('rangeMode').addEventListener('change', () => {
  const policy = byId<HTMLSelectElement>('rangeMode').value as RangeMode;
  rangeRevision++;
  estimationPending = false;
  rangeModes[experiment] = policy;
  if (policy === 'manual') {
    rangeMessages[experiment] = '';
  }
  if (policy === 'auto') {
    autoLevels[experiment] = experiment === 'living';
    autoState = null;
  } else if (policy === 'manual') {
    freezeAutoThreshold();
  }
  if (desiredLiving.setup) {
    void amendPendingScene({ autoThreshold: autoLevels[experiment] }, policy).then(() => render());
    return;
  }
  if (experiment === 'painted' && policy === 'auto') {
    applyFittedBounds({ min: 0, max: 1 }, '');
  } else {
    refreshAutomaticRange(true);
  }
  render();
});
byId('autoThreshold').addEventListener('change', () => {
  if (enabled('autoThreshold')) {
    autoLevels[experiment] = true;
    rangeModes[experiment] = 'auto';
    autoState = null;
    refreshAutomaticRange(true);
  } else {
    freezeAutoThreshold();
  }
  void amendPendingScene({ autoThreshold: autoLevels[experiment] }, rangeModes[experiment]).then(() =>
    render(),
  );
  render();
});
byId('estimateRange').addEventListener('click', () => estimateRange());
byId('autoAverage').addEventListener('input', () => {
  autoConfig = { averagingSeconds: Number(byId<HTMLInputElement>('autoAverage').value) };
  refreshAutoThreshold(true);
  render();
});
threshold.addEventListener('pointerdown', () => {
  thresholdDragging = true;
});
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  threshold.addEventListener(event, () => {
    thresholdDragging = false;
    const pending = deferredBounds;
    deferredBounds = null;
    if (pending && pending.revision === rangeRevision && pending.signature === rangeSourceKey()) {
      applyFittedBounds(pending, pending.message);
    }
    render();
  });
}
byId('fitRange').addEventListener('click', fitCurrentRange);
byId('thresholdMin').addEventListener('change', updateThresholdBounds);
byId('thresholdMax').addEventListener('change', updateThresholdBounds);
async function advance(ticks: number): Promise<boolean> {
  try {
    let root = committedLiving.root;
    for (let i = 0; i < ticks; i++) {
      root = advanceComposition(root, 1 / 60, pointerTarget ?? undefined, committedLiving.time + i / 60);
    }
    return (await computeLiving({ root, time: committedLiving.time + ticks / 60 }, 'tick')) === 'applied';
  } catch (error) {
    showSceneError(error);
    render();
    return false;
  }
}

byId('play').addEventListener('click', () => {
  running = !running;
  void amendPendingScene({ running });
  if (!running) {
    tickGeneration++;
  }
  lastTime = null;
  elapsedSimulation = 0;
  resetFps();
  render();
  scheduleAnimation();
});
byId('step').addEventListener('click', async () => {
  if (!running && samplesPending === 0) {
    await advance(1);
    render();
  }
});
byId('restart').addEventListener('click', () => loadScene(currentScene, currentSeed));
function commitSceneSetup(setup: SceneSetup): void {
  resetFps();
  const scene = setup.definition;
  currentScene = setup.id;
  currentSeed = setup.seed;
  setProp(byId<HTMLSelectElement>('scenePreset'), 'value', setup.id);
  setProp(byId<HTMLInputElement>('sceneSeed'), 'value', String(setup.seed));
  setProp(byId('sceneSeedControl'), 'hidden', setup.id !== 'random');
  setProp(ambiguity, 'value', scene.ambiguity);
  const rootMotion = resolveCompositionMotion(committedLiving.root.memberMotion, {
    mode: 'still',
    settings: defaultMotionSettings,
  });
  motionSettings = { ...rootMotion.settings };
  syncMotionSettingsUI();
  setProp(byId<HTMLSelectElement>('motion'), 'value', rootMotion.mode);
  setProp(byId<HTMLInputElement>('speed'), 'value', String(scene.speed));
  autoLevels.living = scene.autoThreshold;
  autoRule = scene.autoRule;
  autoFraction = scene.autoFraction;
  autoState = null;
  thresholdBounds.living = { ...scene.bounds };
  heatmapDirty = true;
  setThreshold(scene.threshold);
  rangeModes.living = setup.rangeAction === 'snapshot' ? 'manual' : setup.rangeAction;
  rangeSignature = '';
  rangeRevision++;
  if (!scene.autoThreshold && rangeModes.living === 'auto') {
    rangeModes.living = 'manual';
  }
  if (setup.rangeAction === 'snapshot') {
    applyFittedBounds({ min: rangeMin, max: rangeMax }, '');
  } else {
    refreshAutomaticRange();
  }
  livingThreshold = thresholdLevel();
  commitLookSetup({ settings: copyLook(scene), id: setup.lookId ?? 'recommended' });
  running = scene.running;
  lastTime = null;
  elapsedSimulation = 0;
  pointerTarget = null;
  if (cameraRevision === setup.cameraRevision) {
    camera.x = camera.y = 0.5;
    setZoom(1);
  }
  if (editorRevision === setup.editorRevision) {
    selected = null;
    changeSelection(sources[0] ? [sources[0].id] : []);
    setInteractionMode(scene.inspect ? 'inspect' : 'pan');
    if (scene.inspect) {
      let score = -Infinity;
      const center = (n - 2) / 2;
      for (let y = 0; y < n - 1; y++) {
        for (let x = 0; x < n - 1; x++) {
          const cell = cellAt(x, y);
          if (cell.code === 0 || cell.code === 15) {
            continue;
          }
          const candidate = ([5, 10].includes(cell.code) ? 1000 : 0) - Math.hypot(x - center, y - center);
          if (candidate > score) {
            score = candidate;
            selected = { x, y };
          }
        }
      }
    }
    setProp(byId<HTMLInputElement>('diagram'), 'checked', true);
  }
  setText('sceneDescription', scene.description);
  render();
  scheduleAnimation();
}
async function loadScene(
  id: string,
  seed = Number(byId<HTMLInputElement>('sceneSeed').value),
  entering = false,
): Promise<void> {
  if (!entering && experiment !== 'living') {
    return;
  }
  try {
    const profile = createScene(id, seed),
      keep = !entering && enabled('keepLook'),
      scene = keep ? { ...profile, ...readLookUI() } : profile;
    cancelCustomDraft();
    pickRevision++;
    tickGeneration++;
    finishStroke();
    await computeLiving(
      {
        root: scene.root,
        n: id === 'contour-lab' ? scene.n : preferredResolution,
        time: 0,
        preview: 'combined',
        view: scene.shading,
        mixMode: scene.mixMode,
        lookSetup: undefined,
        setup: {
          id,
          seed,
          definition: scene,
          editorRevision,
          cameraRevision,
          rangeAction: 'auto',
          lookId: keep ? lookIds[experiment] : 'recommended',
        },
      },
      'edit',
      entering,
    );
    render();
  } catch (error) {
    setProp(byId<HTMLSelectElement>('scenePreset'), 'value', currentScene);
    showSceneError(error);
    render();
  }
}
async function amendPendingScene(
  patch: Partial<SceneDefinition>,
  rangeAction?: SceneSetup['rangeAction'],
): Promise<void> {
  const hasLook = lookKeys.some((key) => key in patch),
    lookPatch = hasLook ? pendingLookPatch(patch) : {};
  const setup = desiredLiving.setup;
  if (!setup && !desiredLiving.lookSetup) {
    return;
  }
  if (setup) {
    await computeLiving({
      setup: {
        ...setup,
        ...(lookPatch.setup ?? {}),
        ...(rangeAction === undefined ? {} : { rangeAction }),
        definition: { ...setup.definition, ...patch },
      },
    });
  } else if (hasLook) {
    await computeLiving(lookPatch);
  }
  render();
}
byId('heatPalette').innerHTML = ['sequential', 'diverging']
  .map(
    (kind) =>
      `<optgroup label="${kind === 'sequential' ? 'Magnitude' : 'Signed values'}">${fieldPalettes
        .filter((palette) => palette.kind === kind)
        .map((palette) => `<option value="${palette.id}">${palette.name}</option>`)
        .join('')}</optgroup>`,
  )
  .join('');
byId<HTMLSelectElement>('heatPalette').value = 'viridis';
byId('scenePreset').innerHTML = [...new Set(scenePresets.map((scene) => scene.group))]
  .map(
    (group) =>
      `<optgroup label="${group}">${scenePresets
        .filter((scene) => scene.group === group)
        .map((scene) => `<option value="${scene.id}">${scene.name}</option>`)
        .join('')}</optgroup>`,
  )
  .join('');
byId('lookPreset').innerHTML =
  [...new Set(lookPresets.map((look) => look.group))]
    .map(
      (group) =>
        `<optgroup label="${group}">${lookPresets
          .filter((look) => look.group === group)
          .map((look) => `<option value="${look.id}">${look.name}</option>`)
          .join('')}</optgroup>`,
    )
    .join('') + '<option value="custom" disabled>Custom look</option>';
byId('lookPreset').addEventListener('change', () => applyLook(byId<HTMLSelectElement>('lookPreset').value));
byId('scenePreset').addEventListener('change', () => loadScene(byId<HTMLSelectElement>('scenePreset').value));
byId('sceneSeed').addEventListener('change', () =>
  loadScene('random', Number(byId<HTMLInputElement>('sceneSeed').value)),
);
byId('randomizeScene').addEventListener('click', () =>
  loadScene('random', Math.floor(Math.random() * 4294967296)),
);
const motionSettingKeys = Object.keys(defaultMotionSettings) as (keyof MotionSettings)[];
let motionTarget: 'field' | 'own' | 'members' = 'field';
type MotionEditorTarget = {
  id: string;
  members: boolean;
  binding: CompositionMotion | undefined;
  resolved: ResolvedCompositionMotion;
};
function motionEditorTargets(root = committedLiving.root): MotionEditorTarget[] {
  const entries = worldEntries(root),
    chosen = entries.filter((entry) => selectedNodes.has(entry.node.id));
  if (motionTarget === 'members' && (!chosen.length || chosen.some((entry) => entry.node.kind !== 'group'))) {
    motionTarget = chosen.length ? 'own' : 'field';
  }
  if (motionTarget === 'own' && !chosen.length) {
    motionTarget = 'field';
  }
  if (motionTarget === 'field') {
    const entry = entries[0];
    return [{ id: root.id, members: true, binding: root.memberMotion, resolved: entry.memberMotion }];
  }
  return chosen.map((entry) => ({
    id: entry.node.id,
    members: motionTarget === 'members',
    binding: motionTarget === 'members' ? (entry.node as GroupNode).memberMotion : entry.node.motion,
    resolved: motionTarget === 'members' ? entry.memberMotion : entry.motion,
  }));
}
function syncMotionSettingsUI(): void {
  const targets = motionEditorTargets(),
    first = targets[0],
    selection = editorSelection();
  if (!first) {
    return;
  }
  setProp(byId<HTMLSelectElement>('motionScope'), 'value', motionTarget);
  for (const option of Array.from(byId<HTMLSelectElement>('motionScope').options ?? [])) {
    setProp(
      option,
      'disabled',
      (option.value === 'own' && !selection.length) ||
        (option.value === 'members' &&
          (!selection.length || selection.some((node) => node.kind !== 'group'))),
    );
  }
  const modes = targets.map((target) => target.binding?.mode ?? 'inherit'),
    mode = modes.every((mode) => mode === modes[0]) ? modes[0] : 'mixed';
  setProp(byId<HTMLSelectElement>('motion'), 'value', mode);
  const inherit = Array.from(byId<HTMLSelectElement>('motion').options ?? []).find(
    (option) => option.value === 'inherit',
  );
  if (inherit) {
    setProp(inherit, 'disabled', motionTarget === 'field');
    setProp(inherit, 'textContent', `Inherit (${first.resolved.mode})`);
  }
  motionSettings = { ...first.resolved.settings };
  for (const key of motionSettingKeys) {
    const values = targets.map((target) => target.resolved.settings[key]);
    if (document.activeElement !== byId(key)) {
      setProp(byId<HTMLInputElement>(key), 'value', String(values[0]));
    }
    setText(
      key + 'Value',
      values.some((value) => value !== values[0])
        ? 'Mixed'
        : format(values[0]) + (key === 'vortexRadius' ? '' : '×'),
    );
  }
}
async function editMotion(
  mode?: CompositionMotion['mode'],
  setting?: { key: keyof MotionSettings; value: number },
): Promise<void> {
  pickRevision++;
  editorRevision++;
  const targets = motionEditorTargets(desiredLiving.root),
    byNode = new Map(targets.map((target) => [target.id, target]));
  const root = mapComposition(desiredLiving.root, (node) => {
    const target = byNode.get(node.id);
    if (!target) {
      return node;
    }
    const binding: CompositionMotion = {
      ...(target.binding ?? { mode: 'inherit' }),
      ...(mode ? { mode } : {}),
      ...(setting ? { settings: { ...target.resolved.settings, [setting.key]: setting.value } } : {}),
    };
    return target.members ? ({ ...node, memberMotion: binding } as GroupNode) : { ...node, motion: binding };
  });
  await computeLiving({ root });
  if (rangeModes.living === 'estimated') {
    refreshAutomaticRange(true);
  }
  syncMotionSettingsUI();
  render();
}
byId('motionScope').addEventListener('change', () => {
  motionTarget = byId<HTMLSelectElement>('motionScope').value as typeof motionTarget;
  syncMotionSettingsUI();
  render();
});
byId('motion').addEventListener('change', () => {
  const mode = byId<HTMLSelectElement>('motion').value;
  if (mode !== 'mixed') {
    void editMotion(mode as CompositionMotion['mode']);
  }
});
for (const key of motionSettingKeys) {
  byId(key).addEventListener('input', () => {
    const value = Number(byId<HTMLInputElement>(key).value);
    if (Number.isFinite(value)) {
      void editMotion(undefined, { key, value });
    }
  });
}
syncMotionSettingsUI();
function scheduleAnimation(): void {
  if (!animationScheduled && experiment === 'living' && running && !document.hidden) {
    animationScheduled = true;
    requestAnimationFrame(animate);
  }
}
async function animate(time: number): Promise<void> {
  animationScheduled = false;
  if (document.hidden) {
    lastTime = null;
    return;
  }
  const elapsed = lastTime === null ? 0 : Math.min(0.1, (time - lastTime) / 1000);
  lastTime = time;
  if (
    experiment === 'living' &&
    running &&
    activePointer === null &&
    samplesPending === 0 &&
    !document.hidden
  ) {
    elapsedSimulation = Math.min(
      0.25,
      elapsedSimulation + elapsed * Number(byId<HTMLInputElement>('speed').value),
    );
    const ticks = Math.floor(elapsedSimulation * 60);
    if (ticks > 0) {
      await advance(ticks);
      elapsedSimulation -= ticks / 60;
      render(false);
    }
  } else {
    elapsedSimulation = 0;
  }
  updateDiagnostics();
  scheduleAnimation();
}
new ResizeObserver(() => render()).observe(canvas);
new ResizeObserver(() => render()).observe(comparisonCanvas);
new ResizeObserver(() => render()).observe(cellCanvas);
window.addEventListener('resize', () => render());
document.addEventListener('visibilitychange', () => {
  lastTime = null;
  resetFps();
  if (!document.hidden) {
    scheduleAnimation();
  }
});
reset();
painted = { field, n, threshold: thresholdLevel(), selected };
syncViewport();
setThreshold(thresholdLevel());
refreshEditor();
if ((experimentControl.getAttribute('data-start') ?? experimentControl.value) === 'living') {
  void loadScene('droplets', 1, true);
}
scheduleAnimation();
