import { signal } from '@preact/signals';
import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { Numeric } from '../../app/control-fields';
import { FieldPanel } from '../../app/field-panel';
import { LookPanel } from '../../app/look-panel';
import type { EffectiveScalarControls } from '../../app/main-controller';
import type { MainControlIntent } from '../../app/main-controls';
import { MarkerKey } from '../../app/marker-key';
import { MotionPanel } from '../../app/motion-panel';
import { ObjectSceneControls } from '../../app/object-scene-controls';
import { descendants, outputChoices } from '../../app/output-choices';
import { PlaybackStrip, Transport } from '../../app/playback-bar';
import { SceneLookControls } from '../../app/scene-look-controls';
import { DiagnosticsReadout, ThresholdDock } from '../../app/threshold-dock';
import { ToolOptions, ToolStrip } from '../../app/tool-strip';
import {
  colorScaleOf,
  copyLook,
  gradientQuantity,
  lookPresets,
  patchLook,
  quantityKey,
  type LookPatch,
} from '../../looks';
import { globalLookPreset } from '../../model/desktop-preset-catalogue';
import { fieldRefKey, type FieldRef, type ScalarSelection } from '../../model/field-output';
import { createFieldScene, sceneLookReference } from '../../model/field-scenes';
import {
  defaultBreathe,
  defaultMainWorkspace,
  editedScalarPolicy,
  scalarChannelKey,
  subjectPolicy,
  viewQuantities,
  withViewThresholdQuantity,
  type MainWorkspace,
  type ScalarPolicy,
  type WorkspaceView,
} from '../../model/field-workspace';
import { kindOf } from '../../model/quantity';
import type { FieldGpuScalarFrameObservation } from '../../runtime/field-webgpu-queries';
import { createScene } from '../../scenes';
import { showPicker } from '../fixtures/show-picker';
import { withSpeedAndPressure } from '../fixtures/speed-and-pressure';

import controlsCss from '../../app/main-controls.css?inline';

const globalLookReference = sceneLookReference('droplets');

let host: HTMLDivElement | undefined, frame: HTMLIFrameElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
  }
  frame?.remove();
  host = undefined;
  frame = undefined;
});
function initial(): MainWorkspace {
  const state = defaultMainWorkspace('field', copyLook(createScene('waves').look));
  return {
    ...state,
    viewState: { ...state.viewState, provenance: { kind: 'preset', id: 'waves', seed: 123 } },
  };
}
/** View A, edited by `edit`. */
function withView(state: MainWorkspace, edit: (view: WorkspaceView) => WorkspaceView): MainWorkspace {
  const [first, ...rest] = state.viewState.views;
  return {
    ...state,
    viewState: { ...state.viewState, views: [edit(first), ...rest] },
  };
}
function withLook(state: MainWorkspace, changes: LookPatch): MainWorkspace {
  return withView(state, (view) => ({ ...view, look: patchLook(view.look, changes) }));
}
/** Draws the Field with the palette, as the scale controls and the layer controls under it need. */
const palette: LookPatch = { layers: { field: { draw: 'palette', hidden: undefined } } };
/** The scalar policy of view A. */
function policyOf(state: MainWorkspace): ScalarPolicy {
  const policy = subjectPolicy(state.viewState.views[0]);
  if (!policy) {
    throw Error('Expected a scalar view');
  }
  return policy;
}
function scalarOutput(state: MainWorkspace) {
  const { subject } = state.viewState.views[0];
  if (kindOf(subject) !== 'scalar') {
    throw Error('Expected a scalar view');
  }
  return subject as FieldRef<ScalarSelection>;
}
function withPolicy(state: MainWorkspace, changes: Partial<ScalarPolicy>): MainWorkspace {
  return withView(state, (view) =>
    kindOf(view.subject) === 'scalar'
      ? { ...view, ...viewQuantities(view.subject, { ...policyOf(state), ...changes }) }
      : view,
  );
}
function mount(
  state = initial(),
  owner = document,
  displayWorkspace = state,
  capturedControls?: EffectiveScalarControls,
  capturedStatistics?: FieldGpuScalarFrameObservation['statistics'],
) {
  host = owner.createElement('div');
  owner.body.append(host);
  const intents: MainControlIntent[] = [];
  let sourceMarks: readonly (readonly [string, string])[] | undefined;
  const update = (
    next: MainWorkspace,
    display = next,
    controls = capturedControls,
    statistics = capturedStatistics,
  ) => {
    state = next;
    displayWorkspace = display;
    capturedControls = controls;
    capturedStatistics = statistics;
    const onIntent = (intent: MainControlIntent) => intents.push(intent);
    const panelProps = {
      workspace: state,
      views: [0],
      readDisplayWorkspace: () => displayWorkspace,
      readScalarControls: () =>
        capturedControls && capturedStatistics
          ? { ...capturedControls, statistics: capturedStatistics }
          : capturedControls,
      onIntent,
      outputs: [{ label: 'Field', output: state.viewState.views[0].subject }],
      appearanceAvailability: (draw: string) =>
        draw === 'wave-phase' ? 'No compatible phase channel' : null,
      lookAvailability: (id: string) => (id === 'wave-phase' ? 'No compatible phase channel' : null),
      globalPresets: lookPresets.map(({ id, group }) => ({
        ...globalLookPreset(`look/${id}`, globalLookReference)!,
        group,
        unavailable: id === 'wave-phase',
      })),
      rangeAvailability: () => null,
      aggregate: { method: 'sum', units: 'dimensionless', memberMotion: { mode: 'still' } } as const,
      beginGesture: () => {},
      endGesture: () => {},
    };
    render(
      h(
        'div',
        {},
        h(SceneLookControls, {
          workspace: state,
          views: [0],
          onIntent,
          paintPatterns: [
            { id: 'islands', name: 'Islands' },
            { id: 'saddle', name: 'Saddle' },
          ],
        }),
        h(ToolStrip, { workspace: state, onIntent }),
        h(ToolOptions, { workspace: state, onIntent }),
        h(Transport, {
          workspace: state,
          busy: false,
          onIntent,
          undo: { available: false, run() {} },
          redo: { available: false, run() {} },
        }),
        h(PlaybackStrip, {
          workspace: state,
          time: signal(undefined),
          fps: signal(null),
          reachedSpeed: signal(null),
          slowedTo: signal(null),
          boost: { speed: null, press() {}, release() {}, cancel() {} },
          busy: false,
          onIntent,
        }),
        h(DiagnosticsReadout, { diagnostics: { fps: 59.123456, timings: 'compute 2.34 ms' } }),
        ...[ThresholdDock, FieldPanel, LookPanel, MotionPanel].map((Panel) =>
          h(Panel, {
            ...panelProps,
          }),
        ),
        h(MarkerKey, { ...panelProps, sourceMarks }),
      ),
      host!,
    );
  };
  update(state);
  const label = (name: string) => {
    const found = Array.from(host!.querySelectorAll('label')).find((item) =>
      item.textContent?.startsWith(name),
    );
    if (!found) {
      throw Error(`Missing control ${name}`);
    }
    return found;
  };
  const input = (name: string) => label(name).querySelector('input')!;
  const select = (name: string) => label(name).querySelector('select')!;
  const enter = (element: HTMLInputElement, value: string) => {
    element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const setSourceMarks = (marks: typeof sourceMarks) => {
    sourceMarks = marks;
    update(state);
  };
  const commit = (element: HTMLInputElement, value: string) => {
    enter(element, value);
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  };
  return { intents, update, label, input, select, enter, commit, setSourceMarks };
}

test('Scene select keeps its keyboard semantics and global Look choices omit unavailable presets', () => {
  const { select, intents } = mount();
  const scene = select('Scene');
  scene.focus();
  const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
  scene.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(true);
  expect(intents).toEqual([{ kind: 'scene', id: 'standing-waves' }]);
  for (const key of ['Enter', ' ']) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    scene.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  }
  const globalLooks = host!.querySelector('[role="listbox"][aria-label="Global Look presets"]')!;
  expect(globalLooks.querySelector('[role="group"][aria-label="Art"]')).not.toBeNull();
  expect(globalLooks.querySelector('button[value="look/wave-phase"]')).toBeNull();
});

