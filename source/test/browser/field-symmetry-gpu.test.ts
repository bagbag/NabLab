import { expect, test } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import type { CombineMethod } from '../../field';
import { squareLattice } from '../../model/lattice';
import { mirrorImages, type FieldSymmetry } from '../../model/symmetry';
import type {
  FieldNumericDescriptor,
  FieldProgramInstruction,
  FieldSelectionShape,
  PreparedFieldProgram,
} from '../../runtime/field-plan';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createWebGpuContext } from '../../runtime/webgpu-context';

// Lattice nodes at multiples of 1/8: the 90 degree images (four lines) map nodes onto nodes exactly.
const N = 9;
const scalar = { nativeKind: 'scalar', units: 'dimensionless' } as const;
const distance = { nativeKind: 'scalar', units: 'world' } as const;
const velocity = { nativeKind: 'vector', units: 'world/scene-second' } as const;
const complex = { nativeKind: 'complex', units: 'dimensionless' } as const;
const at = (x: number, y: number, size = 0.4) => ({ ...identityCompositionFrame, x, y, size });

type Sample = { x: number; y: number; valid: boolean };

function program(
  instructions: FieldProgramInstruction[],
  descriptors: FieldNumericDescriptor[],
  root: number,
  symmetry?: FieldSymmetry,
  inputs: PreparedFieldProgram['residentInputs'] = [],
): PreparedFieldProgram {
  const entry = instructions[root],
    sampleCount = N * N;
  const nativeSelection: FieldSelectionShape =
    entry.output.nativeKind === 'complex'
      ? { kind: 'complex', output: 'amplitude' }
      : entry.output.nativeKind === 'vector'
        ? { kind: 'vector', output: 'velocity', meaning: 'velocity' }
        : { kind: 'scalar', output: 'value' };
  const closure = instructions.map((_, i) => i);
  const lattice = squareLattice(N);
  return {
    program: {
      branch: 'living',
      instructions,
      roots: [
        {
          instruction: root,
          object: entry.id,
          nativeSelection,
          nativeOutput: entry.output,
          lattice,
          sampleOffset: 0,
          sampleCount,
          closure,
        },
      ],
      requests: [
        { nativeRoot: 0, object: entry.id, selection: nativeSelection, outputUnits: entry.output.units },
      ],
      jobs: [{ nativeRoot: 0, lattice, invocationOffset: 0, invocationCount: sampleCount, closure }],
      bound: [],
      closure,
    },
    descriptors,
    residentInputs: inputs,
    images: symmetry ? mirrorImages(symmetry) : [],
  };
}

const blob = (
  id: string,
  x: number,
  y: number,
  gain = 1,
): [FieldProgramInstruction, FieldNumericDescriptor] => [
  { id, kind: 'native-scalar', formula: 'blob', output: scalar },
  { instruction: -1, id, kind: 'native-scalar', frame: at(x, y), gain, offset: 0, softness: 0.2, time: 0 },
];
const reducer = (
  method: CombineMethod,
  operands: number,
  output: typeof scalar | typeof distance = scalar,
): [FieldProgramInstruction, FieldNumericDescriptor] => [
  {
    id: 'group',
    kind: 'scalar-reducer',
    method,
    output,
    ...(output === distance ? { profile: 'cubic' as const } : {}),
    operands: Array.from({ length: operands }, (_, instruction) => ({
      instruction,
      selection: { kind: 'scalar', output: 'value' } as const,
      selectedOutput: output,
    })),
  },
  {
    instruction: -1,
    id: 'group',
    kind: 'scalar-reducer',
    frame: identityCompositionFrame,
    gain: 1,
    offset: 0,
    ...(output === distance ? { blendWidth: 0 } : {}),
  },
];
const assemble = (parts: [FieldProgramInstruction, FieldNumericDescriptor][]) => ({
  instructions: parts.map(([instruction]) => instruction),
  descriptors: parts.map(
    ([, descriptor], instruction) => ({ ...descriptor, instruction }) as FieldNumericDescriptor,
  ),
});

