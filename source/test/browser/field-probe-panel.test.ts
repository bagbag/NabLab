import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { FieldProbePanel, type FieldProbePanelProps } from '../../app/field-probe-panel';
import { fieldRefKey, type FieldRef } from '../../model/field-output';
import type { ProbeWorkspace } from '../../model/field-workspace';
import type { ScalarObservation } from '../../model/scalar-probes';

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
});

const generation = { session: 2, document: 3, update: 8 } as const;
/** Probes name views; `outputOf` says what each shows. */
const outputs: Record<number, FieldRef> = {
  0: {
    object: 'wave',
    output: 'amplitude',
    derive: [{ op: 'signed-amplitude', referencePhase: 1.25 }],
  },
  1: { object: 'velocity', output: 'velocity', derive: [{ op: 'magnitude' }] },
  2: { object: 'field', output: 'density' },
};
const probes: ProbeWorkspace = {
  point: { view: 0, position: [0.25, 0.75] },
  line: { view: 1, start: [0, 0.5], end: [1, 0.5] },
  recording: true,
};
const point: ScalarObservation = { time: 4, value: -0.00001, generation };

function baseProps(overrides: Partial<FieldProbePanelProps> = {}): FieldProbePanelProps {
  return {
    probes,
    outputOf: (view) => outputs[view],
    pointReading: point,
    lineReading: { time: 4, generation, values: [0, 0.5, null, 1, 0.25] },
    pointHistory: [
      { time: 1, value: 0, generation: { ...generation, update: 1 } },
      { time: 2, value: null, generation: { ...generation, update: 2 } },
      { time: 4, value: 1, generation },
    ],
    currentGeneration: generation,
    canCapture: true,
    onPointChange: () => {},
    onLineChange: () => {},
    onRecordingChange: () => {},
    onCapture: () => {},
    onClear: () => {},
    ...overrides,
  };
}

function mount(props: FieldProbePanelProps) {
  host = document.createElement('div');
  document.body.append(host);
  render(h(FieldProbePanel, props), host);
  return {
    update(next: FieldProbePanelProps) {
      render(h(FieldProbePanel, next), host!);
    },
    element<T extends Element>(selector: string) {
      return host!.querySelector<T>(selector)!;
    },
  };
}

test('shows explicit typed projections, current and stale committed readings, and bounded-history plot on time', () => {
  const ui = mount(baseProps());
  expect(host!.textContent).toContain('amplitude projected at 1.25 rad');
  expect(host!.textContent).toContain('velocity magnitude');
  expect(ui.element('#field-probe-point-reading').textContent).toContain('Value -1.00e-5 · 4.00 s');
  expect(ui.element('#field-probe-line-reading').textContent).toContain('4.00 s');
  const line = ui.element<SVGSVGElement>('#field-probe-line-profile');
  expect(line.dataset.gaps).toBe('1');
  expect(line.querySelectorAll('polyline')).toHaveLength(2);
  const history = ui.element<SVGSVGElement>('#field-probe-point-history');
  expect(history.dataset.gaps).toBe('1');
  expect(history.querySelectorAll('polyline')).toHaveLength(2);
  expect(ui.element<HTMLInputElement>('#field-probe-record').checked).toBe(true);
  expect(ui.element('#field-probe-point-reading').textContent).not.toContain('earlier field');

  ui.update(baseProps({ currentGeneration: { ...generation, update: 9 } }));
  expect(ui.element('#field-probe-point-reading').textContent).toContain('earlier field');
});

test('a probe label says which slice its orbital output is', () => {
  mount(baseProps({ sliceOf: (ref) => (ref.object === 'wave' ? 'xy slice, z = 0 a0' : undefined) }));
  expect(host!.textContent).toContain('Point: amplitude projected at 1.25 rad · xy slice, z = 0 a0');
  expect(host!.textContent).toContain('Line: velocity magnitude');
  expect(host!.textContent).not.toContain('velocity magnitude ·');
});