test('numeric labels round only for display and incomplete drafts never emit policy intents', async () => {
  const state = initial(),
    precise = 0.12345678901234566;
  const candidate = withPolicy(state, { threshold: precise });
  const { label, input, enter, commit, intents } = mount(candidate);
  expect(label('Threshold').querySelector('output')?.textContent).toBe('0.12');
  expect(input('Threshold').value).toBe('0.12');
  input('Threshold').focus();
  await expect.poll(() => input('Threshold').value).toBe(String(precise));
  input('Threshold').blur();
  await expect.poll(() => input('Threshold').value).toBe('0.12');
  enter(input('Threshold'), '');
  await expect.poll(() => input('Threshold').getAttribute('aria-invalid')).toBe('true');
  expect(intents).toHaveLength(0);
  commit(input('Threshold'), '.23456789012345678');
  expect(intents).toHaveLength(1);
  const intent = intents[0];
  if (intent.kind !== 'scalar-threshold') {
    throw Error('Expected threshold channel intent');
  }
  expect(intent.threshold).toBe(0.23456789012345677);
  expect(intent.views).toEqual([0]);
});

test('captured controls display matching GPU values without issuing workspace intents or replacing requested Auto settings', () => {
  const state = initial(),
    requested = withPolicy(state, {
      autoThreshold: true,
      autoRule: 'relative',
      autoFraction: 0.31,
      attackSeconds: 0.85,
      holdSeconds: 2,
      memorySeconds: 7,
    }),
    output = scalarOutput(requested),
    displayWorkspace = withPolicy(requested, {
      threshold: 0.375,
      bounds: { min: -2.25, max: 3.5 },
      autoThreshold: false,
      autoRule: 'zero',
      autoFraction: 0,
      attackSeconds: 0.1,
      holdSeconds: 0,
      memorySeconds: 0,
    }),
    capturedControls: EffectiveScalarControls = {
      identity: {
        generation: { session: 1, document: 2, update: 3 },
        time: 1.234,
        channel: scalarChannelKey(0, output),
        output,
        latticeId: 7,
        policyRevision: 4,
      },
      queryRevision: 9,
      threshold: 0.375,
      level: 0.375,
      bounds: { min: -2.25, max: 3.5 },
      step: 0.08984375,
      statistics: {
        available: true,
        min: -0.5,
        max: 1.25,
        validCount: 17,
        unavailableCount: 2,
      },
    },
    capturedStatistics: FieldGpuScalarFrameObservation['statistics'] = {
      available: true,
      min: -0.5,
      max: 1.25,
      validCount: 17,
      unavailableCount: 2,
      histogram: new Uint32Array(64),
    },
    { input, label, select, update, intents, commit } = mount(requested);

  update(requested, displayWorkspace, capturedControls, capturedStatistics);
  expect(input('Threshold').value).toBe('0.38');
  expect(input('Threshold bounds minimum').value).toBe('-2.25');
  expect(input('Threshold bounds maximum').value).toBe('3.50');
  expect(label('Auto level').querySelector<HTMLInputElement>('input')?.checked).toBe(true);
  expect(select('Auto rule').value).toBe('relative');
  expect(input('Attack seconds').value).toBe('0.85');
  expect(input('Hold seconds').value).toBe('2.00');
  expect(input('Memory seconds').value).toBe('7.00');
  expect(host!.textContent).toContain('Observed -0.50–1.25\n17 samples · t=1.23');
  expect(intents).toEqual([]);

  input('Threshold').focus();
  commit(input('Threshold'), '0.81');
  expect(intents[0]).toMatchObject({ kind: 'scalar-threshold', views: [0], threshold: 0.81 });
  input('Threshold').blur();

  const newer = withPolicy(requested, { threshold: 0.91, autoThreshold: false }),
    newerDisplay = withPolicy(displayWorkspace, { threshold: 0.91 });
  update(newer, newerDisplay, capturedControls);
  expect(input('Threshold').value).toBe('0.91');
  expect(intents).toHaveLength(1);
});