async function run(prepared: PreparedFieldProgram, input?: Float32Array) {
  const context = await createWebGpuContext();
  try {
    return await context.run(async () => {
      const gpu = context.device.gpu,
        owned: GPUBuffer[] = [];
      const buffer = (size: number, usage: number) => {
        const result = gpu.createBuffer({ size, usage });
        owned.push(result);
        return result;
      };
      const numeric = prepareFieldWgsl(prepared),
        display = prepareFieldDisplayWgsl(prepared, 0);
      const params = buffer(numeric.params.byteLength, 0x80 | 0x08),
        inputs = buffer(numeric.inputBufferByteLength, 0x80 | 0x08),
        output = buffer(N * N * 16, 0x80 | 0x04),
        status = buffer(4, 0x80 | 0x04),
        shown = buffer(N * N * 32, 0x80 | 0x04);
      gpu.queue.writeBuffer(params, 0, numeric.params);
      if (input) {
        gpu.queue.writeBuffer(inputs, 0, input);
      }
      const computeLayout = gpu.createBindGroupLayout({
        entries: [0, 1, 2, 3].map((binding) => ({
          binding,
          visibility: 4,
          buffer: { type: binding < 2 ? 'read-only-storage' : 'storage' },
        })),
      });
      const compute = await gpu.createComputePipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [computeLayout] }),
        compute: { module: gpu.createShaderModule({ code: numeric.code }), entryPoint: 'main' },
      });
      const code =
        display.code +
        `
@group(0) @binding(0) var<storage,read> fieldParams:FpWords;
@group(0) @binding(1) var<storage,read> fieldInputs:FpWords;
@group(0) @binding(2) var<storage,read_write> probeOutput:array<vec4<f32>>;
@compute @workgroup_size(1) fn probe(@builtin(global_invocation_id) id:vec3<u32>) {
 let world=vec2<f32>(f32(id.x%${N}u),f32(id.x/${N}u))/${N - 1}.0;
 let r=fp_display(world);probeOutput[2u*id.x]=vec4<f32>(r.value.components,f32(r.value.valid),0.0);
 probeOutput[2u*id.x+1u]=vec4<f32>(fp_swirl(world),1.0,0.0);
}`;
      const module = gpu.createShaderModule({ code });
      expect(
        (await module.getCompilationInfo()).messages
          .filter((message) => message.type === 'error')
          .map((message) => message.message),
      ).toEqual([]);
      const displayLayout = gpu.createBindGroupLayout({
        entries: [0, 1, 2].map((binding) => ({
          binding,
          visibility: 4,
          buffer: { type: binding < 2 ? 'read-only-storage' : 'storage' },
        })),
      });
      const probe = await gpu.createComputePipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [displayLayout] }),
        compute: { module, entryPoint: 'probe' },
      });
      const bind = (layout: GPUBindGroupLayout, buffers: GPUBuffer[]) =>
        gpu.createBindGroup({
          layout,
          entries: buffers.map((resource, binding) => ({ binding, resource: { buffer: resource } })),
        });
      const encoder = gpu.createCommandEncoder();
      const first = encoder.beginComputePass();
      first.setPipeline(compute);
      first.setBindGroup(0, bind(computeLayout, [params, inputs, output, status]));
      first.dispatchWorkgroups(...numeric.dispatchWorkgroups);
      first.end();
      const second = encoder.beginComputePass();
      second.setPipeline(probe);
      second.setBindGroup(0, bind(displayLayout, [params, inputs, shown]));
      second.dispatchWorkgroups(N * N);
      second.end();
      const readback = buffer(N * N * 48, 0x08 | 0x01);
      encoder.copyBufferToBuffer(output, 0, readback, 0, N * N * 16);
      encoder.copyBufferToBuffer(shown, 0, readback, N * N * 16, N * N * 32);
      gpu.queue.submit([encoder.finish()]);
      await readback.mapAsync(1);
      const bytes = readback.getMappedRange().slice(0);
      readback.unmap();
      const view = new DataView(bytes);
      const computed: Sample[] = [],
        displayed: Sample[] = [],
        swirl: Sample[] = [];
      for (let i = 0; i < N * N; i++) {
        computed.push({
          x: view.getFloat32(i * 16, true),
          y: view.getFloat32(i * 16 + 4, true),
          valid: (view.getUint32(i * 16 + 8, true) & 1) === 1,
        });
        const o = N * N * 16 + i * 32;
        displayed.push({
          x: view.getFloat32(o, true),
          y: view.getFloat32(o + 4, true),
          valid: view.getFloat32(o + 8, true) === 1,
        });
        swirl.push({ x: view.getFloat32(o + 16, true), y: view.getFloat32(o + 20, true), valid: true });
      }
      for (const item of owned) {
        item.destroy();
      }
      return { computed, displayed, swirl };
    });
  } finally {
    context.dispose();
  }
}

