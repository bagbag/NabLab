import { expect, test } from 'vite-plus/test';

import { validateEmitterProducer, type Complex, type EmitterProducer } from '../model/complex-field';
import {
  emitterField,
  emitterSignal,
  emitterSteadyField,
  emitterTable,
  emitterTableNear,
  emitterTimeIntegral,
  emitterTiming,
  emitterWakeBound,
  emitterWakeLive,
  hankel0,
  openSpaceSpeed,
  softenedRadius,
  type EmitterTable,
} from '../model/emitter';
import type { FieldObjectDefinition } from '../model/field-document';
import { createFieldScene } from '../model/field-scenes';
import { validateMainWorkspaceBindings } from '../model/field-workspace';
import { squareLattice } from '../model/lattice';
import { createOrderedFieldProgram, prepareFieldProgram } from '../runtime/field-plan';
import type { SpatialRuntimeState } from '../runtime/spatial-state';
import { hankel0Reference } from './fixtures/bessel-reference';

const c0 = openSpaceSpeed;
const emitter = (
  waveform: EmitterProducer['waveform'],
  patch: Partial<EmitterProducer> = {},
): EmitterProducer => ({
  kind: 'emitter',
  waveform,
  frequency: 1.3,
  amplitude: [0.8, -0.35],
  phaseRate: 0,
  start: 0,
  detail: 16,
  ...patch,
});
const steady = emitter({ kind: 'steady' });
const waveforms: readonly EmitterProducer[] = [
  steady,
  emitter({ kind: 'steady' }, { phaseRate: 1.1 }),
  emitter({ kind: 'pulse' }),
  emitter({ kind: 'pulse' }, { phaseRate: -2.4 }),
  emitter({ kind: 'burst', cycles: 3 }),
  emitter({ kind: 'burst', cycles: 2.7 }, { phaseRate: 0.9 }),
  emitter({ kind: 'chirp', endFrequency: 3.1, duration: 4 }),
  emitter({ kind: 'chirp', endFrequency: 0.6, duration: 6 }, { phaseRate: 0.5 }),
];
const abs = ([re, im]: Complex) => Math.hypot(re, im);
const minus = (a: Complex, b: Complex): Complex => [a[0] - b[0], a[1] - b[1]];
/** The closed form (i/4c0²)·H0(kR)·A·e^(−iωt) from the independent reference Bessel functions. */
function closedForm(e: EmitterProducer, radius: number, t: number): Complex {
  const omega = emitterTiming(e).omega,
    [j, y] = hankel0Reference((omega / c0) * radius),
    [a, b] = e.amplitude,
    // i·H0·A / 4c0²
    h: Complex = [(-y * a - j * b) / (4 * c0 * c0), (j * a - y * b) / (4 * c0 * c0)];
  return [
    h[0] * Math.cos(omega * t) + h[1] * Math.sin(omega * t),
    h[1] * Math.cos(omega * t) - h[0] * Math.sin(omega * t),
  ];
}

test('the emitter model admits the four waveforms and refuses a reversed carrier', () => {
  waveforms.forEach((e) => expect(() => validateEmitterProducer(e)).not.toThrow());
  expect(() =>
    validateEmitterProducer(emitter({ kind: 'steady' }, { phaseRate: 2 * Math.PI * 1.3 })),
  ).toThrow(/phase rate/);
  expect(() => validateEmitterProducer(emitter({ kind: 'burst', cycles: 33 }))).toThrow(/cycles/);
  expect(() => validateEmitterProducer(emitter({ kind: 'chirp', endFrequency: 9, duration: 4 }))).toThrow(
    /periods/,
  );
  // The caps count carrier cycles 2πf − ρ, which a negative phase rate raises above the frequency.
  const longChirp = emitter({ kind: 'chirp', endFrequency: 3, duration: 10 });
  expect(() => validateEmitterProducer(longChirp)).not.toThrow();
  expect(() => validateEmitterProducer({ ...longChirp, phaseRate: -Math.PI })).toThrow(/periods/);
  expect(() =>
    validateEmitterProducer(emitter({ kind: 'pulse' }, { frequency: 0.1, phaseRate: 100 })),
  ).toThrow(/phase rate/);
  expect(() => validateEmitterProducer(emitter({ kind: 'wobble' } as never))).toThrow(/waveform/);
});