test('unticking Auto level sends the key alone and freezes the range as shown, and ticking it or picking Auto range resumes both', () => {
  const requested = withPolicy(initial(), { autoThreshold: true, rangeMode: 'auto' }),
    shown = withPolicy(requested, { threshold: 0.375, bounds: { min: -2.25, max: 3.5 } });
  const { label, select, update, intents } = mount(requested);
  update(requested, shown);
  const box = () => label('Auto level').querySelector<HTMLInputElement>('input')!;
  box().click();
  expect(intents.at(-1)).toEqual({ kind: 'scalar-policy', views: [0], changes: { autoThreshold: false } });
  // The edit applies over the policy shown, so the range freezes where it was.
  expect(editedScalarPolicy(policyOf(shown), { autoThreshold: false })).toMatchObject({
    autoThreshold: false,
    rangeMode: 'manual',
    threshold: 0.375,
    bounds: { min: -2.25, max: 3.5 },
  });

  update(withPolicy(requested, { autoThreshold: false, rangeMode: 'manual', threshold: 0.375 }));
  box().click();
  expect(intents.at(-1)).toEqual({ kind: 'scalar-policy', views: [0], changes: { autoThreshold: true } });
  expect(
    editedScalarPolicy(
      { ...policyOf(requested), autoThreshold: false, rangeMode: 'manual' },
      { autoThreshold: true },
    ),
  ).toMatchObject({
    autoThreshold: true,
    rangeMode: 'auto',
  });

  const range = select('Threshold range');
  range.value = 'auto';
  range.dispatchEvent(new Event('change', { bubbles: true }));
  expect(intents.at(-1)).toEqual({ kind: 'scalar-policy', views: [0], changes: { rangeMode: 'auto' } });
  expect(
    editedScalarPolicy({ ...policyOf(requested), autoThreshold: false }, { rangeMode: 'auto' }).autoThreshold,
  ).toBe(true);
});

test('Breathe toggles from the dock, shows the captured level, and its amount and period sit in the Field tab', () => {
  const { label, update, intents, input, commit } = mount();
  const box = () => label('Breathe').querySelector<HTMLInputElement>('input')!;
  expect(box().checked).toBe(false);
  expect(host!.querySelector('[aria-label="Breathing level"]')).toBeNull();
  expect(() => label('Breathe amount')).toThrow();
  box().click();
  expect(intents.at(-1)).toEqual({
    kind: 'scalar-policy',
    views: [0],
    changes: { breathe: defaultBreathe },
  });
  const breathing = withPolicy(initial(), { breathe: defaultBreathe });
  update(breathing);
  expect(box().checked).toBe(true);
  commit(input('Breathe amount'), '0.2');
  expect(intents.at(-1)).toEqual({
    kind: 'scalar-policy',
    views: [0],
    changes: { breathe: { amount: 0.2, period: defaultBreathe.period } },
  });
  commit(input('Breathe period (s)'), '12');
  expect(intents.at(-1)).toEqual({
    kind: 'scalar-policy',
    views: [0],
    changes: { breathe: { amount: defaultBreathe.amount, period: 12 } },
  });
  box().click();
  expect(intents.at(-1)).toEqual({ kind: 'scalar-policy', views: [0], changes: { breathe: undefined } });
});

test('playback offers Replay, and Loop and the exact speed under More', async () => {
  const { intents, label, commit, input, update } = mount();
  Array.from(host!.querySelectorAll('button'))
    .find((button) => button.textContent === 'Replay')!
    .click();
  expect(intents.at(-1)).toEqual({ kind: 'restart-time' });
  const playback = host!.querySelector<HTMLElement>('[aria-label="Speed and picture"]')!;
  playback.querySelector<HTMLElement>('[aria-label="Speed 0.5×"]')!.click();
  expect(intents.at(-1)).toEqual({ kind: 'speed', value: 0.5 });
  playback.querySelector<HTMLElement>('[aria-label="More playback"]')!.click();
  await expect.poll(() => playback.querySelector('.explorer-more-playback')).not.toBeNull();
  expect(Number(input('Loop').value)).toBe(0);
  commit(input('Loop'), '10');
  expect(intents.at(-1)).toEqual({ kind: 'loop', value: 10 });
  update({ ...initial(), playback: { ...initial().playback, loop: 10 } });
  expect(Number(input('Loop').value)).toBe(10);
  const pick = (name: string) =>
    Array.from(playback.querySelectorAll('button')).find(
      (button) => button.getAttribute('aria-label') === name,
    )!;
  expect(pick('Loop 10 s').getAttribute('aria-pressed')).toBe('true');
  pick('Loop 30 s').click();
  expect(intents.at(-1)).toEqual({ kind: 'loop', value: 30 });
  pick('Loop off').click();
  expect(intents.at(-1)).toEqual({ kind: 'loop', value: 0 });
  expect(label('Loop')).toBeDefined();
});

test('same-value threshold and bounds edits still emit their intents', () => {
  const state = initial(),
    policy = policyOf(state);
  const { input, intents, commit } = mount(state);
  const threshold = input('Threshold');
  threshold.focus();
  commit(threshold, String(policy.threshold));
  expect(intents.at(-1)).toEqual({ kind: 'scalar-threshold', views: [0], threshold: policy.threshold });

  const minimum = input('Threshold bounds minimum');
  minimum.focus();
  commit(minimum, String(policy.bounds.min));
  expect(intents.at(-1)).toEqual({ kind: 'scalar-bounds', views: [0], bounds: policy.bounds });
});

test('idle bounds are compact while focus restores exact accepted values without emitting an intent', async () => {
  const state = initial();
  const candidate = withLook(state, {
    ...palette,
    scale: { colorRange: 'fixed', fixedBounds: { min: -0.123456789, max: 0.987654321 } },
  });
  const fixed = colorScaleOf(candidate.viewState.views[0].look).fixedBounds!;
  const { input, intents, update } = mount(candidate);
  const minimum = input('Color bounds minimum');
  const maximum = input('Color bounds maximum');
  expect(minimum.value).toBe('-0.12');
  expect(maximum.value).toBe('0.99');
  minimum.focus();
  await expect.poll(() => minimum.value).toBe(String(fixed.min));
  maximum.focus();
  await expect.poll(() => maximum.value).toBe(String(fixed.max));
  expect(intents).toHaveLength(0);
  maximum.blur();
  await expect.poll(() => minimum.value).toBe('-0.12');
  await expect.poll(() => maximum.value).toBe('0.99');
  expect(intents).toHaveLength(0);

  const narrow = { min: 0.000003, max: 0.0008 };
  update(withLook(state, { ...palette, scale: { colorRange: 'fixed', fixedBounds: narrow } }));
  await expect.poll(() => Number(minimum.value)).toBe(narrow.min);
  expect(Number(maximum.value)).toBe(narrow.max);
  expect(minimum.getAttribute('aria-invalid')).toBe('false');
  expect(maximum.getAttribute('aria-invalid')).toBe('false');
  expect(intents).toHaveLength(0);
});

