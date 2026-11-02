import { h, render } from 'preact';
import { signal } from '@preact/signals';
import { createGaussianDocument, createPaintedSaddleDocument, decodeScalarRecipe, encodeScalarRecipe, type ScalarDocument, type ScalarObjectDefinition, type ScalarFieldDefinition, type ScalarWorkspace } from '../model/scalar-document';
import { createRecipeLink, decodeRecipeFragment } from '../model/recipe-link';
import { ScalarSession, ScalarSessionError, type ScalarSessionCommit, type ScalarSessionCellInspection } from '../runtime/scalar-session';
import type { ScalarGpuView } from '../runtime/scalar-gpu';
import { scalarWorldFrames } from '../runtime/scalar-state';
import { analyzeThresholdHistogram } from '../ranges';
import { updateAutoThresholdObservation, type AutoThresholdState } from '../auto-threshold';
import { fieldPalettes, paletteNotices } from '../palettes';
import { contourCell } from '../visuals';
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
const threshold = signal(.5);
const bounds = signal({ min: 0, max: 1 });
const averaging = signal(1);
const palette = signal('viridis');
const shading = signal<ScalarWorkspace['shading']>('heatmap');
const contour = signal(true);
const ambiguity = signal<'center' | 'high' | 'low'>('center');
const code = signal('(x, y, t) => Math.exp(-(x*x + y*y))');
const inspection = signal<{ gpu: ScalarSessionCellInspection; contour: ReturnType<typeof contourCell> } | null>(null);
const imported = signal<ReturnType<typeof decodeScalarRecipe> | null>(null);
const sharedLink = signal('');
const shareStatus = signal('');
const historyVersion = signal(0);
const droppedSeconds = signal(0);
let accepted = recipe.value;
let committedDefinition = accepted;
let session: ScalarSession | undefined;
let pendingReplace = true;
let pendingWorkspace: ScalarWorkspace | null = null;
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
let width = 640, height = 640;
let cssWidth = 640;
let customTimer: ReturnType<typeof setTimeout> | undefined;
let gesture: { recorded: boolean } | null = null;
let pendingGesture: { recorded: boolean } | null = null;
const undo: ScalarDocument[] = [], redo: ScalarDocument[] = [];
let historyMove: { kind: 'undo' | 'redo'; target: ScalarDocument; from: ScalarDocument } | null = null;