test('every waveform has zero mean over time', () => {
  for (const e of waveforms) {
    const timing = emitterTiming(e),
      period = (2 * Math.PI) / timing.omega;
    // Steady: the running integral after the switch-on oscillates around its mean, which must be zero.
    const end = e.waveform.kind === 'steady' ? timing.window + 7 * period : timing.window,
      n = 400_000,
      dt = end / n;
    let re = 0,
      im = 0,
      magnitude = 0,
      meanRe = 0,
      meanIm = 0,
      meanCount = 0;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) * dt,
        s = emitterSignal(e, t, timing);
      re += s[0] * dt;
      im += s[1] * dt;
      magnitude += abs(s) * dt;
      if (e.waveform.kind === 'steady' && t > end - 4 * period) {
        meanRe += re;
        meanIm += im;
        meanCount++;
      }
    }
    const mean = e.waveform.kind === 'steady' ? Math.hypot(meanRe, meanIm) / meanCount : Math.hypot(re, im);
    // Steady scale: the running integral's swing |A|/ω; others: the signal's own ∫|s|.
    const reference = e.waveform.kind === 'steady' ? abs(e.amplitude) / timing.omega : magnitude;
    expect(mean / reference, `${e.waveform.kind} ρ=${e.phaseRate}`).toBeLessThan(1e-5);
  }
});

test('the A&S Hankel fit matches the reference to 2e-7 relative', () => {
  for (let x = 0.05; x < 400; x *= 1.013) {
    expect(abs(minus(hankel0(x), hankel0Reference(x))) / abs(hankel0Reference(x)), `x=${x}`).toBeLessThan(
      2e-7,
    );
  }
});

test('the steady exact view is the closed form outside the softening radius and C1 across it', () => {
  for (const e of waveforms.filter((item) => item.waveform.kind === 'steady')) {
    const timing = emitterTiming(e),
      rs = timing.softening,
      wavelength = (2 * Math.PI * c0) / timing.omega;
    expect(rs / wavelength).toBeCloseTo(0.17, 10);
    const t = 40 + 0.37;
    for (const r of [rs, 1.0001 * rs, 0.5 * wavelength, wavelength, 7.3 * wavelength, 40 * wavelength]) {
      const value = emitterField(e, r, t, 16, timing);
      expect(abs(minus(value, closedForm(e, r, t))) / abs(closedForm(e, r, t)), `r=${r}`).toBeLessThan(3e-7);
    }
    // Inside r_s the radius flattens: value and radial slope are continuous at r_s, and the centre is finite.
    const h = 1e-6 * rs,
      at = (r: number) => emitterSteadyField(e, r, t, timing),
      slope = (a: number, b: number) => minus(at(b), at(a)).map((d) => d / (b - a));
    expect(abs(minus(at(rs - h), at(rs + h))) / abs(at(rs))).toBeLessThan(1e-5);
    const inner = slope(rs - 2 * h, rs - h),
      outer = slope(rs + h, rs + 2 * h);
    expect(
      abs(minus(inner as unknown as Complex, outer as unknown as Complex)) / abs(outer as unknown as Complex),
    ).toBeLessThan(1e-3);
    expect(Number.isFinite(abs(at(0)))).toBe(true);
    expect(softenedRadius(0, rs)).toBe(rs / 2);
  }
});

test('the switch-on time integral meets the steady formula at the hand-over seam', () => {
  for (const e of waveforms.filter((item) => item.waveform.kind === 'steady')) {
    const timing = emitterTiming(e),
      wavelength = (2 * Math.PI * c0) / timing.omega;
    for (const r of [
      0.5 * timing.softening,
      timing.softening,
      0.5 * wavelength,
      2 * wavelength,
      8 * wavelength,
    ]) {
      const radius = softenedRadius(r, timing.softening),
        t = radius / c0 + timing.window + 1e-9,
        integral = emitterTimeIntegral(e, r, t, 4096, timing),
        steadyValue = emitterSteadyField(e, r, t, timing);
      // research-exact-view.md item 3: the 2.5-period ramp leaves 0.12% two periods after it.
      expect(abs(minus(integral, steadyValue)) / abs(steadyValue), `r=${r} ρ=${e.phaseRate}`).toBeLessThan(
        2e-3,
      );
    }
  }
});