test('bounded threshold slider edits live at full precision while integer sample counts stay compact', () => {
  const state = initial();
  const { label, intents } = mount(state);
  const thresholdSlider = host!.querySelector<HTMLInputElement>('input[aria-label="Threshold slider"]')!;
  expect(thresholdSlider.min).toBe(String(policyOf(state).bounds.min));
  expect(thresholdSlider.max).toBe(String(policyOf(state).bounds.max));
  thresholdSlider.value = '0.314159265358979';
  thresholdSlider.dispatchEvent(new Event('input', { bubbles: true }));
  expect(intents[0]).toMatchObject({ kind: 'scalar-threshold', threshold: 0.314159265358979 });
  expect(label('Grid density').querySelector('output')?.textContent).toBe(
    String(state.viewState.views[0].samples),
  );
  expect(label('Grid density').querySelector('input[type="range"]')).toBeNull();
});

test('focused threshold slider draft survives accepted external value updates', async () => {
  const state = initial();
  const { update, intents } = mount(state);
  const slider = host!.querySelector<HTMLInputElement>('input[aria-label="Threshold slider"]')!;
  slider.focus();
  slider.value = '0.271828182845905';
  slider.dispatchEvent(new Event('input', { bubbles: true }));
  update(withPolicy(state, { threshold: 0.777 }));
  expect(host!.querySelector<HTMLInputElement>('input[aria-label="Threshold slider"]')?.value).toBe(
    '0.271828182845905',
  );
  expect(intents).toHaveLength(1);
  slider.blur();
  await expect
    .poll(() => host!.querySelector<HTMLInputElement>('input[aria-label="Threshold slider"]')?.value)
    .toBe('0.777');
});

test('fixed bounds publish only complete ordered pairs; edits preserve independent threshold policy', async () => {
  const state = initial();
  const candidate = withLook(state, {
    ...palette,
    scale: { colorRange: 'fixed', fixedBounds: { min: -1, max: 1 } },
  });
  const { input, enter, commit, intents, update } = mount(candidate);
  enter(input('Color bounds minimum'), '2');
  await expect.poll(() => input('Color bounds minimum').getAttribute('aria-invalid')).toBe('true');
  expect(intents).toHaveLength(0);
  input('Color bounds minimum').focus();
  input('Color bounds maximum').focus();
  expect(input('Color bounds minimum').value).toBe('2');
  commit(input('Color bounds maximum'), '3.123456789012345');
  const intent = intents[0];
  if (intent.kind !== 'look-settings') {
    throw Error('Expected Look intent');
  }
  expect(intent.changes.scale?.fixedBounds).toEqual({ min: 2, max: 3.123456789012345 });
  expect(intent.views).toEqual([0]);
  expect(policyOf(candidate)).toEqual(policyOf(state));
  update(candidate);
  await expect.poll(() => input('Color bounds minimum').value).toBe('-1.00');
});

test('focused numeric drafts survive accepted external updates and release to the latest value on blur', async () => {
  const state = initial();
  const { input, enter, update, intents } = mount(state);
  input('Threshold').focus();
  enter(input('Threshold'), '');
  await expect.poll(() => input('Threshold').getAttribute('aria-invalid')).toBe('true');
  update(withPolicy(state, { threshold: 0.321 }));
  await expect.poll(() => input('Threshold').value).toBe('');
  expect(intents).toHaveLength(0);
  input('Threshold').blur();
  await expect.poll(() => input('Threshold').value).toBe('0.32');
});

test('controls update independently of the external canvas and expose edit tools only in Edit', async () => {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  try {
    const state = initial(),
      { update } = mount(state);
    expect(host!.querySelector('[aria-label="Edit tools"]')).toBeNull();
    update({ ...state, tool: 'edit' });
    await expect.poll(() => host!.querySelector('[aria-label="Edit tools"]') !== null).toBe(true);
    update({ ...state, tool: 'inspect' });
    await expect.poll(() => host!.querySelector('[aria-label="Edit tools"]')).toBeNull();
    expect(canvas.isConnected).toBe(true);
    expect(host!.querySelector('canvas')).toBeNull();
    expect(host!.querySelector('[aria-label="Diagnostics"]')?.textContent).toBe('59.1 FPS · compute 2.34 ms');
    for (const name of ['Field settings', 'Look settings', 'Motion settings']) {
      expect(host!.querySelector(`[aria-label="${name}"]`), name).not.toBeNull();
    }
  } finally {
    canvas.remove();
  }
});

test('320px viewport wraps the strip and stacks every panel without horizontal overflow', () => {
  frame = document.createElement('iframe');
  frame.style.cssText = 'width:320px;height:1400px;border:0';
  document.body.append(frame);
  const owner = frame.contentDocument!;
  const style = owner.createElement('style');
  style.textContent = `${controlsCss}\nbody{margin:0;font:14px sans-serif;}`;
  owner.head.append(style);
  mount(initial(), owner);
  const panel = host!.querySelector<HTMLElement>('[aria-label="Field settings"]')!;
  expect(frame.contentWindow!.getComputedStyle(panel).flexDirection).toBe('column');
  const beyond = Array.from(owner.body.querySelectorAll('*'))
    .filter((element) => element.getBoundingClientRect().right > 320.5)
    .map((element) => `${element.tagName}.${element.className} ${element.textContent?.slice(0, 20)}`);
  expect(beyond).toEqual([]);
  expect(owner.documentElement.scrollWidth).toBeLessThanOrEqual(320);
  expect(host!.querySelector('[aria-label="Diagnostics"]')).not.toBeNull();
  expect(panel.querySelectorAll('.mc-group').length).toBeGreaterThan(1);
});

