import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { ComplexFieldEditor, FlowFieldEditor } from '../../app/field-family-editors';
import type { VectorVelocityDefinition } from '../../fields/vector-field';
import {
  defaultOrbitalModelTimeRate,
  identityOrbitalOrientation,
  orientationFromAngles,
  defaultOrbitalSlice,
  type EmitterProducer,
  type OrbitalProducer,
} from '../../model/complex-field';
import type { FieldEditOperation } from '../../model/field-edits';
import { gridUnitsOf, gridUnitsRows } from '../../model/grid-field';
import { commitNumber } from '../fixtures/commit-number';

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
});
function mount(node: preact.ComponentChild) {
  host = document.createElement('div');
  document.body.append(host);
  render(node, host);
  return host;
}
function input(label: string): HTMLInputElement {
  const field = Array.from(host!.querySelectorAll('label')).find((item) =>
    item.textContent?.startsWith(label),
  );
  if (!field) {
    throw Error(`Missing input ${label}`);
  }
  return field.querySelector('input')!;
}
/** Types without finishing: the box keeps the draft and nothing is edited yet. */
function draft(element: HTMLInputElement, value: string) {
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
}
/** Types and presses Enter in the focused box, which edits and leaves it. */
function type(element: HTMLInputElement, value: string) {
  element.focus();
  commitNumber(element, value);
}

test('Flow producer edits emit typed intents; incomplete numbers emit nothing', () => {
  const producer: VectorVelocityDefinition = {
    kind: 'velocity',
    kernel: 'uniform',
    strength: 0.5,
    scale: 1,
    seed: 4,
  };
  const intents: FieldEditOperation[] = [];
  mount(
    h(FlowFieldEditor, {
      selected: { target: 'flow', producer },
      onEdit: (intent) => intents.push(...[intent].flat()),
    }),
  );
  type(input('Strength'), '');
  expect(intents).toEqual([]);
  type(input('Strength'), '0.7654321098765432');
  expect(intents).toEqual([
    {
      kind: 'replace-vector-producer',
      target: 'flow',
      producer: { ...producer, strength: 0.7654321098765432 },
    },
  ]);
  expect(host!.textContent).not.toMatch(/tracer/i);
});

test('idle family values round to two decimals; focus restores exact values without writing', async () => {
  const strength = 0.12345678901234566;
  const intents: FieldEditOperation[] = [];
  mount(
    h(FlowFieldEditor, {
      selected: {
        target: 'flow',
        producer: { kind: 'velocity', kernel: 'uniform', strength, scale: 1.2345678901234567, seed: 4 },
      },
      onEdit: (intent) => intents.push(...[intent].flat()),
    }),
  );
  const strengthInput = input('Strength');
  const scaleInput = input('Scale');
  expect(strengthInput.value).toBe('0.12');
  expect(scaleInput.value).toBe('1.23');
  strengthInput.focus();
  await expect.poll(() => strengthInput.value).toBe(String(strength));
  scaleInput.focus();
  await expect.poll(() => scaleInput.value).toBe('1.2345678901234567');
  expect(intents).toHaveLength(0);
  scaleInput.blur();
  await expect.poll(() => strengthInput.value).toBe('0.12');
  await expect.poll(() => scaleInput.value).toBe('1.23');
  expect(intents).toHaveLength(0);
});