/** The node where `image` takes node (i, j): the pulled-back point c + Mᵀ(p - c), exact for 90 degree images. */
function pulled(i: number, j: number, matrix: readonly number[]) {
  const h = 1 / (N - 1),
    dx = i * h - 0.5,
    dy = j * h - 0.5;
  const x = 0.5 + matrix[0] * dx + matrix[2] * dy,
    y = 0.5 + matrix[1] * dx + matrix[3] * dy;
  return [Math.round(x / h), Math.round(y / h)] as const;
}
const inside = (i: number) => i >= 0 && i < N;

/** Reference: every image of the plain run summed (or reduced) at its pulled-back node, valid twins only. */
function expected(
  plain: Sample[],
  symmetry: FieldSymmetry,
  combine: (values: number[]) => number,
  turn = false,
) {
  const images = mirrorImages(symmetry);
  return Array.from({ length: N * N }, (_, index) => {
    const i = index % N,
      j = Math.floor(index / N);
    const parts: { x: number; y: number }[] = [];
    for (const image of images) {
      const [pi, pj] = pulled(i, j, image.matrix);
      const twin = inside(pi) && inside(pj) ? plain[pj * N + pi] : undefined;
      if (twin?.valid) {
        const m = image.matrix;
        parts.push(
          turn
            ? {
                x: image.sign * (m[0] * twin.x + m[1] * twin.y),
                y: image.sign * (m[2] * twin.x + m[3] * twin.y),
              }
            : { x: image.sign * twin.x, y: image.sign * twin.y },
        );
      }
    }
    return {
      valid: parts.length > 0,
      x: combine(parts.map((part) => part.x)),
      y: combine(parts.map((part) => part.y)),
    };
  });
}
const total = (values: number[]) => values.reduce((a, b) => a + b, 0);
const largest = (values: number[]) => Math.max(...values);

function close(actual: Sample[], reference: Sample[], components = 1) {
  expect(actual.map((sample) => sample.valid)).toEqual(reference.map((sample) => sample.valid));
  actual.forEach((sample, i) => {
    if (reference[i].valid) {
      expect(sample.x).toBeCloseTo(reference[i].x, 4);
      if (components === 2) {
        expect(sample.y).toBeCloseTo(reference[i].y, 4);
      }
    }
  });
}

