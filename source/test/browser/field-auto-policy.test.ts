import { expect, test } from 'vite-plus/test';

import {
  updateAutoThresholdObservation,
  type AutoThresholdState,
  type AutoThresholdRule,
} from '../../auto-threshold';
import autoPolicyWgsl from '../../fields/field-auto-policy.wgsl?raw';
import { analyzeThresholdHistogram } from '../../ranges';
import { createWebGpuContext } from '../../runtime/webgpu-context';
import { autoFields, autoRows } from '../fixtures/field-auto-policy';

async function probe(
  body: string,
  parameters: Float32Array<ArrayBuffer>,
  histograms: Uint32Array<ArrayBuffer>,
  rows: number,
) {
  const context = await createWebGpuContext();
  const owned: GPUBuffer[] = [];
  try {
    return await context.run((scope) =>
      scope(async () => {
        const gpu = context.device.gpu;
        const buffer = (size: number, usage: number) => {
          const value = gpu.createBuffer({ size, usage });
          owned.push(value);
          return value;
        };
        const input = buffer(parameters.byteLength, 0x80 | 0x08);
        const counts = buffer(histograms.byteLength, 0x80 | 0x08);
        const output = buffer(rows * 48, 0x80 | 0x04);
        const staging = buffer(rows * 48, 0x01 | 0x08);
        gpu.queue.writeBuffer(input, 0, parameters);
        gpu.queue.writeBuffer(counts, 0, histograms);
        const module = gpu.createShaderModule({
          code: `${autoPolicyWgsl}
@group(0) @binding(0) var<storage,read> parameters:array<vec4<f32>>;
@group(0) @binding(1) var<storage,read> counts:array<u32>;
@group(0) @binding(2) var<storage,read_write> results:array<vec4<f32>>;
${body}`,
        });
        expect(
          (await module.getCompilationInfo()).messages
            .filter((m) => m.type === 'error')
            .map((m) => m.message),
        ).toEqual([]);
        const pipeline = await gpu.createComputePipelineAsync({
          layout: 'auto',
          compute: { module, entryPoint: 'probe' },
        });
        const group = gpu.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [input, counts, output].map((value, binding) => ({
            binding,
            resource: { buffer: value },
          })),
        });
        const encoder = gpu.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(1);
        pass.end();
        encoder.copyBufferToBuffer(output, 0, staging, 0, staging.size);
        gpu.queue.submit([encoder.finish()]);
        await staging.mapAsync(1);
        const result = new Float32Array(staging.getMappedRange().slice(0));
        staging.unmap();
        return result;
      }),
    );
  } finally {
    for (const buffer of owned) {
      buffer.destroy();
    }
    context.dispose();
  }
}

function check(actual: Float32Array, row: number, expected: readonly number[], name: string) {
  expected.forEach((value, column) => {
    const tolerance = column === 3 ? Math.abs(value) * 0.00001 : 0.000003 * Math.max(1, Math.abs(value));
    expect(Math.abs(actual[row * 12 + column] - value), `${name}: column ${column}`).toBeLessThanOrEqual(
      tolerance,
    );
  });
}

function stateValues(state: AutoThresholdState | null): number[] {
  return state
    ? [
        state.level,
        state.step,
        state.bounds.min,
        state.bounds.max,
        state.target,
        state.targetBounds.min,
        state.targetBounds.max,
      ]
    : [0, 0, 0, 0, 0, 0, 0];
}

test('production Auto core retains the 108-case histogram/rule/padding and 60-frame CPU oracle', async () => {
  const parameters = new Float32Array(autoRows.length * 12);
  const histograms = new Uint32Array(autoRows.length * 64);
  for (const [i, row] of autoRows.entries()) {
    const p = row.previous;
    parameters.set(
      [
        row.field.min,
        row.field.max,
        ['otsu', 'relative', 'zero'].indexOf(row.rule),
        row.fraction,
        row.alpha,
        p ? 1 : 0,
        p?.level ?? 0,
        p?.bounds.min ?? 0,
        p?.bounds.max ?? 0,
        p?.targetBounds.min ?? 0,
        p?.targetBounds.max ?? 0,
        row.chain ? 1 : 0,
      ],
      i * 12,
    );
    histograms.set(row.field.bins, i * 64);
  }
  const actual = await probe(
    `
@compute @workgroup_size(1) fn probe() {
 var retained=AutoMathState(0,0,0,0,0,0,0);
 for(var row=0u;row<${autoRows.length}u;row++) {
  let a=parameters[row*3u];let b=parameters[row*3u+1u];let c=parameters[row*3u+2u];
  var bins:array<u32,64>;
  for(var j=0u;j<64u;j++) { bins[j]=counts[row*64u+j]; }
  let observed=auto_analyze(bins,a.x,a.y);
  var previous=AutoMathState(b.z,b.w,c.x,0,0,c.y,c.z);
  if(c.w!=0.0) { previous=retained; }
  retained=auto_update(previous,b.y!=0.0,observed,u32(a.z),a.w,b.x);
  results[row*3u]=vec4<f32>(observed.level,f32(observed.flat),retained.level,retained.step);
  results[row*3u+1u]=vec4<f32>(retained.minimum,retained.maximum,retained.targetLevel,retained.targetMinimum);
  results[row*3u+2u]=vec4<f32>(retained.targetMaximum,0,0,0);
 }
}`,
    parameters,
    histograms,
    autoRows.length,
  );
  for (const [i, row] of autoRows.entries()) {
    const observation = analyzeThresholdHistogram(row.field.min, row.field.max, row.field.bins);
    check(actual, i, [observation.level, Number(observation.flat), ...stateValues(row.expected)], row.name);
  }
});

