import { signal } from '@preact/signals';
import { h, render } from 'preact';

import { updateAutoThresholdObservation, type AutoThresholdState } from '../auto-threshold';
import { paletteDefaultBounds } from '../looks';
import { createRecipeLink, decodeRecipeFragment } from '../model/recipe-link';
import {
  createGaussianDocument,
  createPaintedSaddleDocument,
  decodeScalarRecipe,
  encodeScalarRecipe,
  type ScalarDocument,
  type ScalarObjectDefinition,
  type ScalarFieldDefinition,
  type ScalarWorkspace,
} from '../model/scalar-document';
import {
  appendScalarObservation,
  planScalarProbe,
  resolveScalarProbe,
  scalarLinePoints,
  type ProbePoint,
  type ScalarObservation,
} from '../model/scalar-probes';
import { hasRemixableScalarFields, remixScalarDocument } from '../model/scalar-remix';
import {
  createScalarValueRefresh,
  planScalarValuePoints,
  scalarValueBatch,
  acceptScalarValueBatch,
  scalarValueRefreshComplete,
  type ScalarValueRefresh,
  type ScalarValueRefreshIdentity,
} from '../model/scalar-values';
import { fieldPalettes, paletteNotices, paletteValidateRange } from '../palettes';
import { analyzeThresholdHistogram } from '../ranges';
import type { ScalarGpuView } from '../runtime/scalar-gpu';
import {
  ScalarSession,
  ScalarSessionError,
  type ScalarSessionCommit,
  type ScalarSessionCellInspection,
} from '../runtime/scalar-session';
import { sameFieldGeneration } from '../runtime/scalar-session-protocol';
import { scalarWorldFrames } from '../runtime/scalar-state';
import { contourCell, formatSampleValue, gridCoordinates, scalarValueIndices } from '../visuals';
import { GainProperty } from './gain-property';

import './gpu-preview.css';

const recipe = signal(createGaussianDocument());
const committed = signal<ScalarSessionCommit | null>(null);
const status = signal('Starting GPU…');
const error = signal('');
const playing = signal(true);
const speed = signal(1);
const available = signal(false);
const busy = signal(false);
const auto = signal(true);
const threshold = signal(0.5);
const bounds = signal({ min: 0, max: 1 });
const averaging = signal(1);
const palette = signal('viridis');
const fixedColorBounds = signal({ min: 0, max: 1 });
const colorMinDraft = signal('0'),
  colorMaxDraft = signal('1'),
  colorBoundsError = signal('');
const shading = signal<ScalarWorkspace['shading']>('heatmap');
const contour = signal(true);
const grid = signal(false);
const sampleValues = signal(false);
const sampledValues = signal<{
  readonly n: number;
  readonly points: readonly (readonly [number, number])[];
  readonly values: Float32Array;
} | null>(null);
const ambiguity = signal<'center' | 'high' | 'low'>('center');
const code = signal('(x, y, t) => Math.exp(-(x*x + y*y))');
const inspection = signal<{
  gpu: ScalarSessionCellInspection;
  contour: ReturnType<typeof contourCell>;
} | null>(null);
const imported = signal<ReturnType<typeof decodeScalarRecipe> | null>(null);
const sharedLink = signal('');
const shareStatus = signal('');
const remixStatus = signal('');
const canvasTool = signal<'inspect' | 'point' | 'line'>('inspect');
const probePoint = signal<ProbePoint | null>(null);
const probeLine = signal<readonly [ProbePoint, ProbePoint] | null>(null);
const lineStart = signal<ProbePoint | null>(null);
const recording = signal(false);
const pointReading = signal<ScalarObservation | null>(null);
const lineReading = signal<{
  time: number;
  values: number[];
  generation: ScalarSessionCommit['generation'];
} | null>(null);
const pointHistory = signal<readonly ScalarObservation[]>([]);
const workspaceEdits = {
  palette: 0,
  shading: 0,
  fixedColorBounds: 0,
  threshold: 0,
  averaging: 0,
  contour: 0,
  grid: 0,
  values: 0,
  ambiguity: 0,
  speed: 0,
  playing: 0,
  point: 0,
  line: 0,
  recording: 0,
};
type WorkspaceImport = Readonly<{ settings: ScalarWorkspace; edits: Readonly<typeof workspaceEdits> }>;
const historyVersion = signal(0);
const droppedSeconds = signal(0);
let accepted = recipe.value;
let committedDefinition = accepted;
let session: ScalarSession | undefined;
let pendingReplace = true;
let pendingWorkspace: WorkspaceImport | null = null;
let viewDirty = true;
let query: { x: number; y: number } | null = null;
let autoState: AutoThresholdState | null = null;
let debt = 0;
let lastWall = 0;
let raf = 0;
let steps = 0;
let disposed = false;
let sceneRevision = 0;
let importRevision = 0;
let pointRevision = 0,
  lineRevision = 0,
  pointPending = false,
  linePending = false;
let width = 640,
  height = 640;
const cssWidth = signal(640);
let gridCanvas: HTMLCanvasElement | null = null,
  gridKey = '';
let valueCanvas: HTMLCanvasElement | null = null,
  valueGeometryRevision = 0;
let valueRefresh: ScalarValueRefresh | null = null,
  valueRefreshPending = false;
let customTimer: ReturnType<typeof setTimeout> | undefined;
let gesture: { recorded: boolean } | null = null;
let pendingGesture: { recorded: boolean } | null = null;
const undo: ScalarDocument[] = [],
  redo: ScalarDocument[] = [];
let historyMove: { kind: 'undo' | 'redo'; target: ScalarDocument; from: ScalarDocument } | null = null;
let pendingRemix: { definition: ScalarDocument; seed: number } | null = null;