test('Detail 16 keeps the time integral within 1e-3 of a converged one', () => {
  for (const e of waveforms.filter((item) => item.waveform.kind !== 'steady')) {
    const timing = emitterTiming(e),
      wavelength = c0 / timing.topFrequency;
    for (const r of [2 * wavelength, 8 * wavelength]) {
      let peak = 0,
        worst16 = 0;
      const radius = softenedRadius(r, timing.softening);
      for (let i = 1; i <= 60; i++) {
        const t = radius / c0 + (i / 50) * (timing.window + 4 / timing.topFrequency),
          // Across this fixture, Detail 512 agrees with 2048 within 4e-7 of the peak.
          reference = emitterTimeIntegral(e, r, t, 512, timing);
        peak = Math.max(peak, abs(reference));
        worst16 = Math.max(worst16, abs(minus(emitterTimeIntegral(e, r, t, 16, timing), reference)));
      }
      const label = `${e.waveform.kind} ρ=${e.phaseRate} r=${(r / wavelength).toFixed(0)}λ`;
      expect(worst16 / peak, label).toBeLessThan(1e-3);
    }
  }
});

/** fp_emitter's table read (runtime/field-wgsl.ts): Catmull-Rom over four nodes, undefined where it evaluates directly. */
function readTable(table: EmitterTable, nodes: readonly Complex[], r: number): Complex | undefined {
  const cell = r / table.h,
    i = Math.floor(cell) - 1 - table.first,
    t = cell - Math.floor(cell);
  if (r <= emitterTableNear * table.h || i < 0 || i + 4 > table.count) {
    return undefined;
  }
  const w = [
    t * (-0.5 + t * (1 - 0.5 * t)),
    1 + t * t * (-2.5 + 1.5 * t),
    t * (0.5 + t * (2 - 1.5 * t)),
    t * t * (-0.5 + 0.5 * t),
  ];
  return w.reduce<Complex>(
    (sum, wk, k) => [sum[0] + wk * nodes[i + k][0], sum[1] + wk * nodes[i + k][1]],
    [0, 0],
  );
}

test('the distance table reproduces the exact view within 2e-3 of its peak and covers every view point it serves', () => {
  const rows: string[] = [];
  const position = { x: 0.2, y: -0.1 },
    extent = { left: -1, top: -1, right: 1.5, bottom: 1 },
    farthest = Math.hypot(
      Math.max(position.x - extent.left, extent.right - position.x),
      Math.max(position.y - extent.top, extent.bottom - position.y),
    );
  for (const base of [...waveforms, emitter({ kind: 'burst', cycles: 10 })]) {
    for (const detail of [16, 32]) {
      const e = { ...base, detail },
        timing = emitterTiming(e);
      for (const sinceStart of [0.4, 0.5 * timing.window, timing.window + 2, timing.window + 9]) {
        const table = emitterTable(e, position, sinceStart, extent, timing);
        // No table while the front is inside the near zone, or once a steady emitter's whole view is past its
        // hand-over.
        const handOver = e.waveform.kind === 'steady' ? openSpaceSpeed * (sinceStart - timing.window) : 0,
          near = (emitterTableNear * openSpaceSpeed) / timing.topFrequency / detail;
        if (!table) {
          expect(
            openSpaceSpeed * sinceStart < near || handOver > farthest,
            `${e.waveform.kind} D${detail} t=${sinceStart}`,
          ).toBe(true);
          continue;
        }
        const nodes = Array.from({ length: table.count }, (_, k) =>
          emitterField(e, (table.first + k) * table.h, sinceStart, detail, timing),
        );
        const front = openSpaceSpeed * sinceStart,
          from = Math.max(handOver, emitterTableNear * table.h * 1.0001),
          to = Math.min(front, farthest);
        // The scale is the field's peak anywhere in view, as a picture shows it.
        let peak = 0,
          worst = 0;
        for (let k = 0; k <= 300; k++) {
          peak = Math.max(peak, abs(emitterField(e, (k / 300) * to, sinceStart, detail, timing)));
        }
        for (let k = 0; k <= 3000; k++) {
          const r = from + (k / 3000) * (to - from),
            exact = emitterField(e, r, sinceStart, detail, timing),
            read = readTable(table, nodes, r);
          // Every distance from the near zone (or hand-over) to the front within the view reads the table.
          expect(read, `${e.waveform.kind} D${detail} t=${sinceStart} r=${r}`).toBeDefined();
          peak = Math.max(peak, abs(exact));
          worst = Math.max(worst, abs(minus(read!, exact)));
        }
        rows.push(
          `${e.waveform.kind} ρ=${e.phaseRate} D${detail} t=${sinceStart.toFixed(2)}: ${(worst / Math.max(peak, 1e-12)).toExponential(1)}`,
        );
        expect(worst / Math.max(peak, 1e-12), rows.at(-1)).toBeLessThan(2e-3);
      }
    }
  }
  console.log(rows.join('\n'));
}, 30_000);

