import { expect, test } from 'vite-plus/test';

import { identityCompositionFrame as frame } from '../composition';
import { nativeInfluenceWgsl } from '../fields/native-influence-wgsl';
import vectorWgsl from '../fields/vector-field.wgsl?raw';
import {
  identityOrbitalOrientation,
  defaultOrbitalSlice,
  type OrbitalProducer,
} from '../model/complex-field';
import { squareLattice } from '../model/lattice';
import { complexComputeWgsl } from '../runtime/complex-compute';
import { packComplexProducer } from '../runtime/complex-plan';
import { FIELD_GPU_SAMPLE_ABI, readFieldGpuSample } from '../runtime/field-gpu-layout';
import type {
  FieldInstructionOutput,
  FieldNumericDescriptor,
  FieldProgramInstruction,
  FieldProgramRoot,
  FieldSelectionShape,
  OrderedOperand,
  PreparedFieldProgram,
} from '../runtime/field-plan';
import { FIELD_WGSL_ABI, prepareFieldWgsl, pruneWgsl } from '../runtime/field-wgsl';

const scalar = { nativeKind: 'scalar', units: 'dimensionless' } as const;
const velocity = { nativeKind: 'vector', units: 'world/scene-second' } as const;
const amplitude = { nativeKind: 'complex', units: 'a0^-3/2' } as const;
const producer: OrbitalProducer = {
  kind: 'orbital',
  terms: [{ n: 4, l: 3, m: -2, coefficient: [2, -1] }],
  slice: defaultOrbitalSlice,
  orientation: identityOrbitalOrientation,
  modelTimeRate: 2,
};
const native = (id = 'scalar'): Extract<FieldProgramInstruction, { kind: 'native-scalar' }> => ({
  id,
  kind: 'native-scalar',
  formula: 'blob',
  output: scalar,
});
const numeric = (
  instruction = 0,
  id = 'scalar',
): Extract<FieldNumericDescriptor, { kind: 'native-scalar' }> => ({
  instruction,
  id,
  kind: 'native-scalar',
  frame,
  time: 2,
  gain: 1,
  offset: 0,
  softness: 0.12,
});
const select = (output: FieldInstructionOutput, density = false): FieldSelectionShape =>
  output.nativeKind === 'vector'
    ? { kind: 'vector', output: 'velocity', meaning: 'velocity' }
    : output.nativeKind === 'complex'
      ? { kind: 'complex', output: 'amplitude' }
      : { kind: 'scalar', output: density ? 'density' : 'value' };
const operand = (
  instruction: number,
  output: FieldInstructionOutput = scalar,
  selection = select(output),
  referencePhase?: number,
): OrderedOperand => ({
  instruction,
  selection,
  selectedOutput: output,
  ...(referencePhase === undefined ? {} : { referencePhase }),
});

function fixture(
  instructions: readonly FieldProgramInstruction[],
  descriptors: readonly FieldNumericDescriptor[],
  indices = [instructions.length - 1],
  samples = indices.map(() => 2),
  closures?: readonly (readonly number[])[],
): PreparedFieldProgram {
  const closure = (index: number): number[] => {
    const found = new Set<number>();
    const visit = (i: number): void => {
      if (found.has(i)) {
        return;
      }
      const item = instructions[i];
      if ('operands' in item) {
        item.operands.forEach((value) => visit(value.instruction));
      }
      found.add(i);
    };
    visit(index);
    return [...found].toSorted((a, b) => a - b);
  };
  let offset = 0,
    invocation = 0;
  const roots: FieldProgramRoot[] = indices.map((instruction, i) => {
    const item = instructions[instruction],
      sampleCount = samples[i] ** 2;
    const root = {
      instruction,
      object: item.id,
      nativeSelection: select(item.output, item.kind === 'incoherent-density-reducer'),
      nativeOutput: item.output,
      lattice: squareLattice(samples[i]),
      sampleOffset: offset,
      sampleCount,
      closure: closure(instruction),
    };
    offset += sampleCount;
    return root;
  });
  const jobs = roots.map((root, nativeRoot) => {
    const job = {
      nativeRoot,
      lattice: root.lattice,
      closure: closures?.[nativeRoot] ?? root.closure,
      invocationOffset: invocation,
      invocationCount: root.sampleCount,
    };
    invocation += root.sampleCount;
    return job;
  });
  return {
    program: {
      branch: 'living',
      instructions,
      roots,
      requests: roots.map((root, nativeRoot) => ({
        nativeRoot,
        object: root.object,
        selection: root.nativeSelection,
        outputUnits: root.nativeOutput.units,
      })),
      jobs,
      bound: [],
      closure: [...new Set(jobs.flatMap((job) => [...job.closure]))].toSorted((a, b) => a - b),
    },
    descriptors,
    residentInputs: [],
  };
}