test('the bar holds the main tools, More the others and zoom, and a tool from More joins the bar', async () => {
  const { intents, update } = mount();
  const bar = host!.querySelector<HTMLElement>('[aria-label="Interaction"]')!;
  const tools = (within: HTMLElement) =>
    Object.fromEntries(
      Array.from(within.querySelectorAll('button'), (button) => [
        button.getAttribute('aria-label')!.split(':')[0],
        button.getAttribute('aria-keyshortcuts'),
      ]),
    );
  const main = { Hand: 'H', Probe: 'P', Line: 'L', Loop: 'Shift+L', Inspect: 'I' };
  expect(tools(bar)).toEqual(main);
  host!.querySelector<HTMLElement>('[aria-label="More tools"]')!.click();
  await expect.poll(() => host!.querySelector('.explorer-more-tools')).not.toBeNull();
  const more = host!.querySelector<HTMLElement>('.explorer-more-tools')!;
  expect(tools(more)).toMatchObject({
    'Edit handles': 'E',
    Drop: 'T',
    'Ribbon point': 'R',
    'Ribbon line': 'N',
  });
  expect(Object.keys(tools(more))).toContain('Paint');
  more.querySelector<HTMLElement>('[aria-label="Edit handles"]')!.click();
  host!.querySelector<HTMLElement>('[aria-label="View zoom"] [aria-label="Fit view"]')!.click();
  host!.querySelector<HTMLElement>('[aria-label="Playback"] [aria-label="Reset scene"]')!.click();
  expect(intents).toEqual([{ kind: 'tool', tool: 'edit' }, { kind: 'fit-camera' }, { kind: 'reset' }]);
  update({ ...initial(), tool: 'edit' });
  expect(tools(bar)).toEqual({ ...main, 'Edit handles': 'E' });
  expect(bar.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label')).toBe('Edit handles');
});

test('each control has one owner: Threshold only in the dock, layers and their controls only in Look', () => {
  // Every row on, so the controls under each render.
  mount(
    withLook(initial(), {
      layers: {
        field: { draw: 'palette', hidden: undefined, relief: {} },
        contours: { hidden: undefined, levels: {} },
        arrows: { quantity: gradientQuantity, hidden: undefined },
        analysis: { hidden: undefined, grid: true },
      },
    }),
  );
  const within = (name: string) => host!.querySelector<HTMLElement>(`[aria-label="${name}"]`)!;
  const labels = (name: string) =>
    Array.from(within(name).querySelectorAll('label'), (label) => label.textContent ?? '');
  expect(
    Array.from(host!.querySelectorAll('label')).filter((label) =>
      /^Threshold\s*-?\d/.test(label.textContent ?? ''),
    ),
    'one Threshold control across all panels',
  ).toHaveLength(1);
  expect(host!.querySelectorAll('input[aria-label="Threshold slider"]')).toHaveLength(1);
  expect(within('Threshold').querySelector('input[aria-label="Threshold slider"]')).not.toBeNull();
  expect(labels('Field settings').some((text) => text.startsWith('Threshold range'))).toBe(true);
  expect(labels('Field settings').some((text) => text.startsWith('Auto level'))).toBe(false);
  for (const name of [
    'Relief',
    'Bloom',
    'Grid',
    'Sample values',
    'Arrows',
    'Shading',
    'Scalar palette',
    'Color range',
    'Contour levels',
    'Grid upscale',
  ]) {
    expect(
      labels('Look settings').some((text) => text.startsWith(name)),
      name,
    ).toBe(true);
    expect(
      // Grid density is the Field tab's own, not the Analysis Grid switch.
      labels('Field settings').some((text) => text.startsWith(name) && !text.startsWith('Grid density')),
      `${name} not in Field settings`,
    ).toBe(false);
  }
});

test('The Look panel stacks the layer rows with a hint per switch, and the marker key follows Sources and Critical points', () => {
  const state = withLook(initial(), palette);
  const { update, setSourceMarks } = mount(state);
  const look = host!.querySelector<HTMLElement>('[aria-label="Look settings"]')!;
  expect(Array.from(look.querySelectorAll('h3'), (heading) => heading.textContent)).toEqual(
    expect.arrayContaining(['Effects', 'Frame']),
  );
  const rows = Array.from(look.querySelectorAll('section[data-switch]'));
  expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
    'Field layer',
    'Contours layer',
    'Arrows layer',
    'Ribbons layer',
    'Trails layer',
    'Caustics layer',
    'Analysis layer',
  ]);
  for (const row of rows) {
    const toggle = row.querySelector('input[type="checkbox"][aria-describedby]')!;
    const hint = row.querySelector('.mc-hint')!;
    expect(hint.textContent).not.toBe('');
    expect(toggle.getAttribute('aria-describedby'), row.getAttribute('aria-label') ?? '').toBe(hint.id);
  }
  const key = () => host!.querySelector<HTMLElement>('[aria-label="Marker key"]');
  const marks = (markers: boolean, criticalPoints: boolean) =>
    withLook(state, {
      frame: { objects: markers ? 'markers' : undefined },
      layers: { analysis: { hidden: undefined, criticalPoints: criticalPoints ? true : undefined } },
    });
  update(marks(false, false));
  expect(key()).toBeNull();
  update(marks(false, true));
  expect(key()?.textContent).toContain('▲ Peak');
  expect(key()?.textContent).not.toContain('Sources');
  // Source marks list the present types as the Add menu names them.
  update(marks(true, false));
  expect(key()).toBeNull();
  setSourceMarks([['well', '•']]);
  expect(key()?.textContent).toContain('• Mass well');
  expect(key()?.textContent).not.toContain('Peak');
  setSourceMarks(undefined);
  expect(key()).toBeNull();
});