test('at Detail 32 every emitter of the pulse scene keeps a table over a large window', () => {
  const withDetail = (node: FieldObjectDefinition): FieldObjectDefinition =>
    node.kind === 'complex-field' && node.producer.kind === 'emitter'
      ? { ...node, producer: { ...node.producer, detail: 32 } }
      : node.kind === 'group'
        ? { ...node, children: node.children.map(withDetail) }
        : node;
  const scene = createFieldScene('wave-pulses'),
    document = { ...scene.document, root: withDetail(scene.document.root) as typeof scene.document.root },
    index = validateMainWorkspaceBindings(document, scene.workspace),
    program = createOrderedFieldProgram(document, index, [
      { ref: scene.workspace.viewState.views[0].subject, lattice: squareLattice(65) },
    ]);
  const poses: Record<string, SpatialRuntimeState['poses'][string]> = {};
  const visit = (node: FieldObjectDefinition): void => {
    poses[node.id] = { frame: { ...node.frame }, velocity: { ...node.initialVelocity } };
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(document.root);
  // A window 40 world units across, 80 times the scene's, long after every pulse started.
  const prepared = prepareFieldProgram(program, document, { time: 60, update: 1, poses }, [], new Map(), {
    extent: { left: -20, top: -20, right: 20, bottom: 20 },
    firstWord: 7,
  });
  const emitters = prepared.descriptors.filter((descriptor) => descriptor.kind === 'complex-emitter');
  expect(emitters.length).toBe(3);
  let next = 7;
  for (const descriptor of emitters) {
    expect(descriptor.table, descriptor.id).toBeDefined();
    // Tables pack one after another, a few thousand nodes each.
    expect(descriptor.table!.wordOffset).toBe(next);
    expect(descriptor.table!.count).toBeLessThan(50_000);
    next += 2 * descriptor.table!.count;
  }
  console.log(
    `Detail 32, 40-unit window: ${emitters.map((d) => `${d.id} ${d.table!.count}`).join(', ')} nodes`,
  );
});

test('a repeating emitter is the sum of its shifted single pulses, signal and exact view', () => {
  const once = emitter({ kind: 'pulse' }, { amplitude: [0.8, -0.35] }),
    repeating = emitter({ kind: 'pulse', repeat: 4 }),
    timing = emitterTiming(once);
  expect(() => validateEmitterProducer(repeating)).not.toThrow();
  expect(() => validateEmitterProducer(emitter({ kind: 'pulse', repeat: 1 }))).toThrow(/repeat/);
  expect(() => validateEmitterProducer(emitter({ kind: 'steady' }))).not.toThrow();
  for (const t of [0.4, 1.1, 4.3, 8.9, 13.2]) {
    const sum = [0, 1, 2, 3].reduce<Complex>(
      (acc, n) => {
        const [a, b] = emitterSignal(once, t - 4 * n, timing);
        return [acc[0] + a, acc[1] + b];
      },
      [0, 0],
    );
    expect(abs(minus(emitterSignal(repeating, t, timing), sum))).toBeLessThan(1e-12);
  }
  // The exact view sums the pulses whose front has arrived: 3 by t = 9.5 at r = 0.25 (front 1 s).
  for (const [r, t] of [
    [0.25, 9.5],
    [1.1, 12.7],
    [0.6, 30],
  ]) {
    const sum = [0, 1, 2, 3, 4, 5, 6, 7].reduce<Complex>(
      (acc, n) => {
        const [a, b] = emitterField(once, r, t - 4 * n, 16, timing);
        return [acc[0] + a, acc[1] + b];
      },
      [0, 0],
    );
    expect(abs(minus(emitterField(repeating, r, t, 16, timing), sum))).toBeLessThan(1e-9);
  }
});

test('a repeating emitter preserves its pulse phase at a large elapsed time', () => {
  const repeat = 0.00018,
    once = emitter({ kind: 'pulse' }, { frequency: 20_000, amplitude: [1, 0] }),
    repeating = { ...once, waveform: { kind: 'pulse', repeat } } as const,
    elapsed = 1e12 - 2 ** -13;
  validateEmitterProducer(repeating);
  // Exact dyadic remainder of the stored binary64 elapsed time and repeat.
  const phase = 0.0000949495879693976,
    expected = emitterSignal(once, phase);
  expect(abs(expected)).toBeGreaterThan(0.1);
  expect(emitterSignal(repeating, elapsed)).toEqual(expected);
  expect(emitterSignal(repeating, phase)).toEqual(expected);
  expect(emitterSignal(repeating, 2 * repeat)).toEqual([0, 0]);
  expect(emitterSignal(repeating, -phase)).toEqual([0, 0]);
  expect(emitterSignal(once, elapsed)).toEqual([0, 0]);
});

const sceneF = c0 / 0.08;
const wakeScene: readonly EmitterProducer[] = [
  emitter({ kind: 'pulse' }, { frequency: sceneF, amplitude: [0.6, 0] }),
  emitter({ kind: 'burst', cycles: 4 }, { frequency: sceneF, amplitude: [0.4, 0] }),
  emitter(
    { kind: 'chirp', endFrequency: 1.5 * sceneF, duration: 3 },
    { frequency: sceneF / 2, amplitude: [0.4, 0] },
  ),
];

test('the wake bound holds at or above the exact wake at 10 to 60 s, and the wake is cut once it falls below the f32 error', () => {
  for (const e of wakeScene) {
    const timing = emitterTiming(e);
    for (const t of [10, 20, 30, 60]) {
      for (let r = 0.1; r <= 0.6; r += 0.0173) {
        // The cut field is the exact one only where the bound says live; compare the bound with the uncut wake.
        const live = emitterWakeLive(timing, r / c0, t),
          wake = abs(
            emitterTimeIntegral({ ...e, waveform: { ...e.waveform } }, r, t, 16, {
              ...timing,
              wake: undefined,
            }),
          );
        expect(wake, `${e.waveform.kind} t=${t} r=${r}`).toBeLessThanOrEqual(
          emitterWakeBound(e, r, t) * 1.0001,
        );
        if (!live) {
          expect(abs(emitterTimeIntegral(e, r, t, 16, timing))).toBe(0);
        }
      }
    }
    // Live while the pulse passes, dead long after it.
    expect(emitterWakeLive(timing, 0.3 / c0, 0.3 / c0 + timing.window / 2)).toBe(true);
    expect(emitterWakeLive(timing, 0.3 / c0, 600)).toBe(false);
    expect(emitterWakeLive({ ...timing, wake: undefined }, 0.3 / c0, 600)).toBe(true);
  }
});

test('a pulse past its wake drops the distance table, a repeating one keeps its table for the newest pulse', () => {
  const extent = { left: -1, top: -1, right: 1, bottom: 1 },
    once = wakeScene[0],
    repeating = { ...once, waveform: { kind: 'pulse', repeat: 10 } } as EmitterProducer;
  expect(emitterTable(once, { x: 0, y: 0 }, 5, extent)).toBeDefined();
  expect(emitterTable(once, { x: 0, y: 0 }, 600, extent)).toBeUndefined();
  expect(emitterTable(repeating, { x: 0, y: 0 }, 603, extent)).toBeDefined();
});