test('bounded Flow strength and scale sliders preserve precision; seed displays as an integer', () => {
  const producer: VectorVelocityDefinition = {
    kind: 'velocity',
    kernel: 'uniform',
    strength: 0.5,
    scale: 1,
    seed: 4,
  };
  const intents: FieldEditOperation[] = [];
  mount(
    h(FlowFieldEditor, {
      selected: { target: 'flow', producer },
      onEdit: (intent) => intents.push(...[intent].flat()),
    }),
  );
  const strength = input('Strength');
  const strengthSlider = host!.querySelector<HTMLInputElement>('input[aria-label="Strength slider"]')!;
  expect(strengthSlider.min).toBe('0');
  expect(strengthSlider.max).toBe('3');
  strengthSlider.value = '0.76543210987654';
  strengthSlider.dispatchEvent(new Event('input', { bubbles: true }));
  expect(intents[0]).toMatchObject({
    kind: 'replace-vector-producer',
    producer: { strength: 0.76543210987654 },
  });
  expect(strengthSlider.value).toBe('0.76543210987654');
  expect(strength.parentElement?.querySelector('output')?.textContent).toBe('0.50');
  const scaleSlider = host!.querySelector<HTMLInputElement>('input[aria-label="Scale slider"]')!;
  expect({ min: scaleSlider.min, max: scaleSlider.max }).toEqual({ min: '0.25', max: '2.5' });
  const seedOutput = Array.from(host!.querySelectorAll('label'))
    .find((item) => item.textContent?.startsWith('Seed'))
    ?.querySelector('output');
  expect(seedOutput?.textContent).toBe('4');
  expect(host!.querySelector('input[aria-label="Seed slider"]')).toBeNull();
});

test('complex wave controls preserve full precision and orbital Normalize uses computed status', async () => {
  const intents: FieldEditOperation[] = [];
  mount(
    h(ComplexFieldEditor, {
      units: gridUnitsOf(),
      selected: {
        frameRotation: 0,
        target: 'wave',
        producer: {
          kind: 'complex-wave',
          geometry: 'plane',
          coefficient: [1, 0],
          wavenumber: 2,
          angularFrequency: 0.5,
        },
      },
      onEdit: (intent) => intents.push(...[intent].flat()),
    }),
  );
  type(input('Wavenumber'), '2.123456789012345');
  expect(intents[0]).toMatchObject({
    kind: 'replace-complex-producer',
    target: 'wave',
    producer: { wavenumber: 2.123456789012345 },
  });

  render(
    h(ComplexFieldEditor, {
      units: gridUnitsOf(),
      selected: {
        frameRotation: 0,
        target: 'orbital',
        producer: {
          kind: 'orbital',
          terms: [{ n: 2, l: 1, m: 0, coefficient: [2, 0] }],
          slice: defaultOrbitalSlice,
          orientation: identityOrbitalOrientation,
          modelTimeRate: defaultOrbitalModelTimeRate,
        },
      },
      onEdit: (intent) => intents.push(...[intent].flat()),
    }),
    host!,
  );
  draft(input('Term 1 n'), '1');
  await expect.poll(() => input('Term 1 n').getAttribute('aria-invalid')).toBe('true');
  expect(intents).toHaveLength(1);
  expect(host!.querySelector('[aria-label="Computed orbital normalization status"]')?.textContent).toContain(
    'unnormalized',
  );
  const normalize = Array.from(host!.querySelectorAll('button')).find(
    (button) => button.textContent === 'Normalize coefficients',
  )!;
  normalize.click();
  expect(intents.at(-1)).toMatchObject({
    kind: 'replace-complex-producer',
    target: 'orbital',
    producer: { terms: [{ coefficient: [1, 0] }] },
  });
});

test('orbital term removal cannot transfer an active numeric draft to a surviving term', async () => {
  const producer = {
    kind: 'orbital' as const,
    terms: [
      { n: 1, l: 0, m: 0, coefficient: [1, 0] as const },
      { n: 2, l: 1, m: 0, coefficient: [0.5, 0] as const },
    ],
    slice: defaultOrbitalSlice,
    orientation: identityOrbitalOrientation,
    modelTimeRate: defaultOrbitalModelTimeRate,
  };
  const show = (terms: typeof producer.terms) =>
    h(ComplexFieldEditor, {
      units: gridUnitsOf(),
      selected: { target: 'orbital', producer: { ...producer, terms }, frameRotation: 0 },
      onEdit: () => {},
    });
  mount(show(producer.terms));
  input('Term 1 n').focus();
  draft(input('Term 1 n'), '');
  await expect.poll(() => input('Term 1 n').value).toBe('');
  render(show(producer.terms.map((term, index) => (index === 0 ? { ...term, n: 3 } : term))), host!);
  await expect.poll(() => input('Term 1 n').value).toBe('');
  render(show(producer.terms.slice(1)), host!);
  await expect.poll(() => input('Term 1 n').value).toBe('2');
});