function firstField(node: ScalarObjectDefinition): ScalarFieldDefinition | undefined {
  if (node.kind === 'field') return node;
  for (const child of node.children) { const found = firstField(child); if (found) return found; }
}
function modifyField(edit: (field: ScalarFieldDefinition) => ScalarFieldDefinition) {
  const id = firstField(recipe.value.root)?.id;
  const visit = (node: ScalarObjectDefinition): ScalarObjectDefinition => node.kind === 'group'
    ? { ...node, children: node.children.map(visit) } : node.id === id ? edit(node) : node;
  propose({ ...recipe.value, root: visit(recipe.value.root) as ScalarDocument['root'] });
}
function beginGesture() { gesture ??= { recorded: false }; }
function endGesture() { gesture = null; historyVersion.value++; }
function propose(document: ScalarDocument) {
  pendingGesture = gesture;
  recipe.value = document;
  error.value = '';
  if (!available.value) { accepted = document; return; }
  void pump();
}
function clearHistory() { undo.length = redo.length = 0; gesture = pendingGesture = null; historyMove = null; historyVersion.value++; }
function workspace(): ScalarWorkspace {
  return { palette: palette.value, shading: shading.value,
    threshold: { level: threshold.value, min: bounds.value.min, max: bounds.value.max, automatic: auto.value, averagingSeconds: averaging.value },
    contour: contour.value, ambiguity: ambiguity.value, speed: speed.value, playing: playing.value };
}
function restoreWorkspace(saved: ScalarWorkspace) {
  palette.value = saved.palette; shading.value = saved.shading;
  threshold.value = saved.threshold.level; bounds.value = { min: saved.threshold.min, max: saved.threshold.max };
  auto.value = saved.threshold.automatic; averaging.value = saved.threshold.averagingSeconds;
  contour.value = saved.contour; ambiguity.value = saved.ambiguity; speed.value = saved.speed; playing.value = saved.playing;
  debt = 0; lastWall = 0;
}
function load(document: ScalarDocument, savedWorkspace?: ScalarWorkspace) {
  sceneRevision++;
  error.value = '';
  clearTimeout(customTimer); clearHistory();
  recipe.value = document; pendingReplace = true; autoState = null; inspection.value = null;
  pendingWorkspace = savedWorkspace ?? null;
  debt = steps = 0; lastWall = 0;
  const field = firstField(document.root);
  if (field?.producer.kind === 'influence' && field.producer.formula === 'custom') code.value = field.producer.code;
  if (!available.value) { accepted = document; if (savedWorkspace) restoreWorkspace(savedWorkspace); }
  void pump();
}
function history(kind: 'undo' | 'redo') {
  if (busy.value || recipe.value !== accepted || gesture || pendingReplace) return;
  const target = (kind === 'undo' ? undo : redo).at(-1);
  if (!target) return;
  historyMove = { kind, target, from: accepted }; recipe.value = target; void pump();
}
function view(): ScalarGpuView {
  const selected = fieldPalettes.find(item => item.id === palette.value)!;
  return { width, height, palette: new Uint8Array(selected.rgba), threshold: threshold.value,
    colorMin: 0, colorMax: 1, heatmap: shading.value === 'heatmap', fill: shading.value === 'fill',
    contour: contour.value, contourWidth: 1.5 * width / cssWidth, ambiguity: ambiguity.value,
    background: [.035, .045, .065, 1], contourColor: [.96, .97, 1, 1] };
}
function redraw() { viewDirty = true; void pump(); }
function reportError(cause: unknown) {
  error.value = cause instanceof Error ? cause.message : String(cause);
  playing.value = false; debt = steps = 0;
  if (cause instanceof ScalarSessionError && (cause.code === 'disposed' || cause.code === 'context-lost'
      || /GPU execution stopped responding|worker crashed|reply could not be read/.test(cause.message))) {
    available.value = false; status.value = 'GPU unavailable · recipe editing available';
  }
}
function fitThreshold(summary: ScalarSessionCommit['summary']) {
  autoState = updateAutoThresholdObservation(autoState, analyzeThresholdHistogram(summary.min, summary.max, summary.histogram), performance.now(), 'otsu', .5, { averagingSeconds: averaging.value });
  bounds.value = autoState.bounds; threshold.value = autoState.level;
}
function observe(commit: ScalarSessionCommit, definition: ScalarDocument) {
  accepted = definition; committedDefinition = definition; committed.value = commit; inspection.value = null;
  if (auto.value) fitThreshold(commit.summary);
  status.value = commit.drawError ? `GPU field committed · drawing failed: ${commit.drawError}` : 'GPU ready';
  viewDirty = true;
}
// The session deliberately rejects concurrent commands. Event observers never issue commands.
async function pump() {
  if (busy.value || !available.value || !session || disposed) return;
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
          if (replacing && revision === sceneRevision) error.value = '';
          if (replacing && savedWorkspace) restoreWorkspace(savedWorkspace);
          if (replacing) autoState = null;
          observe(result, definition);
          if (!replacing && revision === sceneRevision && !historyMove && propertyGesture && !propertyGesture.recorded && before !== definition) {
            undo.push(before); redo.length = 0; propertyGesture.recorded = true; historyVersion.value++;
          }
          if (historyMove?.target === definition) {
            const move = historyMove;
            (move.kind === 'undo' ? undo : redo).pop();
            (move.kind === 'undo' ? redo : undo).push(move.from);
            historyMove = null; historyVersion.value++;
          }
        } catch (cause) {
          reportError(cause);
          if (available.value && recipe.value === definition) recipe.value = accepted;
          historyMove = null;
        }
      } else if (viewDirty && committed.value) {
        viewDirty = false;
        const requestedView = view();
        try {
          await session.setView(requestedView);
          const selected = inspection.value?.gpu;
          if (selected && (selected.threshold !== Math.fround(requestedView.threshold) || selected.ambiguity !== requestedView.ambiguity)) {
            query ??= { x: selected.cell[0], y: selected.cell[1] };
            inspection.value = null;
          }
        }
        catch (cause) { reportError(cause); }
      } else if (query && committed.value) {
        const point = query; query = null;
        const result = await session.inspectCell([point.x, point.y]);
        const values = result.values;
        const cell = contourCell([[values[0]!, values[1]!], [values[2]!, values[3]!]], 0, 0, result.threshold, result.decision.connectHigh ? 'high' : 'low');
        if (cell.code !== result.decision.code) throw new Error(`GPU inspection case mismatch: GPU ${result.decision.code}, helper ${cell.code}`);
        inspection.value = { gpu: result, contour: cell };
      } else if (steps || (playing.value && !document.hidden && debt >= 1)) {
        const ticks = steps ? 1 : Math.min(6, Math.floor(debt));
        if (steps) steps--; else debt -= ticks;
        observe(await session.advance(ticks), accepted);
      } else break;
    }
  } catch (cause) { reportError(cause); }
  finally { busy.value = false; schedule(); }
}
function schedule() {
  if (!raf && playing.value && available.value && !document.hidden && !disposed) raf = requestAnimationFrame(frame);
}
function frame(now: number) {
  raf = 0;
  if (playing.value && !document.hidden) {
    if (lastWall) {
      const accrued = debt + (now - lastWall) / 1000 * speed.value * 60;
      droppedSeconds.value += Math.max(0, accrued - 6) / 60;
      debt = Math.min(6, accrued);
    }
    lastWall = now; void pump(); schedule();
  }
}
function togglePlay() { playing.value = !playing.value; debt = 0; lastWall = 0; schedule(); }
document.addEventListener('visibilitychange', () => { debt = 0; lastWall = 0; if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else schedule(); });
const attachCanvas = (canvas: HTMLCanvasElement | null) => {
  if (!canvas || session || disposed) return;
  try {
    session = new ScalarSession(canvas, { onEvent: event => {
      if (event.kind === 'context-lost') {
        available.value = false; playing.value = false; debt = steps = 0;
        status.value = 'GPU context lost · recipe editing available'; error.value = event.failure.message;
      }
    } });
    void session.ready.then(() => { available.value = true; void pump(); schedule(); }, cause => { status.value = 'GPU unavailable · recipe editing available'; error.value = String(cause); playing.value = false; });
  } catch (cause) { status.value = 'GPU unavailable · recipe editing available'; error.value = String(cause); playing.value = false; }
  const resize = new ResizeObserver(entries => {
    const rect = entries[0]!.contentRect;
    cssWidth = Math.max(1, rect.width);
    width = Math.max(1, Math.round(rect.width * Math.min(devicePixelRatio, 2)));
    height = Math.max(1, Math.round(rect.height * Math.min(devicePixelRatio, 2))); redraw();
  });
  resize.observe(canvas);
  window.addEventListener('pagehide', () => { disposed = true; clearTimeout(customTimer); cancelAnimationFrame(raf); resize.disconnect(); session?.dispose(); }, { once: true });
};
function inspect(event: MouseEvent) {
  if (!committed.value) return;
  const rect = (event.currentTarget as HTMLCanvasElement).getBoundingClientRect();
  const n = committed.value.summary.n;
  query = { x: Math.max(0, Math.min(n - 2, Math.floor((event.clientX - rect.left) / rect.width * (n - 1)))),
    y: Math.max(0, Math.min(n - 2, Math.floor((event.clientY - rect.top) / rect.height * (n - 1)))) };
  void pump();
}
async function openFile(event: Event) {
  const input = event.currentTarget as HTMLInputElement, file = input.files?.[0];
  if (!file) return;
  input.value = '';
  const request = ++importRevision, scene = sceneRevision;
  const current = () => !disposed && request === importRevision && scene === sceneRevision;
  try {
    const text = await file.text();
    if (!current()) return;
    stageImport(decodeScalarRecipe(text));
  } catch (cause) { if (current()) error.value = String(cause); }
}
function stageImport(decoded: ReturnType<typeof decodeScalarRecipe>) {
  importRevision++;
  error.value = '';
  if (decoded.customCode.length) imported.value = decoded;
  else { imported.value = null; load(decoded.document, decoded.workspace); }
}
function openFragment() {
  try {
    const decoded = decodeRecipeFragment(window.location.hash);
    if (decoded) stageImport(decoded);
  } catch (cause) { importRevision++; error.value = String(cause); }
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
    } catch { /* The visible link remains available when clipboard access is denied. */ }
  } catch (cause) { sharedLink.value = ''; shareStatus.value = cause instanceof Error ? cause.message : String(cause); }
}
function save() {
  try {
    const blob = new Blob([encodeScalarRecipe(recipe.value, workspace())], { type: 'application/json' });
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = 'gpu-field-recipe-v1.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (cause) { error.value = String(cause); }
}
const val = (event: Event) => (event.currentTarget as HTMLInputElement).value;
const button = (id: string, text: string, onClick: () => void, disabled = false) => h('button', { id, type: 'button', onClick, disabled }, text);
function select(id: string, label: string, value: string, options: readonly (readonly [string, string])[], change: (value: string) => void) {
  return h('label', {}, label, h('select', { id, value, onChange: (event: Event) => change(val(event)) }, options.map(([value, text]) => h('option', { value }, text))));
}
function property(id: string, label: string, value: number, change: (value: number) => void, min?: number, max?: number) {
  return h('label', {}, label, max !== undefined && h('output', { id: `${id}-value`, for: id }, value.toFixed(2)),
    h('input', { id, type: max === undefined ? 'number' : 'range', step: 'any', min, max, value, onFocus: beginGesture,
    onPointerDown: max === undefined ? undefined : beginGesture,
    onPointerUp: max === undefined ? undefined : endGesture,
    onPointerCancel: max === undefined ? undefined : endGesture,
    onInput: (event: Event) => { const value = Number(val(event)); if (val(event) !== '' && Number.isFinite(value) && (min === undefined || value >= min)) { beginGesture(); change(value); } },
    onChange: endGesture, onBlur: endGesture }));
}
function App() {
  const document = recipe.value, field = firstField(document.root), commit = committed.value;
  historyVersion.value;
  const picked = inspection.value?.gpu;
  const cell = inspection.value?.contour;
  const committedField = firstField(committedDefinition.root);
  const world = commit ? scalarWorldFrames(committedDefinition, { time: commit.time, tick: commit.generation.tick, poses: commit.poses }).get(committedField?.id ?? '') : undefined;
  const speedOptions = [...new Set([.25, .5, 1, 2, speed.value])].sort((a, b) => a - b).map(value => [String(value), `${value.toFixed(2)}×`] as const);
  const averagingOptions = [...new Set([0, 1, 3, averaging.value])].sort((a, b) => a - b).map(value => [String(value), `${value.toFixed(2)} seconds`] as const);
  return h('main', {},
    h('header', {}, h('div', {}, h('h1', {}, 'GPU foundation preview'), h('p', {}, 'Moving scalar fields · experimental vertical slice')),
      h('output', { id: 'diagnostics', role: 'status' }, `${status.value}${commit ? ` · tick ${commit.generation.tick} · ${commit.elapsedMs.toFixed(2)} ms worker · field ${commit.summary.min.toFixed(2)}…${commit.summary.max.toFixed(2)}` : ''} · `,
        h('span', { id: 'dropped-time' }, `${droppedSeconds.value.toFixed(2)} s simulation catch-up dropped`))),
    error.value && h('p', { id: 'error', role: 'alert' }, error.value),
    h('div', { class: 'layout' }, h('section', { class: 'stage', 'aria-label': 'GPU field' },
      h('div', { class: 'toolbar' }, h('span', {}, 'Inspect · click a cell'), button('play', playing.value ? 'Pause' : 'Play', togglePlay, !available.value),
        button('step', 'Step', () => { steps++; void pump(); }, playing.value || !available.value || busy.value),
        button('restart', 'Restart time', () => load(recipe.value)),
        h('output', { id: 'time', 'data-tick': commit?.generation.tick ?? 0 }, `${(commit?.time ?? 0).toFixed(2)} s`),
        select('speed', 'Speed', String(speed.value), speedOptions, value => { speed.value = Number(value); debt = 0; lastWall = 0; })),
      h('canvas', { id: 'field', ref: attachCanvas, width: 640, height: 640, onClick: inspect, 'aria-label': 'GPU field. Click to inspect; keyboard users can inspect the first cell below.' }),
      h('div', { class: 'toolbar' }, button('inspect-first', 'Inspect first cell', () => { query = { x: 0, y: 0 }; void pump(); }, !available.value),
        h('span', {}, world ? `${committedField?.name} world (${world.x.toFixed(2)}, ${world.y.toFixed(2)}) · committed pose` : '')),
      h('section', { class: 'panel', 'aria-label': 'Cell inspector' }, h('h2', {}, 'Cell inspector'),
        h('output', { id: 'inspection' }, cell && picked ? `Cell (${picked.cell[0]}, ${picked.cell[1]}) · tick ${picked.generation.tick} · case ${picked.decision.code} · ${cell.resolution}${picked.ambiguity === 'center' ? ` (GPU center ${picked.decision.center.toFixed(2)})` : ''} · values TL/TR/BR/BL ${cell.values.map(value => value.toFixed(2)).join(', ')} · equality is high · ${cell.segments.length} segments: ${cell.segments.map(segment => segment.map(point => `(${point.x.toFixed(2)}, ${point.y.toFixed(2)})`).join(' → ')).join('; ')}` : 'Select a cell to gather four actual GPU samples.'))),
    h('aside', {}, h('section', { class: 'panel' }, h('h2', {}, 'Field'),
      select('scene', 'Scene', field?.producer.kind === 'painted' ? 'saddle' : 'gaussian', [['gaussian', 'Moving Gaussian / group'], ['saddle', 'Painted saddle (2 × 2)']], value => load(value === 'saddle' ? createPaintedSaddleDocument() : createGaussianDocument())),
      select('samples', 'Display samples per axis', String(document.samples), [2, 16, 17, 32, 64, 128, 256, 512, 1024].map(n => [String(n), String(n)] as const), value => { beginGesture(); propose({ ...recipe.value, samples: Number(value) }); endGesture(); }),
      field && property('gain', 'Field gain', field.gain, gain => modifyField(field => ({ ...field, gain })), -3, 3),
      field && property('offset', 'Field offset (before gain)', field.offset, offset => modifyField(field => ({ ...field, offset }))),
      document.root.aggregate && property('group-gain', 'Root group gain', document.root.aggregate.gain, gain => propose({ ...recipe.value, root: { ...recipe.value.root, aggregate: { ...recipe.value.root.aggregate!, gain } } }), -3, 3),
      document.root.aggregate && property('group-offset', 'Root group offset (before gain)', document.root.aggregate.offset, offset => propose({ ...recipe.value, root: { ...recipe.value.root, aggregate: { ...recipe.value.root.aggregate!, offset } } })),
      field?.producer.kind === 'influence' && h('div', {},
        select('formula', 'Formula', field.producer.formula, [['blob', 'Gaussian'], ['custom', 'Custom JavaScript']], formula => { clearTimeout(customTimer); beginGesture(); modifyField(field => ({ ...field, producer: { kind: 'influence', formula, code: code.value, softness: field.producer.kind === 'influence' ? field.producer.softness : .12 } })); endGesture(); }),
        field.producer.formula === 'custom' && property('softness', 'Softness', field.producer.softness, softness => modifyField(field => field.producer.kind === 'influence' ? { ...field, producer: { ...field.producer, softness } } : field), .000001),
        h('details', {}, h('summary', {}, 'Custom function help'), h('p', { class: 'note' }, 'Custom functions receive (x, y, time, softness). Gaussian has no softness parameter. Code runs in the custom worker; invalid code preserves the committed field.')),
        h('label', {}, 'Custom function (trusted code)', h('textarea', { id: 'custom-code', value: code.value, spellcheck: false, onInput: (event: Event) => {
          code.value = val(event); clearTimeout(customTimer);
          customTimer = setTimeout(() => { if (firstField(recipe.value.root)?.producer.kind !== 'influence') return; beginGesture(); modifyField(field => ({ ...field, producer: { kind: 'influence', formula: 'custom', code: code.value, softness: field.producer.kind === 'influence' ? field.producer.softness : .12 } })); endGesture(); }, 350);
        } }))),
      field?.producer.kind === 'painted' && h('div', {},
        h('p', { class: 'note' }, 'Painted lattice; stroke editing is not part of this preview.'),
        field.producer.samples === 2 && field.producer.values.map((value, index) => property(`painted-${index}`, ['Top left', 'Top right', 'Bottom left', 'Bottom right'][index]!, value,
          value => modifyField(field => field.producer.kind === 'painted' ? { ...field, producer: { ...field.producer, values: field.producer.values.map((previous, i) => i === index ? value : previous) } } : field)))),
      h('div', { class: 'toolbar' }, button('undo', 'Undo property', () => history('undo'), !undo.length || busy.value || !!gesture), button('redo', 'Redo property', () => history('redo'), !redo.length || busy.value || !!gesture)),
      h('details', {}, h('summary', {}, 'Property history scope'), h('p', { class: 'note' }, 'Property history only; scene load and restart clear it. Poses and ticks are not history entries.'))),
    h('section', { class: 'panel' }, h('h2', {}, 'Appearance'),
      h('label', { class: 'check' }, h('input', { id: 'auto', type: 'checkbox', checked: auto.value, onChange: (event: Event) => {
        auto.value = (event.currentTarget as HTMLInputElement).checked; autoState = null;
        if (auto.value && committed.value) { fitThreshold(committed.value.summary); redraw(); }
      } }), 'Auto threshold · each field commit'),
      h('label', {}, `Threshold ${threshold.value.toFixed(2)}`, h('input', { id: 'threshold', type: 'range', min: bounds.value.min, max: bounds.value.max, step: 'any', value: threshold.value, onInput: (event: Event) => { auto.value = false; threshold.value = Number(val(event)); redraw(); } })),
      h('output', { id: 'threshold-bounds' }, `${bounds.value.min.toFixed(2)} … ${bounds.value.max.toFixed(2)}`),
      select('averaging', 'Auto averaging', String(averaging.value), averagingOptions, value => { averaging.value = Number(value); }),
      select('palette', 'Palette · fixed color range 0.00…1.00', palette.value, fieldPalettes.filter(item => item.kind === 'sequential').map(item => [item.id, item.name]), value => { palette.value = value; redraw(); }),
      select('shading', 'Shading', shading.value, [['heatmap', 'Heatmap'], ['fill', 'Threshold fill'], ['none', 'None']], value => { shading.value = value as ScalarWorkspace['shading']; redraw(); }),
      h('label', { class: 'check' }, h('input', { id: 'contour', type: 'checkbox', checked: contour.value, onChange: (event: Event) => { contour.value = (event.currentTarget as HTMLInputElement).checked; redraw(); } }), 'Classic contour segments'),
      select('ambiguity', 'Ambiguity', ambiguity.value, [['center', 'Cell center'], ['high', 'Connect high'], ['low', 'Connect low']], value => { ambiguity.value = value as typeof ambiguity.value; redraw(); })),
    h('section', { class: 'panel' }, h('h2', {}, 'Recipe'),
      h('div', { class: 'toolbar' }, button('save', 'Save JSON', save), button('share', 'Copy share link', share)),
      sharedLink.value && h('label', {}, 'Recipe link', h('input', { id: 'share-link', readOnly: true, value: sharedLink.value, onFocus: (event: FocusEvent) => (event.currentTarget as HTMLInputElement).select() })),
      h('output', { id: 'share-status', role: 'status' }, shareStatus.value),
      h('label', {}, 'Open versioned JSON', h('input', { id: 'open', type: 'file', accept: '.json,application/json', onChange: openFile })),
      h('details', {}, h('summary', {}, 'What recipes restore'), h('p', { class: 'note' }, 'Recipes restore scene definitions and workspace settings. Opening resets motion to time 0; it does not replay saved poses. Auto fits the new initial field.')),
      imported.value && h('div', { id: 'import-review' }, h('p', {}, 'Imported JavaScript has not run. Review every function before activation.'), imported.value.customCode.map(item => h('div', {}, h('strong', {}, item.id), h('pre', {}, item.code))),
        button('activate', 'Activate imported code', () => { const staged = imported.value!; imported.value = null; load(staged.document, staged.workspace); }), button('cancel-import', 'Cancel', () => { imported.value = null; }))),
    h('details', { class: 'panel' }, h('summary', {}, 'Notices'), h('a', { href: './RUNTIME-LICENSES.txt' }, 'Runtime licenses'), h('pre', {}, paletteNotices)))));
}
window.addEventListener('hashchange', openFragment);
openFragment();
render(h(App, {}), document.getElementById('gpu-preview')!);
