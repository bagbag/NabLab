import { expect, test } from 'vite-plus/test';

import { nativeInfluenceIds, nativeWaveInfluenceIds } from '../fields/native-influence';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../runtime/field-wgsl';
import { displayFixture } from './fixtures/field-display';

test('display is a read-only callable library with the exact compute parameter snapshot', () => {
  const prepared = displayFixture(['blob', 'wave'], 'subtract', ['painted', 'custom']);
  const display = prepareFieldDisplayWgsl(prepared, 0);
  expect(display.params).toEqual(prepareFieldWgsl(prepared).params);
  expect(display.code).toContain('fn fp_display(world:vec2<f32>)->FpDisplayResult');
  expect(display.code).not.toMatch(
    /@compute|@fragment|@binding|atomicOr|fieldOutputs|fieldNumericStatus|sampleIndex/,
  );
  expect(display.leaves.map((leaf) => leaf.object)).toEqual([
    'native-0',
    'native-1',
    'painted-2',
    'custom-3',
  ]);
  expect(display.code).toContain('fp_painted(world,');
  expect(display.inputBufferByteLength).toBe(23 * 4);
  expect(display.residentInputs).toHaveLength(2);
});

test('all native formulas and reduction methods use the same instruction body in both consumers', () => {
  for (const method of ['sum', 'subtract', 'mean', 'min', 'max', 'product', 'rss'] as const) {
    const prepared = displayFixture(nativeInfluenceIds, method);
    const compute = prepareFieldWgsl(prepared),
      display = prepareFieldDisplayWgsl(prepared, 0);
    const computeBody = compute.code.slice(compute.code.indexOf('fn fp_job0'));
    for (const line of display.code
      .split('\n')
      .filter((candidate) =>
        /^(let p\d|var v\d|let v\d|if\(p\d|let o\d|v\d=|var rest\d|rest\d=)/.test(candidate),
      )) {
      expect(computeBody).toContain(line);
    }
    for (const leaf of display.leaves) {
      const instruction = prepared.program.instructions[leaf.instruction];
      if (instruction.kind !== 'native-scalar') {
        throw Error('Fixture requires native leaves');
      }
      const wave = nativeWaveInfluenceIds.some((id) => id === instruction.formula);
      const base = leaf.parameterWordOffset;
      expect(display.code).toContain(
        `ni_${instruction.formula}(p${leaf.instruction}.components,fp_f(${base + (wave ? 4 : 3)}u)`,
      );
      const floats = new Float32Array(display.params.buffer);
      expect(floats[base + 3]).toBe(Math.fround(3600.37));
      expect(floats[base + 4]).toBe(Math.fround(3600.37 % (2 * Math.PI)));
    }
  }
});

test('display preparation owns immutable metadata and protects its parameter snapshot', () => {
  const prepared = displayFixture(['blob'], 'sum', ['custom']);
  const display = prepareFieldDisplayWgsl(prepared, 0);
  const original = display.params;
  display.params.fill(0);
  expect(display.params).toEqual(original);
  expect(Object.isFrozen(display)).toBe(true);
  expect(Object.isFrozen(display.root.frame)).toBe(true);
  expect(Object.isFrozen(display.leaves[0])).toBe(true);
  expect(Object.isFrozen(display.residentInputs[0].frame)).toBe(true);
  const snapshot = structuredClone(prepared);
  (prepared.residentInputs[0].frame as { x: number }).x = 0.9;
  expect(display.residentInputs[0].frame).toEqual(snapshot.residentInputs[0].frame);
});

test('numeric validation-only locals never become display leaf membership', () => {
  const prepared = displayFixture(['blob', 'noise']);
  const selected = prepared.program.roots[0];
  const root = { ...selected, instruction: 0, object: 'native-0', validationEntries: [0] };
  const program = {
    ...prepared.program,
    roots: [root],
    requests: [
      {
        nativeRoot: 0,
        object: root.object,
        selection: root.nativeSelection,
        outputUnits: root.nativeOutput.units,
      },
    ],
  };
  const compute = prepareFieldWgsl({ ...prepared, program });
  const display = prepareFieldDisplayWgsl({ ...prepared, program }, 0);
  expect(compute.code.slice(compute.code.indexOf('fn fp_job0'))).toContain('v2.rejected');
  expect(display.leaves.map((leaf) => leaf.object)).toEqual(['native-0']);
  expect(display.code.slice(display.code.indexOf('fn fp_display'))).not.toMatch(/v1|v2|atomic/);
  expect(display.code).toContain('result.leaves[0u]=FpDisplayLeaf(v0,p0.components,p0.valid)');
});

test('wave-phase display metadata reuses local positions and shared source/ancestor parameter words', () => {
  const prepared = displayFixture(['wave', 'radialWave']),
    membership = {
      program: prepared.program,
      rootIndex: 0,
      members: [
        { object: 'native-0', instruction: 0, groupInstructions: [2] },
        { object: 'native-1', instruction: 1, groupInstructions: [2] },
      ],
    },
    display = prepareFieldDisplayWgsl(prepared, 0, undefined, membership),
    first = display.leaves[0]!,
    second = display.leaves[1]!,
    rootGain = display.wavePhaseDiagnostics!.members[0]!.groupGainWords[0]!;
  expect(display.wavePhaseDiagnostics).toEqual({
    eligible: true,
    members: [
      { object: 'native-0', leafIndex: 0, groupGainWords: [rootGain] },
      { object: 'native-1', leafIndex: 1, groupGainWords: [rootGain] },
    ],
  });
  expect(display.wavePhaseDiagnostics!.members[0]!.leafIndex).toBe(first.instruction);
  expect(display.wavePhaseDiagnostics!.members[1]!.leafIndex).toBe(second.instruction);
  expect(display.code).toContain('nativePosition:vec2<f32>, nativePositionValid:u32');
  expect(display.code).toContain('FpDisplayLeaf(v0,p0.components,p0.valid)');
  expect(display.code).toContain('FpDisplayLeaf(v1,p1.components,p1.valid)');
  const words = new Float32Array(display.params.buffer);
  expect(words[first.parameterWordOffset]).toBe(Math.fround(0.3));
  expect(words[second.parameterWordOffset]).toBe(Math.fround(-0.2));
  expect(words[rootGain]).toBe(Math.fround(0.7));
  expect(words[first.parameterWordOffset + 1]).toBe(Math.fround(-0.1));
  expect(words[rootGain + 1]).toBe(Math.fround(0.05));
});

test('invalid roots and unsupported native output kinds reject explicitly', () => {
  const prepared = displayFixture();
  for (const root of [-1, 1, 0.5, NaN]) {
    expect(() => prepareFieldDisplayWgsl(prepared, root)).toThrow(/root/);
  }
  const output = { nativeKind: 'vector', units: 'world/scene-second' } as const;
  const nativeSelection = { kind: 'vector', output: 'velocity', meaning: 'velocity' } as const;
  const root = {
    ...prepared.program.roots[0],
    instruction: 0,
    object: 'vector',
    nativeOutput: output,
    nativeSelection,
    validationEntries: [0],
  };
  expect(() =>
    prepareFieldDisplayWgsl(
      {
        program: {
          ...prepared.program,
          instructions: [{ id: 'vector', kind: 'vector', kernel: 'uniform', output }],
          roots: [root],
          requests: [
            { nativeRoot: 0, object: 'vector', selection: nativeSelection, outputUnits: output.units },
          ],
          jobs: [{ ...prepared.program.jobs[0], validationEntries: [0] }],
          validationEntries: [0],
        },
        descriptors: [
          { instruction: 0, id: 'vector', kind: 'vector', frame: root.frame, strength: 1, scale: 1, seed: 0 },
        ],
        residentInputs: [],
      },
      0,
    ),
  ).toThrow(/scalar/);
});

test('empty scalar roots have no attributed leaves and a valid WGSL result shape', () => {
  const prepared = displayFixture([]);
  const display = prepareFieldDisplayWgsl(prepared, 0);
  expect(display.leaves).toEqual([]);
  expect(display.code).toContain('leaves:array<FpDisplayLeaf,1>');
  expect(display.code).toContain('result.value=v0;');
  expect(display.code).not.toContain('result.leaves[');
  expect(display.params).toEqual(prepareFieldWgsl(prepared).params);
});