function mixed(): PreparedFieldProgram {
  return fixture(
    [
      native(),
      { id: 'velocity', kind: 'vector', kernel: 'curl', output: velocity },
      { id: 'orbital', kind: 'complex', family: 'orbital', orbitalTermCount: 1, output: amplitude },
    ],
    [
      numeric(),
      { instruction: 1, id: 'velocity', kind: 'vector', frame, strength: 1.2, scale: 0.8, seed: 0xffffffff },
      { instruction: 2, id: 'orbital', kind: 'complex-orbital', frame, producer, modelTime: 4 },
    ],
    [0, 1, 2],
    [2, 3, 2],
  );
}

test('one mixed program reuses exact libraries and materializes only root-major native components', () => {
  const prepared = prepareFieldWgsl(mixed());
  // The libraries ship pruned to what `main` reaches (fx-gn1cu): nothing unreachable, fewer functions than whole.
  const pruned = pruneWgsl(prepared.code, ['main']);
  const functions = (code: string) => code.match(/\bfn \w+/g)?.length ?? 0;
  expect(functions(pruned)).toBeLessThan(
    functions(nativeInfluenceWgsl) + functions(vectorWgsl) + functions(complexComputeWgsl),
  );
  expect(pruned).toContain('fn main');
  expect(pruneWgsl(pruned, ['main'])).toBe(pruned);
  expect(prepared.sampleCount).toBe(17);
  expect(prepared.invocationCount).toBe(17);
  expect(prepared.outputBufferByteLength).toBe(17 * 16);
  expect(prepared.inputBufferByteLength).toBe(4);
  expect(prepared.code).not.toMatch(/texture_|@fragment|@vertex|flow_integrate|flow_reset/);
  expect(prepared.code.match(/@binding\(/g)).toHaveLength(4);
  expect(prepared.code).toContain('components: vec2<f32>, flags: u32, kind: u32');
  expect(prepared.code).toContain('select(0u,value.valid,value.margin<=0.0)*1u,');
  expect(prepared.code.match(/struct FieldProgramSample\b/g)).toHaveLength(1);
  expect(FIELD_WGSL_ABI).toMatchObject({
    nativeValid: 1,
    scalarKind: 1,
    vectorKind: 2,
    complexKind: 3,
  });
});

test('Flow-sum WGSL reduces components and re-evaluates the same vector at curl offsets', () => {
  const flow = (id: string): Extract<FieldProgramInstruction, { kind: 'vector' }> => ({
      id,
      kind: 'vector',
      kernel: 'uniform',
      output: velocity,
    }),
    instructions: FieldProgramInstruction[] = [
      flow('a'),
      flow('b'),
      {
        id: 'sum',
        kind: 'velocity-sum-reducer',
        output: velocity,
        operands: [operand(0, velocity), operand(1, velocity)],
      },
      {
        id: 'curl',
        kind: 'vector-reading',
        selection: { kind: 'scalar', output: 'velocity', projection: 'curl' },
        h: 0.1,
        operands: [operand(2, velocity)],
        output: { nativeKind: 'scalar', units: '1/scene-second' },
      },
      { id: 'empty', kind: 'velocity-sum-reducer', output: velocity, operands: [] },
    ],
    descriptors: FieldNumericDescriptor[] = [
      { instruction: 0, id: 'a', kind: 'vector', frame, strength: 1, scale: 1, seed: 1 },
      { instruction: 1, id: 'b', kind: 'vector', frame, strength: 1, scale: 1, seed: 2 },
      { instruction: 2, id: 'sum', kind: 'velocity-sum-reducer', frame },
      { instruction: 3, id: 'curl', kind: 'vector-reading' },
      { instruction: 4, id: 'empty', kind: 'velocity-sum-reducer', frame },
    ],
    prepared = fixture(instructions, descriptors, [0, 2, 3, 4], [3, 3, 3, 3]),
    result = prepareFieldWgsl({
      ...prepared,
      images: [
        { matrix: [1, 0, 0, 1], sign: 1 },
        { matrix: [-1, 0, 0, 1], sign: 1 },
      ],
    });
  expect(result.code.match(/let world=world\+vec2<f32>/g)).toHaveLength(4);
  expect(result.code).toMatch(/fp_affine\(fp_image_at\(world,/);
  expect(result.code).toMatch(/var m\d+=r\d+_\d+;/);
  expect(result.code).toMatch(/var v\d+=fp_pair\(vec2<f32>\(0\.0\)\);/);
  expect(result.code).toContain('fn fp_root0');
  expect(result.code).toContain('fn fp_root2');
  expect(result.code).toContain('fp_image_at(world');
  expect(result.code).not.toContain('let v3=fp_scalar(0.0);');
});

test('shared 16-byte readback decodes odd-n native-root bases and intrinsic validity without projection state', () => {
  const buffer = new ArrayBuffer(11 * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes),
    view = new DataView(buffer);
  const base = 9 * 16; // A 3x3 root precedes this one: byte 144 is not a storage binding offset.
  view.setFloat32(base, 0, true);
  view.setFloat32(base + 4, 0, true);
  view.setUint32(base + 8, FIELD_GPU_SAMPLE_ABI.nativeValid, true);
  view.setUint32(base + 12, FIELD_GPU_SAMPLE_ABI.complexKind, true);
  expect(readFieldGpuSample(buffer, 9)).toEqual({
    components: [0, 0],
    flags: 1,
    kind: 3,
    nativeValid: true,
  });
  view.setUint32(base + 16 + 8, FIELD_GPU_SAMPLE_ABI.nativeValid, true);
  view.setUint32(base + 16 + 12, FIELD_GPU_SAMPLE_ABI.scalarKind, true);
  view.setFloat32(base + 16, Infinity, true);
  expect(readFieldGpuSample(buffer, 10)).toMatchObject({ nativeValid: false });
  expect(() => readFieldGpuSample(buffer, 11)).toThrow(/outside/);
  view.setUint32(base + 8, 8, true);
  expect(() => readFieldGpuSample(buffer, 9)).toThrow(/flags/);
  view.setUint32(base + 8, 1, true);
  view.setFloat32(base, NaN, true);
  expect(readFieldGpuSample(buffer, 9).nativeValid).toBe(false);
});

test('integer seed and orbital headers preserve their word bits and exact accepted 80-byte records', () => {
  const preparation = prepareFieldWgsl(mixed()),
    words = preparation.params;
  // Header=1 word; native=11; vector=12; complex descriptor=4 then exact term bytes.
  expect(words[13]).toBe(0xffffffff);
  const complexBase = 24,
    term = words[complexBase];
  expect(words[complexBase + 1]).toBe(1);
  expect(Array.from(words.slice(term, term + 4))).toEqual([0, 4, 3, 0xfffffffe]);
  expect(new Uint8Array(words.buffer, term * 4, 80)).toEqual(
    new Uint8Array(packComplexProducer(producer, frame, 4).records),
  );
  expect(preparation.code).toContain('bitcast<i32>(fp_u(b+3u))');
  expect(preparation.code).not.toContain('i32(fp_f(b+3u))');
});

test('pose, clocks, coefficients, rate-mapped time, softness and seed edits change words without changing code', () => {
  const first = mixed(),
    next = structuredClone(first);
  const descriptors: FieldNumericDescriptor[] = [
    {
      ...numeric(),
      frame: { ...frame, x: 0.7, rotation: 0.3 },
      time: 7.7,
      gain: -0.8,
      offset: 0.4,
      softness: 0.2,
    },
    {
      instruction: 1,
      id: 'velocity',
      kind: 'vector',
      frame: { ...frame, size: 0.6 },
      strength: 2,
      scale: 1.8,
      seed: 7,
    },
    {
      instruction: 2,
      id: 'orbital',
      kind: 'complex-orbital',
      frame: { ...frame, y: 0.3 },
      producer: { ...producer, modelTimeRate: 3, terms: [{ n: 2, l: 1, m: 1, coefficient: [0, 0] }] },
      modelTime: 21,
    },
  ];
  const a = prepareFieldWgsl(first),
    b = prepareFieldWgsl({ ...next, descriptors });
  expect(b.code).toBe(a.code);
  expect(b.topologyKey).toBe(a.topologyKey);
  expect(b.params).not.toEqual(a.params);
});

test('different root resolutions and poses use numeric prefix spans with independent job lattices', () => {
  const first = mixed(),
    roots = first.program.roots.map((root, i) => ({
      ...root,
      lattice: { ...squareLattice(i === 1 ? 4 : 2), i0: 1 },
      sampleCount: i === 1 ? 16 : 4,
      sampleOffset: i === 2 ? 20 : i === 1 ? 4 : 0,
    }));
  const jobs = first.program.jobs.map((job, i) => ({
    ...job,
    lattice: roots[i].lattice,
    invocationOffset: roots[i].sampleOffset,
    invocationCount: roots[i].sampleCount,
  }));
  const a = prepareFieldWgsl(first),
    b = prepareFieldWgsl({ ...first, program: { ...first.program, roots, jobs } });
  expect(b.sampleCount).toBe(24);
  expect(b.invocationCount).toBe(24);
  expect(b.code).toBe(a.code);
  expect(b.params).not.toEqual(a.params);
});

test('density and phase requests reuse the same intrinsically valid complex root with no request-valid bit', () => {
  const base = fixture(
    [{ id: 'orbital', kind: 'complex', family: 'orbital', orbitalTermCount: 1, output: amplitude }],
    [
      {
        instruction: 0,
        id: 'orbital',
        kind: 'complex-orbital',
        frame,
        producer: { ...producer, terms: [{ n: 1, l: 0, m: 0, coefficient: [0, 0] }] },
        modelTime: 0,
      },
    ],
  );
  const program = {
    ...base.program,
    requests: [
      {
        nativeRoot: 0,
        object: 'orbital',
        selection: { kind: 'scalar', output: 'amplitude', projection: 'density' } as const,
        outputUnits: 'a0^-3' as const,
      },
      {
        nativeRoot: 0,
        object: 'orbital',
        selection: { kind: 'scalar', output: 'amplitude', projection: 'phase' } as const,
        outputUnits: 'radian' as const,
      },
    ],
  };
  const value = prepareFieldWgsl({ ...base, program });
  expect(value.roots).toHaveLength(1);
  expect(value.requests).toHaveLength(2);
  expect(value.sampleCount).toBe(4);
  const body = value.code.slice(value.code.indexOf('fn fp_root'));
  expect(body).not.toContain('fp_phase(');
  expect(body).not.toContain('fp_density(');
  expect(body).toContain('let v0=fp_complex(');
});

test('complex sums precede density, incoherent density is per producer, and child projections are local typed operands', () => {
  const a: FieldProgramInstruction = {
    id: 'a',
    kind: 'complex',
    family: 'orbital',
    orbitalTermCount: 1,
    output: amplitude,
  };
  const b: FieldProgramInstruction = {
    id: 'b',
    kind: 'typed-zero',
    output: amplitude,
    nativeSelection: select(amplitude),
  };
  const densityOutput = { nativeKind: 'scalar', units: 'a0^-3' } as const;
  const instructions: FieldProgramInstruction[] = [
    a,
    b,
    {
      id: 'coherent',
      kind: 'coherent-amplitude-reducer',
      output: amplitude,
      operands: [operand(0, amplitude), operand(1, amplitude)],
    },
    {
      id: 'incoherent',
      kind: 'incoherent-density-reducer',
      output: densityOutput,
      operands: [operand(0, amplitude), operand(1, amplitude)],
    },
    {
      id: 'density',
      kind: 'scalar-reducer',
      method: 'sum',
      output: densityOutput,
      operands: [operand(2, densityOutput, { kind: 'scalar', output: 'amplitude', projection: 'density' })],
    },
  ];
  const descriptors: FieldNumericDescriptor[] = [
    { instruction: 0, id: 'a', kind: 'complex-orbital', frame, producer, modelTime: 0 },
    { instruction: 1, id: 'b', kind: 'typed-zero' },
    { instruction: 2, id: 'coherent', kind: 'coherent-amplitude-reducer', frame },
    { instruction: 3, id: 'incoherent', kind: 'incoherent-density-reducer', frame },
    { instruction: 4, id: 'density', kind: 'scalar-reducer', frame, gain: 1, offset: 0 },
  ];
  const code = prepareFieldWgsl(fixture(instructions, descriptors, [3, 4])).code;
  expect(code).toContain('v2=fp_add(v2,o2_0)');
  expect(code).toContain('v2=fp_add(v2,o2_1)');
  expect(code).toContain('v3=fp_add(v3,fp_density(o3_0))');
  expect(code).toContain('let o4_0=fp_density(v2)');
});

test('signed reference phase is numeric and zero-phase semantic missing remains distinct from numeric rejection', () => {
  const instructions: FieldProgramInstruction[] = [
    { id: 'a', kind: 'typed-zero', output: amplitude, nativeSelection: select(amplitude) },
    {
      id: 'signed',
      kind: 'scalar-reducer',
      method: 'sum',
      output: { nativeKind: 'scalar', units: 'a0^-3/2' },
      operands: [
        operand(
          0,
          { nativeKind: 'scalar', units: 'a0^-3/2' },
          { kind: 'scalar', output: 'amplitude', projection: 'signed-amplitude' },
          0.2,
        ),
      ],
    },
    {
      id: 'phase',
      kind: 'scalar-reducer',
      method: 'sum',
      output: { nativeKind: 'scalar', units: 'radian' },
      operands: [
        operand(
          0,
          { nativeKind: 'scalar', units: 'radian' },
          { kind: 'scalar', output: 'amplitude', projection: 'phase' },
        ),
      ],
    },
  ];
  const descriptors: FieldNumericDescriptor[] = [
    { instruction: 0, id: 'a', kind: 'typed-zero' },
    { instruction: 1, id: 'signed', kind: 'scalar-reducer', frame, gain: 1, offset: 0 },
    { instruction: 2, id: 'phase', kind: 'scalar-reducer', frame, gain: 1, offset: 0 },
  ];
  const source = fixture(instructions, descriptors, [1, 2]),
    a = prepareFieldWgsl(source);
  const changed = instructions.map((item) =>
    item.kind === 'scalar-reducer' && item.id === 'signed'
      ? { ...item, operands: item.operands.map((value) => ({ ...value, referencePhase: 1.7 })) }
      : item,
  );
  const b = prepareFieldWgsl({ ...source, program: { ...source.program, instructions: changed } });
  expect(b.code).toBe(a.code);
  expect(b.params).not.toEqual(a.params);
  expect(a.code).toContain('let o2_0=fp_phase(v0)');
  expect(a.code).toContain('phase.valid, value.margin)');
});

test('velocity magnitude retains its units and analytic waves use scene seconds while native waves use the existing wrapped clock', () => {
  const speed = { nativeKind: 'scalar', units: 'world/scene-second' } as const;
  const waveTime = 3600.37,
    correctWavePhase = Math.fround(waveTime % (2 * Math.PI)),
    prematureFloat32Phase = Math.fround(Math.fround(waveTime) % (2 * Math.PI));
  const instructions: FieldProgramInstruction[] = [
    { id: 'vector', kind: 'vector', kernel: 'uniform', output: velocity },
    {
      id: 'speed',
      kind: 'scalar-reducer',
      method: 'sum',
      output: speed,
      operands: [operand(0, speed, { kind: 'scalar', output: 'velocity', projection: 'magnitude' })],
    },
    {
      id: 'analytic',
      kind: 'complex',
      family: 'complex-wave',
      geometry: 'radial',
      output: { nativeKind: 'complex', units: 'dimensionless' },
    },
    { ...native('legacy-wave'), formula: 'wave' },
  ];
  const source = fixture(
    instructions,
    [
      { instruction: 0, id: 'vector', kind: 'vector', frame, strength: 2, scale: 1, seed: 0x12345678 },
      { instruction: 1, id: 'speed', kind: 'scalar-reducer', frame, gain: 1, offset: 0 },
      {
        instruction: 2,
        id: 'analytic',
        kind: 'complex-wave',
        frame,
        coefficient: [2, -0.5],
        wavenumber: 3,
        angularFrequency: 0.7,
        sceneTime: 7,
      },
      { ...numeric(3, 'legacy-wave'), time: waveTime },
    ],
    [1, 2, 3],
  );
  const result = prepareFieldWgsl(source),
    floats = new Float32Array(result.params.buffer);
  expect(result.code).toContain('let o1_0=fp_magnitude(v0)');
  expect(result.code).toContain('v1=fp_modify(v1,fp_f(13u),fp_f(14u))');
  expect(result.params[2]).toBe(0x12345678);
  expect(floats[17]).toBe(0);
  expect(floats[18]).toBe(7);
  expect(new Uint8Array(result.params.buffer, result.params[15] * 4, 80)).toEqual(
    new Uint8Array(
      packComplexProducer(
        {
          kind: 'complex-wave',
          geometry: 'radial',
          coefficient: [2, -0.5],
          wavenumber: 3,
          angularFrequency: 0.7,
        },
        frame,
      ).records,
    ),
  );
  expect(result.code).toContain('ni_wave(p3.components,fp_f(43u)');
  expect(floats[42]).toBe(Math.fround(waveTime));
  expect(correctWavePhase).not.toBe(prematureFloat32Phase);
  expect(floats[43]).toBe(correctWavePhase);
  expect(floats[43]).not.toBe(prematureFloat32Phase);
});

test('ordered subtraction preserves the disabled first zero, all methods emit finite guards, and legacy bound is unit-specific', () => {
  const methods = ['sum', 'subtract', 'mean', 'max', 'min', 'strongest', 'product', 'rss'] as const;
  for (const method of methods) {
    const instructions: FieldProgramInstruction[] = [
      { id: 'disabled', kind: 'typed-zero', output: scalar, nativeSelection: select(scalar) },
      native('second'),
      native('third'),
      {
        id: 'reducer',
        kind: 'scalar-reducer',
        method,
        output: scalar,
        operands: [operand(0), operand(1), operand(2)],
      },
    ];
    const prepared = prepareFieldWgsl(
      fixture(instructions, [
        { instruction: 0, id: 'disabled', kind: 'typed-zero' },
        numeric(1, 'second'),
        numeric(2, 'third'),
        { instruction: 3, id: 'reducer', kind: 'scalar-reducer', frame, gain: -0.5, offset: 1 },
      ]),
    );
    if (method === 'subtract') {
      expect(prepared.code).toContain('rest3=fp_add(rest3,o3_1)');
      expect(prepared.code).toContain('rest3=fp_add(rest3,o3_2)');
      expect(prepared.code).toContain('fp_add(o3_0,FpValue(-rest3.components');
    }
    expect(prepared.code).toContain('gain * (raw.components.x + offset)');
    expect(prepared.code).not.toContain('1000000.0');
  }
});

test('unselected validation instructions reject before cancellation while unrelated jobs do not evaluate them', () => {
  const instructions: FieldProgramInstruction[] = [
    native(),
    native('hidden'),
    {
      id: 'product-before-zero',
      kind: 'scalar-reducer',
      method: 'product',
      output: scalar,
      operands: [
        operand(1),
        operand(1),
        operand(1),
        operand(1),
        operand(1),
        operand(1),
        operand(1),
        operand(0),
      ],
    },
  ];
  const value = prepareFieldWgsl(
    fixture(
      instructions,
      [
        numeric(),
        { ...numeric(1, 'hidden'), gain: 1e6 },
        { instruction: 2, id: 'product-before-zero', kind: 'scalar-reducer', frame, gain: 0, offset: 0 },
      ],
      [0, 1],
      [2, 3],
      [[0, 1, 2], [1]],
    ),
  );
  const a = value.code.slice(value.code.indexOf('fn fp_root0'), value.code.indexOf('fn fp_root1'));
  const b = value.code.slice(value.code.indexOf('fn fp_root1'), value.code.indexOf('@compute'));
  expect(a).toContain('fp_product(v2,o2_6)');
  expect(b).not.toContain('v2');
  expect(value.sampleCount).toBe(13);
});

test('resident painted/custom spans remain metadata-only and custom code never enters WGSL', () => {
  const instructions: FieldProgramInstruction[] = [
    {
      id: 'paint',
      kind: 'resident-input',
      inputKind: 'painted',
      sampleLayout: 'authored-field',
      outside: 'unavailable',
      output: scalar,
    },
    {
      id: 'custom',
      kind: 'resident-input',
      inputKind: 'custom',
      sampleLayout: 'common-lattice',
      outside: 'unavailable',
      customCode: 'malicious(); @binding(999)',
      output: scalar,
    },
  ];
  const base = fixture(
    instructions,
    [
      { instruction: 0, id: 'paint', kind: 'painted', frame, gain: 1, offset: 0 },
      { instruction: 1, id: 'custom', kind: 'custom', frame, gain: 1, offset: 0, time: 0, softness: 0.12 },
    ],
    [0, 1],
    [3, 2],
  );
  const residentInputs: PreparedFieldProgram['residentInputs'] = [
    {
      instruction: 0,
      id: 'paint',
      kind: 'painted',
      wordOffset: 5,
      samples: 17,
      dimensions: [17, 17],
      frame,
      reconstruction: 'component-bilinear',
      outside: 'unavailable',
    },
    {
      instruction: 1,
      id: 'custom',
      kind: 'custom',
      wordOffset: 400,
      samples: 2,
      dimensions: [2, 2],
      frame,
      reconstruction: 'component-bilinear',
      outside: 'unavailable',
    },
  ];
  Object.defineProperty(residentInputs[0], 'authoredValues', {
    get() {
      throw Error('Samples must stay GPU resident');
    },
  });
  const value = prepareFieldWgsl({ ...base, residentInputs });
  expect(value.inputBufferByteLength).toBe(404 * 4);
  expect(value.code).not.toContain('malicious');
  expect(value.code).toContain('fp_scalar(bitcast<f32>(fieldInputs.data[address]))');
  expect(value.code).toContain('return fp_unavailable()');
  expect(() => prepareFieldWgsl(base)).toThrow(/binding/);
  expect(() =>
    prepareFieldWgsl({ ...base, residentInputs: [{ ...residentInputs[1], samples: 3, dimensions: [3, 3] }] }),
  ).toThrow();
});

test('IDs cannot inject code, kernel IDs are admitted, invalid numeric words reject, and preparation is pure', () => {
  const id = 'unsafe); @compute fn injected() {}',
    base = fixture([native(id)], [numeric(0, id)]);
  const snapshot = structuredClone(base),
    first = prepareFieldWgsl(base),
    second = prepareFieldWgsl(base);
  expect(first.code).not.toContain(id);
  expect(base).toEqual(snapshot);
  expect(second.params).toEqual(first.params);
  expect(second.params).not.toBe(first.params);
  expect(() => prepareFieldWgsl({ ...base, descriptors: [{ ...numeric(0, id), gain: Infinity }] })).toThrow(
    /Float32/,
  );
  expect(() => prepareFieldWgsl({ ...base, descriptors: [{ ...numeric(0, id), softness: 1e-100 }] })).toThrow(
    /Float32/,
  );
  const malformed: unknown = { ...native(id), formula: 'blob); injected()' };
  expect(() =>
    prepareFieldWgsl({
      ...base,
      program: { ...base.program, instructions: [malformed as FieldProgramInstruction] },
    }),
  ).toThrow();
});