test('bloom settings show under the Bloom checkbox only while it is on, and a change sends only the changed keys', () => {
  const state = initial();
  const withBloom = (bloom: boolean) =>
    withLook(state, { effects: { bloom: { hidden: bloom ? undefined : true } } });
  const { intents, update } = mount(withBloom(false));
  const look = () => host!.querySelector<HTMLElement>('[aria-label="Look settings"]')!;
  expect(look().querySelector('[aria-label="Bloom settings"]')).toBeNull();
  // Brightness acts with Bloom off, so its control stays.
  const brightness = look().querySelector<HTMLInputElement>('input[aria-label="Brightness slider"]')!;
  brightness.value = '0.5';
  brightness.dispatchEvent(new Event('input', { bubbles: true }));
  expect(intents).toEqual([
    { kind: 'look-settings', views: [0], changes: { effects: { brightness: { value: 0.5 } } } },
  ]);
  intents.length = 0;
  update(withBloom(true));
  const settings = look().querySelector<HTMLElement>('[aria-label="Bloom settings"]')!;
  const line = settings.querySelector<HTMLInputElement>('input[aria-label="Bloom line strength slider"]')!;
  expect(Number(line.value)).toBe(2);
  line.value = '4';
  line.dispatchEvent(new Event('input', { bubbles: true }));
  expect(intents).toEqual([
    { kind: 'look-settings', views: [0], changes: { effects: { bloom: { line: 4 } } } },
  ]);
  for (const name of ['Bloom tint', 'Brightness applies']) {
    expect(Array.from(settings.querySelectorAll('label'), (l) => l.textContent).join('|')).toContain(name);
  }
});

test('Relief strength waits for Relief, shows the default when absent, and a change sends only the changed keys', () => {
  const state = initial();
  const withRelief = (relief: boolean) =>
    withLook(state, {
      layers: {
        field: { draw: 'palette', hidden: undefined, relief: { hidden: relief ? undefined : true } },
      },
    });
  const { intents, update } = mount(withRelief(false));
  const slider = () =>
    host!.querySelector<HTMLInputElement>(
      '[aria-label="Look settings"] input[aria-label="Relief strength slider"]',
    );
  // The strength control renders only while Relief is on.
  expect(slider()).toBeNull();
  update(withRelief(true));
  expect(slider()!.disabled).toBe(false);
  expect(Number(slider()!.value)).toBe(0.25);
  slider()!.value = '1.5';
  slider()!.dispatchEvent(new Event('input', { bubbles: true }));
  expect(intents).toEqual([
    { kind: 'look-settings', views: [0], changes: { layers: { field: { relief: { strength: 1.5 } } } } },
  ]);
});

test('Caustic settings keep their values while off and edits send only the changed key', () => {
  const state = initial();
  const withCaustics = (caustics: boolean) =>
    withLook(state, {
      ...palette,
      layers: { ...palette.layers, caustics: { hidden: caustics ? undefined : true } },
    });
  const { intents, update } = mount(withCaustics(false));
  const slider = (name: string) =>
    host!.querySelector<HTMLInputElement>(`[aria-label="Look settings"] input[aria-label="${name} slider"]`);
  expect(slider('Caustic depth')?.matches(':disabled')).toBe(true);
  update(withCaustics(true));
  expect(slider('Caustic depth')?.matches(':disabled')).toBe(false);
  expect(
    [0, 1, 2].map((at) =>
      Number(slider(['Caustic depth', 'Caustic refractive index', 'Caustic strength'][at])!.value),
    ),
  ).toEqual([0.1, 1.33, 0.15]);
  slider('Caustic depth')!.value = '0.4';
  slider('Caustic depth')!.dispatchEvent(new Event('input', { bubbles: true }));
  expect(intents).toEqual([
    { kind: 'look-settings', views: [0], changes: { layers: { caustics: { depth: 0.4 } } } },
  ]);
});

test('Palette-colored levels is disabled with a reason on Color heatmap, and keeps its saved value', () => {
  const state = initial();
  const shaded = (draw: 'palette' | 'threshold-fill') =>
    withLook(state, {
      layers: {
        field: { draw, hidden: undefined },
        contours: { hidden: undefined, levels: { hidden: undefined, colored: true } },
      },
    });
  const { update, input, label } = mount(shaded('palette'));
  const levels = () => host!.querySelector<HTMLElement>('[aria-label="Level settings"]')!;
  expect(input('Palette-colored levels').disabled).toBe(true);
  expect(input('Palette-colored levels').checked).toBe(true);
  expect(label('Palette-colored levels').title).toMatch(
    /white where the Color heatmap paints their quantity/,
  );
  expect(levels().querySelector('[role="status"]')?.textContent).toMatch(
    /white where the Color heatmap paints their quantity/,
  );
  update(shaded('threshold-fill'));
  expect(input('Palette-colored levels').disabled).toBe(false);
  expect(levels().querySelector('[role="status"]')).toBeNull();
});

test('Level spacing and Level line style send only the changed key, and absent means the defaults', () => {
  const { intents, select } = mount(
    withLook(initial(), { layers: { contours: { hidden: undefined, levels: { hidden: undefined } } } }),
  );
  expect(select('Level spacing').value).toBe('threshold');
  expect(select('Level line style').value).toBe('contrast');
  select('Level spacing').value = 'log';
  select('Level spacing').dispatchEvent(new Event('change', { bubbles: true }));
  select('Level line style').value = 'thicker';
  select('Level line style').dispatchEvent(new Event('change', { bubbles: true }));
  expect(intents).toEqual([
    { kind: 'look-settings', views: [0], changes: { layers: { contours: { levels: { spacing: 'log' } } } } },
    {
      kind: 'look-settings',
      views: [0],
      changes: { layers: { contours: { levels: { style: 'thicker' } } } },
    },
  ]);
});

test('typing over a focused Numeric value replaces it instead of appending to the old text', async () => {
  host = document.createElement('div');
  document.body.append(host);
  const accepted: number[] = [];
  const paint = (value: number) =>
    render(
      h(Numeric, {
        label: 'Zoom',
        value,
        change: (next: number) => {
          accepted.push(next);
          paint(next);
        },
      }),
      host!,
    );
  paint(1);
  const input = host.querySelector<HTMLInputElement>('input.mc-number-input')!;
  await userEvent.tab();
  expect(document.activeElement).toBe(input);
  await userEvent.keyboard('0.5');
  expect(input.value).toBe('0.5');
  expect(accepted).toEqual([]);
  await userEvent.keyboard('{Enter}');
  expect(accepted.at(-1)).toBe(0.5);
  await userEvent.tab();
  paint(1);
  await page.getByRole('spinbutton').fill('0.25');
  expect(input.value).toBe('0.25');
  expect(accepted.at(-1)).toBe(0.5);
  await userEvent.keyboard('{Enter}');
  expect(accepted.at(-1)).toBe(0.25);
});