test('orbital Tilt and Turn write one proper rotation, the plane picks set it, and the 24 aligned picks are gone', async () => {
  const intents: FieldEditOperation[] = [];
  const producer = {
    kind: 'orbital' as const,
    terms: [{ n: 2, l: 1, m: 0, coefficient: [1, 0] as const }],
    slice: defaultOrbitalSlice,
    orientation: identityOrbitalOrientation,
    modelTimeRate: defaultOrbitalModelTimeRate,
  };
  const show = (next: typeof producer) =>
    render(
      h(ComplexFieldEditor, {
        units: gridUnitsOf(),
        selected: { target: 'orbital', producer: next, frameRotation: 0 },
        onEdit: (i) => intents.push(...[i].flat()),
      }),
      host!,
    );
  mount(null);
  show(producer);
  expect(host!.querySelector('select[aria-label*="orientation" i], label select')).toBeNull();
  const picks = () =>
    Array.from(host!.querySelectorAll<HTMLButtonElement>('[aria-label="Slice plane"] button'));
  expect(picks().map((pick) => [pick.textContent, pick.getAttribute('aria-pressed')])).toEqual([
    ['XY', 'true'],
    ['XZ', 'false'],
    ['YZ', 'false'],
  ]);
  type(input('Tilt'), '90');
  const turned = intents.at(-1) as Extract<FieldEditOperation, { kind: 'replace-complex-producer' }>;
  const axes = (turned.producer as typeof producer).orientation;
  expect(axes[2][1]).toBeCloseTo(1, 12);
  expect(axes[1][2]).toBeCloseTo(-1, 12);
  show({ ...producer, orientation: axes });
  expect(picks().map((pick) => pick.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
  expect(input('Tilt').value).toBe('90.00');
  type(input('Turn'), '90');
  show({
    ...producer,
    orientation: ((intents.at(-1) as typeof turned).producer as typeof producer).orientation,
  });
  expect(picks().map((pick) => pick.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true']);
  picks()[0].click();
  expect((intents.at(-1) as typeof turned).producer).toMatchObject({
    orientation: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  });
});

test('editing Tilt on an orbital with an in-plane spin moves the spin into the canvas rotation in one edit', async () => {
  const batches: (FieldEditOperation | readonly FieldEditOperation[])[] = [];
  const spun = orientationFromAngles({ tilt: 0.5, turn: 0.2, spin: 0.7 });
  mount(
    h(ComplexFieldEditor, {
      units: gridUnitsOf(),
      selected: {
        target: 'orbital',
        frameRotation: 0.25,
        producer: {
          kind: 'orbital',
          terms: [{ n: 2, l: 1, m: 0, coefficient: [1, 0] }],
          slice: { originBohr: [2, 0, 1], bohrPerLocalUnit: 5 },
          orientation: spun,
          modelTimeRate: defaultOrbitalModelTimeRate,
        },
      },
      onEdit: (batch) => batches.push(batch),
    }),
  );
  type(input('Tilt'), '60');
  const batch = batches.at(-1) as readonly FieldEditOperation[];
  expect(batch).toHaveLength(2);
  expect(batch[0]).toMatchObject({ kind: 'replace-complex-producer', target: 'orbital' });
  expect(batch[1]).toMatchObject({ kind: 'patch-spatial-transform', target: 'orbital' });
  const patch = batch[1] as Extract<FieldEditOperation, { kind: 'patch-spatial-transform' }>;
  expect(patch.patch.frame?.rotation).toBeCloseTo(0.25 + 0.7, 12);
  const producer = (batch[0] as Extract<FieldEditOperation, { kind: 'replace-complex-producer' }>)
    .producer as OrbitalProducer;
  expect(producer.slice.originBohr[0]).toBeCloseTo(2 * Math.cos(0.7), 12);
  expect(producer.slice.originBohr[1]).toBeCloseTo(2 * Math.sin(0.7), 12);
  expect(producer.orientation[2][2]).toBeCloseTo(0.5, 12);
});

test('emitter controls edit the waveform and its settings, refusing a value that breaks the emitter', async () => {
  const intents: FieldEditOperation[] = [];
  const producer: EmitterProducer = {
    kind: 'emitter',
    waveform: { kind: 'steady' },
    frequency: 1,
    amplitude: [1, 0],
    phaseRate: 0,
    start: 0,
    detail: 16,
  };
  const show = (next: EmitterProducer) =>
    render(
      h(ComplexFieldEditor, {
        units: gridUnitsOf(),
        selected: { target: 'emitter', producer: next, frameRotation: 0 },
        onEdit: (i) => intents.push(...[i].flat()),
      }),
      host!,
    );
  mount(null);
  show(producer);
  const waveform = Array.from(host!.querySelectorAll('label'))
    .find((label) => label.textContent?.startsWith('Waveform'))!
    .querySelector('select')!;
  waveform.value = 'burst';
  waveform.dispatchEvent(new Event('change', { bubbles: true }));
  expect(intents.at(-1)).toMatchObject({ producer: { waveform: { kind: 'burst', cycles: 3 } } });
  // A phase rate at 2π·frequency would reverse the carrier: refused, nothing emitted.
  draft(input('Phase rate'), String(2 * Math.PI));
  await expect.poll(() => input('Phase rate').getAttribute('aria-invalid')).toBe('true');
  type(input('Phase rate'), String(2 * Math.PI));
  expect(intents).toHaveLength(1);
  type(input('Start'), '2.5');
  expect(intents.at(-1)).toMatchObject({ producer: { start: 2.5 } });
  expect(host!.querySelector('[aria-label="Emitter detail note"]')).toBeNull();
  // A repeat shorter than the burst's 3 s overlaps its pulses: refused; a longer one is stored on the waveform.
  show({ ...producer, waveform: { kind: 'burst', cycles: 3 } });
  draft(input('Repeat'), '2');
  await expect.poll(() => input('Repeat').getAttribute('aria-invalid')).toBe('true');
  type(input('Repeat'), '2');
  expect(intents).toHaveLength(2);
  type(input('Repeat'), '8');
  expect(intents.at(-1)).toMatchObject({ producer: { waveform: { kind: 'burst', repeat: 8 } } });
  show({ ...producer, detail: 4 });
  expect(host!.querySelector('[aria-label="Emitter detail note"]')?.textContent).toContain('Approximate');
});

test('emitter frequencies read and type in the grid convention, storing scene Hz', () => {
  const intents: FieldEditOperation[] = [];
  const producer: EmitterProducer = {
    kind: 'emitter',
    waveform: { kind: 'steady' },
    frequency: 5,
    amplitude: [1, 0],
    phaseRate: 0,
    start: 0,
    detail: 16,
  };
  const show = (units: ReturnType<typeof gridUnitsOf>) =>
    render(
      h(ComplexFieldEditor, {
        units,
        selected: { target: 'emitter', producer, frameRotation: 0 },
        onEdit: (i) => intents.push(...[i].flat()),
      }),
      host!,
    );
  mount(null);
  show(gridUnitsRows.radio);
  expect(Number(input('Frequency (GHz)').value)).toBe(6);
  type(input('Frequency (GHz)'), '3');
  expect(intents.at(-1)).toMatchObject({ producer: { frequency: 2.5 } });
  render(null, host!);
  show(gridUnitsRows.sound);
  expect(Number(input('Frequency (Hz)').value)).toBe(6860);
  type(input('Frequency (Hz)'), '343');
  expect(intents.at(-1)).toMatchObject({ producer: { frequency: 0.25 } });
  type(input('Frequency (Hz)'), '100');
  expect(intents.at(-1)).toMatchObject({ producer: { frequency: 100 / 1372 } });
});
