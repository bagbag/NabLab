import { afterEach, expect, test } from 'vite-plus/test';

import emitterWgsl from '../../fields/emitter.wgsl?raw';
import orbitalWgsl from '../../fields/orbital.wgsl?raw';
import type { Complex, EmitterProducer } from '../../model/complex-field';
import {
  emitterField,
  emitterRepeat,
  emitterSignal,
  emitterTiming,
  emitterWakeLive,
  openSpaceSpeed,
} from '../../model/emitter';
import { wrapWaveTime } from '../../runtime/complex-plan';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined;
afterEach(() => {
  context?.dispose();
  context = undefined;
});

type Case = Readonly<{
  emitter: EmitterProducer;
  r: number;
  t: number;
  detail: number;
  operation?: 'signal' | 'wake';
}>;
const stride = 16;

/** Runs an emitter field, signal, or wake predicate for each row in one GPU dispatch and readback. */
async function gpuValues(cases: readonly Case[]): Promise<Complex[]> {
  context = await createWebGpuContext();
  const gpu = context.device.gpu,
    data = new Float32Array(cases.length * stride);
  cases.forEach(({ emitter, r, t, detail, operation }, i) => {
    const timing = emitterTiming(emitter),
      waveform = ['steady', 'pulse', 'burst', 'chirp'].indexOf(emitter.waveform.kind);
    data.set(
      [
        waveform + (operation === 'signal' ? 4 : operation === 'wake' ? 8 : 0),
        ...emitter.amplitude,
        timing.omega,
        timing.omegaEnd,
        emitter.phaseRate,
        timing.window,
        timing.softening,
        r,
        t,
        wrapWaveTime(t, timing.omega),
        detail,
        emitterRepeat(emitter),
        ...(timing.wake?.moments ?? [0, 0, 0]),
      ],
      i * stride,
    );
  });
  const input = gpu.createBuffer({ size: data.byteLength, usage: 128 | 8, mappedAtCreation: true });
  new Float32Array(input.getMappedRange()).set(data);
  input.unmap();
  const out = gpu.createBuffer({ size: cases.length * 8, usage: 128 | 4 }),
    staging = gpu.createBuffer({ size: cases.length * 8, usage: 1 | 8 });
  const pipeline = await gpu.createComputePipelineAsync({
    layout: 'auto',
    compute: {
      module: gpu.createShaderModule({
        code: `${orbitalWgsl}\n${emitterWgsl}
@group(0) @binding(0) var<storage,read> cases:array<f32>;
@group(0) @binding(1) var<storage,read_write> values:array<vec2<f32>>;
@compute @workgroup_size(1) fn main(@builtin(global_invocation_id) id:vec3<u32>) {
  let b=id.x*${stride}u; let mode=u32(cases[b]);
  let e=Emitter(mode%4u,vec2<f32>(cases[b+1u],cases[b+2u]),cases[b+3u],cases[b+4u],cases[b+5u],cases[b+6u],cases[b+7u],cases[b+12u],vec3<f32>(cases[b+13u],cases[b+14u],cases[b+15u]));
  if(mode>=8u) { values[id.x]=vec2<f32>(select(0.0,1.0,emitter_wake_live(e,cases[b+8u]/EM_C0,cases[b+9u])),0.0); return; }
  if(mode>=4u) { values[id.x]=emitter_signal(e,emitter_pulse_time(e,cases[b+9u])); return; }
  values[id.x]=emitter_field(e,cases[b+8u],cases[b+9u],cases[b+10u],cases[b+11u]);
}`,
      }),
      entryPoint: 'main',
    },
  });
  const group = gpu.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: input } },
      { binding: 1, resource: { buffer: out } },
    ],
  });
  const encoder = gpu.createCommandEncoder(),
    pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, group);
  pass.dispatchWorkgroups(cases.length);
  pass.end();
  encoder.copyBufferToBuffer(out, 0, staging, 0, cases.length * 8);
  gpu.queue.submit([encoder.finish()]);
  await staging.mapAsync(1);
  const values = new Float32Array(staging.getMappedRange().slice(0));
  [input, out, staging].forEach((buffer) => buffer.destroy());
  return cases.map((_, i) => [values[2 * i], values[2 * i + 1]] as const);
}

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
const emitters = [
  emitter({ kind: 'steady' }, { phaseRate: 1.1 }),
  emitter({ kind: 'pulse' }, { phaseRate: -2.4 }),
  emitter({ kind: 'burst', cycles: 3 }),
  emitter({ kind: 'chirp', endFrequency: 3.1, duration: 4 }, { phaseRate: 0.5 }),
];
const repeating = [
  emitter({ kind: 'pulse', repeat: 4 }, { phaseRate: -2.4 }),
  emitter({ kind: 'burst', cycles: 3, repeat: 5 }),
  emitter({ kind: 'chirp', endFrequency: 3.1, duration: 4, repeat: 6 }),
];
const distance = (a: Complex, b: Complex) => Math.hypot(a[0] - b[0], a[1] - b[1]);