for (const twins of ['same', 'alternating'] as const) {
  const symmetry: FieldSymmetry = { mirrors: 4, twins };

  test(`${twins}: an off-centre source in a sum group equals the sum over its image points`, async () => {
    const lone = assemble([blob('a', 0.3, 0.62)]);
    const grouped = assemble([blob('a', 0.3, 0.62), blob('b', 0.5, 0.5, 0.5), reducer('sum', 2)]);
    const plain = (await run(program(lone.instructions, lone.descriptors, 0))).computed;
    const centred = assemble([blob('b', 0.5, 0.5, 0.5)]);
    const centre = (await run(program(centred.instructions, centred.descriptors, 0))).computed;
    const result = await run(program(grouped.instructions, grouped.descriptors, 2, symmetry));
    const twinned = expected(plain, symmetry, total);
    // The centred source is its own twin under rotations, and s times itself under reflections.
    const own = expected(centre, symmetry, total);
    const reference = twinned.map((sample, i) => ({ ...sample, x: sample.x + own[i].x }));
    expect(result.computed.some((sample) => Math.abs(sample.x) > 0.01)).toBe(true);
    close(result.computed, reference);
    close(result.displayed, reference);
    // The 90 degree images of the sum make the field symmetric: s times itself under each image.
    const field = result.computed;
    const images = mirrorImages(symmetry);
    for (const image of images) {
      for (let k = 0; k < N * N; k++) {
        const [pi, pj] = pulled(k % N, Math.floor(k / N), image.matrix);
        expect(field[pj * N + pi].x).toBeCloseTo(image.sign * field[k].x, 4);
      }
    }
  });

  test(`${twins}: a max group takes the largest single twin`, async () => {
    const lone = assemble([blob('a', 0.3, 0.62)]);
    const grouped = assemble([blob('a', 0.3, 0.62), blob('b', 0.7, 0.7, 0.4), reducer('max', 2)]);
    const plainA = (await run(program(lone.instructions, lone.descriptors, 0))).computed;
    const loneB = assemble([blob('b', 0.7, 0.7, 0.4)]);
    const plainB = (await run(program(loneB.instructions, loneB.descriptors, 0))).computed;
    const result = await run(program(grouped.instructions, grouped.descriptors, 2, symmetry));
    const a = expected(plainA, symmetry, largest),
      b = expected(plainB, symmetry, largest);
    close(
      result.computed,
      a.map((sample, i) => ({ ...sample, x: Math.max(sample.x, b[i].x) })),
    );
  });

  test(`${twins}: a Flow twin's velocity and a vortex twin's value are M times the source's at the mirrored point`, async () => {
    const flow = assemble([
      [
        { id: 'flow', kind: 'vector', kernel: 'vortex', output: velocity },
        {
          instruction: 0,
          id: 'flow',
          kind: 'vector',
          frame: at(0.3, 0.6, 0.5),
          strength: 1.3,
          scale: 1,
          seed: 3,
        },
      ],
    ]);
    const plain = (await run(program(flow.instructions, flow.descriptors, 0))).computed;
    const result = await run(program(flow.instructions, flow.descriptors, 0, symmetry));
    expect(plain.some((sample) => Math.hypot(sample.x, sample.y) > 0.05)).toBe(true);
    close(result.computed, expected(plain, symmetry, total, true), 2);
  });

  test(`${twins}: a vortex twin's swirl (read by gradient particles) is s times M times the source's`, async () => {
    const [instruction, descriptor] = blob('v', 0.3, 0.6);
    const vortex = assemble([[{ ...instruction, formula: 'vortex' } as FieldProgramInstruction, descriptor]]);
    const plain = (await run(program(vortex.instructions, vortex.descriptors, 0))).swirl;
    const result = await run(program(vortex.instructions, vortex.descriptors, 0, symmetry));
    expect(plain.some((sample) => Math.hypot(sample.x, sample.y) > 0.05)).toBe(true);
    close(result.swirl, expected(plain, symmetry, total, true), 2);
  });

  test(`${twins}: a complex amplitude takes the sign only`, async () => {
    const wave = assemble([
      [
        { id: 'wave', kind: 'complex', family: 'complex-wave', geometry: 'plane', output: complex },
        {
          instruction: 0,
          id: 'wave',
          kind: 'complex-wave',
          frame: at(0.3, 0.55, 0.6),
          coefficient: [1, 0.5],
          wavenumber: 3,
          angularFrequency: 1,
          sceneTime: 0.4,
        },
      ],
    ]);
    const plain = (await run(program(wave.instructions, wave.descriptors, 0))).computed;
    const result = await run(program(wave.instructions, wave.descriptors, 0, symmetry));
    expect(plain.some((sample) => Math.hypot(sample.x, sample.y) > 0.05)).toBe(true);
    close(result.computed, expected(plain, symmetry, total, false), 2);
  });
}