function firstField(node: ScalarObjectDefinition): ScalarFieldDefinition | undefined {
  if (node.kind === 'field') {
    return node;
  }
  for (const child of node.children) {
    const found = firstField(child);
    if (found) {
      return found;
    }
  }
}
function modifyField(edit: (field: ScalarFieldDefinition) => ScalarFieldDefinition) {
  const id = firstField(recipe.value.root)?.id;
  const visit = (node: ScalarObjectDefinition): ScalarObjectDefinition =>
    node.kind === 'group'
      ? { ...node, children: node.children.map(visit) }
      : node.id === id
        ? edit(node)
        : node;
  propose({ ...recipe.value, root: visit(recipe.value.root) as ScalarDocument['root'] });
}
function beginGesture() {
  gesture ??= { recorded: false };
}
function endGesture() {
  gesture = null;
  historyVersion.value++;
}
function propose(document: ScalarDocument) {
  valueRefresh = null;
  valueRefreshPending = false;
  pendingGesture = gesture;
  recipe.value = document;
  error.value = '';
  if (!available.value) {
    accepted = document;
    return;
  }
  void pump();
}
function clearHistory() {
  undo.length = redo.length = 0;
  gesture = pendingGesture = null;
  historyMove = null;
  historyVersion.value++;
}
function canRemix() {
  return (
    available.value &&
    !busy.value &&
    !disposed &&
    !pendingReplace &&
    !gesture &&
    !historyMove &&
    recipe.value === accepted &&
    !imported.value &&
    hasRemixableScalarFields(accepted)
  );
}
function remix() {
  if (!canRemix()) {
    return;
  }
  try {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
    const definition = remixScalarDocument(accepted, seed);
    if (definition === accepted) {
      return;
    }
    importRevision++;
    pendingRemix = { definition, seed };
    remixStatus.value = `Applying Remix · Seed ${seed}`;
    beginGesture();
    try {
      propose(definition);
    } finally {
      endGesture();
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  }
}
function workspace(): ScalarWorkspace {
  return {
    palette: palette.value,
    shading: shading.value,
    threshold: {
      level: threshold.value,
      min: bounds.value.min,
      max: bounds.value.max,
      automatic: auto.value,
      averagingSeconds: averaging.value,
    },
    contour: contour.value,
    grid: grid.value,
    values: sampleValues.value,
    ambiguity: ambiguity.value,
    speed: speed.value,
    playing: playing.value,
    fixedColorBounds: { ...fixedColorBounds.value },
    ...(probePoint.value || probeLine.value || recording.value
      ? { probes: { point: probePoint.value, line: probeLine.value, recording: recording.value } }
      : {}),
  };
}
function restoreImportedWorkspace(snapshot: WorkspaceImport) {
  const saved = snapshot.settings,
    current = workspace();
  // Explicit edits, including a change back to the original value, win over the queued import.
  const take = <T>(key: keyof typeof workspaceEdits, imported: T, live: T): T =>
    snapshot.edits[key] === workspaceEdits[key] ? imported : live;
  const range = take('threshold', saved.threshold, current.threshold);
  palette.value = take('palette', saved.palette, current.palette);
  shading.value = take('shading', saved.shading, current.shading);
  threshold.value = range.level;
  bounds.value = { min: range.min, max: range.max };
  auto.value = range.automatic;
  averaging.value = take('averaging', saved.threshold.averagingSeconds, current.threshold.averagingSeconds);
  contour.value = take('contour', saved.contour, current.contour);
  ambiguity.value = take('ambiguity', saved.ambiguity, current.ambiguity);
  grid.value = take('grid', saved.grid ?? false, current.grid ?? false);
  const restoredValues = take('values', saved.values ?? false, current.values ?? false);
  if (sampleValues.value !== restoredValues) {
    setSampleValues(restoredValues, false);
  }
  speed.value = take('speed', saved.speed, current.speed);
  playing.value = take('playing', saved.playing, current.playing);
  if (snapshot.edits.fixedColorBounds === workspaceEdits.fixedColorBounds) {
    fixedColorBounds.value = { ...(saved.fixedColorBounds ?? paletteDefaultBounds(saved.palette)) };
    colorMinDraft.value = String(fixedColorBounds.value.min);
    colorMaxDraft.value = String(fixedColorBounds.value.max);
    colorBoundsError.value = '';
  }
  probePoint.value = take('point', saved.probes?.point ?? null, current.probes?.point ?? null);
  probeLine.value = take('line', saved.probes?.line ?? null, current.probes?.line ?? null);
  recording.value = take('recording', saved.probes?.recording ?? false, current.probes?.recording ?? false);
  resetMeasurements();
  debt = 0;
  lastWall = 0;
}
function load(
  document: ScalarDocument,
  savedWorkspace?: ScalarWorkspace,
  edits: WorkspaceImport['edits'] = { ...workspaceEdits },
) {
  valueRefresh = null;
  valueRefreshPending = false;
  sceneRevision++;
  pendingRemix = null;
  remixStatus.value = '';
  error.value = '';
  clearTimeout(customTimer);
  clearHistory();
  recipe.value = document;
  pendingReplace = true;
  autoState = null;
  inspection.value = null;
  resetMeasurements();
  pendingWorkspace = savedWorkspace ? { settings: savedWorkspace, edits } : null;
  debt = steps = 0;
  lastWall = 0;
  const field = firstField(document.root);
  if (field?.producer.kind === 'influence' && field.producer.formula === 'custom') {
    code.value = field.producer.code;
  }
  if (!available.value) {
    accepted = document;
    if (pendingWorkspace) {
      restoreImportedWorkspace(pendingWorkspace);
    }
    drawGrid();
  }
  void pump();
}
function history(kind: 'undo' | 'redo') {
  if (busy.value || recipe.value !== accepted || gesture || pendingReplace) {
    return;
  }
  const target = (kind === 'undo' ? undo : redo).at(-1);
  if (!target) {
    return;
  }
  remixStatus.value = '';
  historyMove = { kind, target, from: accepted };
  recipe.value = target;
  void pump();
}
function view(): ScalarGpuView {
  const selected = fieldPalettes.find((item) => item.id === palette.value)!;
  return {
    width,
    height,
    palette: new Uint8Array(selected.rgba),
    threshold: threshold.value,
    colorMin: fixedColorBounds.value.min,
    colorMax: fixedColorBounds.value.max,
    heatmap: shading.value === 'heatmap',
    fill: shading.value === 'fill',
    contour: contour.value,
    contourWidth: (1.5 * width) / cssWidth.value,
    ambiguity: ambiguity.value,
    background: [0.035, 0.045, 0.065, 1],
    contourColor: [0.96, 0.97, 1, 1],
  };
}
function redraw() {
  viewDirty = true;
  void pump();
}
function drawGrid() {
  if (!gridCanvas || disposed) {
    return;
  }
  const samples = committed.value?.summary.n;
  const key = `${grid.value}:${samples}:${width}:${height}:${cssWidth.value}`;
  if (key === gridKey) {
    return;
  }
  gridKey = key;
  if (gridCanvas.width !== width) {
    gridCanvas.width = width;
  }
  if (gridCanvas.height !== height) {
    gridCanvas.height = height;
  }
  const context = gridCanvas.getContext('2d')!;
  context.setTransform(width, 0, 0, height, 0, 0);
  context.clearRect(0, 0, 1, 1);
  if (!grid.value || !samples) {
    return;
  }
  context.strokeStyle = '#344155';
  context.lineWidth = 1 / cssWidth.value;
  context.beginPath();
  for (const at of gridCoordinates(samples)) {
    context.moveTo(at, 0);
    context.lineTo(at, 1);
    context.moveTo(0, at);
    context.lineTo(1, at);
  }
  context.stroke();
}
function drawValueLabels() {
  if (!valueCanvas || disposed) {
    return;
  }
  const canvas = valueCanvas,
    context = canvas.getContext('2d')!;
  if (canvas.width !== width) {
    canvas.width = width;
  }
  if (canvas.height !== height) {
    canvas.height = height;
  }
  context.setTransform(width / cssWidth.value, 0, 0, height / cssWidth.value, 0, 0);
  context.clearRect(0, 0, cssWidth.value, cssWidth.value);
  const result = sampledValues.value;
  if (!sampleValues.value || !result) {
    return;
  }
  const fontSize = Math.max(10, Math.min(12, cssWidth.value / 52));
  context.save();
  context.beginPath();
  context.rect(0, 0, cssWidth.value, cssWidth.value);
  context.clip();
  context.fillStyle = '#e2e9f5';
  context.font = `${fontSize}px system-ui`;
  context.textBaseline = 'middle';
  context.textAlign = 'left';
  const widths = new Map<string, number>();
  for (let i = 0; i < result.points.length; i++) {
    const [x, y] = result.points[i]!;
    const text = formatSampleValue(result.values[i]!);
    let textWidth = widths.get(text);
    if (textWidth === undefined) {
      textWidth = context.measureText(text).width;
      widths.set(text, textWidth);
    }
    const sx = (x / (result.n - 1)) * cssWidth.value,
      sy = (y / (result.n - 1)) * cssWidth.value;
    // Keep the legacy absolute lattice anchor; clipping at the field edges is intentional.
    context.fillText(text, sx - textWidth / 2, sy);
  }
  context.restore();
}
const attachValueCanvas = (canvas: HTMLCanvasElement | null) => {
  valueCanvas = canvas;
  drawValueLabels();
};
function invalidateValueGeometry() {
  valueGeometryRevision++;
  valueRefresh = null;
  sampledValues.value = null;
  if (sampleValues.value && committed.value) {
    valueRefreshPending = true;
  }
  drawValueLabels();
}
function setSampleValues(enabled: boolean, userEdit = true) {
  if (userEdit) {
    workspaceEdits.values++;
  }
  sampleValues.value = enabled;
  valueRefresh = null;
  valueRefreshPending = enabled && !!committed.value;
  sampledValues.value = null;
  drawValueLabels();
  void pump();
}
const attachGrid = (canvas: HTMLCanvasElement | null) => {
  gridCanvas = canvas;
  gridKey = '';
  drawGrid();
};
function editColorBound(which: 'min' | 'max', text: string) {
  workspaceEdits.fixedColorBounds++;
  if (which === 'min') {
    colorMinDraft.value = text;
  } else {
    colorMaxDraft.value = text;
  }
  try {
    if (!colorMinDraft.value.trim() || !colorMaxDraft.value.trim()) {
      throw new Error('Palette range requires finite min < max');
    }
    const min = Number(colorMinDraft.value),
      max = Number(colorMaxDraft.value);
    paletteValidateRange(min, max);
    fixedColorBounds.value = { min, max };
    colorBoundsError.value = '';
    redraw();
  } catch (cause) {
    colorBoundsError.value = cause instanceof Error ? cause.message : String(cause);
  }
}
function resetColorBounds() {
  workspaceEdits.fixedColorBounds++;
  const defaults = paletteDefaultBounds(palette.value);
  fixedColorBounds.value = defaults;
  colorMinDraft.value = String(defaults.min);
  colorMaxDraft.value = String(defaults.max);
  colorBoundsError.value = '';
  redraw();
}
function reportError(cause: unknown) {
  error.value = cause instanceof Error ? cause.message : String(cause);
  playing.value = false;
  debt = steps = 0;
  if (
    cause instanceof ScalarSessionError &&
    (cause.code === 'disposed' ||
      cause.code === 'context-lost' ||
      /GPU execution stopped responding|worker crashed|reply could not be read/.test(cause.message))
  ) {
    available.value = false;
    status.value = 'GPU unavailable · recipe editing available';
  }
}
function fitThreshold(summary: ScalarSessionCommit['summary']) {
  autoState = updateAutoThresholdObservation(
    autoState,
    analyzeThresholdHistogram(summary.min, summary.max, summary.histogram),
    performance.now(),
    'otsu',
    0.5,
    { averagingSeconds: averaging.value },
  );
  bounds.value = autoState.bounds;
  threshold.value = autoState.level;
}
function observe(commit: ScalarSessionCommit, definition: ScalarDocument) {
  accepted = definition;
  committedDefinition = definition;
  committed.value = commit;
  inspection.value = null;
  valueRefresh = null;
  valueRefreshPending = sampleValues.value;
  sampledValues.value = null;
  drawValueLabels();
  drawGrid();
  if (auto.value) {
    fitThreshold(commit.summary);
  }
  status.value = commit.drawError ? `GPU field committed · drawing failed: ${commit.drawError}` : 'GPU ready';
  viewDirty = true;
  if (recording.value && probePoint.value) {
    pointPending = true;
  }
}
// The session deliberately rejects concurrent commands. Event observers never issue commands.
async function pump() {
  if (busy.value || !available.value || !session || disposed) {
    return;
  }
  busy.value = true;
  try {
    while (!disposed && available.value) {
      if (pendingReplace || recipe.value !== accepted) {
        const replacing = pendingReplace;
        const savedWorkspace = pendingWorkspace;
        pendingReplace = false;
        pendingWorkspace = null;
        const definition = recipe.value;
        const propertyGesture = pendingGesture;
        const before = accepted;
        const revision = sceneRevision;
        try {
          const result = await (replacing ? session.replace(definition) : session.edit(definition));
          if (replacing && revision === sceneRevision) {
            error.value = '';
          }
          if (replacing && savedWorkspace && revision === sceneRevision) {
            restoreImportedWorkspace(savedWorkspace);
          }
          if (replacing) {
            autoState = null;
          }
          observe(result, definition);
          if (
            !replacing &&
            revision === sceneRevision &&
            !historyMove &&
            propertyGesture &&
            !propertyGesture.recorded &&
            before !== definition
          ) {
            undo.push(before);
            redo.length = 0;
            propertyGesture.recorded = true;
            historyVersion.value++;
          }
          if (historyMove?.target === definition) {
            const move = historyMove;
            (move.kind === 'undo' ? undo : redo).pop();
            (move.kind === 'undo' ? redo : undo).push(move.from);
            historyMove = null;
            historyVersion.value++;
          }
          if (pendingRemix?.definition === definition) {
            remixStatus.value = `Applied Remix · Seed ${pendingRemix.seed}`;
            pendingRemix = null;
          }
        } catch (cause) {
          reportError(cause);
          if (available.value && recipe.value === definition) {
            recipe.value = accepted;
          }
          if (sampleValues.value && !sampledValues.value) {
            valueRefreshPending = true;
          }
          if (pendingRemix?.definition === definition) {
            remixStatus.value = `Remix rejected · Seed ${pendingRemix.seed}`;
            pendingRemix = null;
          }
          historyMove = null;
        }
      } else if (viewDirty && committed.value) {
        viewDirty = false;
        const requestedView = view();
        try {
          await session.setView(requestedView);
          const selected = inspection.value?.gpu;
          if (
            selected &&
            (selected.threshold !== Math.fround(requestedView.threshold) ||
              selected.ambiguity !== requestedView.ambiguity)
          ) {
            query ??= { x: selected.cell[0], y: selected.cell[1] };
            inspection.value = null;
          }
        } catch (cause) {
          reportError(cause);
        }
      } else if (query && committed.value) {
        const point = query;
        query = null;
        const result = await session.inspectCell([point.x, point.y]);
        const values = result.values;
        const cell = contourCell(
          [
            [values[0]!, values[1]!],
            [values[2]!, values[3]!],
          ],
          0,
          0,
          result.threshold,
          result.decision.connectHigh ? 'high' : 'low',
        );
        if (cell.code !== result.decision.code) {
          throw new Error(`GPU inspection case mismatch: GPU ${result.decision.code}, helper ${cell.code}`);
        }
        inspection.value = { gpu: result, contour: cell };
      } else if ((linePending || pointPending) && committed.value) {
        const kind = linePending ? 'line' : 'point',
          geometry = kind === 'line' ? probeLine.value : probePoint.value;
        if (kind === 'line') {
          linePending = false;
        } else {
          pointPending = false;
        }
        if (!geometry) {
          continue;
        }
        const revision = kind === 'line' ? lineRevision : pointRevision,
          scene = sceneRevision,
          commit = committed.value;
        const positions =
          kind === 'line'
            ? scalarLinePoints(...(geometry as readonly [ProbePoint, ProbePoint]))
            : [geometry as ProbePoint];
        const plan = planScalarProbe(positions, commit.summary.n),
          result = await session.gather(plan.points);
        if (
          scene !== sceneRevision ||
          revision !== (kind === 'line' ? lineRevision : pointRevision) ||
          !sameFieldGeneration(committed.value?.generation, result.generation)
        ) {
          continue;
        }
        const values = resolveScalarProbe(plan, result.values);
        if (kind === 'line') {
          lineReading.value = { time: commit.time, values, generation: result.generation };
        } else {
          const observation = { time: commit.time, value: values[0], generation: result.generation };
          pointReading.value = observation;
          if (recording.value) {
            pointHistory.value = appendScalarObservation(pointHistory.value, observation);
          }
        }
      } else if (valueRefreshPending && committed.value && sampleValues.value) {
        valueRefreshPending = false;
        const commit = committed.value,
          n = commit.summary.n;
        const measure = valueCanvas?.getContext('2d');
        if (!measure) {
          continue;
        }
        const fontSize = Math.max(10, Math.min(12, cssWidth.value / 52));
        measure.font = `${fontSize}px system-ui`;
        const characters = Math.max(
          5,
          formatSampleValue(commit.summary.min).length,
          formatSampleValue(commit.summary.max).length,
        );
        const valueSpacing = Math.max(40, measure.measureText('8'.repeat(characters)).width + 4);
        const stride = Math.max(1, Math.ceil(valueSpacing / (cssWidth.value / (n - 1))));
        const indices = scalarValueIndices(0, n - 1, stride);
        const points = planScalarValuePoints(n, indices, indices);
        const identity: ScalarValueRefreshIdentity = {
          sceneRevision,
          samples: n,
          geometryRevision: valueGeometryRevision,
          visible: sampleValues.value,
          generation: commit.generation,
        };
        valueRefresh = createScalarValueRefresh(identity, points);
      } else if (valueRefresh && committed.value) {
        const refresh = valueRefresh,
          batch = scalarValueBatch(refresh);
        const result = await session.gather(batch.points);
        const identity: ScalarValueRefreshIdentity = {
          sceneRevision,
          samples: committed.value.summary.n,
          geometryRevision: valueGeometryRevision,
          visible: sampleValues.value,
          generation: committed.value.generation,
        };
        if (
          valueRefresh !== refresh ||
          !acceptScalarValueBatch(
            refresh,
            { offset: batch.offset, values: result.values, generation: result.generation },
            identity,
          )
        ) {
          if (valueRefresh === refresh) {
            valueRefresh = null;
          }
          continue;
        }
        if (scalarValueRefreshComplete(refresh)) {
          sampledValues.value = { n: refresh.samples, points: refresh.points, values: refresh.values };
          valueRefresh = null;
          drawValueLabels();
        }
      } else if (steps || (playing.value && !document.hidden && debt >= 1)) {
        const ticks = steps ? 1 : Math.min(6, Math.floor(debt));
        if (steps) {
          steps--;
        } else {
          debt -= ticks;
        }
        observe(await session.advance(ticks), accepted);
      } else {
        break;
      }
    }
  } catch (cause) {
    reportError(cause);
  } finally {
    busy.value = false;
    schedule();
  }
}
function schedule() {
  if (!raf && playing.value && available.value && !document.hidden && !disposed) {
    raf = requestAnimationFrame(frame);
  }
}
function frame(now: number) {
  raf = 0;
  if (playing.value && !document.hidden) {
    if (lastWall) {
      const accrued = debt + ((now - lastWall) / 1000) * speed.value * 60;
      droppedSeconds.value += Math.max(0, accrued - 6) / 60;
      debt = Math.min(6, accrued);
    }
    lastWall = now;
    void pump();
    schedule();
  }
}
function togglePlay() {
  workspaceEdits.playing++;
  playing.value = !playing.value;
  debt = 0;
  lastWall = 0;
  schedule();
}
document.addEventListener('visibilitychange', () => {
  debt = 0;
  lastWall = 0;
  if (document.hidden) {
    cancelAnimationFrame(raf);
    raf = 0;
  } else {
    schedule();
  }
});
const attachCanvas = (canvas: HTMLCanvasElement | null) => {
  if (!canvas || session || disposed) {
    return;
  }
  try {
    session = new ScalarSession(canvas, {
      onEvent: (event) => {
        if (event.kind === 'context-lost') {
          available.value = false;
          playing.value = false;
          debt = steps = 0;
          status.value = 'GPU context lost · recipe editing available';
          error.value = event.failure.message;
        }
      },
    });
    void session.ready.then(
      () => {
        available.value = true;
        void pump();
        schedule();
      },
      (cause) => {
        status.value = 'GPU unavailable · recipe editing available';
        error.value = String(cause);
        playing.value = false;
      },
    );
  } catch (cause) {
    status.value = 'GPU unavailable · recipe editing available';
    error.value = String(cause);
    playing.value = false;
  }
  const resize = new ResizeObserver((entries) => {
    const rect = entries[0]!.contentRect;
    cssWidth.value = Math.max(1, rect.width);
    width = Math.max(1, Math.round(rect.width * Math.min(devicePixelRatio, 2)));
    height = Math.max(1, Math.round(rect.height * Math.min(devicePixelRatio, 2)));
    drawGrid();
    invalidateValueGeometry();
    redraw();
  });
  resize.observe(canvas);
  window.addEventListener(
    'pagehide',
    () => {
      disposed = true;
      gridCanvas = valueCanvas = null;
      clearTimeout(customTimer);
      cancelAnimationFrame(raf);
      resize.disconnect();
      session?.dispose();
    },
    { once: true },
  );
};
function inspect(event: MouseEvent) {
  if (!committed.value) {
    return;
  }
  const rect = (event.currentTarget as HTMLCanvasElement).getBoundingClientRect();
  const point: ProbePoint = [
    Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
    Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
  ];
  if (canvasTool.value === 'point') {
    setProbePoint(point);
    return;
  }
  if (canvasTool.value === 'line') {
    if (!lineStart.value) {
      lineStart.value = point;
    } else {
      setProbeLine([lineStart.value, point]);
      lineStart.value = null;
    }
    return;
  }
  const n = committed.value.summary.n;
  query = {
    x: Math.max(0, Math.min(n - 2, Math.floor(((event.clientX - rect.left) / rect.width) * (n - 1)))),
    y: Math.max(0, Math.min(n - 2, Math.floor(((event.clientY - rect.top) / rect.height) * (n - 1)))),
  };
  void pump();
}
function resetMeasurements() {
  pointRevision++;
  lineRevision++;
  lineStart.value = null;
  pointReading.value = null;
  lineReading.value = null;
  pointHistory.value = [];
  pointPending = !!probePoint.value;
  linePending = !!probeLine.value;
}
function setProbePoint(point: ProbePoint) {
  workspaceEdits.point++;
  probePoint.value = point;
  pointRevision++;
  pointReading.value = null;
  pointHistory.value = [];
  pointPending = true;
  void pump();
}
function setProbeLine(line: readonly [ProbePoint, ProbePoint]) {
  workspaceEdits.line++;
  probeLine.value = line;
  lineStart.value = null;
  lineRevision++;
  lineReading.value = null;
  linePending = true;
  void pump();
}
function selectCanvasTool(tool: typeof canvasTool.value) {
  canvasTool.value = tool;
  lineStart.value = null;
  if (tool === 'point' && !probePoint.value) {
    setProbePoint([0.5, 0.5]);
  }
  if (tool === 'line' && !probeLine.value) {
    setProbeLine([
      [0, 0.5],
      [1, 0.5],
    ]);
  }
}
function captureMeasurements() {
  pointPending = !!probePoint.value;
  linePending = !!probeLine.value;
  void pump();
}
function clearMeasurements() {
  workspaceEdits.point++;
  workspaceEdits.line++;
  workspaceEdits.recording++;
  probePoint.value = probeLine.value = null;
  recording.value = false;
  canvasTool.value = 'inspect';
  resetMeasurements();
}
async function openFile(event: Event) {
  const input = event.currentTarget as HTMLInputElement,
    file = input.files?.[0];
  if (!file) {
    return;
  }
  input.value = '';
  const request = ++importRevision,
    scene = sceneRevision,
    edits = { ...workspaceEdits };
  const current = () => !disposed && request === importRevision && scene === sceneRevision;
  try {
    const text = await file.text();
    if (!current()) {
      return;
    }
    stageImport(decodeScalarRecipe(text), edits);
  } catch (cause) {
    if (current()) {
      error.value = String(cause);
    }
  }
}
function stageImport(decoded: ReturnType<typeof decodeScalarRecipe>, edits?: WorkspaceImport['edits']) {
  importRevision++;
  error.value = '';
  if (decoded.customCode.length) {
    imported.value = decoded;
  } else {
    imported.value = null;
    load(decoded.document, decoded.workspace, edits);
  }
}
function openFragment() {
  try {
    const decoded = decodeRecipeFragment(window.location.hash);
    if (decoded) {
      stageImport(decoded);
    }
  } catch (cause) {
    importRevision++;
    error.value = String(cause);
  }
}
async function share() {
  try {
    const link = createRecipeLink(window.location.href, recipe.value, workspace());
    sharedLink.value = link;
    shareStatus.value = 'Select and copy the link.';
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
        shareStatus.value = 'Link copied.';
      }
    } catch {
      /* The visible link remains available when clipboard access is denied. */
    }
  } catch (cause) {
    sharedLink.value = '';
    shareStatus.value = cause instanceof Error ? cause.message : String(cause);
  }
}
function save() {
  try {
    const blob = new Blob([encodeScalarRecipe(recipe.value, workspace())], { type: 'application/json' });
    const url = URL.createObjectURL(blob),
      link = document.createElement('a');
    link.href = url;
    link.download = 'gpu-field-recipe-v1.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (cause) {
    error.value = String(cause);
  }
}
const val = (event: Event) => (event.currentTarget as HTMLInputElement).value;
const button = (id: string, text: string, onClick: () => void, disabled = false) =>
  h('button', { id, type: 'button', onClick, disabled }, text);