test('a logarithmic slider puts a small default mid-track and maps the track back by exp (ring spacing)', () => {
  host = document.createElement('div');
  document.body.append(host);
  const accepted: number[] = [];
  render(
    h(Numeric, {
      label: 'Ring spacing',
      value: 0.03,
      min: 0.002,
      max: 1,
      slider: true,
      logarithmic: true,
      change: (next: number) => accepted.push(next),
    }),
    host,
  );
  const slider = host.querySelector<HTMLInputElement>('input[type="range"]')!;
  const position = (Number(slider.value) - Number(slider.min)) / (Number(slider.max) - Number(slider.min));
  expect(position).toBeGreaterThan(0.4);
  expect(position).toBeLessThan(0.5);
  slider.value = String(Math.log(0.1));
  slider.dispatchEvent(new Event('input', { bubbles: true }));
  expect(accepted[0]).toBeCloseTo(0.1, 6);
});

test('one ArrowRight moves a linear and a logarithmic slider by a small step in every browser (fx-myb5y)', async () => {
  host = document.createElement('div');
  document.body.append(host);
  const draw = (extra: object) =>
    render(
      h(Numeric, {
        label: 'Probe',
        value: 0.5,
        min: 0.002,
        max: 1,
        slider: true,
        change: () => {},
        ...extra,
      }),
      host!,
    );
  for (const extra of [{}, { logarithmic: true, value: 0.03 }]) {
    draw(extra);
    const slider = host.querySelector<HTMLInputElement>('input[type="range"]')!;
    const before = Number(slider.value);
    slider.focus();
    await userEvent.keyboard('{ArrowRight}');
    const moved = (Number(slider.value) - before) / (Number(slider.max) - Number(slider.min));
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThan(0.05);
    slider.blur();
  }
});

/** A Numeric that feeds each accepted value back, so the next press starts from it. */
function numericRow(props: Partial<Parameters<typeof Numeric>[0]> & { value: number }) {
  host = document.createElement('div');
  document.body.append(host);
  const accepted: number[] = [];
  const paint = (value: number) =>
    render(
      h(Numeric, {
        label: 'Probe',
        ...props,
        value,
        change: (next: number) => {
          accepted.push(next);
          paint(next);
        },
      }),
      host!,
    );
  paint(props.value);
  const input = host!.querySelector<HTMLInputElement>('input.mc-number-input')!;
  const spin = (direction: 'up' | 'down') => {
    input.focus();
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: direction === 'up' ? 'ArrowUp' : 'ArrowDown',
        bubbles: true,
        cancelable: true,
      }),
    );
  };
  return { accepted, input, spin };
}

test('a linear row steps about a hundredth of its range per spinner press and ArrowUp, never by 1 (fx-6si1y)', async () => {
  const { accepted, input, spin } = numericRow({ value: 0.5, min: 0, max: 1 });
  expect(input.step).toBe('0.01');
  spin('up');
  expect(accepted).toEqual([0.51]);
  input.focus();
  await userEvent.keyboard('{ArrowUp}');
  expect(accepted).toEqual([0.51, 0.52]);
  spin('down');
  expect(accepted.at(-1)).toBe(0.51);
});

test('a wide-ratio row steps a few percent of its value, from the bottom to the top of five decades (fx-6si1y)', async () => {
  const { accepted, input, spin } = numericRow({ value: 2e-4, min: 1e-6, max: 0.1 });
  spin('up');
  expect(accepted).toEqual([2.2e-4]);
  input.focus();
  await userEvent.keyboard('{ArrowDown}');
  expect(accepted).toEqual([2.2e-4, 2e-4]);
  // Typed values stay exact, and the next press steps from them.
  await page.getByRole('spinbutton').fill('0.0003');
  expect(input.value).toBe('0.0003');
  await userEvent.keyboard('{Enter}');
  expect(accepted.at(-1)).toBe(0.0003);
  input.focus();
  await userEvent.keyboard('{ArrowUp}');
  expect(accepted.at(-1)).toBeCloseTo(0.00032, 12);
});

test('an integer row steps by whole numbers, refuses fractions and gets a slider (fx-6si1y)', async () => {
  const { accepted, input, spin } = numericRow({ value: 40, min: 1, max: 200, integer: true, slider: true });
  spin('up');
  expect(accepted).toEqual([41]);
  input.focus();
  await userEvent.keyboard('{ArrowDown}');
  expect(accepted).toEqual([41, 40]);
  await page.getByRole('spinbutton').fill('3.5');
  expect(accepted).toHaveLength(2);
  expect(input.getAttribute('aria-invalid')).toBe('true');
  const slider = host!.querySelector<HTMLInputElement>('input[type="range"]')!;
  expect(slider.step).toBe('1');
});

test('a wide integer row steps by a 1-2-5 step of its range, not by 1 (fx-6si1y)', () => {
  const { accepted, input, spin } = numericRow({ value: 520, min: 64, max: 2048, integer: true });
  expect(input.step).toBe('10');
  spin('up');
  // The browser steps from the minimum: 64 + 10k.
  expect(accepted).toEqual([524]);
});

test('a logarithmic integer slider rounds what the track gives (fx-6si1y)', () => {
  const { accepted } = numericRow({
    value: 40,
    min: 1,
    max: 200,
    integer: true,
    slider: true,
    logarithmic: true,
  });
  const slider = host!.querySelector<HTMLInputElement>('input[type="range"]')!;
  slider.value = String(Math.log(100.6));
  slider.dispatchEvent(new Event('input', { bubbles: true }));
  expect(accepted).toEqual([101]);
});

test('a row unbounded below steps by 0.1 from 0.5, reaches 0 and crosses the sign (fx-6si1y)', () => {
  const { accepted, spin } = numericRow({ value: 0.5 });
  for (let i = 0; i < 6; i++) {
    spin('down');
  }
  expect(accepted).toEqual([0.4, 0.3, 0.2, 0.1, 0, -0.1]);
});