const flowPart = (): [FieldProgramInstruction, FieldNumericDescriptor] => [
  { id: 'flow', kind: 'vector', kernel: 'vortex', output: velocity },
  { instruction: 0, id: 'flow', kind: 'vector', frame: at(0.3, 0.6, 0.5), strength: 1.3, scale: 1, seed: 3 },
];
const waveParts = (): [FieldProgramInstruction, FieldNumericDescriptor] => [
  { id: 'wave', kind: 'complex', family: 'complex-wave', geometry: 'plane', output: complex },
  {
    instruction: 0,
    id: 'wave',
    kind: 'complex-wave',
    frame: { ...at(0.3, 0.55, 0.6), rotation: 0.7 },
    coefficient: [0.2, 0.1],
    wavenumber: 3,
    angularFrequency: 1,
    sceneTime: 0.4,
  },
];
/** A one-operand group over leaf 0 reading it through `selection`. */
const projectedGroup = (
  leaf: [FieldProgramInstruction, FieldNumericDescriptor],
  selection: FieldSelectionShape,
  kind: 'scalar-reducer' | 'incoherent-density-reducer' = 'scalar-reducer',
) => {
  const [instruction, descriptor] = kind === 'scalar-reducer' ? reducer('sum', 1) : [undefined, undefined];
  const operand = { instruction: 0, selection, selectedOutput: scalar };
  return assemble([
    leaf,
    kind === 'scalar-reducer'
      ? [{ ...instruction!, operands: [operand] } as FieldProgramInstruction, descriptor!]
      : [
          { id: 'group', kind, output: scalar, operands: [{ ...operand, selectedOutput: complex }] },
          { instruction: -1, id: 'group', kind, frame: identityCompositionFrame },
        ],
  ]);
};

for (const twins of ['same', 'alternating'] as const) {
  const symmetry: FieldSymmetry = { mirrors: 4, twins };
  const density = (v: Sample[]) => v.map((sample) => ({ ...sample, x: sample.x ** 2 + sample.y ** 2, y: 0 }));

  test(`${twins}: a Flow read as speed in a group is the speed of the summed twin field`, async () => {
    const lone = assemble([flowPart()]);
    const group = projectedGroup(flowPart(), { kind: 'scalar', output: 'velocity', projection: 'magnitude' });
    const plain = (await run(program(lone.instructions, lone.descriptors, 0))).computed;
    const result = await run(program(group.instructions, group.descriptors, 1, symmetry));
    const summed = expected(plain, symmetry, total, true);
    const speeds = summed.map((sample) => ({ ...sample, x: Math.hypot(sample.x, sample.y), y: 0 }));
    expect(speeds.some((sample) => sample.x > 0.05)).toBe(true);
    close(result.computed, speeds);
    // Number first would add the twins' speeds instead; the two differ wherever the twins point apart.
    const numberFirst = expected(
      plain.map((sample) => ({ ...sample, x: Math.hypot(sample.x, sample.y), y: 0 })),
      { ...symmetry, twins: 'same' },
      total,
    );
    expect(numberFirst.some((sample, i) => Math.abs(sample.x - speeds[i].x) > 0.05)).toBe(true);
  });

  test(`${twins}: a complex wave read as density in a group is |sum of its twins|^2`, async () => {
    const lone = assemble([waveParts()]);
    const plain = (await run(program(lone.instructions, lone.descriptors, 0))).computed;
    const reference = density(expected(plain, symmetry, total));
    expect(reference.some((sample) => sample.x > 0.001)).toBe(true);
    for (const group of [
      projectedGroup(waveParts(), { kind: 'scalar', output: 'amplitude', projection: 'density' }),
      projectedGroup(waveParts(), { kind: 'complex', output: 'amplitude' }, 'incoherent-density-reducer'),
    ]) {
      close((await run(program(group.instructions, group.descriptors, 1, symmetry))).computed, reference);
    }
  });
}