function select(
  id: string,
  label: string,
  value: string,
  options: readonly (readonly [string, string])[],
  change: (value: string) => void,
) {
  return h(
    'label',
    {},
    label,
    h(
      'select',
      { id, value, onChange: (event: Event) => change(val(event)) },
      options.map(([value, text]) => h('option', { value }, text)),
    ),
  );
}
function property(
  id: string,
  label: string,
  value: number,
  change: (value: number) => void,
  min?: number,
  max?: number,
) {
  if (max !== undefined) {
    return h(GainProperty, {
      key: `${sceneRevision}:${id}`,
      id,
      label,
      value,
      change,
      begin: beginGesture,
      end: endGesture,
      typicalMin: min!,
      typicalMax: max,
    });
  }
  return h(
    'label',
    {},
    label,
    h('input', {
      id,
      type: 'number',
      step: 'any',
      min,
      value,
      onFocus: beginGesture,
      onInput: (event: Event) => {
        const value = Number(val(event));
        if (val(event) !== '' && Number.isFinite(value) && (min === undefined || value >= min)) {
          beginGesture();
          change(value);
        }
      },
      onChange: endGesture,
      onBlur: endGesture,
    }),
  );
}
function probeCoordinate(id: string, label: string, value: number, change: (value: number) => void) {
  return h(
    'label',
    {},
    label,
    h('input', {
      id,
      type: 'number',
      min: 0,
      max: 1,
      step: 'any',
      value,
      onInput: (event: Event) => {
        const next = (event.currentTarget as HTMLInputElement).valueAsNumber;
        if (Number.isFinite(next) && next >= 0 && next <= 1) {
          change(next);
        }
      },
    }),
  );
}
function measurementChart(
  id: string,
  title: string,
  data: readonly { x: number; value: number }[],
  axis: string,
) {
  if (!data.length) {
    return null;
  }
  const min = Math.min(...data.map((point) => point.value)),
    max = Math.max(...data.map((point) => point.value));
  const left = data[0].x,
    right = data.at(-1)!.x;
  const coordinates = data.map((point) => ({
    x: right === left ? 160 : 8 + ((point.x - left) / (right - left)) * 304,
    y: max === min ? 56 : 104 - ((point.value - min) / (max - min)) * 96,
  }));
  return h(
    'figure',
    { class: 'probe-plot' },
    h('figcaption', {}, title, h('span', {}, `${formatSampleValue(min)} … ${formatSampleValue(max)}`)),
    h(
      'svg',
      {
        id,
        viewBox: '0 0 320 112',
        role: 'img',
        'aria-label': title,
        'data-count': data.length,
        'data-min': min,
        'data-max': max,
      },
      h('title', {}, `${title}, scalar values ${formatSampleValue(min)} to ${formatSampleValue(max)}`),
      h('line', { x1: 8, y1: 104, x2: 312, y2: 104, stroke: '#35455e' }),
      h('polyline', {
        points: coordinates.map((point) => `${point.x},${point.y}`).join(' '),
        fill: 'none',
        stroke: '#72c9b1',
        'stroke-width': 2,
      }),
      h('circle', { cx: coordinates.at(-1)!.x, cy: coordinates.at(-1)!.y, r: 3, fill: '#f8bc70' }),
    ),
    h('p', { class: 'note' }, axis),
  );
}
function measurementStamp(reading: { time: number; generation: ScalarSessionCommit['generation'] }): string {
  return `${reading.time.toFixed(2)} s · tick ${reading.generation.tick}${sameFieldGeneration(committed.value?.generation, reading.generation) ? '' : ' · earlier field'}`;
}
function Measurements() {
  const point = probePoint.value,
    line = probeLine.value,
    reading = pointReading.value,
    profile = lineReading.value,
    history = pointHistory.value;
  return h(
    'section',
    { class: 'panel measurements', 'aria-label': 'Bilinear measurements' },
    h('h2', {}, 'Bilinear measurements'),
    h(
      'div',
      { class: 'toolbar' },
      button('capture-probes', 'Capture', captureMeasurements, !available.value || (!point && !line)),
      h(
        'label',
        { class: 'check' },
        h('input', {
          id: 'record-point',
          type: 'checkbox',
          checked: recording.value,
          disabled: !point,
          onChange: (event: Event) => {
            workspaceEdits.recording++;
            recording.value = (event.currentTarget as HTMLInputElement).checked;
            if (recording.value) {
              pointPending = true;
              void pump();
            }
          },
        }),
        'Record point',
      ),
      button('clear-probes', 'Clear measurements', clearMeasurements, !point && !line),
    ),
    point &&
      h(
        'div',
        {},
        h(
          'div',
          { class: 'probe-coordinates' },
          probeCoordinate('probe-x', 'Point X', point[0], (x) => {
            if (probePoint.value) {
              setProbePoint([x, probePoint.value[1]]);
            }
          }),
          probeCoordinate('probe-y', 'Point Y', point[1], (y) => {
            if (probePoint.value) {
              setProbePoint([probePoint.value[0], y]);
            }
          }),
        ),
        h(
          'output',
          { id: 'point-measurement', 'data-value': reading?.value, 'data-tick': reading?.generation.tick },
          reading
            ? `Value ${formatSampleValue(reading.value)} · ${measurementStamp(reading)}`
            : 'No point capture',
        ),
      ),
    line &&
      h(
        'div',
        {},
        h(
          'div',
          { class: 'probe-coordinates' },
          ...line.flatMap((point, index) =>
            [0, 1].map((axis) =>
              probeCoordinate(
                `probe-line-${index}-${axis}`,
                `${index === 0 ? 'Start' : 'End'} ${axis === 0 ? 'X' : 'Y'}`,
                point[axis],
                (value) => {
                  const current = probeLine.value;
                  if (!current) {
                    return;
                  }
                  const changed: [number, number] = [current[index][0], current[index][1]];
                  changed[axis] = value;
                  setProbeLine(index === 0 ? [changed, current[1]] : [current[0], changed]);
                },
              ),
            ),
          ),
        ),
        h('output', { id: 'line-measurement' }, profile ? measurementStamp(profile) : 'No profile capture'),
      ),
    h(
      'div',
      { class: 'probe-plots' },
      profile &&
        measurementChart(
          'line-profile',
          'Line profile',
          profile.values.map((value, index) => ({ x: index, value })),
          'Start → end',
        ),
      measurementChart(
        'point-history',
        'Point recording',
        history.map((sample) => ({ x: sample.time, value: sample.value })),
        history.length ? `${history[0].time.toFixed(2)} … ${history.at(-1)!.time.toFixed(2)} s` : '',
      ),
    ),
  );
}
function ProbeOverlay() {
  const point = probePoint.value,
    line = probeLine.value,
    start = lineStart.value;
  const marker = (point: ProbePoint, color: string) =>
    h('circle', {
      cx: point[0],
      cy: point[1],
      r: 6 / cssWidth.value,
      fill: '#0c1017',
      stroke: color,
      'stroke-width': 1.5,
      'vector-effect': 'non-scaling-stroke',
    });
  return h(
    'svg',
    { class: 'probe-overlay', viewBox: '0 0 1 1', 'aria-hidden': true },
    line &&
      h('line', {
        x1: line[0][0],
        y1: line[0][1],
        x2: line[1][0],
        y2: line[1][1],
        stroke: '#a697ff',
        'stroke-width': 1.5,
        'vector-effect': 'non-scaling-stroke',
      }),
    line?.map((point) => marker(point, '#a697ff')),
    point && marker(point, '#f8bc70'),
    start && marker(start, '#fff'),
  );
}
function App() {
  const document = recipe.value,
    field = firstField(document.root),
    commit = committed.value;
  historyVersion.value;
  const picked = inspection.value?.gpu;
  const cell = inspection.value?.contour;
  const committedField = firstField(committedDefinition.root);
  const world = commit
    ? scalarWorldFrames(committedDefinition, {
        time: commit.time,
        tick: commit.generation.tick,
        poses: commit.poses,
      }).get(committedField?.id ?? '')
    : undefined;
  const speedOptions = [...new Set([0.25, 0.5, 1, 2, speed.value])]
    .sort((a, b) => a - b)
    .map((value) => [String(value), `${value.toFixed(2)}×`] as const);
  const averagingOptions = [...new Set([0, 1, 3, averaging.value])]
    .sort((a, b) => a - b)
    .map((value) => [String(value), `${value.toFixed(2)} seconds`] as const);
  return h(
    'main',
    {},
    h(
      'header',
      {},
      h(
        'div',
        {},
        h('h1', {}, 'GPU foundation preview'),
        h('p', {}, 'Moving scalar fields · experimental vertical slice'),
      ),
      h(
        'output',
        { id: 'diagnostics', role: 'status' },
        `${status.value}${commit ? ` · tick ${commit.generation.tick} · ${commit.elapsedMs.toFixed(2)} ms worker · field ${formatSampleValue(commit.summary.min)}…${formatSampleValue(commit.summary.max)}` : ''} · `,
        h('span', { id: 'dropped-time' }, `${droppedSeconds.value.toFixed(2)} s simulation catch-up dropped`),
      ),
    ),
    error.value && h('p', { id: 'error', role: 'alert' }, error.value),
    h(
      'div',
      { class: 'layout' },
      h(
        'section',
        { class: 'stage', 'aria-label': 'GPU field' },
        h(
          'div',
          { class: 'toolbar' },
          select(
            'canvas-tool',
            'Canvas',
            canvasTool.value,
            [
              ['inspect', 'Inspect cell'],
              ['point', 'Point probe'],
              ['line', 'Line probe'],
            ],
            (value) => selectCanvasTool(value as typeof canvasTool.value),
          ),
          lineStart.value && h('span', { role: 'status' }, 'Choose line end'),
          button('play', playing.value ? 'Pause' : 'Play', togglePlay, !available.value),
          button(
            'step',
            'Step',
            () => {
              steps++;
              void pump();
            },
            playing.value || !available.value || busy.value,
          ),
          button('restart', 'Restart time', () => load(recipe.value)),
          h(
            'output',
            { id: 'time', 'data-tick': commit?.generation.tick ?? 0 },
            `${(commit?.time ?? 0).toFixed(2)} s`,
          ),
          select('speed', 'Speed', String(speed.value), speedOptions, (value) => {
            workspaceEdits.speed++;
            speed.value = Number(value);
            debt = 0;
            lastWall = 0;
          }),
        ),
        h(
          'div',
          { class: 'field-surface' },
          h('canvas', {
            id: 'field',
            ref: attachCanvas,
            width: 640,
            height: 640,
            onClick: inspect,
            'aria-label':
              'GPU field. Use the selected cell or measurement tool; coordinates can also be edited below.',
          }),
          h('canvas', {
            id: 'grid-overlay',
            class: 'analysis-grid',
            ref: attachGrid,
            width: 640,
            height: 640,
            'aria-hidden': true,
          }),
          h('canvas', {
            id: 'values-overlay',
            class: 'values-overlay',
            ref: attachValueCanvas,
            width: 640,
            height: 640,
            'aria-hidden': true,
          }),
          h(ProbeOverlay, {}),
        ),
        h(
          'div',
          { class: 'toolbar' },
          button(
            'inspect-first',
            'Inspect first cell',
            () => {
              query = { x: 0, y: 0 };
              void pump();
            },
            !available.value,
          ),
          h(
            'span',
            {},
            world
              ? `${committedField?.name} world (${world.x.toFixed(2)}, ${world.y.toFixed(2)}) · committed pose`
              : '',
          ),
        ),
        h(
          'section',
          { class: 'panel', 'aria-label': 'Cell inspector' },
          h('h2', {}, 'Cell inspector'),
          h(
            'output',
            { id: 'inspection' },
            cell && picked
              ? `Cell (${picked.cell[0]}, ${picked.cell[1]}) · tick ${picked.generation.tick} · case ${picked.decision.code} · ${cell.resolution}${picked.ambiguity === 'center' ? ` (GPU center ${formatSampleValue(picked.decision.center)})` : ''} · values TL/TR/BR/BL ${cell.values.map(formatSampleValue).join(', ')} · equality is high · ${cell.segments.length} segments: ${cell.segments.map((segment) => segment.map((point) => `(${point.x.toFixed(2)}, ${point.y.toFixed(2)})`).join(' → ')).join('; ')}`
              : 'Select a cell to gather four actual GPU samples.',
          ),
        ),
        h(Measurements, {}),
      ),
      h(
        'aside',
        {},
        h(
          'section',
          { class: 'panel' },
          h('h2', {}, 'Field'),
          select(
            'scene',
            'Scene',
            field?.producer.kind === 'painted' ? 'saddle' : 'gaussian',
            [
              ['gaussian', 'Moving Gaussian / group'],
              ['saddle', 'Painted saddle (2 × 2)'],
            ],
            (value) => load(value === 'saddle' ? createPaintedSaddleDocument() : createGaussianDocument()),
          ),
          select(
            'samples',
            'Display samples per axis',
            String(document.samples),
            [2, 16, 17, 32, 64, 128, 256, 512, 1024].map((n) => [String(n), String(n)] as const),
            (value) => {
              beginGesture();
              propose({ ...recipe.value, samples: Number(value) });
              endGesture();
            },
          ),
          field &&
            property(
              'gain',
              'Field gain',
              field.gain,
              (gain) => modifyField((field) => ({ ...field, gain })),
              -3,
              3,
            ),
          field &&
            property('offset', 'Field offset (before gain)', field.offset, (offset) =>
              modifyField((field) => ({ ...field, offset })),
            ),
          document.root.aggregate &&
            property(
              'group-gain',
              'Root group gain',
              document.root.aggregate.gain,
              (gain) =>
                propose({
                  ...recipe.value,
                  root: { ...recipe.value.root, aggregate: { ...recipe.value.root.aggregate!, gain } },
                }),
              -3,
              3,
            ),
          document.root.aggregate &&
            property(
              'group-offset',
              'Root group offset (before gain)',
              document.root.aggregate.offset,
              (offset) =>
                propose({
                  ...recipe.value,
                  root: { ...recipe.value.root, aggregate: { ...recipe.value.root.aggregate!, offset } },
                }),
            ),
          field?.producer.kind === 'influence' &&
            h(
              'div',
              {},
              select(
                'formula',
                'Formula',
                field.producer.formula,
                [
                  ['blob', 'Gaussian'],
                  ['custom', 'Custom JavaScript'],
                ],
                (formula) => {
                  clearTimeout(customTimer);
                  beginGesture();
                  modifyField((field) => ({
                    ...field,
                    producer: {
                      kind: 'influence',
                      formula,
                      code: code.value,
                      softness: field.producer.kind === 'influence' ? field.producer.softness : 0.12,
                    },
                  }));
                  endGesture();
                },
              ),
              field.producer.formula === 'custom' &&
                property(
                  'softness',
                  'Softness',
                  field.producer.softness,
                  (softness) =>
                    modifyField((field) =>
                      field.producer.kind === 'influence'
                        ? { ...field, producer: { ...field.producer, softness } }
                        : field,
                    ),
                  0.000001,
                ),
              h(
                'details',
                {},
                h('summary', {}, 'Custom function help'),
                h(
                  'p',
                  { class: 'note' },
                  'Custom functions receive (x, y, time, softness). Gaussian has no softness parameter. Code runs in the custom worker; invalid code preserves the committed field.',
                ),
              ),
              h(
                'label',
                {},
                'Custom function (trusted code)',
                h('textarea', {
                  id: 'custom-code',
                  value: code.value,
                  spellcheck: false,
                  onInput: (event: Event) => {
                    code.value = val(event);
                    clearTimeout(customTimer);
                    customTimer = setTimeout(() => {
                      if (firstField(recipe.value.root)?.producer.kind !== 'influence') {
                        return;
                      }
                      beginGesture();
                      modifyField((field) => ({
                        ...field,
                        producer: {
                          kind: 'influence',
                          formula: 'custom',
                          code: code.value,
                          softness: field.producer.kind === 'influence' ? field.producer.softness : 0.12,
                        },
                      }));
                      endGesture();
                    }, 350);
                  },
                }),
              ),
            ),
          field?.producer.kind === 'painted' &&
            h(
              'div',
              {},
              h('p', { class: 'note' }, 'Painted lattice; stroke editing is not part of this preview.'),
              field.producer.samples === 2 &&
                field.producer.values.map((value, index) =>
                  property(
                    `painted-${index}`,
                    ['Top left', 'Top right', 'Bottom left', 'Bottom right'][index]!,
                    value,
                    (value) =>
                      modifyField((field) =>
                        field.producer.kind === 'painted'
                          ? {
                              ...field,
                              producer: {
                                ...field.producer,
                                values: field.producer.values.map((previous, i) =>
                                  i === index ? value : previous,
                                ),
                              },
                            }
                          : field,
                      ),
                  ),
                ),
            ),
          h(
            'div',
            { class: 'toolbar' },
            button('remix', 'Remix', remix, !canRemix()),
            button('undo', 'Undo property', () => history('undo'), !undo.length || busy.value || !!gesture),
            button('redo', 'Redo property', () => history('redo'), !redo.length || busy.value || !!gesture),
          ),
          h('output', { id: 'remix-status', role: 'status' }, remixStatus.value),
          h(
            'details',
            {},
            h('summary', {}, 'Property history scope'),
            h(
              'p',
              { class: 'note' },
              'Property history only; scene load and restart clear it. Poses and ticks are not history entries.',
            ),
          ),
        ),
        h(
          'section',
          { class: 'panel' },
          h('h2', {}, 'Appearance'),
          h(
            'label',
            { class: 'check' },
            h('input', {
              id: 'auto',
              type: 'checkbox',
              checked: auto.value,
              onChange: (event: Event) => {
                workspaceEdits.threshold++;
                auto.value = (event.currentTarget as HTMLInputElement).checked;
                autoState = null;
                if (auto.value && committed.value) {
                  fitThreshold(committed.value.summary);
                  redraw();
                }
              },
            }),
            'Auto threshold · each field commit',
          ),
          h(
            'label',
            {},
            `Threshold ${formatSampleValue(threshold.value)}`,
            h('input', {
              id: 'threshold',
              type: 'range',
              min: bounds.value.min,
              max: bounds.value.max,
              step: 'any',
              value: threshold.value,
              onInput: (event: Event) => {
                workspaceEdits.threshold++;
                auto.value = false;
                threshold.value = Number(val(event));
                redraw();
              },
            }),
          ),
          h(
            'output',
            { id: 'threshold-bounds' },
            `${formatSampleValue(bounds.value.min)} … ${formatSampleValue(bounds.value.max)}`,
          ),
          select('averaging', 'Auto averaging', String(averaging.value), averagingOptions, (value) => {
            workspaceEdits.averaging++;
            averaging.value = Number(value);
          }),
          select(
            'palette',
            'Palette',
            palette.value,
            fieldPalettes.filter((item) => item.kind === 'sequential').map((item) => [item.id, item.name]),
            (value) => {
              workspaceEdits.palette++;
              palette.value = value;
              redraw();
            },
          ),
          h(
            'div',
            { class: 'color-bounds' },
            h(
              'label',
              {},
              'Color minimum',
              h('input', {
                id: 'color-min',
                type: 'number',
                step: 'any',
                value: colorMinDraft.value,
                'aria-invalid': !!colorBoundsError.value,
                onInput: (event: Event) =>
                  editColorBound('min', (event.currentTarget as HTMLInputElement).value),
              }),
            ),
            h(
              'label',
              {},
              'Color maximum',
              h('input', {
                id: 'color-max',
                type: 'number',
                step: 'any',
                value: colorMaxDraft.value,
                'aria-invalid': !!colorBoundsError.value,
                onInput: (event: Event) =>
                  editColorBound('max', (event.currentTarget as HTMLInputElement).value),
              }),
            ),
          ),
          button('palette-defaults', 'Palette defaults', resetColorBounds),
          colorBoundsError.value &&
            h('output', { id: 'color-bounds-error', role: 'alert' }, colorBoundsError.value),
          select(
            'shading',
            'Shading',
            shading.value,
            [
              ['heatmap', 'Heatmap'],
              ['fill', 'Threshold fill'],
              ['none', 'None'],
            ],
            (value) => {
              workspaceEdits.shading++;
              shading.value = value as ScalarWorkspace['shading'];
              redraw();
            },
          ),
          h(
            'label',
            { class: 'check' },
            h('input', {
              id: 'contour',
              type: 'checkbox',
              checked: contour.value,
              onChange: (event: Event) => {
                workspaceEdits.contour++;
                contour.value = (event.currentTarget as HTMLInputElement).checked;
                redraw();
              },
            }),
            'Classic contour segments',
          ),
          h(
            'label',
            { class: 'check' },
            h('input', {
              id: 'grid',
              type: 'checkbox',
              checked: grid.value,
              onChange: (event: Event) => {
                workspaceEdits.grid++;
                grid.value = (event.currentTarget as HTMLInputElement).checked;
                drawGrid();
              },
            }),
            'Analysis grid',
          ),
          h(
            'label',
            { class: 'check' },
            h('input', {
              id: 'sample-values',
              type: 'checkbox',
              checked: sampleValues.value,
              onChange: (event: Event) => setSampleValues((event.currentTarget as HTMLInputElement).checked),
            }),
            'Sample values',
          ),
          select(
            'ambiguity',
            'Ambiguity',
            ambiguity.value,
            [
              ['center', 'Cell center'],
              ['high', 'Connect high'],
              ['low', 'Connect low'],
            ],
            (value) => {
              workspaceEdits.ambiguity++;
              ambiguity.value = value as typeof ambiguity.value;
              redraw();
            },
          ),
        ),
        h(
          'section',
          { class: 'panel' },
          h('h2', {}, 'Recipe'),
          h(
            'div',
            { class: 'toolbar' },
            button('save', 'Save JSON', save),
            button('share', 'Copy share link', share),
          ),
          sharedLink.value &&
            h(
              'label',
              {},
              'Recipe link',
              h('input', {
                id: 'share-link',
                readOnly: true,
                value: sharedLink.value,
                onFocus: (event: FocusEvent) => (event.currentTarget as HTMLInputElement).select(),
              }),
            ),
          h('output', { id: 'share-status', role: 'status' }, shareStatus.value),
          h(
            'label',
            {},
            'Open versioned JSON',
            h('input', { id: 'open', type: 'file', accept: '.json,application/json', onChange: openFile }),
          ),
          h(
            'details',
            {},
            h('summary', {}, 'What recipes restore'),
            h(
              'p',
              { class: 'note' },
              'Recipes restore scene definitions and workspace settings. Opening resets motion to time 0; it does not replay saved poses. Auto fits the new initial field.',
            ),
          ),
          imported.value &&
            h(
              'div',
              { id: 'import-review' },
              h('p', {}, 'Imported JavaScript has not run. Review every function before activation.'),
              imported.value.customCode.map((item) =>
                h('div', {}, h('strong', {}, item.id), h('pre', {}, item.code)),
              ),
              button('activate', 'Activate imported code', () => {
                const staged = imported.value!;
                imported.value = null;
                load(staged.document, staged.workspace);
              }),
              button('cancel-import', 'Cancel', () => {
                imported.value = null;
              }),
            ),
        ),
        h(
          'details',
          { class: 'panel' },
          h('summary', {}, 'Notices'),
          h('a', { href: './RUNTIME-LICENSES.txt' }, 'Runtime licenses'),
          h('pre', {}, paletteNotices),
        ),
      ),
    ),
  );
}
window.addEventListener('hashchange', openFragment);
openFragment();
render(h(App, {}), document.getElementById('gpu-preview')!);