test('GPU wall deltas retain skipped intervals and apply current config without resetting EMA', async () => {
  type Row = {
    name: string;
    field: (typeof autoFields)[number];
    delta: number;
    averaging: number;
    usable: boolean;
    rule: AutoThresholdRule;
    fraction: number;
    reset: boolean;
    expected: AutoThresholdState | null;
    elapsed: number;
  };
  const rows: Row[] = [];
  let state: AutoThresholdState | null = null;
  let now = 0;
  function add(
    name: string,
    field: (typeof autoFields)[number],
    delta: number,
    averaging = 1,
    usable = true,
    rule: AutoThresholdRule = 'otsu',
    fraction = 0.5,
    reset = false,
  ) {
    if (reset) {
      state = null;
      now = 0;
    }
    now += delta;
    if (usable) {
      state = updateAutoThresholdObservation(
        state,
        analyzeThresholdHistogram(field.min, field.max, field.bins),
        now,
        rule,
        fraction,
        { averagingSeconds: averaging },
      );
    }
    rows.push({
      name,
      field,
      delta,
      averaging,
      usable,
      rule,
      fraction,
      reset,
      expected: state,
      elapsed: now - (state?.updatedAt ?? 0),
    });
  }
  add('initial', autoFields[3], 0, 1, true, 'otsu', 0.5, true);
  add('skip100', autoFields[5], 100, 1, false);
  add('skip200', autoFields[5], 100, 1, false);
  add('resume300', autoFields[5], 100);
  add('rule-fraction-change', autoFields[5], 100, 1, true, 'relative', 0.2);
  add('averaging-change', autoFields[5], 100, 3, true, 'relative', 0.8);
  add('zero-rule-same-time', autoFields[1], 0, 3, true, 'zero');
  add('config-zero-same-time', autoFields[5], 0, 0);
  add('relative-same-time', autoFields[5], 0, 1, true, 'relative', 0.65);
  add('before-config-skips', autoFields[3], 0, 1, true, 'otsu', 0.5, true);
  add('skip-old-config', autoFields[5], 100, 1, false);
  add('skip-changed-config', autoFields[5], 100, 3, false, 'relative', 0.8);
  add('resume-current-config-entire-interval', autoFields[5], 100, 0.5, true, 'relative', 0.8);
  add('skip-config-zero', autoFields[5], 100, 0, false);
  add('resume-nonzero-config', autoFields[5], 100, 2);
  add('uninitialized-skip', autoFields[0], 100, 1, false, 'otsu', 0.5, true);
  add('uninitialized-config-skip', autoFields[0], 100, 0, false);
  add('first-usable-immediate', autoFields[5], 100, 3);
  add('flat-after-changing-target', autoFields[0], 100);
  add('chain-initial', autoFields[3], 0, 1, true, 'otsu', 0.5, true);
  for (let i = 0; i < 60; i++) {
    add(`chain-${i}`, autoFields[5], 1000 / 60);
  }
  const parameters = new Float32Array(rows.length * 12);
  const histograms = new Uint32Array(rows.length * 64);
  for (const [i, row] of rows.entries()) {
    parameters.set(
      [
        row.field.min,
        row.field.max,
        ['otsu', 'relative', 'zero'].indexOf(row.rule),
        row.fraction,
        row.delta,
        row.averaging,
        row.usable ? 1 : 0,
        row.reset ? 1 : 0,
        0,
        0,
        0,
        0,
      ],
      i * 12,
    );
    if (row.usable) {
      histograms.set(row.field.bins, i * 64);
    }
  }
  const actual = await probe(
    `
@compute @workgroup_size(1) fn probe() {
 var retained=AutoDeltaState(AutoMathState(0,0,0,0,0,0,0),0.0,0u);
 for(var row=0u;row<${rows.length}u;row++) {
  let a=parameters[row*3u];let b=parameters[row*3u+1u];
  if(b.w!=0.0) { retained=AutoDeltaState(AutoMathState(0,0,0,0,0,0,0),0.0,0u); }
  var observed=AutoObservation(0,0,0,0u);
  if(b.z!=0.0) {
   var bins:array<u32,64>;
   for(var j=0u;j<64u;j++) { bins[j]=counts[row*64u+j]; }
   observed=auto_analyze(bins,a.x,a.y);
  }
  retained=auto_advance(retained,observed,b.z!=0.0,b.x,u32(a.z),a.w,b.y);
  let m=retained.math;
  results[row*3u]=vec4<f32>(observed.level,f32(observed.flat),m.level,m.step);
  results[row*3u+1u]=vec4<f32>(m.minimum,m.maximum,m.targetLevel,m.targetMinimum);
  results[row*3u+2u]=vec4<f32>(m.targetMaximum,retained.elapsedMs,f32(retained.initialized),0);
 }
}`,
    parameters,
    histograms,
    rows.length,
  );
  for (const [i, row] of rows.entries()) {
    const observation = row.usable
      ? analyzeThresholdHistogram(row.field.min, row.field.max, row.field.bins)
      : { level: 0, flat: false };
    check(
      actual,
      i,
      [
        observation.level,
        Number(observation.flat),
        ...stateValues(row.expected),
        row.elapsed,
        row.expected ? 1 : 0,
      ],
      row.name,
    );
  }
  const resumed = rows.findIndex((row) => row.name === 'resume300');
  const lastDeltaOnly = updateAutoThresholdObservation(
    rows[0].expected,
    analyzeThresholdHistogram(autoFields[5].min, autoFields[5].max, autoFields[5].bins),
    100,
  );
  expect(Math.abs(actual[resumed * 12 + 2] - lastDeltaOnly.level)).toBeGreaterThan(0.01);
});
