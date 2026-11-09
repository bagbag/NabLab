import { expect, test } from 'vite-plus/test';

import { contributionRows, pointContributions } from '../runtime/field-contributions';
import { FIELD_GPU_SAMPLE_ABI, type FieldGpuSample } from '../runtime/field-gpu-layout';
import { prepareFieldDisplayWgsl } from '../runtime/field-wgsl';
import {
  contributionsDocumentA,
  contributionsDocumentB,
  contributionsProgram,
} from './fixtures/contributions';
import { displayFixture } from './fixtures/field-display';

const sample = (value: number | null): FieldGpuSample => ({
  components: [value ?? 0, 0],
  flags: value === null ? 0 : 1,
  kind: FIELD_GPU_SAMPLE_ABI.scalarKind,
  nativeValid: value !== null,
});

test('a linear root splits through sum, mean and subtract; a max subgroup is one term; disabled sources are none', () => {
  const split = prepareFieldDisplayWgsl(contributionsProgram(contributionsDocumentA), 0).contributions;
  expect(split).toMatchObject({
    additive: true,
    method: 'sum',
    objects: ['A', 'B', 'C', 'D', 'E', 'F', 'X'],
  });
  expect(split.code).toContain('const fp_contributionCount=7u;');
  // Subtract's operands after the (zeroed) first count negative; mean's weigh 1/n.
  expect(split.code).toMatch(/result\.terms\[4u\]=fp_modify\(fp_modify\(o\d+_1,-1\.0\*fp_f\(\d+u\),0\.0\)/);
  expect(split.code).toMatch(/result\.terms\[2u\]=fp_modify\(fp_modify\(o\d+_0,1\.0\/2\.0\*fp_f/);
});

test('a max root lists own values through every group, without weights', () => {
  const split = prepareFieldDisplayWgsl(contributionsProgram(contributionsDocumentB), 0).contributions;
  expect(split).toMatchObject({ additive: false, method: 'max', objects: ['A', 'B', 'C'] });
  expect(split.code).toMatch(/result\.terms\[1u\]=o\d+_0;/);
});

test('a single source is one term; display code never carries the contributions function', () => {
  const display = prepareFieldDisplayWgsl(displayFixture(['blob', 'ring'], 'sum'), 0);
  expect(display.code).not.toContain('fp_contributions');
  const leafOnly = displayFixture(['blob']);
  const root = { ...leafOnly.program.roots[0], instruction: 0, object: 'native-0', closure: [0] };
  const program = {
    ...leafOnly.program,
    roots: [root],
    jobs: [{ ...leafOnly.program.jobs[0], nativeRoot: 0, closure: [0] }],
  };
  expect(prepareFieldDisplayWgsl({ ...leafOnly, program }, 0).contributions).toMatchObject({
    additive: true,
    method: null,
    objects: ['native-0'],
  });
});

test('rows carry group offsets when additive and the marked source under max or min', () => {
  const additive = { code: 'x', additive: true, method: 'sum', objects: ['a', 'b'] } as const;
  expect(pointContributions(additive, [sample(3), sample(1), sample(1.5)])).toMatchObject({
    value: 3,
    groupOffsets: 0.5,
    marked: null,
    terms: [
      { object: 'a', value: 1 },
      { object: 'b', value: 1.5 },
    ],
  });
  expect(pointContributions(additive, [sample(3), sample(null), sample(1.5)]).groupOffsets).toBeNull();
  const max = { code: 'x', additive: false, method: 'max', objects: ['a', 'b', 'c'] } as const;
  expect(pointContributions(max, [sample(2), sample(1), sample(2), sample(null)])).toMatchObject({
    groupOffsets: null,
    marked: 'b',
  });
  expect(
    pointContributions({ ...max, method: 'min' }, [sample(2), sample(1), sample(2), sample(0.5)]).marked,
  ).toBe('c');
  expect(
    pointContributions({ ...max, method: 'product' }, [sample(2), sample(1), sample(2), sample(1)]).marked,
  ).toBeNull();
  const none = { code: '', additive: false, method: null, objects: [] };
  expect(pointContributions(none, [])).toEqual({
    value: null,
    additive: false,
    method: null,
    terms: [],
    groupOffsets: null,
    marked: null,
  });
  expect(() => pointContributions(additive, [sample(1)])).toThrow();
});

test('a merge-removed source has no row and the Total and Group offsets are unchanged', () => {
  const additive = { code: 'x', additive: true, method: 'sum', objects: ['a', 'b'] } as const,
    rows = pointContributions(additive, [sample(3), sample(3), sample(0)]);
  const poses = { a: { removed: false }, b: { removed: true } } as never;
  expect(contributionRows(rows.terms, poses).map((term) => term.object)).toEqual(['a']);
  expect(contributionRows(rows.terms, undefined)).toHaveLength(2);
  expect(rows).toMatchObject({ value: 3, groupOffsets: 0 });
});