test('shape twins unite as distances, with sign +1 until the sign on distances is ruled', async () => {
  const symmetry: FieldSymmetry = { mirrors: 4, twins: 'alternating' };
  const lone = assemble([
    [
      { id: 'c', kind: 'shape', shape: 'circle', output: distance },
      { instruction: 0, id: 'c', kind: 'shape', frame: at(0.3, 0.62, 0.2), gain: 1, offset: 0, aspect: 1 },
    ],
  ]);
  const grouped = assemble([
    ...lone.instructions.map(
      (i, k) => [i, lone.descriptors[k]] as [FieldProgramInstruction, FieldNumericDescriptor],
    ),
    reducer('union', 1, distance),
  ]);
  const plain = (await run(program(lone.instructions, lone.descriptors, 0))).computed;
  const reference = Array.from({ length: N * N }, (_, index) => {
    const i = index % N,
      j = Math.floor(index / N);
    const values = mirrorImages(symmetry)
      .map((image) => pulled(i, j, image.matrix))
      .filter(([pi, pj]) => inside(pi) && inside(pj) && plain[pj * N + pi].valid)
      .map(([pi, pj]) => plain[pj * N + pi].x);
    return { valid: values.length > 0, x: Math.max(...values), y: 0 };
  });
  close((await run(program(grouped.instructions, grouped.descriptors, 1, symmetry))).computed, reference);
  close((await run(program(lone.instructions, lone.descriptors, 0, symmetry))).computed, reference);
});

test('a Paint square near a mirror line leaves no hole: a twin outside the layer is skipped', async () => {
  const symmetry: FieldSymmetry = { mirrors: 4, twins: 'same' };
  const parts = assemble([
    blob('a', 0.5, 0.5, 0.3),
    [
      {
        id: 'paint',
        kind: 'resident-input',
        inputKind: 'painted',
        sampleLayout: 'authored-field',
        outside: 'unavailable',
        output: scalar,
      },
      { instruction: 0, id: 'paint', kind: 'painted', frame: at(0.75, 0.5, 0.3), gain: 1, offset: 0 },
    ],
    reducer('sum', 2),
  ]);
  const inputs = [
    {
      instruction: 1,
      id: 'paint',
      kind: 'painted' as const,
      wordOffset: 0,
      samples: 2,
      dimensions: [2, 2] as const,
      frame: at(0.75, 0.5, 0.3),
      reconstruction: 'component-bilinear' as const,
      outside: 'unavailable' as const,
    },
  ];
  const data = new Float32Array([1, 2, 3, 4]);
  const paintOnly = {
    instructions: [parts.instructions[1]],
    descriptors: [{ ...parts.descriptors[1], instruction: 0 } as FieldNumericDescriptor],
  };
  const plain = (
    await run(
      program(paintOnly.instructions, paintOnly.descriptors, 0, undefined, [
        { ...inputs[0], instruction: 0 },
      ]),
      data,
    )
  ).computed;
  expect(plain.filter((sample) => sample.valid).length).toBeGreaterThan(0);
  expect(plain.filter((sample) => !sample.valid).length).toBeGreaterThan(0);
  const result = await run(program(parts.instructions, parts.descriptors, 2, symmetry, inputs), data);
  const painted = expected(plain, symmetry, total);
  // Valid wherever any twin of the layer is; the centred blob is valid everywhere.
  expect(result.computed.map((sample) => sample.valid)).toEqual(painted.map((sample) => sample.valid));
  expect(painted.filter((sample) => sample.valid).length).toBeGreaterThan(
    plain.filter((sample) => sample.valid).length,
  );
  const withBlob = assemble([blob('a', 0.5, 0.5, 0.3)]);
  const blobs = expected(
    (await run(program(withBlob.instructions, withBlob.descriptors, 0))).computed,
    symmetry,
    total,
  );
  close(
    result.computed,
    painted.map((sample, i) => ({ ...sample, x: sample.x + blobs[i].x })),
  );
});

test('absent symmetry changes no value', async () => {
  const grouped = assemble([blob('a', 0.3, 0.62), blob('b', 0.7, 0.4, -0.6), reducer('sum', 2)]);
  const base = await run(program(grouped.instructions, grouped.descriptors, 2));
  const empty = await run({ ...program(grouped.instructions, grouped.descriptors, 2), images: [] });
  expect(empty.computed).toEqual(base.computed);
  expect(empty.displayed).toEqual(base.displayed);
  close(base.displayed, base.computed);
});
