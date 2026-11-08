import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { ComplexFieldEditor, FlowFieldEditor } from '../../app/field-family-editors';
import type { VectorVelocityDefinition } from '../../fields/vector-field';
import {
  defaultOrbitalModelTimeRate,
  identityOrbitalOrientation,
  xyOrbitalSlice,
  type EmitterProducer,
} from '../../model/complex-field';
import type { FieldEditOperation } from '../../model/field-edits';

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
function type(element: HTMLInputElement, value: string) {
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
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
      onEdit: (intent) => intents.push(intent),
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
      onEdit: (intent) => intents.push(intent),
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
      onEdit: (intent) => intents.push(intent),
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
      selected: {
        target: 'wave',
        producer: {
          kind: 'complex-wave',
          geometry: 'plane',
          coefficient: [1, 0],
          wavenumber: 2,
          angularFrequency: 0.5,
        },
      },
      onEdit: (intent) => intents.push(intent),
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
      selected: {
        target: 'orbital',
        producer: {
          kind: 'orbital',
          terms: [{ n: 2, l: 1, m: 0, coefficient: [2, 0] }],
          slice: xyOrbitalSlice,
          orientation: identityOrbitalOrientation,
          modelTimeRate: defaultOrbitalModelTimeRate,
        },
      },
      onEdit: (intent) => intents.push(intent),
    }),
    host!,
  );
  type(input('Term 1 n'), '1');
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
    slice: xyOrbitalSlice,
    orientation: identityOrbitalOrientation,
    modelTimeRate: defaultOrbitalModelTimeRate,
  };
  const show = (terms: typeof producer.terms) =>
    h(ComplexFieldEditor, {
      selected: { target: 'orbital', producer: { ...producer, terms } },
      onEdit: () => {},
    });
  mount(show(producer.terms));
  input('Term 1 n').focus();
  type(input('Term 1 n'), '');
  await expect.poll(() => input('Term 1 n').value).toBe('');
  render(show(producer.terms.map((term, index) => (index === 0 ? { ...term, n: 3 } : term))), host!);
  await expect.poll(() => input('Term 1 n').value).toBe('');
  render(show(producer.terms.slice(1)), host!);
  await expect.poll(() => input('Term 1 n').value).toBe('2');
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
        selected: { target: 'emitter', producer: next },
        onEdit: (i) => intents.push(i),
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
  type(input('Phase rate'), String(2 * Math.PI));
  await expect.poll(() => input('Phase rate').getAttribute('aria-invalid')).toBe('true');
  expect(intents).toHaveLength(1);
  type(input('Start'), '2.5');
  expect(intents.at(-1)).toMatchObject({ producer: { start: 2.5 } });
  expect(host!.querySelector('[aria-label="Emitter detail note"]')).toBeNull();
  show({ ...producer, detail: 4 });
  expect(host!.querySelector('[aria-label="Emitter detail note"]')?.textContent).toContain('Approximate');
});