test('phaseless phase probes keep prior point and line histories while hiding current phase values', () => {
  const reason = 'No steady emitter to lock onto: this grid has no phase to show.',
    phase: FieldRef = { object: 'wave', output: 'amplitude', derive: [{ op: 'phase' }] },
    lineHistory = [
      { time: 1, generation: { ...generation, update: 1 }, values: [0.2, null, -0.2] },
      { time: 2, generation, values: [null, null, null] },
    ],
    ui = mount(
      baseProps({
        outputOf: () => phase,
        phaseUnavailableNoteOf: () => reason,
        lineReading: null,
        lineHistory,
        readLineKymographScale: () => ({ palette: 'twilight', angular: true }),
        lineKymographLine: probes.line!,
      }),
    );
  expect(ui.element('#field-probe-point-reading').textContent).toBe(reason);
  expect(ui.element('#field-probe-point-reading').hasAttribute('data-value')).toBe(false);
  expect(ui.element<SVGSVGElement>('#field-probe-point-history').dataset.gaps).toBe('1');
  expect(ui.element('#field-probe-kymograph')).not.toBeNull();
  expect(ui.element('#field-probe-line-profile')).toBeNull();
  expect(ui.element('#field-probe-line-reading').textContent).toBe(reason);
  expect(ui.element<HTMLInputElement>('#field-probe-record').disabled).toBe(false);
  ui.update(
    baseProps({
      probes: { ...probes, recording: false },
      outputOf: () => phase,
      phaseUnavailableNoteOf: () => reason,
      lineReading: null,
      lineHistory,
      readLineKymographScale: () => ({ palette: 'twilight', angular: true }),
      lineKymographLine: probes.line!,
    }),
  );
  expect(ui.element<HTMLInputElement>('#field-probe-record').disabled).toBe(true);
  expect(ui.element<HTMLButtonElement>('#field-probe-capture').disabled).toBe(true);
});

test('phaseless current Phase replaces its retained drawn row while another reading stays visible', () => {
  const reason = 'No steady emitter to lock onto: this grid has no phase to show.',
    speed: FieldRef = { object: 'flow', output: 'velocity', derive: [{ op: 'magnitude' }] },
    phase: FieldRef = { object: 'wave', output: 'amplitude', derive: [{ op: 'phase' }] },
    pointReadings = new Map([
      [fieldRefKey(speed), { ...point, value: 2.5 }],
      [fieldRefKey(phase), { ...point, value: 1.25 }],
    ]),
    ui = mount(
      baseProps({
        outputOf: () => phase,
        readingsOf: () => [speed, phase],
        pointReadings,
        phaseUnavailableNoteOf: (quantity) => (fieldRefKey(quantity) === fieldRefKey(phase) ? reason : null),
      }),
    );
  const rows = ui.element('dl[aria-label="Drawn point readings"]');
  expect(rows.textContent).toContain('2.50');
  expect(rows.textContent).toContain('Unavailable');
  expect(rows.textContent).not.toContain('1.25');
});

test('an informational output note keeps valid phase probe data visible', () => {
  const phase: FieldRef = { object: 'wave', output: 'amplitude', derive: [{ op: 'phase' }] },
    ui = mount(
      baseProps({
        outputOf: () => phase,
        unitsOf: () => 'radian',
        pointReading: { ...point, value: 1.25 },
        phaseUnavailableNoteOf: () => null,
      }),
    );
  expect(ui.element('#field-probe-point-reading').textContent).toContain('Value 1.25 rad');
  expect(host!.querySelector('#field-probe-point-history')).not.toBeNull();
  expect(ui.element<HTMLInputElement>('#field-probe-record').disabled).toBe(false);
});

test('marks raw vector and complex probes unsupported without advertising scalar results', () => {
  const unsupported: ProbeWorkspace = {
    point: { view: 0, position: [0.25, 0.75] },
    line: { view: 1, start: [0, 0.5], end: [1, 0.5] },
    recording: true,
  };
  // View 0 shows a vector and view 1 a complex amplitude, until the update gives view 0 its scalar back.
  const unsupportedOutputs: Record<number, FieldRef> = {
    0: { object: 'flow', output: 'velocity', meaning: 'velocity' },
    1: { object: 'wave', output: 'amplitude' },
  };
  const outputOf = (view: number) => unsupportedOutputs[view];
  const ui = mount(
    baseProps({
      probes: unsupported,
      outputOf,
      canCapture: true,
    }),
  );
  expect(host!.textContent).toContain('Unsupported numeric probe projection: velocity vector');
  expect(host!.textContent).toContain('Unsupported numeric probe projection: complex amplitude');
  expect(ui.element('#field-probe-point-reading').textContent).toContain(
    'Unsupported numeric probe projection',
  );
  expect(ui.element('#field-probe-point-reading').textContent).not.toContain('Value ');
  expect(ui.element<HTMLOutputElement>('#field-probe-point-reading').dataset.value).toBeUndefined();
  expect(ui.element('#field-probe-line-reading').textContent).toContain(
    'Unsupported numeric probe projection',
  );
  expect(ui.element('#field-probe-line-profile')).toBeNull();
  expect(ui.element('#field-probe-point-history')).toBeNull();
  expect(ui.element<HTMLInputElement>('#field-probe-record').disabled).toBe(true);
  expect(ui.element<HTMLButtonElement>('#field-probe-capture').disabled).toBe(true);
  expect(ui.element<HTMLButtonElement>('#field-probe-clear').disabled).toBe(false);
  expect(ui.element<HTMLInputElement>('#field-probe-point-x').value).toBe('0.25');
  expect(ui.element<HTMLInputElement>('#field-probe-line-1-0').value).toBe('1');

  ui.update(
    baseProps({
      probes: { ...unsupported, point: probes.point },
      outputOf: (view) => (view === 0 ? outputs[0] : unsupportedOutputs[view]),
      canCapture: true,
    }),
  );
  expect(ui.element<HTMLButtonElement>('#field-probe-capture').disabled).toBe(false);
  expect(ui.element('#field-probe-point-reading').textContent).toContain('Value ');
  expect(ui.element('#field-probe-line-reading').textContent).toContain(
    'Unsupported numeric probe projection',
  );
  expect(ui.element('#field-probe-line-profile')).toBeNull();
});