test('an explicit step overrides the derived one on a wide integer row (a seed steps by 1)', () => {
  const { accepted, input, spin } = numericRow({ value: 7, min: 0, max: 0xffffffff, integer: true, step: 1 });
  expect(input.step).toBe('1');
  spin('up');
  expect(accepted).toEqual([8]);
});

test('a slider with an explicit step moves by it, as the box does (Mutate amount)', () => {
  const { accepted } = numericRow({ value: 20, min: 5, max: 100, step: 5, slider: true });
  const slider = host!.querySelector<HTMLInputElement>('input[type="range"]')!;
  expect(slider.step).toBe('5');
  slider.stepUp();
  slider.dispatchEvent(new Event('input', { bubbles: true }));
  expect(accepted).toEqual([25]);
});

test('Paint grid size n shows samples - 1 and asks for n + 1 samples, so 2 samples read as size 1 (fx-5zkl)', () => {
  const state = { ...initial(), tool: 'paint' as const };
  host = document.createElement('div');
  document.body.append(host);
  const intents: MainControlIntent[] = [];
  const draw = (paintDataSamples: number) =>
    render(
      h(ObjectSceneControls, {
        workspace: state,
        onIntent: (intent: MainControlIntent) => intents.push(intent),
        paintDataSamples,
      }),
      host!,
    );
  const size = () => {
    const label = Array.from(host!.querySelectorAll('label')).find((item) =>
      item.textContent?.startsWith('Paint grid size'),
    )!;
    return label.querySelector('input')!;
  };
  draw(2);
  expect(size().value).toBe('1');
  expect(size().min).toBe('1');
  expect(size().max).toBe('1024');
  draw(17);
  expect(size().value).toBe('16');
  size().value = '1024';
  size().dispatchEvent(new Event('input', { bubbles: true }));
  size().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  expect(intents).toEqual([{ kind: 'paint-grid-samples', samples: 1025 }]);
});

test('Field policy selection routes the threshold dock to a drawn quantity on a Flow view', async () => {
  const scene = withSpeedAndPressure(createFieldScene('grid-lbm-wind-tunnel')),
    view = scene.workspace.viewState.views[0]!,
    outputs = outputChoices(descendants(scene.document.root)),
    pressure = outputs.find(({ label }) => label.endsWith('Pressure'))!.output;
  host = document.createElement('div');
  document.body.append(host);
  const intents: MainControlIntent[] = [];
  let workspace = scene.workspace;
  const props = () => ({
    workspace,
    views: [view.id],
    onIntent: (intent: MainControlIntent) => {
      intents.push(intent);
      if (intent.kind === 'threshold-quantity') {
        workspace = withViewThresholdQuantity(workspace, intent.views, intent.quantity);
      }
    },
    outputs,
    appearanceAvailability: () => null,
    lookAvailability: () => null,
    rangeAvailability: () => null,
  });
  render(h(FieldPanel, props()), host);
  const picker = Array.from(host.querySelectorAll('label'))
    .find((label) => label.textContent?.startsWith('Threshold quantity'))!
    .querySelector('select')!;
  picker.value = fieldRefKey(pressure);
  picker.dispatchEvent(new Event('change', { bubbles: true }));
  render(h(ThresholdDock, props()), host);
  const threshold = host.querySelector<HTMLInputElement>('input[type="range"]')!;
  threshold.value = '0.75';
  threshold.dispatchEvent(new Event('input', { bubbles: true }));
  expect(intents.at(-1)).toMatchObject({ kind: 'scalar-threshold', threshold: 0.75, quantity: pressure });
});

test('Wind Tunnel groups layer readings and explains why a raw vector cannot colour the Field', () => {
  const scene = withSpeedAndPressure(createFieldScene('grid-lbm-wind-tunnel')),
    workspace = scene.workspace,
    view = workspace.viewState.views[0]!,
    outputs = outputChoices(descendants(scene.document.root)),
    pressure = outputs.find(({ label }) => label.endsWith('Pressure'))!.output;
  host = document.createElement('div');
  document.body.append(host);
  const intents: MainControlIntent[] = [];
  render(
    h(LookPanel, {
      workspace,
      views: [view.id],
      onIntent: (intent: MainControlIntent) => intents.push(intent),
      outputs,
      appearanceAvailability: () => null,
      lookAvailability: () => null,
      rangeAvailability: () => null,
    }),
    host,
  );
  const picker = host.querySelector<HTMLSelectElement>('select[aria-label="Field quantity"]')!;
  const relative = picker.querySelector<HTMLOptGroupElement>('optgroup[label="Readings of the subject"]')!;
  const sameObject = picker.querySelector<HTMLOptGroupElement>(
    'optgroup[label="Other outputs of this object"]',
  )!;
  expect(picker.options[picker.selectedIndex]?.textContent).toMatch(/^◦ .*speed$/i);
  expect(relative.querySelector('option:disabled')?.textContent).toMatch(/needs .*this output is a Flow/i);
  expect(
    sameObject.querySelector(`option[value="${CSS.escape(quantityKey(pressure))}"]`)?.textContent,
  ).toMatch(/Pressure$/);
  picker.value = quantityKey(pressure);
  picker.dispatchEvent(new Event('change', { bubbles: true }));
  expect(intents.at(-1)).toMatchObject({
    kind: 'look-settings',
    views: [view.id],
    changes: { layers: { field: { quantity: pressure } } },
  });
});

test('Poisson Show offers the named electric field readings in the mounted Look control', () => {
  const scene = createFieldScene('grid-poisson-capacitor'),
    workspace = scene.workspace,
    view = workspace.viewState.views[0]!,
    outputs = outputChoices(descendants(scene.document.root)),
    speed = outputs.find(({ label }) => label.endsWith('Field · speed'))!;
  host = document.createElement('div');
  document.body.append(host);
  const intents: MainControlIntent[] = [];
  render(
    h(LookPanel, {
      workspace,
      views: [view.id],
      onIntent: (intent: MainControlIntent) => intents.push(intent),
      outputs,
      appearanceAvailability: () => null,
      lookAvailability: () => null,
      rangeAvailability: () => null,
    }),
    host,
  );
  showPicker(host).choose(fieldRefKey(speed.output));
  expect(intents.at(-1)).toMatchObject({
    kind: 'select-output',
    output: speed.output,
  });
});