test('emitter.wgsl matches its CPU twin for every waveform, inside and outside the softening radius', async () => {
  const cases: Case[] = [];
  for (const e of emitters) {
    const timing = emitterTiming(e),
      wavelength = openSpaceSpeed / timing.topFrequency;
    for (const r of [0, 0.5 * timing.softening, timing.softening, 0.7 * wavelength, 3.2 * wavelength]) {
      // Before arrival, inside the signal window, after it, and (steady) past the hand-over.
      for (const lag of [-0.1, 0.4, 0.9, 1.6]) {
        cases.push({ emitter: e, r, t: r / openSpaceSpeed + lag * timing.window + 0.02, detail: 16 });
      }
    }
    for (let t = 0.05; t < timing.window * 1.2; t += timing.window / 7) {
      cases.push({ emitter: e, r: 0, t, detail: 16, operation: 'signal' });
    }
  }
  const wakeEmitter = emitters[1],
    wakeRadius = 0.3,
    wakeCases: Case[] = [
      // The pulse has ended at both times. The first tail still matters; the second has expired.
      { emitter: wakeEmitter, r: wakeRadius, t: 15, detail: 16, operation: 'wake' },
      { emitter: wakeEmitter, r: wakeRadius, t: 60, detail: 16, operation: 'wake' },
    ];
  cases.push(...wakeCases);
  // One Float32 time step past arrival at this distance. The old midpoint calculation lost the entire signal.
  const arrival = 3600.5,
    farFront = {
      emitter: wakeEmitter,
      r: arrival * openSpaceSpeed,
      t: arrival + 2 ** -12,
      detail: 32,
    };
  const gpu = await gpuValues([...cases, farFront]);
  let scale = 0;
  const cpu = cases.map(({ emitter: e, r, t, detail, operation }) => {
    if (operation === 'wake') {
      return [Number(emitterWakeLive(emitterTiming(e), r / openSpaceSpeed, t)), 0] as const;
    }
    const value = operation === 'signal' ? emitterSignal(e, t) : emitterField(e, r, t, detail);
    scale = Math.max(scale, Math.hypot(...value));
    return value;
  });
  expect(
    wakeCases.map(({ emitter: e, r, t }) => emitterWakeLive(emitterTiming(e), r / openSpaceSpeed, t)),
  ).toEqual([true, false]);
  cases.forEach((item, i) => {
    if (item.operation === 'wake') {
      expect(gpu[i][0], `WGSL wake live at t=${item.t}`).toBe(cpu[i][0]);
    } else {
      expect(
        distance(gpu[i], cpu[i]) / scale,
        `${item.emitter.waveform.kind} r=${item.r} t=${item.t}`,
      ).toBeLessThan(2e-4);
    }
  });
  const distant = emitterField(farFront.emitter, farFront.r, farFront.t, farFront.detail);
  expect(Math.hypot(...distant)).toBeGreaterThan(0);
  expect(distance(gpu[cases.length], distant) / Math.hypot(...distant)).toBeLessThan(0.03);
});

test('a steady emitter keeps its phase at large scene times', async () => {
  const e = emitters[0],
    timing = emitterTiming(e),
    wavelength = (2 * Math.PI * openSpaceSpeed) / timing.omega,
    cases = [1e3, 1e5, 3.7e6].flatMap((t) =>
      [0.3, 2.1].map((r) => ({ emitter: e, r: r * wavelength, t: t + 0.123, detail: 16 })),
    );
  const gpu = await gpuValues(cases);
  // The GPU's carrier is the f32-rounded one; its period, not range reduction, sets the phase after 10⁶ s.
  const asGpu = { ...timing, omega: Math.fround(timing.omega) };
  cases.forEach(({ r, t }, i) => {
    const cpu = emitterField(e, r, t, 16, asGpu);
    expect(distance(gpu[i], cpu) / Math.hypot(...cpu), `t=${t}`).toBeLessThan(1e-4);
  });
});

test('a repeating emitter matches its CPU twin in signal and exact view across its pulses', async () => {
  const cases: Case[] = [];
  for (const e of repeating) {
    const timing = emitterTiming(e),
      wavelength = openSpaceSpeed / timing.topFrequency;
    for (const r of [0, 0.7 * wavelength, 3.2 * wavelength]) {
      for (const t of [0.4, 1.7, 5.3, 9.1, 17.6, 31.2]) {
        cases.push({ emitter: e, r, t: r / openSpaceSpeed + t, detail: 16 });
        cases.push({ emitter: e, r: 0, t, detail: 16, operation: 'signal' });
      }
    }
  }
  const gpu = await gpuValues(cases);
  let scale = 0;
  const cpu = cases.map(({ emitter: e, r, t, detail, operation }) => {
    const value = operation === 'signal' ? emitterSignal(e, t) : emitterField(e, r, t, detail);
    scale = Math.max(scale, Math.hypot(...value));
    return value;
  });
  cases.forEach((item, i) =>
    expect(
      distance(gpu[i], cpu[i]) / scale,
      `${item.emitter.waveform.kind} r=${item.r} t=${item.t}`,
    ).toBeLessThan(2e-4),
  );
});