test('marks the current field unavailable when a reading cannot be compared to a current generation', () => {
  const ui = mount(baseProps({ currentGeneration: null }));
  expect(ui.element('#field-probe-point-reading').textContent).toContain('current field unavailable');
  expect(ui.element('#field-probe-line-reading').textContent).toContain('current field unavailable');
});

test('formats a captured unavailable point with its capture stamp and distinguishes no capture', () => {
  const ui = mount(
    baseProps({
      pointReading: { time: 5, value: null, generation: { ...generation, update: 9 } },
    }),
  );
  expect(ui.element('#field-probe-point-reading').textContent).toContain('Unavailable · 5.00 s');
  expect(ui.element<HTMLOutputElement>('#field-probe-point-reading').dataset.value).toBeUndefined();
  expect(ui.element('#field-probe-point-reading').textContent).not.toContain('Value ');

  ui.update(baseProps({ pointReading: null }));
  expect(ui.element('#field-probe-point-reading').textContent).toContain('No point capture');
});

test('coordinate edits retain unfinished drafts locally and emit finite positions, also outside the unit square', () => {
  const changed: ProbeWorkspace['point'][] = [];
  const ui = mount(baseProps({ onPointChange: (next) => changed.push(next) }));
  const input = ui.element<HTMLInputElement>('#field-probe-point-x');
  input.value = '';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  expect(input.value).toBe('');
  expect(changed).toHaveLength(0);
  input.value = '1.2';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  expect(changed).toEqual([{ ...probes.point!, position: [1.2, 0.75] }]);
  input.value = '0.6';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  expect(changed.at(-1)).toEqual({ ...probes.point!, position: [0.6, 0.75] });
  input.dispatchEvent(new Event('blur', { bubbles: true }));
  expect(input.value).toBe('0.6');
});

test('delegates capture, recording and clear actions; disables controls without supplied state', () => {
  const calls: string[] = [];
  const ui = mount(
    baseProps({
      onCapture: () => calls.push('capture'),
      onRecordingChange: (recording) => calls.push(`record:${recording}`),
      onClear: () => calls.push('clear'),
    }),
  );
  ui.element<HTMLButtonElement>('#field-probe-capture').click();
  const recording = ui.element<HTMLInputElement>('#field-probe-record');
  recording.checked = false;
  recording.dispatchEvent(new Event('change', { bubbles: true }));
  ui.element<HTMLButtonElement>('#field-probe-clear').click();
  expect(calls).toEqual(['capture', 'record:false', 'clear']);

  ui.update(baseProps({ probes: { point: null, line: null, recording: false }, canCapture: false }));
  expect(ui.element<HTMLButtonElement>('#field-probe-capture').disabled).toBe(true);
  expect(ui.element<HTMLButtonElement>('#field-probe-clear').disabled).toBe(true);
  expect(ui.element<HTMLInputElement>('#field-probe-record').disabled).toBe(true);
  expect(ui.element('#field-probe-point-reading')).toBeNull();
  expect(ui.element('#field-probe-line-profile')).toBeNull();
});

test('labels unconfigured scalar types without inventing readings and exposes all-gap profile validity', () => {
  const noPoint: ProbeWorkspace = {
    point: null,
    line: { ...probes.line!, view: 2 },
    recording: false,
  };
  const ui = mount(
    baseProps({
      probes: noPoint,
      pointReading: null,
      lineReading: { time: 2, generation, values: [null, null] },
      pointHistory: [],
    }),
  );
  expect(host!.textContent).toContain('density');
  expect(ui.element('#field-probe-line-reading').textContent).toContain('2.00 s');
  expect(ui.element<SVGSVGElement>('#field-probe-line-profile').dataset.gaps).toBe('2');
  expect(host!.textContent).toContain('No valid samples');
  ui.update(baseProps({ probes: noPoint, pointReading: null, lineReading: null, pointHistory: [] }));
  expect(ui.element('#field-probe-line-reading').textContent).toBe('No profile capture');
});
